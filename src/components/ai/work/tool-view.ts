import { i18n } from "@/i18n";
import { safeWebUrl, type ResearchArtifactTarget } from "@/lib/chat-activity";
import { trimCharacter } from "@/lib/trim-character";
import type { ToolDiff, ToolEntry } from "@/store/chats";
import type { ToolRowStatus } from "./tool-kind";

interface LiteratureResultView {
  readonly id?: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly year?: number;
  readonly doi?: string;
  readonly url?: string;
  readonly source?: string;
  readonly abstract?: string;
}

export type ToolFields = Readonly<Record<string, unknown>>;

export interface ToolView {
  readonly name: string;
  readonly rawName: string;
  readonly acpKind?: string;
  readonly title?: string;
  readonly status: ToolRowStatus;
  readonly input: ToolFields | null;
  readonly meta: ToolFields | null;
  readonly data: ToolFields | null;
  readonly output: string;
  readonly results: readonly LiteratureResultView[];
  readonly failures: readonly string[];
  readonly diagnostics: readonly string[];
  readonly path?: string;
  readonly artifactTarget?: ResearchArtifactTarget;
  readonly line?: number;
  readonly page?: number;
  readonly doi?: string;
  readonly url?: string;
  readonly verified?: boolean;
  readonly reason?: string;
  readonly threadId?: string;
  readonly command?: string;
  readonly exitCode?: number | null;
  readonly timedOut: boolean;
  readonly skipped?: string;
}

const LINKED_READS = new Set(["read_linked_file", "read_research_root_file"]);
const PROJECT_SCOPED = new Set([
  "read_file", "project_library_search", "search_project", "list_files", "project_map", "compile", "get_log",
  "read_pdf_text", "get_pdf_text", "verify_pdf_pages", "preview_figure", "insert_figure", "generate_artifact",
  "create_artifact", "read_related_project_file", "load_image", "write_file", "replace_in_file", "create_file",
]);
const SUBJECT_STATUS = new Set([
  "research_task_status", "research_task_create", "wait_agent", "close_agent", "interrupt_agent", "list_agents",
  "import_overleaf_projects", "run_status", "wait_runs", "start_run", "cancel_run",
]);
const LITERATURE = new Set(["literature_search", "alphaxiv_search", "crossref_search"]);
const DECLINED_OUTCOMES = new Set(["declined", "declinedAlways"]);
const STOPPED_STATUSES = new Set(["cancelled", "canceled", "interrupted", "stopped"]);
const LITERATURE_SOURCE_NAMES: Readonly<Record<string, string>> = {
  openalex: "OpenAlex",
  "semantic-scholar": "Semantic Scholar",
  crossref: "Crossref",
  pubmed: "PubMed",
  arxiv: "arXiv",
  "google-scholar": "Google Scholar",
  alphaxiv: "alphaXiv",
};

export function fieldsOf(value: unknown): ToolFields | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as ToolFields) : null;
}

export function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function numberOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function parseJson(value: string | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export function normalizedToolName(name: string): string {
  return trimCharacter(name.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, "_"), "_");
}

export function stripAnsi(value: string): string {
  const escapeChar = String.fromCodePoint(27);
  return value.replace(new RegExp(String.raw`${escapeChar}\[[0-?]*[ -/]*[@-~]`, "g"), "");
}

function errorField(value: unknown): boolean {
  return (typeof value === "string" && value.trim() !== "") || fieldsOf(value) !== null || value === true;
}

function nonZero(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && value !== 0;
}

function toolError(fields: ToolFields): boolean {
  return errorField(fields.error) || fields.isError === true || fields.success === false;
}

function skippedReason(fields: ToolFields | null): string | undefined {
  if (typeof fields?.skipped === "string") return fields.skipped.trim();
  return fields?.skipped === true ? "" : undefined;
}

function failed(fields: ToolFields): boolean {
  return (
    toolError(fields) ||
    (fields.ok === false && skippedReason(fields) === undefined) ||
    nonZero(fields.exit_code) ||
    nonZero(fields.exitCode) ||
    fields.timed_out === true ||
    fields.timedOut === true
  );
}

function explicitStatus(fields: ToolFields | null, subjectStatus: boolean): ToolRowStatus | null {
  if (!fields) return null;
  if (fields.declined === true) return "declined";
  if (subjectStatus) return toolError(fields) ? "failed" : null;
  const raw = textOf(fields.status)?.toLowerCase();
  if (raw === "declined" || raw === "rejected") return "declined";
  if (failed(fields) || raw === "failed" || raw === "error") return "failed";
  if (fields.cancelled === true || fields.canceled === true || fields.interrupted === true) return "stopped";
  return raw && STOPPED_STATUSES.has(raw) ? "stopped" : null;
}

function literatureFailed(name: string, data: ToolFields | null): boolean {
  return (
    LITERATURE.has(name) &&
    Array.isArray(data?.records) &&
    data.records.length === 0 &&
    Array.isArray(data?.failures) &&
    data.failures.length > 0
  );
}

function toolViewStatus(
  entry: ToolEntry,
  view: { readonly name: string; readonly meta: ToolFields | null; readonly data: ToolFields | null },
  live: boolean,
): ToolRowStatus {
  if (entry.approval === "rejected" || DECLINED_OUTCOMES.has(entry.approvalOutcome ?? "")) return "declined";
  if (entry.interrupted === true) return "stopped";
  if (entry.status === "running") return live ? "running" : "stopped";
  const subjectStatus = SUBJECT_STATUS.has(view.name);
  const explicit = explicitStatus(view.meta, subjectStatus) ?? explicitStatus(view.data, subjectStatus);
  if (explicit) return explicit;
  if (entry.status === "error" || literatureFailed(view.name, view.data)) return "failed";
  return "done";
}

function readableOutput(raw: string | undefined, value: unknown): string {
  if (!raw) return "";
  if (typeof value === "string") return stripAnsi(value);
  const data = fieldsOf(value);
  if (typeof data?.output === "string") return stripAnsi(data.output);
  const content = textOf(data?.content);
  if (content !== undefined) return stripAnsi(content);
  const log = textOf(data?.log) ?? textOf(data?.log_tail);
  if (log !== undefined) return stripAnsi(log);
  const error = textOf(data?.error);
  if (error !== undefined) return error;
  return stripAnsi(JSON.stringify(value, null, 2) ?? raw);
}

function abstractFromIndex(value: unknown): string | undefined {
  const index = fieldsOf(value);
  if (!index) return undefined;
  const words: Array<{ word: string; position: number }> = [];
  for (const [word, positions] of Object.entries(index)) {
    if (!Array.isArray(positions)) continue;
    for (const position of positions) {
      if (typeof position === "number") words.push({ word, position });
    }
  }
  words.sort((left, right) => left.position - right.position);
  return words.map((entry) => entry.word).join(" ") || undefined;
}

function literatureResult(value: unknown): LiteratureResultView | null {
  const data = fieldsOf(value);
  const title = textOf(data?.title) ?? textOf(data?.display_name);
  if (!title) return null;
  const authorships = Array.isArray(data?.authorships) ? data.authorships : [];
  const authors = authorships
    .map((authorship) => textOf(fieldsOf(fieldsOf(authorship)?.author)?.display_name))
    .filter((author): author is string => Boolean(author));
  const directAuthors = Array.isArray(data?.authors)
    ? data.authors.map((author) => textOf(fieldsOf(author)?.display_name) ?? textOf(author))
    : [];
  const location = fieldsOf(data?.primary_location);
  const source = fieldsOf(location?.source);
  const id = textOf(data?.id);
  return {
    id,
    title,
    authors: [...authors, ...directAuthors.filter((author): author is string => Boolean(author))],
    year: numberOf(data?.publication_year) ?? numberOf(data?.year),
    doi: textOf(data?.doi)?.replace(/^https?:\/\/doi\.org\//i, ""),
    url: safeWebUrl(textOf(location?.landing_page_url)) ?? safeWebUrl(textOf(data?.url)) ?? safeWebUrl(id),
    source: textOf(source?.display_name) ?? textOf(data?.venue) ?? textOf(data?.source),
    abstract: textOf(data?.abstract) ?? abstractFromIndex(data?.abstract_inverted_index),
  };
}

function literatureHits(data: ToolFields | null): unknown[] {
  if (Array.isArray(data?.records)) return data.records;
  if (Array.isArray(data?.results)) return data.results;
  return Array.isArray(data?.works) ? data.works : [];
}

function sourceFailures(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const failure = fieldsOf(item);
      const id = textOf(failure?.source);
      const message = textOf(failure?.message);
      if (!id) return message;
      const label = LITERATURE_SOURCE_NAMES[id] ?? id;
      if (!message) return i18n.t(($) => $.researchTools.literature.sourceFailed, { label });
      return message.toLowerCase().startsWith(label.toLowerCase())
        ? message
        : i18n.t(($) => $.researchTools.literature.sourceMessage, { label, message });
    })
    .filter((message): message is string => Boolean(message));
}

function diagnosticMessages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string") return item;
      const data = fieldsOf(item);
      return textOf(data?.message) ?? textOf(data?.text) ?? textOf(data?.error);
    })
    .filter((message): message is string => Boolean(message));
}

function artifactTarget(
  name: string,
  fields: ToolFields,
  path: string | undefined,
  line: number | undefined,
  page: number | undefined,
): ResearchArtifactTarget | undefined {
  if (LINKED_READS.has(name)) {
    const rootId = textOf(fields.rootId) ?? textOf(fields.root_id);
    const relativePath = textOf(fields.relativePath) ?? textOf(fields.relative_path) ?? path;
    return rootId && relativePath ? { scope: "linked", rootId, relativePath } : undefined;
  }
  return PROJECT_SCOPED.has(name) && path ? { scope: "project", path, line, page } : undefined;
}

function exitCodeOf(fields: ToolFields): number | null | undefined {
  if (fields.exit_code === null || fields.exitCode === null) return null;
  return numberOf(fields.exit_code) ?? numberOf(fields.exitCode);
}

function buildToolView(entry: ToolEntry, live: boolean): ToolView {
  const parsed = parseJson(entry.output);
  const data = fieldsOf(parsed);
  const input = fieldsOf(parseJson(entry.input));
  const meta = fieldsOf(parseJson(entry.meta));
  const acpKind = entry.kind;
  const name = acpKind ? "" : normalizedToolName(entry.name);
  const merged: ToolFields = { ...input, ...data, ...meta };
  const failures = LITERATURE.has(name) ? sourceFailures(data?.failures) : [];
  const path =
    textOf(merged.path) ?? textOf(merged.file) ?? textOf(merged.relativePath) ?? textOf(merged.relative_path);
  const line = numberOf(data?.line) ?? numberOf(meta?.line) ?? numberOf(data?.offset) ?? numberOf(meta?.offset);
  const page = numberOf(data?.page) ?? numberOf(meta?.page);
  const results = literatureHits(data)
    .map(literatureResult)
    .filter((result): result is LiteratureResultView => result !== null);
  return {
    name,
    rawName: entry.name.trim(),
    acpKind,
    title: acpKind ? textOf(entry.name) : undefined,
    status: toolViewStatus(entry, { name, meta, data }, live),
    input,
    meta,
    data,
    output: readableOutput(entry.output, parsed),
    results,
    failures,
    diagnostics: [...diagnosticMessages(data?.errors), ...diagnosticMessages(data?.diagnostics), ...failures],
    path,
    artifactTarget: artifactTarget(name, merged, path, line, page),
    line,
    page,
    doi: textOf(data?.doi)?.replace(/^https?:\/\/doi\.org\//i, ""),
    url: safeWebUrl(textOf(meta?.url) ?? textOf(data?.url) ?? textOf(data?.source_url)),
    verified: typeof data?.verified === "boolean" ? data.verified : undefined,
    reason: textOf(data?.reason),
    threadId: textOf(data?.threadId) ?? textOf(data?.thread_id) ?? textOf(data?.sessionId),
    command: textOf(input?.command) ?? textOf(input?.cmd) ?? textOf(data?.command),
    exitCode: exitCodeOf({ ...data, ...meta }),
    timedOut: data?.timed_out === true || data?.timedOut === true || meta?.timed_out === true || meta?.timedOut === true,
    skipped: skippedReason(data) ?? skippedReason(meta),
  };
}

const views = new WeakMap<ToolEntry, { readonly locale: string; live?: ToolView; settled?: ToolView }>();

export function toolView(entry: ToolEntry, live: boolean): ToolView {
  const locale = i18n.language;
  let cached = views.get(entry);
  if (!cached || cached.locale !== locale) {
    cached = { locale };
    views.set(entry, cached);
  }
  const slot = live ? "live" : "settled";
  const view = cached[slot] ?? buildToolView(entry, live);
  cached[slot] = view;
  return view;
}

export function editDiffs(entry: ToolEntry, view: ToolView): readonly ToolDiff[] {
  if (entry.diffs?.length) return entry.diffs;
  if (view.status !== "done" || view.name !== "replace_in_file") return [];
  const path = textOf(view.input?.path);
  const find = view.input?.find;
  const replace = view.input?.replace;
  if (!path || typeof find !== "string" || typeof replace !== "string") return [];
  return [{ path, oldText: find, newText: replace }];
}

export function writtenText(view: ToolView): string | undefined {
  if (view.status !== "done" || view.name !== "write_file") return undefined;
  const content = view.input?.content;
  return typeof content === "string" ? content : undefined;
}
