import { i18n } from "@/i18n";
import { keptToolArgs, toolResultMeta } from "@/lib/chat-activity";
import { displayPath, displayText } from "@/lib/display-path";
import type { ToolDiff, ToolEntry } from "@/store/chats";

type Data = Record<string, unknown>;
type Outcome = NonNullable<ToolEntry["approvalOutcome"]>;

const PATH_KEYS = ["path", "filePath", "file_path", "relativePath", "filename", "fileName"] as const;
const FROM_KEYS = ["oldPath", "old_path", "source", "from"] as const;
const TO_KEYS = ["newPath", "new_path", "destination", "to"] as const;
const QUERY_KEYS = ["pattern", "query", "searchTerm", "regex", "grep", "needle"] as const;
const GLOB_KEYS = ["glob", "globPattern", "glob_pattern", "include", "filePattern", "file_pattern"] as const;
const TARGET_KEYS = ["target_directory", "targetDirectory", "directory", "cwd", "root", "path"] as const;
const URL_KEYS = ["url", "uri"] as const;
const NUMBER_KEYS = ["offset", "limit", "line"] as const;
const SERVER_KEYS = ["server", "server_name", "serverName", "mcp_server"] as const;
const TOOL_KEYS = ["tool", "tool_name", "toolName", "mcp_tool"] as const;
const EXIT_KEYS = ["exitCode", "exit_code", "code"] as const;
const SETTLED = new Set(["completed", "failed"]);
const TEXT_MAX = 2_000;
const INPUT_MAX = 4_000;
const PATHS_MAX = 8;

export type Relative = (text: string) => string;

export function relativeTo(root: string | null | undefined): Relative {
  const base = root?.replace(/[\\/]+$/, "");
  if (!base) return (text) => text;
  const prefixes = [`${base}/`, `${base}\\`];
  return (text) => prefixes.reduce((current, prefix) => current.split(prefix).join(""), text);
}

export function relativeFields(value: unknown, relative: Relative): unknown {
  if (typeof value === "string") return relative(value);
  if (Array.isArray(value)) return value.map((item) => relativeFields(item, relative));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, key === "command" || key === "text" ? item : relativeFields(item, relative)]),
  );
}

export function relativeToolCall(data: Data, relative: Relative): Data {
  const shown: Data = { ...data };
  if (typeof data.title === "string") shown.title = relative(data.title);
  for (const key of ["rawInput", "locations"] as const) {
    if (data[key] !== undefined && data[key] !== null) shown[key] = relativeFields(data[key], relative);
  }
  if (Array.isArray(data.content)) {
    shown.content = data.content.map((entry: unknown) => {
      const value = object(entry);
      return value?.type === "diff" && typeof value.path === "string" ? { ...value, path: relative(value.path) } : entry;
    });
  }
  return shown;
}

function object(value: unknown): Data | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function firstText(source: Data | null, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, TEXT_MAX);
  }
  return undefined;
}

function contentText(data: Data): string {
  if (!Array.isArray(data.content)) return "";
  return data.content
    .map((entry: unknown) => {
      const value = object(entry);
      if (value?.type === "content") return displayText(text(object(value.content)?.text));
      if (value?.type === "terminal") return i18n.t(($) => $.ai.acp.terminalCommand);
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function contentDiffs(data: Data): ToolDiff[] | undefined {
  if (!Array.isArray(data.content)) return undefined;
  const diffs = data.content.flatMap((entry: unknown): ToolDiff[] => {
    const value = object(entry);
    if (value?.type !== "diff" || !text(value.path)) return [];
    const truncated = value.truncated === true;
    return [
      {
        path: displayPath(text(value.path)),
        oldText: truncated || typeof value.oldText !== "string" ? null : value.oldText,
        newText: truncated || typeof value.newText !== "string" ? null : value.newText,
        truncated,
      },
    ];
  });
  return diffs.length > 0 ? diffs : undefined;
}

function acpStatus(status: unknown, previous: ToolEntry["status"] | undefined): ToolEntry["status"] {
  if (status === "completed") return "done";
  if (status === "failed") return "error";
  if (status === "in_progress" || status === "pending") return "running";
  return previous ?? "running";
}

function settledName(status: ToolEntry["status"]): string {
  if (status === "done") return "completed";
  return status === "error" ? "failed" : "";
}

function mergedDiffs(data: Data, previous: ToolEntry | undefined): ToolDiff[] | undefined {
  if (!data.content) return previous?.diffs;
  return contentDiffs(data) ?? (data.append === true ? previous?.diffs : undefined);
}

function locationPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const path = text(object(entry)?.path);
    return path ? [displayPath(path)] : [];
  });
}

function diffPaths(data: Data): string[] {
  if (!Array.isArray(data.content)) return [];
  return data.content.flatMap((entry: unknown) => {
    const value = object(entry);
    return value?.type === "diff" && text(value.path) ? [displayPath(text(value.path))] : [];
  });
}

function commandOf(raw: Data | null, kind: string, title: string): string | undefined {
  const command = raw?.command;
  if (Array.isArray(command)) {
    const joined = command.filter((part): part is string => typeof part === "string").join(" ").trim();
    if (joined) return joined.slice(0, TEXT_MAX);
  }
  const direct = firstText(raw, ["command", "cmd"]);
  if (direct) return direct;
  const executable = firstText(raw, ["executable"]);
  if (executable) {
    const args = Array.isArray(raw?.args) ? raw.args.filter((part): part is string => typeof part === "string") : [];
    return [executable, ...args].join(" ").slice(0, TEXT_MAX);
  }
  return kind === "execute" ? /`([^`]+)`/.exec(title)?.[1]?.slice(0, TEXT_MAX) : undefined;
}

function lastSegment(path: string | undefined): string | undefined {
  const parts = (path ?? "").split(/[\\/]+/).filter((part) => part && part !== ".");
  return parts.at(-1);
}

function shownPath(path: string | undefined): string | undefined {
  return path === undefined ? undefined : displayPath(path);
}

function shownText(value: string | undefined): string | undefined {
  return value === undefined ? undefined : displayText(value);
}

function normalizedInput(raw: Data | null, kind: string, title: string): Data {
  const query = firstText(raw, QUERY_KEYS);
  const glob = firstText(raw, GLOB_KEYS);
  const input: Data = {
    path: shownPath(firstText(raw, PATH_KEYS)),
    from: shownPath(firstText(raw, FROM_KEYS)),
    to: shownPath(firstText(raw, TO_KEYS)),
    query: shownText(query),
    glob: shownText(glob),
    folder: kind === "search" && (query || glob) ? lastSegment(firstText(raw, TARGET_KEYS)) : undefined,
    command: shownText(commandOf(raw, kind, title)),
    url: firstText(raw, URL_KEYS),
    server: firstText(raw, SERVER_KEYS),
    tool: firstText(raw, TOOL_KEYS),
    args: keptToolArgs(raw?.args),
  };
  for (const key of NUMBER_KEYS) {
    const value = raw?.[key];
    if (typeof value === "number" && Number.isFinite(value)) input[key] = value;
  }
  return input;
}

function storedInput(previous: ToolEntry | undefined): Data | null {
  if (!previous?.input) return null;
  try {
    return object(JSON.parse(previous.input) as unknown);
  } catch {
    return null;
  }
}

function boundedInput(input: Data): string | undefined {
  const kept = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  if (Array.isArray(kept.locations) && kept.locations.length === 0) delete kept.locations;
  if (Object.keys(kept).length === 0) return undefined;
  let json = JSON.stringify(kept);
  for (const key of ["locations", "args", "command", "query", "glob", "url"]) {
    if (json.length <= INPUT_MAX) break;
    if (key === "locations" || key === "args") delete kept[key];
    else if (typeof kept[key] === "string") kept[key] = (kept[key] as string).slice(0, 500);
    json = JSON.stringify(kept);
  }
  return json.length > INPUT_MAX ? undefined : json;
}

function mergedInput(data: Data, previous: ToolEntry | undefined, kind: string, title: string): string | undefined {
  const before = storedInput(previous);
  const raw = object(data.rawInput);
  const { locations: previousLocations, ...previousFields } = before ?? {};
  let fields: Data = {};
  if (raw && Object.keys(raw).length > 0) fields = normalizedInput(raw, kind, title);
  else if (data.rawInput !== null) fields = before ? previousFields : normalizedInput(null, kind, title);
  const kept = Array.isArray(previousLocations) ? previousLocations.filter((path): path is string => typeof path === "string") : [];
  let locations: string[] = [];
  if (Array.isArray(data.locations)) locations = locationPaths(data.locations);
  else if (data.locations !== null) locations = kept;
  locations = [...new Set([...locations, ...diffPaths(data)])].slice(0, PATHS_MAX);
  return boundedInput({ ...fields, locations });
}

function mergedMeta(data: Data, previous: ToolEntry | undefined, status: string): string | undefined {
  if (data.rawOutput === null) return undefined;
  const output = object(data.rawOutput);
  if (!output) return previous?.meta;
  const fields: Data = { ...output };
  const exit = EXIT_KEYS.map((key) => output[key]).find((value) => typeof value === "number");
  for (const key of EXIT_KEYS) delete fields[key];
  if (SETTLED.has(status) && exit !== undefined) fields.exitCode = exit;
  return toolResultMeta(fields);
}

function mergedOutput(previous: string | undefined, output: string | undefined, append: boolean): string | undefined {
  if (output === undefined) return previous;
  return append && previous ? `${previous}${output}` : output;
}

export function acpToolEntry(data: Record<string, unknown>, previous: ToolEntry | undefined, timestamp: number): ToolEntry {
  const title = displayText(text(data.title));
  const kind = data.kind === null ? "other" : text(data.kind) || previous?.kind || "other";
  const rawStatus = text(data.status);
  const status = acpStatus(data.status, previous?.status);
  const output = data.content ? contentText(data) : undefined;
  const diffs = mergedDiffs(data, previous);
  const settledNow = status !== "running" && previous?.status !== status;
  const entry: ToolEntry = {
    id: text(data.toolCallId),
    name: title || previous?.name || i18n.t(($) => $.ai.acp.agentToolFallback),
    status,
    kind,
    output: mergedOutput(previous?.output, output, data.append === true),
    diffs,
    input: mergedInput(data, previous, kind, title || previous?.name || ""),
    meta: mergedMeta(data, previous, rawStatus || settledName(status)),
    startedAt: previous?.startedAt ?? timestamp,
    endedAt: settledNow ? timestamp : previous?.endedAt,
    approval: previous?.approval,
    approvalOutcome: previous?.approvalOutcome,
  };
  for (const key of Object.keys(entry) as (keyof ToolEntry)[]) {
    if (entry[key] === undefined) delete entry[key];
  }
  return entry;
}

const OPTION_OUTCOMES: Readonly<Record<string, Outcome>> = {
  allow_once: "approved",
  allow_always: "approvedAlways",
  reject_once: "declined",
  reject_always: "declinedAlways",
};

function kindOutcome(kind: string): Outcome {
  if (kind.startsWith("allow")) return "approved";
  return kind.startsWith("reject") ? "declined" : "dismissed";
}

export function acpApprovalOutcome(
  permission: Record<string, unknown>,
  resolved: Record<string, unknown>,
): { toolCallId: string | null; outcome: Outcome } | null {
  if (!("optionId" in resolved)) return null;
  const toolCallId = text(permission.toolCallId) || null;
  const optionId = text(resolved.optionId);
  if (resolved.outcome === "cancelled" || !optionId) return { toolCallId, outcome: "dismissed" };
  const options = Array.isArray(permission.options) ? permission.options : [];
  const kind = text(object(options.find((option: unknown) => text(object(option)?.optionId) === optionId))?.kind);
  const outcome = OPTION_OUTCOMES[kind] ?? kindOutcome(kind);
  return { toolCallId, outcome };
}

export function acpApprovalEntry(permission: Record<string, unknown>, outcome: Outcome, timestamp: number): ToolEntry {
  return {
    id: `approval:${text(permission.id)}`,
    name: displayText(text(permission.title)) || i18n.t(($) => $.ai.acp.agentToolFallback),
    status: "done",
    kind: "approval",
    approvalOutcome: outcome,
    ...(outcome === "declined" || outcome === "declinedAlways" ? { approval: "rejected" as const } : {}),
    startedAt: timestamp,
    endedAt: timestamp,
  };
}

export function acpTurnEndStatus(stopReason: string, status: string): "done" | "stopped" | "failed" {
  if (stopReason === "cancelled" || status === "cancelled" || status === "disconnected") return "stopped";
  if (stopReason === "error" || status === "failed") return "failed";
  return stopReason ? "done" : "stopped";
}

export function acpSettledTool(entry: ToolEntry, outcome: "done" | "stopped" | "failed", timestamp: number): ToolEntry {
  if (entry.status !== "running") return entry;
  if (outcome === "failed") return { ...entry, status: "error", endedAt: timestamp };
  return { ...entry, status: "done", endedAt: timestamp, ...(outcome === "stopped" ? { interrupted: true } : {}) };
}
