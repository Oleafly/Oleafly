import type { TFunction } from "i18next";
import { i18n } from "@/i18n";
import { formatList } from "@/lib/intl";
import type { ToolEntry } from "@/store/chats";
import { commandDisplayText } from "./command-label";
import {
  hasBareLabels,
  toolIdentity,
  type ToolIdentity,
  type ToolRowKind,
  type ToolRowStatus,
  type ToolSource,
} from "./tool-kind";
import { editDiffs, numberOf, textOf, toolView, type ToolView, writtenText } from "./tool-view";
import { worklogCatalogStamp } from "./worklog-catalog";

export type WorklogT = TFunction<"worklog">;

export interface ToolRowModel {
  readonly kind: ToolRowKind;
  readonly status: ToolRowStatus;
  readonly label: string;
  readonly runningLabel: string;
  readonly summary?: string;
  readonly subjects: readonly string[];
  readonly source?: ToolSource;
  readonly standalone: boolean;
  readonly hiddenInChat: boolean;
  readonly expandable: boolean;
}

const OUTCOME_KINDS: ReadonlySet<ToolRowKind> = new Set(["literature", "citation", "compile", "figure", "subagent", "todo"]);
const LOUD_STATUSES: ReadonlySet<ToolRowStatus> = new Set(["failed", "declined", "stopped"]);
const NOTICE_KINDS: ReadonlySet<string> = new Set(["compaction", "approval"]);

function labelParams(identity: ToolIdentity, t: WorklogT): Record<string, string> | null {
  if (!identity.params) return null;
  if (identity.more <= 0 || !identity.params.path) return { ...identity.params };
  return { ...identity.params, path: t(($) => $.worklog.subject.more, { path: identity.params.path, count: identity.more }) };
}

export function statusLabel(identity: ToolIdentity, status: ToolRowStatus, t: WorklogT): string {
  const set = identity.labels;
  if (!set) return identity.title ?? t(($) => $.worklog.bare.generic[status]);
  const params = labelParams(identity, t);
  if (params) return t(($) => $.worklog.tool[set][status], params);
  if (identity.title) return identity.title;
  if (hasBareLabels(set)) return t(($) => $.worklog.bare[set][status]);
  return t(($) => $.worklog.tool[set][status], {});
}

function commandSummary(view: ToolView, status: ToolRowStatus, t: WorklogT): string | undefined {
  if (status === "declined") return t(($) => $.worklog.summary.declined);
  if (status === "stopped") return t(($) => $.worklog.summary.stopped);
  if (status !== "failed") return undefined;
  if (view.timedOut) return t(($) => $.worklog.summary.timedOut);
  return typeof view.exitCode === "number" && view.exitCode !== 0
    ? t(($) => $.worklog.summary.exitCode, { code: view.exitCode })
    : undefined;
}

function partialRead(view: ToolView, t: WorklogT): string | undefined {
  const start = numberOf(view.meta?.offset) ?? numberOf(view.input?.offset);
  const count = numberOf(view.meta?.lines_returned);
  const total = numberOf(view.meta?.total_lines);
  if (start === undefined || count === undefined || count <= 0) return undefined;
  const first = Math.max(1, start);
  const last = first + count - 1;
  if (first === 1 && total !== undefined && last >= total) return undefined;
  return t(($) => $.worklog.body.lines, { start: first, end: last });
}

function outcomeSummary(identity: ToolIdentity, view: ToolView, status: ToolRowStatus): string | undefined {
  if (identity.kind === "literature" && status === "done") {
    return i18n.t(($) => $.core.toolActivity.summary.papers, { count: view.results.length });
  }
  if (identity.kind === "literature" && status === "failed" && view.failures.length > 0) {
    return i18n.t(($) => $.core.toolActivity.summary.sourcesFailed, { count: view.failures.length });
  }
  if (identity.kind === "citation" && view.verified === true) return i18n.t(($) => $.core.toolActivity.summary.citationVerified);
  if (identity.kind === "citation" && view.verified === false) {
    return view.reason ?? i18n.t(($) => $.core.toolActivity.summary.citationUnverified);
  }
  if (identity.kind === "compile" && view.skipped !== undefined) {
    return view.skipped || i18n.t(($) => $.core.toolActivity.summary.compileSkipped);
  }
  if (identity.kind === "compile" && (status === "done" || status === "failed")) {
    if (view.diagnostics.length > 0) {
      return i18n.t(($) => $.core.toolActivity.summary.diagnostics, { count: view.diagnostics.length });
    }
    return status === "done"
      ? i18n.t(($) => $.core.toolActivity.summary.compileSucceeded)
      : i18n.t(($) => $.core.toolActivity.summary.compileFailed);
  }
  return undefined;
}

function rowSummary(identity: ToolIdentity, view: ToolView, status: ToolRowStatus, t: WorklogT): string | undefined {
  if (identity.kind === "command") return commandSummary(view, status, t);
  const outcome = outcomeSummary(identity, view, status);
  if (outcome) return outcome;
  if (identity.kind === "mcp") return identity.source?.name;
  if (identity.kind === "apps" && identity.params && Object.keys(identity.params).length === 0) return identity.subjects[0];
  if (identity.kind === "read" && status === "done") return partialRead(view, t);
  if (identity.kind === "fetch" && status === "done") return textOf(view.meta?.title) ?? textOf(view.data?.title);
  if (identity.tool === "create_file" && view.input?.is_dir === true) return t(($) => $.worklog.summary.folder);
  if (identity.tool === "show_location" && view.line !== undefined) return t(($) => $.worklog.summary.line, { line: view.line });
  return undefined;
}

function settledCommand(view: ToolView, identity: ToolIdentity, status: ToolRowStatus, t: WorklogT): string {
  const text = view.command ? commandDisplayText(view.command) : "";
  return text || statusLabel(identity, status, t);
}

function expandable(entry: ToolEntry, view: ToolView, identity: ToolIdentity, label: string): boolean {
  if (identity.kind === "command") return Boolean(view.command || view.output);
  if (identity.kind === "edit" && view.status === "done") {
    return (
      editDiffs(entry, view).length > 0 ||
      writtenText(view) !== undefined ||
      Boolean(identity.title && identity.title !== label)
    );
  }
  return Boolean(
    view.output ||
      view.results.length > 0 ||
      view.diagnostics.length > 0 ||
      entry.image ||
      entry.imageRef ||
      entry.diffs?.length ||
      (identity.title && identity.title !== label),
  );
}

function skippedLabel(identity: ToolIdentity, t: WorklogT): string {
  const params = labelParams(identity, t);
  return params ? t(($) => $.worklog.tool.compile.skipped, params) : t(($) => $.worklog.bare.compile.skipped);
}

function rowLabel(view: ToolView, identity: ToolIdentity, status: ToolRowStatus, t: WorklogT): string {
  if (identity.kind === "command") return settledCommand(view, identity, status, t);
  if (identity.kind === "compile" && status === "done" && view.skipped !== undefined) return skippedLabel(identity, t);
  return statusLabel(identity, status, t);
}

function sameText(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

function buildModel(entry: ToolEntry, live: boolean, t: WorklogT): ToolRowModel {
  const view = toolView(entry, live);
  const identity = toolIdentity(view);
  const status = view.status;
  const label = rowLabel(view, identity, status, t);
  const summary = rowSummary(identity, view, status, t);
  return {
    kind: identity.kind,
    status,
    label,
    runningLabel: statusLabel(identity, "running", t),
    summary: summary && sameText(summary, label) ? undefined : summary,
    subjects: identity.subjects,
    source: identity.source,
    standalone:
      LOUD_STATUSES.has(status) || OUTCOME_KINDS.has(identity.kind) || NOTICE_KINDS.has(entry.kind ?? ""),
    hiddenInChat: identity.hidden,
    expandable: expandable(entry, view, identity, label),
  };
}

const models = new WeakMap<ToolEntry, { readonly catalog: string; live?: ToolRowModel; settled?: ToolRowModel }>();

export function toolRowModel(entry: ToolEntry, context: { live: boolean; t: WorklogT }): ToolRowModel {
  const catalog = worklogCatalogStamp();
  let cached = models.get(entry);
  if (!cached || cached.catalog !== catalog) {
    cached = { catalog };
    models.set(entry, cached);
  }
  const slot = context.live ? "live" : "settled";
  const model = cached[slot] ?? buildModel(entry, context.live, context.t);
  cached[slot] = model;
  return model;
}

export function liveRowLabel(entry: ToolEntry, model: ToolRowModel, t: WorklogT): string {
  if (model.status === "running") return model.runningLabel;
  if (model.kind !== "command") return model.label;
  return statusLabel(toolIdentity(toolView(entry, true)), model.status, t);
}

type Bucket = "ran" | "changed" | "read" | "searched" | "listed" | "web" | "opened" | "tools";

const BUCKET_OF: Partial<Record<ToolRowKind, Bucket>> = {
  command: "ran",
  edit: "changed",
  read: "read",
  search: "searched",
  list: "listed",
  web: "web",
  fetch: "opened",
  agent: "tools",
  app: "tools",
  mcp: "tools",
  apps: "tools",
};
const PRIORITY: readonly Bucket[] = ["ran", "changed", "read", "searched", "listed", "web", "opened", "tools"];
const DISTINCT: ReadonlySet<Bucket> = new Set(["changed", "read"]);

interface BucketCount {
  readonly bucket: Bucket;
  readonly first: number;
  entries: number;
  readonly keys: Set<string>;
}

function bucketPhrase(bucket: BucketCount, t: WorklogT): string {
  const count = DISTINCT.has(bucket.bucket) ? bucket.keys.size : bucket.entries;
  switch (bucket.bucket) {
    case "ran":
      return t(($) => $.worklog.group.ran, { count });
    case "changed":
      return t(($) => $.worklog.group.changed, { count });
    case "read":
      return t(($) => $.worklog.group.read, { count });
    case "searched":
      return t(($) => $.worklog.group.searched, { count });
    case "listed":
      return t(($) => $.worklog.group.listed);
    case "web":
      return t(($) => $.worklog.group.web, { count });
    case "opened":
      return t(($) => $.worklog.group.opened, { count });
    default:
      return t(($) => $.worklog.group.tools, { count });
  }
}

function namedClauses(models: readonly ToolRowModel[], t: WorklogT): string[] {
  const servers = [...new Set(models.filter((model) => model.kind === "mcp" && model.source).map((model) => model.source?.name ?? ""))];
  const apps = [...new Set(models.filter((model) => model.kind === "apps" && model.subjects[0]).map((model) => model.subjects[0]))];
  const clauses: string[] = [];
  if (servers.length === 1) clauses.push(t(($) => $.worklog.group.integration, { server: servers[0] }));
  else if (servers.length > 1) clauses.push(t(($) => $.worklog.group.integrations, { servers: formatList(servers) }));
  if (apps.length > 0) clauses.push(t(($) => $.worklog.group.apps, { apps: formatList(apps) }));
  return clauses;
}

function isNamed(model: ToolRowModel): boolean {
  return (model.kind === "mcp" && Boolean(model.source)) || (model.kind === "apps" && Boolean(model.subjects[0]));
}

function capitalized(text: string): string {
  const first = text.codePointAt(0);
  if (first === undefined) return text;
  const char = String.fromCodePoint(first);
  return char.toLocaleUpperCase(i18n.language) + text.slice(char.length);
}

export function thoughtSummary(count: number, t: WorklogT): string {
  return count > 1 ? t(($) => $.worklog.group.thoughts, { count }) : t(($) => $.worklog.group.thought);
}

export function summarizeGroup(models: readonly ToolRowModel[], t: WorklogT): string {
  const counted = models.filter((model) => model.kind !== "thought");
  if (counted.length === 0) return thoughtSummary(models.length, t);
  const buckets = new Map<Bucket, BucketCount>();
  counted.filter((model) => !isNamed(model)).forEach((model, index) => {
    const bucket = BUCKET_OF[model.kind] ?? "tools";
    const entry = buckets.get(bucket) ?? { bucket, first: index, entries: 0, keys: new Set<string>() };
    entry.entries += 1;
    entry.keys.add(model.subjects[0] ?? `#${index}`);
    buckets.set(bucket, entry);
  });
  const chosen = [...buckets.values()]
    .sort((left, right) => PRIORITY.indexOf(left.bucket) - PRIORITY.indexOf(right.bucket))
    .slice(0, 2)
    .sort((left, right) => left.first - right.first);
  const rest = [...buckets.values()]
    .filter((bucket) => !chosen.includes(bucket))
    .reduce((sum, bucket) => sum + bucket.entries, 0);
  const clauses = [
    ...namedClauses(counted, t),
    ...chosen.map((bucket) => bucketPhrase(bucket, t)),
    ...(rest > 0 ? [t(($) => $.worklog.group.other, { count: rest })] : []),
  ];
  return capitalized(formatList(clauses));
}
