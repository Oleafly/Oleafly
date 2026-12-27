import { invoke } from "@tauri-apps/api/core";
import {
  createGrammarSuppressionKeyer,
  guardProofreadingDiagnostics,
  type ProofreadingDiagnostic,
  type ProofreadingInput,
  type ProofreadingProse,
  type ProofreadingResult,
  intersectsMaskedRegion,
} from "@oleafly/editor/prose";
import { i18n } from "@/i18n";
import { decodeAppError, describeError } from "@/lib/app-error";
import { logError } from "@/lib/log";
import { useSettingsStore } from "@/store/settings";

export const LANGUAGE_TOOL_LOCAL = "http://localhost:8081";
export const LANGUAGE_TOOL_PUBLIC = "https://api.languagetool.org";

const LOCAL_CHUNK = 1_500;
const REMOTE_CHUNK = 12_000;
const LOCAL_REQUESTS = 4;
const REMOTE_REQUESTS = 1;
const MAX_REMEMBERED = 4_000;
const MAX_SUGGESTION = 4_096;
const LOOPBACK = /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:\/|$)/iu;

export interface LanguageToolFinding {
  readonly offset: number;
  readonly length: number;
  readonly message: string;
  readonly rule: string;
  readonly category: string;
  readonly issue: string;
  readonly replacements: readonly string[];
}

interface Chunk {
  readonly from: number;
  readonly text: string;
}

const remembered = new Map<string, readonly LanguageToolFinding[]>();
const languages = new Map<string, Promise<readonly string[]>>();

export function isEnglishLocale(locale: string): boolean {
  return /^en(?:[_-]|$)/iu.test(locale);
}

export function usesLanguageTool(locale: string): boolean {
  const { languageTool, languageToolForEnglish } = useSettingsStore.getState();
  return languageTool && (languageToolForEnglish || !isEnglishLocale(locale));
}

export function isLocalServer(server: string): boolean {
  return LOOPBACK.test(server.trim());
}

export function languageToolCode(locale: string, supported: readonly string[]): string | null {
  const wanted = locale.replace("_", "-");
  const exact = supported.find((code) => code.toLowerCase() === wanted.toLowerCase());
  if (exact) return exact;
  const language = wanted.split("-")[0].toLowerCase();
  return (
    supported.find((code) => code.toLowerCase() === language) ??
    supported.find((code) => code.toLowerCase().split("-")[0] === language) ??
    null
  );
}

export function languageToolLanguages(server: string, offline: boolean): Promise<readonly string[]> {
  const known = languages.get(server);
  if (known) return known;
  const loading = invoke<{ languages: string[] }>("language_tool_status", { server, offline }).then(
    (status) => status.languages,
  );
  languages.set(server, loading);
  loading.catch(() => {
    if (languages.get(server) === loading) languages.delete(server);
  });
  return loading;
}

export function forgetLanguageTool(): void {
  languages.clear();
  remembered.clear();
}

export function proseChunks(text: string, limit: number): Chunk[] {
  const chunks: Chunk[] = [];
  let from = 0;
  const flush = (to: number) => {
    const chunk = text.slice(from, to);
    if (/\p{L}/u.test(chunk)) {
      const lead = chunk.length - chunk.trimStart().length;
      chunks.push({ from: from + lead, text: chunk.trim() });
    }
    from = to;
  };
  for (const paragraph of text.matchAll(/\n[^\S\n]*\n\s*/gu)) {
    const end = paragraph.index + paragraph[0].length;
    if (end - from >= limit) flush(end);
  }
  while (text.length - from > limit * 4) {
    const cut = text.lastIndexOf(" ", from + limit * 4);
    flush(cut > from ? cut + 1 : from + limit * 4);
  }
  flush(text.length);
  return chunks;
}

async function findingsFor(
  chunk: Chunk,
  server: string,
  language: string,
  offline: boolean,
): Promise<readonly LanguageToolFinding[]> {
  const key = `${server}\0${language}\0${chunk.text}`;
  const known = remembered.get(key);
  if (known) {
    remembered.delete(key);
    remembered.set(key, known);
    return known;
  }
  const found = await invoke<LanguageToolFinding[]>("language_tool_check", {
    server,
    language,
    text: chunk.text,
    offline,
  });
  remembered.set(key, found);
  if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value as string);
  return found;
}

async function inOrder<T, R>(items: readonly T[], width: number, run: (item: T) => Promise<R>, live: () => boolean): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length && live()) {
      const index = next;
      next += 1;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  return results;
}

function kindOf({ issue, category }: LanguageToolFinding): string {
  if (/style|register/iu.test(issue) || /STYLE|REDUNDANCY/u.test(category)) return "Style";
  if (/locale-violation/iu.test(issue)) return "Regionalism";
  return "Grammar";
}

function toDiagnostic(
  finding: LanguageToolFinding,
  chunk: Chunk,
  prose: ProofreadingProse,
  text: string,
): ProofreadingDiagnostic | null {
  const start = chunk.from + finding.offset;
  const end = start + finding.length;
  const from = prose.map ? prose.map[start] : start;
  const last = prose.map ? prose.map[end - 1] : end - 1;
  if (from === undefined || last === undefined || last < from || last >= text.length) return null;
  const to = last + 1;
  if (intersectsMaskedRegion(prose.masked, from, to)) return null;
  return {
    from,
    to,
    message: finding.message,
    kind: kindOf(finding),
    source: "languagetool",
    word: text.slice(from, to),
    suggestions: finding.replacements
      .filter((replacement) => replacement.length <= MAX_SUGGESTION)
      .slice(0, 8)
      .map((replacement) => ({ text: replacement, kind: replacement === "" ? (1 as const) : (0 as const) })),
    rule: finding.rule.slice(0, 64) || null,
  };
}

export async function withLanguageTool(
  request: ProofreadingInput,
  result: ProofreadingResult,
  live: () => boolean,
): Promise<ProofreadingResult> {
  const { prose, ...spelling } = result;
  if (!prose) return spelling;
  const { languageToolServer: server, offline, harperDisabledRules } = useSettingsStore.getState();
  const locale = request.preferences.dictionaryLocale ?? "en_US";
  const failed = (message: string): ProofreadingResult => ({ ...spelling, status: "partial", message });
  try {
    const language = languageToolCode(locale, await languageToolLanguages(server, offline));
    if (language === null) return failed(i18n.t(($) => $.core.proofreading.languageToolUnsupported));
    const local = isLocalServer(server);
    const chunks = proseChunks(prose.text, local ? LOCAL_CHUNK : REMOTE_CHUNK);
    const found = await inOrder(
      chunks,
      local ? LOCAL_REQUESTS : REMOTE_REQUESTS,
      (chunk) => findingsFor(chunk, server, language, offline),
      live,
    );
    const disabled = new Set(harperDisabledRules);
    const suppressed = new Set(request.suppressions ?? []);
    const suppressionKey = createGrammarSuppressionKeyer(request.text);
    const grammar = chunks.flatMap((chunk, index) =>
      (found[index] ?? []).flatMap((finding) => {
        if (disabled.has(finding.rule)) return [];
        const diagnostic = toDiagnostic(finding, chunk, prose, request.text);
        if (!diagnostic || suppressed.has(suppressionKey(diagnostic.rule, diagnostic.from))) return [];
        if (diagnostic.kind === "Regionalism" && !request.preferences.showRegionalism) return [];
        return [diagnostic];
      }),
    );
    const diagnostics = guardProofreadingDiagnostics(
      [...grammar, ...spelling.diagnostics].sort((left, right) => left.from - right.from || left.to - right.to),
      request.text,
    );
    return { ...spelling, diagnostics };
  } catch (error) {
    void logError("LanguageTool", error);
    return failed(decodeAppError(error) ? describeError(error) : i18n.t(($) => $.core.proofreading.languageToolFailed));
  }
}
