import { i18n } from "@/i18n";

export interface ProjectResearchArtifactTarget {
  scope: "project";
  projectId?: string;
  path: string;
  line?: number;
  page?: number;
  revision?: string;
}

export interface LinkedResearchArtifactTarget {
  scope: "linked";
  rootId: string;
  relativePath: string;
}

export type ResearchArtifactTarget =
  | ProjectResearchArtifactTarget
  | LinkedResearchArtifactTarget;

export interface ResearchArtifactPreview {
  relativePath: string;
  content: string;
  truncated: boolean;
  isBinary: boolean;
}

export interface ResearchArtifactPorts {
  openProject: (
    projectId: string,
    target: ProjectResearchArtifactTarget,
  ) => void | Promise<void>;
  inspectLinked: (
    projectId: string,
    target: LinkedResearchArtifactTarget,
  ) => ResearchArtifactPreview | Promise<ResearchArtifactPreview>;
}

export interface ResearchSourceTarget {
  sourceId?: string;
  url?: string;
  doi?: string;
  page?: number;
  quote?: string;
}

export interface ResearchChatActions {
  openArtifact?: (
    target: ResearchArtifactTarget,
  ) => Promise<ResearchArtifactPreview | undefined>;
  openSource?: (target: ResearchSourceTarget) => void;
  openSession?: (target: { threadId: string; runtime?: string | null; projectId?: string }) => void;
  reviewChanges?: (target: { turnId: string; paths: string[] }) => void;
  respondToApproval?: (target: { requestId: string; decision: string }) => void;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type Scalar = string | number | boolean | null;

const INPUT_FIELDS = [
  "path", "file", "command", "cmd", "query", "pattern", "glob", "url", "from", "to", "id", "ids", "agent",
  "task_name", "label", "tool", "sources", "pages", "page", "line", "offset", "limit", "rootId", "root_id", "title",
  "doi", "arxiv", "tag", "project", "name", "brief", "summary", "is_dir", "find", "replace",
] as const;
const INPUT_ARG_FIELDS = ["app", "app_name", "bundle_id", "name", "url", "key", "keys"] as const;
const INPUT_COUNTS = ["edits", "todos"] as const;
const INPUT_STRING_MAX = 2_000;
const INPUT_JSON_MAX = 4_000;
const META_FIELDS = [
  "path", "offset", "lines_returned", "total_lines", "truncated", "url", "title", "rootId", "relativePath",
  "exit_code", "exitCode", "timed_out", "timedOut", "cancelled", "status", "error", "isError", "success", "declined",
  "count", "id", "page", "numPages",
] as const;
const META_STRING_MAX = 500;
const META_JSON_MAX = 2_048;
const LIST_MAX = 20;

function keptScalar(value: unknown, max: number): Scalar | undefined {
  if (typeof value === "string") return value.trim() ? value.slice(0, max) : undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "boolean" || value === null) return value;
  return undefined;
}

function keptValue(value: unknown, max: number): Scalar | Scalar[] | undefined {
  if (!Array.isArray(value)) return keptScalar(value, max);
  const items = value
    .slice(0, LIST_MAX)
    .map((item) => keptScalar(item, max))
    .filter((item): item is Scalar => item !== undefined);
  return items.length > 0 ? items : undefined;
}

function pick(
  source: Record<string, unknown>,
  fields: readonly string[],
  max: number,
  into: Record<string, unknown>,
) {
  for (const field of fields) {
    const value = keptValue(source[field], max);
    if (value !== undefined) into[field] = value;
  }
}

type StringSlot = { readonly owner: Record<string | number, unknown>; readonly key: string | number };

function stringSlots(value: unknown, slots: StringSlot[] = []): StringSlot[] {
  if (value === null || typeof value !== "object") return slots;
  const owner = value as Record<string | number, unknown>;
  for (const [key, item] of Object.entries(owner)) {
    if (typeof item === "string") slots.push({ owner, key: Array.isArray(value) ? Number(key) : key });
    else stringSlots(item, slots);
  }
  return slots;
}

function slotLength(slot: StringSlot): number {
  return (slot.owner[slot.key] as string).length;
}

function boundedJson(value: Record<string, unknown>, max: number): string | undefined {
  if (Object.keys(value).length === 0) return undefined;
  const slots = stringSlots(value);
  let json = JSON.stringify(value);
  while (json.length > max) {
    const longest = slots.reduce<StringSlot | null>(
      (best, slot) => (best && slotLength(best) >= slotLength(slot) ? best : slot),
      null,
    );
    if (!longest || slotLength(longest) === 0) return undefined;
    const text = longest.owner[longest.key] as string;
    longest.owner[longest.key] = text.slice(0, Math.floor(text.length / 2));
    json = JSON.stringify(value);
  }
  return json;
}

export function keptToolArgs(value: unknown): Record<string, unknown> | undefined {
  const nested = record(value);
  if (!nested) return undefined;
  const args: Record<string, unknown> = {};
  pick(nested, INPUT_ARG_FIELDS, INPUT_STRING_MAX, args);
  return Object.keys(args).length > 0 ? args : undefined;
}

export function toolCallInput(args: unknown, identity?: { server: string; tool: string }): string | undefined {
  const fields = record(args);
  const kept: Record<string, unknown> = {};
  if (fields) {
    pick(fields, INPUT_FIELDS, INPUT_STRING_MAX, kept);
    const nested = keptToolArgs(fields.args);
    if (nested) kept.args = nested;
    for (const field of INPUT_COUNTS) {
      if (Array.isArray(fields[field])) kept[field] = fields[field].length;
    }
  }
  if (identity) kept.mcp = { server: identity.server.slice(0, INPUT_STRING_MAX), tool: identity.tool.slice(0, INPUT_STRING_MAX) };
  return boundedJson(kept, INPUT_JSON_MAX);
}

export function toolResultMeta(output: unknown): string | undefined {
  const fields = record(output);
  if (!fields) return undefined;
  const kept: Record<string, unknown> = {};
  for (const field of META_FIELDS) {
    const value = keptScalar(fields[field], META_STRING_MAX);
    if (value !== undefined) kept[field] = value;
  }
  return boundedJson(kept, META_JSON_MAX);
}

function nonZeroExit(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value !== 0;
}

export function settledToolStatus(output: unknown): "done" | "error" {
  const fields = record(output);
  if (!fields) return "done";
  const error = fields.error;
  if ((typeof error === "string" && error.trim() !== "") || record(error) || error === true) return "error";
  if (
    fields.isError === true ||
    fields.success === false ||
    nonZeroExit(fields.exit_code) ||
    nonZeroExit(fields.exitCode) ||
    fields.timed_out === true ||
    fields.timedOut === true
  ) {
    return "error";
  }
  return "done";
}

export function safeWebUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function resolveSourceUrl(target: ResearchSourceTarget): string | undefined {
  const doi = target.doi?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return safeWebUrl(target.url) ?? safeWebUrl(target.sourceId) ??
    (doi && /^10\.\d{4,9}\/\S+$/i.test(doi) ? `https://doi.org/${encodeURI(doi)}` : undefined) ??
    (target.sourceId && /^W\d+$/.test(target.sourceId) ? `https://openalex.org/${target.sourceId}` : undefined);
}

export interface TranscriptTextEvent {
  event: { kind: string; text?: string };
}

const STREAMED_TEXT_KINDS: ReadonlySet<string> = new Set(["text", "reasoning"]);

export function coalesceTranscriptEvents<T extends TranscriptTextEvent>(
  events: readonly T[],
  streamedKinds: ReadonlySet<string> = STREAMED_TEXT_KINDS,
): T[] {
  const merged: T[] = [];
  for (const entry of events) {
    const previous = merged.at(-1);
    const kind = entry.event.kind;
    if (
      previous &&
      streamedKinds.has(kind) &&
      previous.event.kind === kind &&
      typeof entry.event.text === "string"
    ) {
      merged[merged.length - 1] = {
        ...previous,
        event: { ...previous.event, text: `${previous.event.text ?? ""}${entry.event.text}` },
      };
      continue;
    }
    merged.push(entry);
  }
  return merged;
}

export function skillsBudgetNotice(): string {
  return i18n.t(($) => $.core.toolActivity.skillsBudgetNotice);
}

const AGENT_NOTICES: { prefix: string; text: () => string }[] = [
  { prefix: "warning: exceeded skills context budget", text: skillsBudgetNotice },
];

export interface AgentNoticeSplit {
  notices: string[];
  text: string;
}

export function splitAgentNotices(value: string): AgentNoticeSplit {
  const notices: string[] = [];
  let rest = value;
  for (;;) {
    const body = rest.replace(/^\s+/, "");
    const matched = AGENT_NOTICES.find((notice) =>
      body.toLowerCase().startsWith(notice.prefix),
    );
    if (!matched) break;
    const lineEnd = body.indexOf("\n");
    rest = lineEnd === -1 ? "" : body.slice(lineEnd + 1);
    const text = matched.text();
    if (!notices.includes(text)) notices.push(text);
  }
  return notices.length === 0 ? { notices, text: value } : { notices, text: rest.replace(/^\s+/, "") };
}

export function createResearchArtifactAction(
  projectId: string | null,
  ports: ResearchArtifactPorts,
): NonNullable<ResearchChatActions["openArtifact"]> {
  return async (target) => {
    if (!projectId) return;
    if (target.scope === "linked") return await ports.inspectLinked(projectId, target);
    if (target.projectId && target.projectId !== projectId) return;
    await ports.openProject(projectId, target);
  };
}
