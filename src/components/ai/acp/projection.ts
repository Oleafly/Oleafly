import type { AcpEvent } from "@/lib/acp";
import { errorText } from "@/lib/app-error";
import { turnChangesFrom } from "@/lib/agent-turns";
import type {
  ChatMessage, ChatTurnChanges, InterimTextRun, ReasoningBlockData, ToolEntry, TurnRunStatus, TurnTiming,
} from "@/store/chats";
import type { AgentTodo, AgentTodoStatus } from "@/store/agent-todos";
import type { RenderedMessage } from "@/components/ai/message-list-types";
import { i18n } from "@/i18n";
import {
  acpApprovalEntry,
  acpApprovalOutcome,
  acpSettledTool,
  acpToolEntry,
  acpTurnEndStatus,
  type Relative,
  relativeTo,
  relativeToolCall,
} from "@/components/ai/work/acp-tool-entry";
import { splitAgentNotices } from "@/lib/chat-activity";
import { displayText } from "@/lib/display-path";
import { formatBytes } from "@/lib/format-bytes";

type Data = Record<string, unknown>;
function object(value: unknown): Data { return value && typeof value === "object" ? value as Data : {}; }
function text(value: unknown): string { return typeof value === "string" ? value : ""; }

interface SplitText { readonly raw: string; readonly text: string; readonly notices: readonly string[] }

interface TextRun {
  readonly id: string;
  readonly beforeTool: number;
  raw: string;
  split?: SplitText;
}

interface Row {
  readonly id: string;
  msg: ChatMessage;
  todos?: readonly AgentTodo[];
  segment?: Segment;
}

interface Segment {
  readonly row: Row;
  readonly track: Track;
  readonly createdAt: number;
  readonly startedAt: number | null;
  readonly continued: boolean;
  readonly timed: boolean;
  tools: ToolEntry[];
  blocks: ReasoningBlockData[];
  thinking: { readonly id: string; readonly startedAt: number } | null;
  runs: TextRun[];
  notices: string[];
  part: "text" | "thought" | null;
  endedAt?: number;
  status: TurnRunStatus | null;
  failed: boolean;
  turnChanges?: ChatTurnChanges;
  interim: InterimTextRun[];
  shown: string[];
  timing?: TurnTiming;
}

interface Track {
  readonly serial: number;
  readonly turnId: string | null;
  readonly segments: Segment[];
  after: Segment | null;
  ended: boolean;
  said: string;
  plan: Row | null;
  changes: Segment | null;
}

interface ProjectionState {
  rows: Row[];
  turns: Map<string, Track>;
  current: Track | null;
  tools: Map<string, { segment: Segment; index: number }>;
  permissions: Map<string, Data>;
  commits: Map<string, Record<string, string>>;
  dirty: Set<Segment>;
  serial: number;
  running: boolean | null;
  relative: Relative;
}

const TERMINAL_STATUSES = new Set(["failed", "disconnected", "cancelled"]);

const STOP_NOTICES: Record<string, () => string> = {
  refusal: () => i18n.t(($) => $.ai.acp.stopReason.refusal),
  max_tokens: () => i18n.t(($) => $.ai.acp.stopReason.maxTokens),
  max_turn_requests: () => i18n.t(($) => $.ai.acp.stopReason.maxTurnRequests),
};

const TODO_STATUSES: ReadonlySet<string> = new Set(["pending", "in_progress", "completed", "cancelled"]);

function emptyState(relative: Relative): ProjectionState {
  return {
    rows: [], turns: new Map(), current: null, tools: new Map(), permissions: new Map(), commits: new Map(),
    dirty: new Set(), serial: 0, running: null, relative,
  };
}

function rowId(event: AcpEvent): string {
  return `${event.sessionId}:${event.sequence}`;
}

function trackKey(turnId: string | null): string {
  return turnId ?? "";
}

function bareFailure(value: string): string {
  return displayText(value).replace(/^\s*(?:internal error|error)\s*:\s*/i, "").trim().toLowerCase();
}

function alreadySaid(track: Track | undefined, failure: string): boolean {
  const bare = bareFailure(failure);
  return !!bare && !!track && bareFailure(track.said) === bare;
}

function chunkText(content: Data): string {
  if (content.type === "text") return text(content.text);
  if (content.type === "image") return i18n.t(($) => $.ai.acp.agentImage);
  return "";
}

function sentAttachments(images: unknown, files: unknown) {
  const shown = [
    ...(Array.isArray(images) ? images : []).map((image: unknown, index) => ({
      name: i18n.t(($) => $.ai.acp.imageAttachmentName, { index: index + 1 }),
      mediaType: text(object(image).mimeType),
    })),
    ...(Array.isArray(files) ? files : []).map((file: unknown) => ({
      name: text(object(file).name),
      mediaType: text(object(file).mime) || "application/octet-stream",
    })),
  ].filter((entry) => entry.name);
  return shown.length > 0 ? shown : undefined;
}

function userSkill(value: unknown): ChatMessage["skill"] {
  const skill = object(value);
  const id = text(skill.id);
  return id ? { id, name: text(skill.name) || id } : undefined;
}

function noticeText(title: string, description: string): string {
  if (!description) return title;
  return title ? `${title}: ${description}` : description;
}

function compactionName(status: string): string {
  if (status === "completed") return i18n.t(($) => $.ai.acp.compaction.done);
  if (status === "failed" || status === "cancelled") return i18n.t(($) => $.ai.acp.compaction.failed);
  return i18n.t(($) => $.ai.acp.compaction.running);
}

function compactionStatus(status: string): ToolEntry["status"] {
  if (status === "completed") return "done";
  return status === "failed" || status === "cancelled" ? "error" : "running";
}

function planTodos(entries: readonly unknown[], owner: string): AgentTodo[] {
  return entries.map((entry: unknown, index) => {
    const value = object(entry);
    const status = text(value.status);
    return {
      id: `${owner}:plan:${index}`,
      content: text(value.content),
      status: (TODO_STATUSES.has(status) ? status : "pending") as AgentTodoStatus,
    };
  });
}

function markDirty(state: ProjectionState, segment: Segment) {
  state.dirty.add(segment);
}

function openTrack(state: ProjectionState, turnId: string | null, at: number): Track {
  const previous = state.current;
  if (previous && !previous.ended) endTrack(state, previous, at, "done", undefined, "stopped");
  const track: Track = {
    serial: state.serial++, turnId, segments: [], after: null, ended: false, said: "", plan: null, changes: null,
  };
  state.turns.set(trackKey(turnId), track);
  state.current = track;
  return track;
}

function startSegment(
  state: ProjectionState,
  track: Track,
  anchor: AcpEvent,
  options: { startedAt: number | null; continued: boolean; timed: boolean },
): Segment {
  const id = `${rowId(anchor)}:${options.timed ? "turn" : "after"}`;
  const row: Row = { id, msg: { id, role: "assistant", content: "" } };
  const segment: Segment = {
    row, track, createdAt: anchor.timestamp, ...options, tools: [], blocks: [], thinking: null, runs: [], notices: [],
    part: null, status: null, failed: false, interim: [], shown: [],
  };
  row.segment = segment;
  state.rows.push(row);
  if (options.timed) track.segments.push(segment);
  else track.after = segment;
  markDirty(state, segment);
  return segment;
}

function currentSegment(track: Track): Segment | undefined {
  return track.segments.at(-1);
}

function contentSegment(state: ProjectionState, event: AcpEvent): Segment {
  const track = state.turns.get(trackKey(event.turnId)) ?? openTrack(state, event.turnId, event.timestamp);
  if (!track.ended) {
    return currentSegment(track) ?? startSegment(state, track, event, { startedAt: null, continued: false, timed: true });
  }
  return track.after ?? startSegment(state, track, event, { startedAt: null, continued: false, timed: false });
}

function closeThought(state: ProjectionState, segment: Segment, at: number) {
  const open = segment.thinking;
  if (!open) return;
  segment.thinking = null;
  const ms = Math.max(0, at - open.startedAt);
  segment.blocks = segment.blocks.map((block) => (block.id === open.id && block.ms === undefined ? { ...block, ms } : block));
  markDirty(state, segment);
}

function dropThought(state: ProjectionState, segment: Segment) {
  if (!segment.thinking) return;
  segment.thinking = null;
  markDirty(state, segment);
}

type ToolOutcome = ReturnType<typeof acpTurnEndStatus>;

function settleRunningTools(state: ProjectionState, segment: Segment, outcome: ToolOutcome, at: number) {
  if (!segment.tools.some((tool) => tool.status === "running")) return;
  segment.tools = segment.tools.map((tool) => acpSettledTool(tool, outcome, at));
  markDirty(state, segment);
}

function endTrack(
  state: ProjectionState,
  track: Track,
  at: number,
  status: TurnRunStatus,
  endedAt?: number,
  tools: ToolOutcome = "done",
) {
  for (const segment of track.segments) {
    settleRunningTools(state, segment, tools, at);
    if (endedAt === undefined) dropThought(state, segment);
    else closeThought(state, segment, at);
  }
  const segment = currentSegment(track);
  if (segment) {
    segment.endedAt = endedAt;
    segment.status = status;
    segment.part = null;
    markDirty(state, segment);
  }
  track.ended = true;
}

function isEmpty(segment: Segment): boolean {
  return segment.runs.length === 0 && segment.tools.length === 0 && segment.blocks.length === 0
    && segment.notices.length === 0 && !segment.turnChanges && !segment.row.todos;
}

function userRow(state: ProjectionState, event: AcpEvent) {
  const data = event.data;
  const id = rowId(event);
  const skill = userSkill(data.skill);
  state.rows.push({
    id,
    msg: {
      id,
      createdAt: event.timestamp,
      ...(event.turnId ? { turnId: event.turnId } : {}),
      role: "user",
      content: text(data.text),
      attachments: sentAttachments(data.images, data.files),
      ...(skill ? { skill } : {}),
      ...(data.steered === true ? { steered: true } : {}),
    },
  });
}

function steer(state: ProjectionState, track: Track, event: AcpEvent) {
  const segment = currentSegment(track);
  if (segment && isEmpty(segment) && state.rows.at(-1) === segment.row) {
    state.rows.pop();
    userRow(state, event);
    state.rows.push(segment.row);
    return;
  }
  if (segment) {
    closeThought(state, segment, event.timestamp);
    segment.endedAt = event.timestamp;
    segment.status = "done";
    segment.part = null;
    markDirty(state, segment);
  }
  userRow(state, event);
  startSegment(state, track, event, { startedAt: event.timestamp, continued: true, timed: true });
}

function applyUserMessage(state: ProjectionState, event: AcpEvent) {
  const steered = event.data.steered === true;
  const track = state.turns.get(trackKey(event.turnId));
  if (steered && track && !track.ended) {
    steer(state, track, event);
    return;
  }
  const next = openTrack(state, event.turnId, event.timestamp);
  userRow(state, event);
  startSegment(state, next, event, { startedAt: event.timestamp, continued: steered, timed: true });
}

function applyText(state: ProjectionState, segment: Segment, event: AcpEvent, chunk: string) {
  const open = segment.part === "text" ? segment.runs.at(-1) : undefined;
  if (open) {
    open.raw = event.data.replace === true ? chunk : `${open.raw}${chunk}`;
    segment.track.said = open.raw;
  } else {
    closeThought(state, segment, event.timestamp);
    segment.runs.push({ id: rowId(event), beforeTool: segment.tools.length, raw: chunk });
    segment.part = "text";
    segment.track.said = chunk;
  }
  markDirty(state, segment);
}

function applyThought(state: ProjectionState, segment: Segment, event: AcpEvent, chunk: string) {
  const last = segment.part === "thought" ? segment.blocks.at(-1) : undefined;
  if (last) {
    const next = { ...last, text: event.data.replace === true ? chunk : `${last.text}${chunk}` };
    segment.blocks = [...segment.blocks.slice(0, -1), next];
  } else {
    const id = rowId(event);
    segment.blocks = [...segment.blocks, { id, text: chunk, beforeTool: segment.tools.length }];
    segment.thinking = { id, startedAt: event.timestamp };
    segment.part = "thought";
  }
  markDirty(state, segment);
}

function applyChunk(state: ProjectionState, event: AcpEvent) {
  const chunk = chunkText(object(event.data.content));
  if (!chunk) return;
  const segment = contentSegment(state, event);
  if (event.kind === "agent_thought_chunk") applyThought(state, segment, event, chunk);
  else applyText(state, segment, event, chunk);
}

function addTool(state: ProjectionState, event: AcpEvent, key: (segment: Segment) => string, tool: ToolEntry) {
  const segment = contentSegment(state, event);
  closeThought(state, segment, event.timestamp);
  segment.part = null;
  state.tools.set(key(segment), { segment, index: segment.tools.length });
  segment.tools = [...segment.tools, tool];
  markDirty(state, segment);
}

function replaceTool(state: ProjectionState, found: { segment: Segment; index: number }, tool: ToolEntry) {
  const { segment, index } = found;
  segment.tools = segment.tools.map((entry, position) => (position === index ? tool : entry));
  markDirty(state, segment);
}

function applyToolCall(state: ProjectionState, event: AcpEvent) {
  const toolId = text(event.data.toolCallId);
  if (!toolId) return;
  const track = state.turns.get(trackKey(event.turnId));
  const found = track ? state.tools.get(`${track.serial}:${toolId}`) : undefined;
  const previous = found ? found.segment.tools[found.index] : undefined;
  const tool = acpToolEntry(relativeToolCall(event.data, state.relative), previous, event.timestamp);
  if (found) replaceTool(state, found, tool);
  else addTool(state, event, (segment) => `${segment.track.serial}:${toolId}`, tool);
}

function applyPermissionResolved(state: ProjectionState, event: AcpEvent) {
  const id = text(event.data.id);
  const permission = state.permissions.get(id);
  if (!permission) return;
  state.permissions.delete(id);
  if (event.data.automatic === true) return;
  const answer = acpApprovalOutcome(permission, event.data);
  if (!answer) return;
  const { toolCallId, outcome } = answer;
  const track = state.turns.get(trackKey(event.turnId));
  const found = track && toolCallId ? state.tools.get(`${track.serial}:${toolCallId}`) : undefined;
  if (!found) {
    const entry = acpApprovalEntry(permission, outcome, event.timestamp);
    addTool(state, event, () => entry.id ?? id, entry);
    return;
  }
  const tool = found.segment.tools[found.index];
  let approval = tool.approval;
  if (outcome === "approved" || outcome === "approvedAlways") approval = "approved";
  else if (outcome === "declined" || outcome === "declinedAlways") approval = "rejected";
  replaceTool(state, found, { ...tool, approvalOutcome: outcome, ...(approval ? { approval } : {}) });
}

function applyCompaction(state: ProjectionState, event: AcpEvent) {
  const id = text(event.data.compactionId);
  if (!id) return;
  const status = text(event.data.status);
  const key = `compaction:${id}`;
  const tool: ToolEntry = {
    id: key,
    kind: "compaction",
    name: compactionName(status),
    status: compactionStatus(status),
    output: text(event.data.summary) || text(event.data.error) || undefined,
  };
  const found = state.tools.get(key);
  if (found) replaceTool(state, found, tool);
  else addTool(state, event, () => key, tool);
}

function applyPlan(state: ProjectionState, event: AcpEvent) {
  const entries = event.data.entries;
  if (!Array.isArray(entries)) return;
  const segment = contentSegment(state, event);
  const { track, row } = segment;
  const previous = track.plan;
  if (previous && previous !== row) {
    previous.todos = undefined;
    if (previous.segment) markDirty(state, previous.segment);
  }
  track.plan = row;
  row.todos = entries.length > 0 ? planTodos(entries, row.id) : undefined;
  markDirty(state, segment);
}

function addNotices(state: ProjectionState, segment: Segment, notices: readonly string[]) {
  if (notices.length === 0) return;
  segment.notices = [...segment.notices, ...notices];
  markDirty(state, segment);
}

function applyNotice(state: ProjectionState, event: AcpEvent) {
  const title = displayText(errorText(text(event.data.title)));
  const description = displayText(errorText(text(event.data.description)));
  const notice = noticeText(title, description);
  if (notice) addNotices(state, contentSegment(state, event), [notice]);
}

function applyDiagnostics(state: ProjectionState, event: AcpEvent) {
  const detail = displayText(text(event.data.stderr));
  if (detail) {
    const segment = contentSegment(state, event);
    const split = splitAgentNotices(detail);
    const reported = split.text ? [i18n.t(($) => $.ai.acp.agentReported, { detail: split.text })] : [];
    segment.track.said = reported[0] ?? "";
    addNotices(state, segment, [...reported, ...split.notices]);
    return;
  }
  const dropped = object(event.data.droppedUpdate).bytes;
  if (typeof dropped === "number" && Number.isFinite(dropped) && dropped > 0) {
    addNotices(state, contentSegment(state, event), [
      i18n.t(($) => $.ai.acp.updateTooLarge, { size: formatBytes(dropped) }),
    ]);
  }
}

function applyTurnChanges(state: ProjectionState, event: AcpEvent) {
  const changes = turnChangesFrom(event.data);
  if (!changes) return;
  const turnId = text(event.data.turnId) || event.turnId;
  const track = state.turns.get(trackKey(turnId));
  const segment = track ? currentSegment(track) : undefined;
  if (!track || !segment) return;
  if (track.changes && track.changes !== segment) {
    track.changes.turnChanges = undefined;
    markDirty(state, track.changes);
  }
  const committed = turnId ? state.commits.get(turnId) : undefined;
  segment.turnChanges = committed ? { ...changes, committed } : changes;
  track.changes = segment;
  markDirty(state, segment);
}

function applyCommit(state: ProjectionState, event: AcpEvent) {
  const turnId = text(event.data.turnId) || event.turnId;
  const commit = text(event.data.commit);
  if (!turnId || !commit || !Array.isArray(event.data.paths)) return;
  const committed = { ...state.commits.get(turnId) };
  for (const path of event.data.paths) if (typeof path === "string") committed[path] = commit;
  state.commits.set(turnId, committed);
  const holder = state.turns.get(turnId)?.changes;
  if (!holder?.turnChanges) return;
  holder.turnChanges = { ...holder.turnChanges, committed };
  markDirty(state, holder);
}

function endStatus(event: AcpEvent, failure: string): TurnRunStatus {
  if (event.kind === "turn_complete") {
    const reason = text(event.data.stopReason);
    if (reason === "cancelled") return "stopped";
    return reason === "error" || failure ? "failed" : "done";
  }
  const status = text(event.data.status);
  if (status === "failed") return "failed";
  if (status === "cancelled") return "stopped";
  return failure ? "failed" : "stopped";
}

function addFailure(state: ProjectionState, segment: Segment, event: AcpEvent, failure: string) {
  closeThought(state, segment, event.timestamp);
  segment.runs.push({ id: `${rowId(event)}:failure`, beforeTool: segment.tools.length, raw: displayText(failure) });
  segment.part = null;
  segment.failed = true;
  segment.track.said = failure;
  markDirty(state, segment);
}

function endOpenTrack(state: ProjectionState, track: Track | undefined, event: AcpEvent, failure: string) {
  if (!track || track.ended) return;
  const data = event.data;
  const tools = acpTurnEndStatus(event.kind === "turn_complete" ? text(data.stopReason) || "end_turn" : "", text(data.status));
  endTrack(state, track, event.timestamp, endStatus(event, failure), event.timestamp, tools);
}

function dropTurnPermissions(state: ProjectionState, event: AcpEvent) {
  for (const [id, permission] of state.permissions) {
    if (text(permission.turnId) === trackKey(event.turnId)) state.permissions.delete(id);
  }
}

function applyTurnEnd(state: ProjectionState, event: AcpEvent) {
  const data = event.data;
  if (event.kind !== "turn_complete" && !TERMINAL_STATUSES.has(text(data.status))) return;
  const failure = errorText(text(data.error)).trim();
  const existing = state.turns.get(trackKey(event.turnId));
  const report = !!failure && !alreadySaid(existing, failure);
  const stop = !report && event.kind === "turn_complete" ? STOP_NOTICES[text(data.stopReason)] : undefined;
  if (!existing && !report && !stop) return;
  const target = report || (stop && !existing) ? contentSegment(state, event) : undefined;
  if (target && report) addFailure(state, target, event, failure);
  else if (target && stop) addNotices(state, target, [stop()]);
  endOpenTrack(state, existing ?? target?.track, event, failure);
  if (stop && existing) addNotices(state, contentSegment(state, event), [stop()]);
  dropTurnPermissions(state, event);
}

function applyEvent(state: ProjectionState, event: AcpEvent) {
  switch (event.kind) {
    case "user_message":
      applyUserMessage(state, event);
      return;
    case "agent_message_chunk":
    case "agent_thought_chunk":
      applyChunk(state, event);
      return;
    case "tool_call":
    case "tool_call_update":
      applyToolCall(state, event);
      return;
    case "compaction":
      applyCompaction(state, event);
      return;
    case "permission":
      state.permissions.set(text(event.data.id), { ...event.data, turnId: text(event.data.turnId) || trackKey(event.turnId) });
      return;
    case "permission_resolved":
      applyPermissionResolved(state, event);
      return;
    case "plan":
      applyPlan(state, event);
      return;
    case "notice":
      applyNotice(state, event);
      return;
    case "diagnostics":
      applyDiagnostics(state, event);
      return;
    case "turn_changes":
      applyTurnChanges(state, event);
      return;
    case "turn_commit":
      applyCommit(state, event);
      return;
    case "turn_complete":
    case "status":
      applyTurnEnd(state, event);
  }
}

function splitRun(run: TextRun): SplitText {
  if (run.split?.raw === run.raw) return run.split;
  const split = splitAgentNotices(run.raw);
  run.split = { raw: run.raw, text: split.text, notices: split.notices };
  return run.split;
}

function sameList<T>(previous: readonly T[], next: readonly T[], same: (a: T, b: T) => boolean): boolean {
  return previous.length === next.length && previous.every((value, index) => same(value, next[index]));
}

function sameRun(a: InterimTextRun, b: InterimTextRun): boolean {
  return a.id === b.id && a.text === b.text && a.beforeTool === b.beforeTool;
}

function sameTiming(a: TurnTiming | undefined, b: TurnTiming): boolean {
  return !!a && a.startedAt === b.startedAt && a.endedAt === b.endedAt && a.workMs === b.workMs
    && a.status === b.status && a.continued === b.continued;
}

function segmentTiming(segment: Segment, running: boolean): TurnTiming | undefined {
  if (!segment.timed) return undefined;
  const { startedAt, endedAt } = segment;
  const workMs = startedAt !== null && endedAt !== undefined && startedAt > 0 && endedAt >= startedAt
    ? endedAt - startedAt
    : undefined;
  const timing: TurnTiming = {
    startedAt,
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(workMs === undefined ? {} : { workMs }),
    status: segment.status ?? (running ? "running" : "done"),
    ...(segment.continued ? { continued: true } : {}),
  };
  if (sameTiming(segment.timing, timing)) return segment.timing;
  segment.timing = timing;
  return timing;
}

function sameMessage(previous: ChatMessage, next: ChatMessage): boolean {
  const keys = Object.keys(next) as (keyof ChatMessage)[];
  return keys.length === Object.keys(previous).length && keys.every((key) => previous[key] === next[key]);
}

function lastSpoken(splits: readonly SplitText[]): number {
  for (let index = splits.length - 1; index >= 0; index--) {
    if (splits[index].text) return index;
  }
  return -1;
}

function buildSegment(segment: Segment, running: boolean) {
  const splits = segment.runs.map(splitRun);
  const final = lastSpoken(splits);
  const interim = segment.runs.flatMap((run, index): InterimTextRun[] =>
    index < final && splits[index].text ? [{ id: run.id, text: splits[index].text, beforeTool: run.beforeTool }] : [],
  );
  if (!sameList(segment.interim, interim, sameRun)) segment.interim = interim;
  const shown = [...new Set([...segment.notices, ...splits.flatMap((split) => split.notices)])];
  if (!sameList(segment.shown, shown, (a, b) => a === b)) segment.shown = shown;
  const answer = final >= 0 ? segment.runs[final] : undefined;
  const timing = segmentTiming(segment, running);
  const failed = segment.failed || segment.status === "failed";
  const msg: ChatMessage = {
    id: segment.row.id,
    createdAt: segment.createdAt,
    ...(segment.track.turnId ? { turnId: segment.track.turnId } : {}),
    role: "assistant",
    content: final >= 0 ? splits[final].text : "",
    ...(segment.tools.length > 0 ? { toolCalls: segment.tools } : {}),
    ...(segment.blocks.length > 0 ? { reasoningBlocks: segment.blocks } : {}),
    ...(segment.interim.length > 0 ? { interimText: segment.interim } : {}),
    ...(answer && segment.tools.length > answer.beforeTool ? { answerBeforeTool: answer.beforeTool } : {}),
    ...(segment.shown.length > 0 ? { notices: segment.shown } : {}),
    ...(segment.turnChanges ? { turnChanges: segment.turnChanges } : {}),
    ...(failed ? { failed: true } : {}),
    ...(timing ? { turn: timing } : {}),
  };
  if (!sameMessage(segment.row.msg, msg)) segment.row.msg = msg;
}

function markOpenSegments(state: ProjectionState) {
  for (const track of state.turns.values()) {
    const segment = track.ended ? undefined : currentSegment(track);
    if (segment) markDirty(state, segment);
  }
}

function settle(state: ProjectionState, running: boolean) {
  if (state.running !== running) {
    markOpenSegments(state);
    state.running = running;
  }
  if (!running) {
    for (const row of state.rows) {
      if (row.segment) settleRunningTools(state, row.segment, "stopped", row.segment.endedAt ?? row.segment.createdAt);
    }
  }
  for (const segment of state.dirty) buildSegment(segment, running);
  state.dirty.clear();
}

function latestAssistantIndex(rows: readonly Row[]): number {
  for (let index = rows.length - 1; index >= 0; index--) {
    if (rows[index].msg.role === "assistant") return index;
  }
  return -1;
}

interface Waiting {
  readonly toolCallId: string | undefined;
}

function oldestWaiting(permissions: ReadonlyMap<string, Data>): Waiting | null {
  const oldest = permissions.values().next();
  return oldest.done ? null : { toolCallId: text(oldest.value.toolCallId) || undefined };
}

function renderRows(
  rows: readonly Row[],
  running: boolean,
  previousRendered: readonly RenderedMessage[],
  waiting: Waiting | null,
): RenderedMessage[] {
  const latest = latestAssistantIndex(rows);
  return rows.map((row, index) => {
    const live = running && index === rows.length - 1 && !row.segment?.track.ended;
    const isLatestAssistant = index === latest;
    const activity = live && row.segment?.part === "text" ? null : undefined;
    const approvalWaiting = live && waiting !== null;
    const approvalWaitingId = approvalWaiting ? waiting?.toolCallId : undefined;
    const previous = previousRendered[index];
    if (
      previous?.key === row.id && previous.msg === row.msg && previous.live === live
      && previous.isLatestAssistant === isLatestAssistant && previous.todos === row.todos
      && previous.activity === activity && Boolean(previous.approvalWaiting) === approvalWaiting
      && previous.approvalWaitingId === approvalWaitingId
    ) {
      return previous;
    }
    return {
      key: row.id,
      index,
      live,
      isLatestAssistant,
      msg: row.msg,
      ...(activity === null ? { activity } : {}),
      ...(approvalWaiting ? { approvalWaiting } : {}),
      ...(approvalWaitingId ? { approvalWaitingId } : {}),
      ...(row.msg.turn ? { turn: row.msg.turn } : {}),
      ...(row.todos ? { todos: row.todos } : {}),
    };
  });
}

function isAppendOnly(previousEvents: readonly AcpEvent[], events: readonly AcpEvent[]): boolean {
  if (previousEvents.length > events.length) return false;
  if (!previousEvents.length) return true;
  return previousEvents[0] === events[0] && previousEvents.at(-1) === events[previousEvents.length - 1];
}

export function createAcpProjector(root?: string | null) {
  const relative = relativeTo(root);
  let previousEvents: readonly AcpEvent[] = [];
  let rendered: RenderedMessage[] = [];
  let state = emptyState(relative);
  return (events: readonly AcpEvent[], running: boolean): RenderedMessage[] => {
    const appendOnly = isAppendOnly(previousEvents, events);
    if (!appendOnly) {
      state = emptyState(relative);
      rendered = [];
    }
    for (let position = appendOnly ? previousEvents.length : 0; position < events.length; position++) {
      applyEvent(state, events[position]);
    }
    settle(state, running);
    previousEvents = events;
    rendered = renderRows(state.rows, running, rendered, oldestWaiting(state.permissions));
    return rendered;
  };
}

export function projectAcpEvents(events: readonly AcpEvent[], running: boolean): RenderedMessage[] {
  return createAcpProjector()(events, running);
}
