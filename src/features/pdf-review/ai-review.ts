import { friendlyHint } from "@/components/ai/chat-errors";
import { sourceExcerpt } from "@/features/pdf-annotations/model";
import { i18n } from "@/i18n";
import { agentErrorKind, completeText } from "@/lib/agent-backend";
import { configuredModelGroups } from "@/lib/ai-model-groups";
import { effectiveProviderKeys, pickActiveProvider } from "@/lib/ai-providers";
import { cliAgentRoute } from "@/lib/ai-route";
import { describeError } from "@/lib/app-error";
import { getConfig, type NewPdfAnnotation } from "@/lib/tauri";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";

const MAX_SOURCE_CHARS = 60_000;
const MAX_FINDINGS = 40;
const MAX_QUOTE = 400;
const MAX_COMMENT = 1_200;
const NEAR_LINES = 4;
const REVIEW_TIMEOUT_MS = 15 * 60_000;
const REVIEW_STALL_MS = 2 * 60_000;

export const AI_REVIEW_SYSTEM = `You review an academic manuscript written in LaTeX, Typst or Markdown. Flag concrete problems a careful co-author would raise: statements that are unclear or wrong, grammar and wording, inconsistent notation or terms, claims without support, and missing references. Skip praise and matters of taste.
Return ONLY a JSON array, with no markdown fences and no other text. Each item has exactly these fields:
"path": the file name exactly as given,
"line": the number of the line where the passage starts,
"quote": the passage copied exactly from the source, at most 160 characters,
"comment": what is wrong and why, at most 300 characters,
"replacement": better text for the passage, or "" when you have none.
Return at most ${MAX_FINDINGS} items, the most important first.`;

export interface AiFinding {
  path: string;
  startLine: number;
  endLine: number;
  quote: string;
  comment: string;
}

function mainFirst(mainDoc: string | null) {
  return (a: string, b: string): number => {
    if (a === mainDoc) return -1;
    if (b === mainDoc) return 1;
    return a.localeCompare(b);
  };
}

export function numberedSources(texts: Readonly<Record<string, string>>, mainDoc: string | null): string {
  const paths = Object.keys(texts).sort(mainFirst(mainDoc));
  const parts: string[] = [];
  let used = 0;
  for (const path of paths) {
    const lines = texts[path].split(/\r?\n/u);
    const header = `=== ${path} ===`;
    if (used + header.length > MAX_SOURCE_CHARS) break;
    parts.push(header);
    used += header.length + 1;
    for (let index = 0; index < lines.length; index += 1) {
      const line = `${index + 1}: ${lines[index]}`;
      if (used + line.length > MAX_SOURCE_CHARS) break;
      parts.push(line);
      used += line.length + 1;
    }
  }
  return parts.join("\n");
}

export function parseFindings(text: string): unknown[] {
  const cleaned = text.replaceAll(/```(?:json)?/giu, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed.slice(0, MAX_FINDINGS) : [];
  } catch {
    return [];
  }
}

function squash(text: string): string {
  return text.replaceAll(/\s+/gu, " ").trim();
}

function findQuote(lines: readonly string[], quote: string, near: number): [number, number] | null {
  const wanted = squash(quote);
  if (!wanted) return null;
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
  const path = typeof item.path === "string" ? item.path.trim() : "";
  const quote = typeof item.quote === "string" ? item.quote.trim().slice(0, MAX_QUOTE) : "";
  const reason = typeof item.comment === "string" ? item.comment.trim() : "";
  const replacement = typeof item.replacement === "string" ? item.replacement.trim() : "";
  const line = typeof item.line === "number" && Number.isFinite(item.line) ? Math.trunc(item.line) : 1;
  const text = texts[path];
  if (!text || !quote || !reason) return null;
  const found = findQuote(text.split(/\r?\n/u), quote, line);
  if (!found) return null;
  const comment = (replacement && replacement !== quote ? `${reason}\n\n${replacement}` : reason).slice(0, MAX_COMMENT);
  return { path, startLine: found[0], endLine: found[1], quote, comment };
}

export function findingAnnotation(finding: AiFinding, texts: Readonly<Record<string, string>>): NewPdfAnnotation {
  return {
    kind: "comment",
    comment: finding.comment,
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

export interface AiReviewOutcome {
  added: number;
  dropped: number;
}

export async function reviewWithAi(projectId: string, signal?: AbortSignal): Promise<AiReviewOutcome> {
  const [{ sourceTexts }, { resolveEffectiveMainDoc }] = await Promise.all([
    import("@/features/synctex-forward"),
    import("@/lib/tex-root"),
  ]);
  const texts = sourceTexts();
  const mainDoc = resolveEffectiveMainDoc().mainDoc || null;
  const reply = await completeText({
    system: AI_REVIEW_SYSTEM,
    user: numberedSources(texts, mainDoc),
    temperature: 0.2,
    timeoutMs: REVIEW_TIMEOUT_MS,
    idleTimeoutMs: REVIEW_STALL_MS,
    signal,
  });
  const raw = parseFindings(reply);
  const store = usePdfAnnotationsStore.getState();
  if (store.projectId !== projectId || !store.loaded) await store.load(projectId);
  let added = 0;
  let dropped = 0;
  await raw.reduce<Promise<void>>(
    (chain, item) =>
      chain.then(async () => {
        if (signal?.aborted) return;
        const finding = checkFinding(item, texts);
        const saved = finding ? await usePdfAnnotationsStore.getState().add(findingAnnotation(finding, texts)) : null;
        if (saved) added += 1;
        else dropped += 1;
      }),
    Promise.resolve(),
  );
  return { added, dropped };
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
