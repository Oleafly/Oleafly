import { friendlyHint } from "@/components/ai/chat-errors";
import { sectionHeading, sourceExcerpt } from "@/features/pdf-annotations/model";
import { i18n } from "@/i18n";
import { agentErrorKind, streamText } from "@/lib/agent-backend";
import { configuredModelGroups } from "@/lib/ai-model-groups";
import { effectiveProviderKeys, pickActiveProvider } from "@/lib/ai-providers";
import { cliAgentRoute } from "@/lib/ai-route";
import { describeError } from "@/lib/app-error";
import { mapPool } from "@/lib/map-pool";
import { getConfig, type NewPdfAnnotation, type PdfAnnotationCategory } from "@/lib/tauri";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";

const PIECE_CHARS = 15_000;
const HEADING_FLOOR = 10_000;
const RUN_CHARS = 240_000;
const PARALLEL = 3;
const MAX_FINDINGS = 15;
const MAX_QUOTE = 400;
const MAX_COMMENT = 1_200;
const MAX_MODEL = 200;
const NEAR_LINES = 4;
const FLUSH_MS = 400;
const PIECE_TIMEOUT_MS = 5 * 60_000;
const REVIEW_STALL_MS = 2 * 60_000;
const CATEGORIES: readonly PdfAnnotationCategory[] = ["grammar", "clarity", "notation", "unsupportedClaim", "missingCitation"];

export const AI_REVIEW_SYSTEM = `You review an academic manuscript written in LaTeX, Typst or Markdown. Flag concrete problems a careful co-author would raise: statements that are unclear or wrong, grammar and wording, inconsistent notation or terms, claims without support, and missing references. Skip praise and matters of taste.
You may get one part of a longer manuscript. Each file starts with a "=== path ===" line, and each source line starts with its line number and a colon, which are not part of the text.
Reply in JSON Lines: one JSON object per line, with no array, no markdown fences and no other text. Each object has exactly these fields:
"path": the file name exactly as given,
"line": the number of the line where the passage starts,
"quote": the passage copied exactly from the source, at most 160 characters,
"comment": what is wrong and why in plain text without markup or line numbers, at most 300 characters,
"replacement": the passage rewritten in the same markup, or "" when you have none,
"category": "grammar" for grammar and wording, "clarity" for unclear or wrong statements, "notation" for inconsistent notation or terms, "unsupportedClaim" for claims without support, "missingCitation" for missing references.
Write at most ${MAX_FINDINGS} lines, the most important first, and nothing at all when you find no problems.`;

export interface AiFinding {
  path: string;
  startLine: number;
  endLine: number;
  quote: string;
  reason: string;
  replacement: string;
  category: PdfAnnotationCategory | null;
}

export interface ReviewPlan {
  pieces: string[];
  files: number;
  total: number;
}

export interface AiReviewProgress {
  files: number;
  findings: number;
}

export interface AiReviewOutcome {
  added: number;
  dropped: number;
  files: number;
  total: number;
}

interface SourceFile {
  path: string;
  header: string;
  raw: string[];
  lines: string[];
  size: number;
}

interface Tally {
  added: number;
  dropped: number;
}

function mainFirst(mainDoc: string | null) {
  return (a: string, b: string): number => {
    if (a === mainDoc) return -1;
    if (b === mainDoc) return 1;
    return a.localeCompare(b);
  };
}

function measure(lines: readonly string[]): number {
  return lines.reduce((sum, line) => sum + line.length + 1, 0);
}

function sourceFile(path: string, text: string): SourceFile {
  const header = `=== ${path} ===`;
  const room = PIECE_CHARS - header.length - 2;
  const raw = text.split(/\r?\n/u);
  const lines = raw.map((line, index) => `${index + 1}: ${line}`.slice(0, room));
  return { path, header, raw, lines, size: header.length + 1 + measure(lines) };
}

function headingCut(file: SourceFile, start: number, end: number, size: number): number {
  let used = size;
  for (let index = end - 1; index > start; index -= 1) {
    used -= file.lines[index].length + 1;
    if (used < HEADING_FLOOR) break;
    if (sectionHeading(file.path, file.raw[index], 1)) return index;
  }
  return end;
}

function splitFile(file: SourceFile): string[][] {
  const parts: string[][] = [];
  let start = 0;
  while (start < file.lines.length) {
    let end = start;
    let size = file.header.length + 1;
    while (end < file.lines.length && size + file.lines[end].length + 1 <= PIECE_CHARS) {
      size += file.lines[end].length + 1;
      end += 1;
    }
    if (end < file.lines.length) end = headingCut(file, start, end, size);
    parts.push([file.header, ...file.lines.slice(start, end)]);
    start = end;
  }
  return parts;
}

export function documentTexts(
  texts: Readonly<Record<string, string>>,
  paths: readonly string[],
): Readonly<Record<string, string>> {
  const own = paths.filter((path) => Object.hasOwn(texts, path));
  return own.length > 0 ? Object.fromEntries(own.map((path) => [path, texts[path]])) : texts;
}

export function reviewPieces(texts: Readonly<Record<string, string>>, mainDoc: string | null): ReviewPlan {
  const paths = Object.keys(texts).sort(mainFirst(mainDoc));
  let budget = RUN_CHARS;
  const reviewed = paths
    .map((path) => sourceFile(path, texts[path]))
    .filter((file) => {
      if (file.size > budget) return false;
      budget -= file.size;
      return true;
    });
  const pieces: string[] = [];
  let open: string[] = [];
  let used = 0;
  for (const unit of reviewed.flatMap((file) => (file.size <= PIECE_CHARS ? [[file.header, ...file.lines]] : splitFile(file)))) {
    const size = measure(unit);
    if (used + size > PIECE_CHARS) {
      pieces.push(open.join("\n"));
      open = [];
      used = 0;
    }
    open.push(...unit);
    used += size;
  }
  if (open.length > 0) pieces.push(open.join("\n"));
  return { pieces, files: reviewed.length, total: paths.length };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function lineItems(line: string): unknown[] {
  const open = line.search(/[[{]/u);
  if (open < 0) return [];
  if (line[open] === "[") {
    const items = parseJson(line.slice(open, line.lastIndexOf("]") + 1));
    if (Array.isArray(items)) return items;
  }
  const item = parseJson(line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1));
  return item && typeof item === "object" && !Array.isArray(item) ? [item] : [];
}

export function parseFindingLines(text: string): unknown[] {
  return text.split(/\r?\n/u).flatMap(lineItems);
}

function squash(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

function findQuote(lines: readonly string[], quote: string, near: number): [number, number] | null {
  const wanted = squash(quote);
  const joined = (first: number, last: number) => squash(lines.slice(first, last + 1).join(" "));
  const tryFrom = (start: number, end: number): [number, number] | null => {
    for (let first = Math.max(0, start); first < Math.min(lines.length, end); first += 1) {
      for (let last = first; last < lines.length && last < first + 6; last += 1) {
        const text = joined(first, last);
        if (text.includes(wanted)) {
          let begin = first;
          while (begin < last && joined(begin + 1, last).includes(wanted)) begin += 1;
          return [begin + 1, last + 1];
        }
        if (text.length > wanted.length * 4 + 200) break;
      }
    }
    return null;
  };
  return tryFrom(near - 1 - NEAR_LINES, near + NEAR_LINES) ?? tryFrom(0, lines.length);
}

export function checkFinding(raw: unknown, texts: Readonly<Record<string, string>>): AiFinding | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const field = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const path = field(item.path);
  const quote = field(item.quote).slice(0, MAX_QUOTE);
  const reason = field(item.comment).slice(0, MAX_COMMENT);
  const replacement = field(item.replacement).slice(0, MAX_COMMENT);
  const line = typeof item.line === "number" && Number.isFinite(item.line) ? Math.trunc(item.line) : 1;
  const text = Object.hasOwn(texts, path) ? texts[path] : "";
  if (!text || !quote || !reason) return null;
  const found = findQuote(text.split(/\r?\n/u), quote, line);
  if (!found) return null;
  return {
    path,
    startLine: found[0],
    endLine: found[1],
    quote,
    reason,
    replacement: squash(replacement) === squash(quote) ? "" : replacement,
    category: CATEGORIES.find((category) => category === item.category) ?? null,
  };
}

export function findingAnnotation(
  finding: AiFinding,
  texts: Readonly<Record<string, string>>,
  model: string | null,
): NewPdfAnnotation {
  const said = finding.replacement
    ? { kind: "replace" as const, comment: finding.replacement, rationale: finding.reason }
    : { kind: "comment" as const, comment: finding.reason };
  return {
    ...said,
    ...(finding.category ? { category: finding.category } : {}),
    ...(model ? { model: model.slice(0, MAX_MODEL) } : {}),
    quote: { text: finding.quote, before: "", after: "" },
    page: 1,
    source: {
      path: finding.path,
      startLine: finding.startLine,
      endLine: finding.endLine,
      excerpt: sourceExcerpt(texts[finding.path] ?? "", finding.startLine, finding.endLine),
    },
    boxes: [],
    build: null,
    origin: "aiReview",
  };
}

function findingSaver(
  projectId: string,
  texts: Readonly<Record<string, string>>,
  ready: Promise<string | null>,
  signal: AbortSignal | undefined,
  tally: Tally,
  report: () => void,
) {
  let pending: AiFinding[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = Promise.resolve();
  const save = async (batch: readonly AiFinding[]) => {
    if (batch.length === 0) return;
    const model = await ready;
    if (signal?.aborted) return;
    const store = usePdfAnnotationsStore.getState();
    const inputs = batch.map((finding) => findingAnnotation(finding, texts, model));
    const saved = store.projectId === projectId ? await store.addMany(inputs, { activate: false }) : null;
    const count = saved?.length ?? 0;
    tally.added += count;
    tally.dropped += batch.length - count;
    report();
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    const batch = pending;
    pending = [];
    writes = writes.then(() => save(batch));
    return writes;
  };
  return {
    push: (finding: AiFinding) => {
      pending.push(finding);
      timer ??= setTimeout(flush, FLUSH_MS);
    },
    finish: flush,
  };
}

async function reviewPiece(piece: string, signal: AbortSignal, take: (raw: unknown) => void): Promise<void> {
  let offset = 0;
  let taken = 0;
  const read = (text: string) => {
    for (const raw of parseFindingLines(text).slice(0, MAX_FINDINGS - taken)) {
      taken += 1;
      take(raw);
    }
  };
  const reply = await streamText({
    system: AI_REVIEW_SYSTEM,
    user: piece,
    temperature: 0.2,
    effort: "low",
    timeoutMs: PIECE_TIMEOUT_MS,
    idleTimeoutMs: REVIEW_STALL_MS,
    signal,
    onToken: (full) => {
      const end = full.lastIndexOf("\n");
      if (end < offset) return;
      read(full.slice(offset, end));
      offset = end + 1;
    },
  });
  read(reply.slice(offset));
  if (taken === 0) read(reply.replaceAll(/\s*\n\s*/gu, " "));
}

async function loadAnnotations(projectId: string): Promise<void> {
  const store = usePdfAnnotationsStore.getState();
  if (store.projectId !== projectId || !store.loaded) await store.load(projectId);
}

export async function reviewWithAi(
  projectId: string,
  signal?: AbortSignal,
  onProgress?: (progress: AiReviewProgress) => void,
): Promise<AiReviewOutcome> {
  const stop = new AbortController();
  const relay = () => stop.abort();
  signal?.addEventListener("abort", relay, { once: true });
  if (signal?.aborted) relay();
  const [{ sourceTexts }, { resolveEffectiveMainDoc }, { documentSourcePaths }, { useIndexStore }] = await Promise.all([
    import("@/features/synctex-forward"),
    import("@/lib/tex-root"),
    import("@/lib/document-sources"),
    import("@/store/project-index"),
  ]);
  const mainDoc = resolveEffectiveMainDoc().mainDoc || null;
  const { index } = useIndexStore.getState();
  const texts = documentTexts(sourceTexts(), index && mainDoc ? documentSourcePaths(index, mainDoc) : []);
  const { pieces, files, total } = reviewPieces(texts, mainDoc);
  onProgress?.({ files, findings: 0 });
  const ready = Promise.all([stop.signal.aborted ? null : loadAnnotations(projectId), reviewModelName()]).then(([, model]) => model);
  const tally: Tally = { added: 0, dropped: 0 };
  const saver = findingSaver(projectId, texts, ready, signal, tally, () => onProgress?.({ files, findings: tally.added }));
  const failures: unknown[] = [];
  await mapPool(pieces, PARALLEL, async (piece) => {
    if (stop.signal.aborted) return;
    try {
      await reviewPiece(piece, stop.signal, (raw) => {
        const finding = checkFinding(raw, texts);
        if (finding) saver.push(finding);
        else tally.dropped += 1;
      });
    } catch (error) {
      failures.push(error);
      stop.abort();
    }
  });
  signal?.removeEventListener("abort", relay);
  await saver.finish();
  if (failures.length > 0 && !signal?.aborted) throw failures[0];
  return { added: tally.added, dropped: tally.dropped, files, total };
}

export async function reviewModelName(): Promise<string | null> {
  try {
    const cfg = await getConfig();
    const agent = cliAgentRoute(cfg);
    if (agent) return agent.agent;
    const { providerId, modelId } = pickActiveProvider(cfg);
    const groups = configuredModelGroups(
      {
        keys: effectiveProviderKeys(cfg),
        customProviders: cfg.ai_custom_providers ?? [],
        providerModels: cfg.ai_provider_models ?? {},
      },
      { keep: { providerId, modelId } },
    );
    return groups.find((group) => group.id === providerId)?.models.find((model) => model.id === modelId)?.name ?? (modelId || null);
  } catch {
    return null;
  }
}

export function reviewFailure(error: unknown): string {
  const kind = agentErrorKind(error);
  if (kind === "timeout") return i18n.t(($) => $.annotations.panel.aiTimedOut);
  const reason = describeError(error).replace(/^\[[a-z_]+\]\s*/u, "").trim();
  const hint = friendlyHint(reason, undefined, "settings", kind);
  const said = /[.!?]$/u.test(reason) ? reason : `${reason}.`;
  return i18n.t(($) => $.annotations.panel.aiStopped, {
    reason: hint ?? `${said} ${i18n.t(($) => $.annotations.panel.aiRetry)}`,
  });
}
