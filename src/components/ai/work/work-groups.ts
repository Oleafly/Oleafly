import { lastFinishedPicture } from "@/components/ai/activity/ToolPicture";
import { i18n } from "@/i18n";
import type { ChatMessage, InterimTextRun, ReasoningBlockData, SubagentEntry, ToolEntry } from "@/store/chats";
import type { ToolRowKind } from "./tool-kind";
import { liveRowLabel, summarizeGroup, thoughtSummary, toolRowModel, type ToolRowModel, type WorklogT } from "./tool-labels";
import { fieldsOf, parseJson, textOf } from "./tool-view";

export type WorkSide = "before" | "after";
export type ApprovalOutcome = NonNullable<ToolEntry["approvalOutcome"]>;
export type GroupGlyph = ToolRowKind | "mixed";

interface ToolItem {
  readonly type: "tool";
  readonly key: string;
  readonly entry: ToolEntry;
  readonly index: number;
  readonly model: ToolRowModel;
}

interface ThoughtItem {
  readonly type: "thought";
  readonly key: string;
  readonly block: ReasoningBlockData;
  readonly index: number;
  readonly active: boolean;
}

export type StretchItem = ToolItem | ThoughtItem;

interface PlanBase {
  readonly key: string;
  readonly kept: boolean;
  readonly side: WorkSide;
}

export type WorkRowPlan =
  | (PlanBase & { readonly type: "todo" })
  | (PlanBase & Omit<ToolItem, "key"> & { readonly waiting: boolean })
  | (PlanBase & {
      readonly type: "group";
      readonly items: readonly StretchItem[];
      readonly models: readonly ToolRowModel[];
      readonly summary: string;
      readonly glyph: GroupGlyph;
    })
  | (PlanBase & {
      readonly type: "live";
      readonly items: readonly StretchItem[];
      readonly models: readonly ToolRowModel[];
      readonly labelled: ToolItem;
      readonly label: string;
      readonly thinking: boolean;
      readonly thought: string | null;
      readonly shining: boolean;
    })
  | (PlanBase & Omit<ThoughtItem, "key">)
  | (PlanBase & { readonly type: "interim"; readonly run: InterimTextRun })
  | (PlanBase & { readonly type: "approval"; readonly entry: ToolEntry; readonly outcome: ApprovalOutcome })
  | (PlanBase & { readonly type: "notice"; readonly entry: ToolEntry; readonly index: number })
  | (PlanBase & { readonly type: "subagent"; readonly subagent: SubagentEntry })
  | (PlanBase & { readonly type: "picture"; readonly entry: ToolEntry })
  | (PlanBase & { readonly type: "thinking"; readonly label: string });

export interface WorkPlanInput {
  msg: ChatMessage;
  live: boolean;
  activity: string | null | undefined;
  approvalWaiting: boolean;
  approvalWaitingId?: string;
  hasTodos: boolean;
}

type SequenceItem =
  | { readonly type: "thought"; readonly side: WorkSide; readonly block: ReasoningBlockData; readonly index: number }
  | { readonly type: "interim"; readonly side: WorkSide; readonly run: InterimTextRun }
  | { readonly type: "tool"; readonly side: WorkSide; readonly entry: ToolEntry; readonly index: number };

interface Run {
  readonly side: WorkSide;
  readonly items: StretchItem[];
}

const fixedT = new Map<string, WorklogT>();

function worklogT(): WorklogT {
  const language = i18n.language;
  let t = fixedT.get(language);
  if (!t) {
    t = i18n.getFixedT(language, "worklog");
    fixedT.set(language, t);
  }
  return t;
}

export function thinkingRowShown(input: {
  live: boolean;
  activity: string | null | undefined;
  liveRowShown: boolean;
  approvalWaiting: boolean;
}): boolean {
  return input.live && input.activity !== null && !input.liveRowShown && !input.approvalWaiting;
}

function reasoningActive(block: ReasoningBlockData, live: boolean): boolean {
  return live && block.ms === undefined;
}

function shownBlocks(msg: ChatMessage, live: boolean): ReasoningBlockData[] {
  const blocks =
    msg.reasoningBlocks ?? (msg.reasoning ? [{ text: msg.reasoning, ms: msg.reasoningMs, beforeTool: 0 }] : []);
  return blocks.filter((block) => reasoningActive(block, live) || block.text.trim() !== "");
}

function toolKey(entry: ToolEntry, index: number): string {
  return `tool:${entry.id ?? `legacy-${index}`}`;
}

function blockKey(block: ReasoningBlockData, index: number): string {
  return `reasoning:${block.id ?? `legacy-${index}`}`;
}

function sequenceOf(msg: ChatMessage, live: boolean): SequenceItem[] {
  const tools = msg.toolCalls ?? [];
  const cut = msg.answerBeforeTool === undefined ? undefined : Math.min(Math.max(0, msg.answerBeforeTool), tools.length);
  const anchorSide = (position: number): WorkSide => (cut !== undefined && position > cut ? "after" : "before");
  const toolSide = (index: number): WorkSide => (cut !== undefined && index >= cut ? "after" : "before");
  const blocks = shownBlocks(msg, live);
  const interim = (msg.interimText ?? []).filter((run) => run.text.trim() !== "");
  const sequence: SequenceItem[] = [];
  for (let position = 0; position <= tools.length; position++) {
    blocks.forEach((block, index) => {
      if (Math.min(block.beforeTool, tools.length) === position) {
        sequence.push({ type: "thought", side: anchorSide(position), block, index });
      }
    });
    for (const run of interim) {
      if (Math.min(run.beforeTool, tools.length) === position) sequence.push({ type: "interim", side: anchorSide(position), run });
    }
    if (position < tools.length) sequence.push({ type: "tool", side: toolSide(position), entry: tools[position], index: position });
  }
  return sequence;
}

function spawnedId(entry: ToolEntry): string | undefined {
  return textOf(fieldsOf(parseJson(entry.output))?.id);
}

const NEVER_GATED: ReadonlySet<ToolRowKind> = new Set(["agent", "subagent", "todo", "thought"]);

function awaitsApproval(entry: ToolEntry, model: ToolRowModel): boolean {
  return (
    model.status === "running" &&
    entry.approval === undefined &&
    entry.kind !== "compaction" &&
    !NEVER_GATED.has(model.kind)
  );
}

function gatedIndex(
  tools: readonly ToolEntry[],
  models: ReadonlyMap<number, ToolRowModel>,
  waitingId: string | undefined,
): number {
  if (waitingId !== undefined) {
    const exact = tools.findIndex((entry) => entry.id === waitingId);
    return exact >= 0 && models.get(exact)?.status === "running" ? exact : -1;
  }
  for (const [index, model] of models) if (awaitsApproval(tools[index], model)) return index;
  return -1;
}

function runsTool(run: Run): boolean {
  return run.items.some((item) => item.type === "tool" && item.model.status === "running");
}

function glyphOf(models: readonly ToolRowModel[]): GroupGlyph {
  const kinds = new Set(models.filter((model) => model.kind !== "thought").map((model) => model.kind));
  if (kinds.size === 0) return "thought";
  return kinds.size === 1 ? [...kinds][0] : "mixed";
}

function groupKey(items: readonly StretchItem[]): string {
  const tool = items.find((item): item is ToolItem => item.type === "tool");
  if (tool) return `group:${tool.entry.id ?? `legacy-${tool.index}`}`;
  return `group:${items[0].key}`;
}

function newestTool(items: readonly StretchItem[]): ToolItem | null {
  const tools = items.filter((item): item is ToolItem => item.type === "tool");
  return tools.filter((item) => item.model.status === "running").at(-1) ?? tools.at(-1) ?? null;
}

export function thoughtLine(text: string): string | null {
  const heading = /^\s*\*\*(.+?)\*\*/.exec(text)?.[1];
  const first = text.trim().split("\n")[0];
  const line = heading ?? /^.*?[.!?\u3002](?=\s|$)/u.exec(first)?.[0] ?? first;
  const plain = line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*?)(?=\S)([^*]*?[^\s*])\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}_])(__?)(?=\S)([^_]*?[^\s_])\2(?![\p{L}\p{N}_])/gu, "$1$3")
    .replace(/^[-+>#\s]+/, "")
    .trim();
  return plain ? plain : null;
}

function settledRun(run: Run, t: WorklogT): WorkRowPlan[] {
  const tools = run.items.filter((item): item is ToolItem => item.type === "tool");
  const thoughts = run.items.filter((item): item is ThoughtItem => item.type === "thought");
  if (tools.length === 1 && thoughts.length === 0) {
    const { key, ...item } = tools[0];
    return [{ ...item, key, kept: false, side: run.side, waiting: false }];
  }
  if (tools.length === 0 && thoughts.length === 1) {
    const { key, ...item } = thoughts[0];
    return [{ ...item, key, kept: false, side: run.side }];
  }
  const models = tools.map((item) => item.model);
  return [
    {
      type: "group",
      key: groupKey(run.items),
      kept: false,
      side: run.side,
      items: run.items,
      models,
      summary: tools.length === 0 ? thoughtSummary(thoughts.length, t) : summarizeGroup(models, t),
      glyph: glyphOf(models),
    },
  ];
}

function liveRun(run: Run, key: string, approvalWaiting: boolean, t: WorklogT): WorkRowPlan[] {
  const thoughts = run.items.filter((item): item is ThoughtItem => item.type === "thought");
  const labelled = newestTool(run.items);
  if (!labelled) {
    return thoughts.map(({ key: itemKey, ...item }) => ({ ...item, key: itemKey, kept: false, side: run.side }));
  }
  const last = run.items.at(-1);
  const thinkingNow = labelled.model.status !== "running" && last?.type === "thought" && last.active;
  const newestThought = thoughts.at(-1);
  return [
    {
      type: "live",
      key,
      kept: false,
      side: run.side,
      items: run.items,
      models: run.items.filter((item): item is ToolItem => item.type === "tool").map((item) => item.model),
      labelled,
      label: thinkingNow ? i18n.t(($) => $.ai.chat.timeline.thinking) : liveRowLabel(labelled.entry, labelled.model, t),
      thinking: thinkingNow,
      thought: newestThought && !thinkingNow ? thoughtLine(newestThought.block.text) : null,
      shining: !approvalWaiting,
    },
  ];
}

type Segment = { readonly plan: WorkRowPlan } | { readonly run: Run };
type ToolSequenceItem = Extract<SequenceItem, { type: "tool" }>;

interface ToolContext {
  readonly models: ReadonlyMap<number, ToolRowModel>;
  readonly gated: number;
  readonly subagents: readonly SubagentEntry[];
  readonly placed: Set<string>;
  readonly latestCompaction: number;
}

interface SegmentState {
  readonly segments: Segment[];
  run: Run | null;
}

function flushRun(state: SegmentState): void {
  if (state.run && state.run.items.length > 0) state.segments.push({ run: state.run });
  state.run = null;
}

function pushStandalone(state: SegmentState, plan: WorkRowPlan): void {
  flushRun(state);
  state.segments.push({ plan });
}

function pushStretch(state: SegmentState, side: WorkSide, item: StretchItem): void {
  state.run ??= { side, items: [] };
  state.run.items.push(item);
}

function placeTool(state: SegmentState, item: ToolSequenceItem, context: ToolContext): void {
  const { entry, index, side } = item;
  const model = context.models.get(index) as ToolRowModel;
  if (model.hiddenInChat) return;
  const id = entry.id ?? `legacy-${index}`;
  if (entry.approvalOutcome && (entry.kind === "approval" || entry.approvalOutcome !== "approved")) {
    pushStandalone(state, { type: "approval", key: `approval:${id}`, kept: false, side, entry, outcome: entry.approvalOutcome });
  }
  if (entry.kind === "approval") return;
  if (entry.kind === "compaction") {
    pushStandalone(state, { type: "notice", key: `notice:${id}`, kept: index === context.latestCompaction, side, entry, index });
    return;
  }
  const spawned = model.kind === "subagent" ? context.subagents.find((agent) => agent.id === spawnedId(entry)) : undefined;
  if (spawned) {
    context.placed.add(spawned.id);
    pushStandalone(state, { type: "subagent", key: `subagent:${spawned.id}`, kept: true, side, subagent: spawned });
    return;
  }
  const waiting = index === context.gated;
  if (model.standalone || waiting) {
    pushStandalone(state, { type: "tool", key: toolKey(entry, index), kept: model.standalone, side, entry, index, model, waiting });
    return;
  }
  pushStretch(state, side, { type: "tool", key: toolKey(entry, index), entry, index, model });
}

function workSegments(msg: ChatMessage, live: boolean, context: ToolContext): Segment[] {
  const state: SegmentState = { segments: [], run: null };
  for (const item of sequenceOf(msg, live)) {
    if (state.run && state.run.side !== item.side) flushRun(state);
    if (item.type === "interim") {
      pushStandalone(state, { type: "interim", key: `interim:${item.run.id}`, kept: false, side: item.side, run: item.run });
    } else if (item.type === "thought") {
      pushStretch(state, item.side, {
        type: "thought",
        key: blockKey(item.block, item.index),
        block: item.block,
        index: item.index,
        active: reasoningActive(item.block, live),
      });
    } else {
      placeTool(state, item, context);
    }
  }
  flushRun(state);
  return state.segments;
}

function liveStretchOf(segments: readonly Segment[], live: boolean, activity: string | null | undefined): Run | null {
  const trailing = segments.at(-1);
  const trailingRun = trailing && "run" in trailing ? trailing.run : null;
  return live && trailingRun && (activity !== null || runsTool(trailingRun)) ? trailingRun : null;
}

function segmentPlans(
  segments: readonly Segment[],
  live: { readonly stretch: Run | null; readonly key: string },
  approvalWaiting: boolean,
  t: WorklogT,
): WorkRowPlan[] {
  return segments.flatMap((segment) => {
    if ("plan" in segment) return [segment.plan];
    if (segment.run === live.stretch) return liveRun(segment.run, live.key, approvalWaiting, t);
    if (runsTool(segment.run)) return liveRun(segment.run, groupKey(segment.run.items), approvalWaiting, t);
    return settledRun(segment.run, t);
  });
}

function closingRows(tools: readonly ToolEntry[], context: ToolContext, live: boolean, side: WorkSide): WorkRowPlan[] {
  const rows: WorkRowPlan[] = [];
  if (!live) {
    for (const entry of lastFinishedPicture(tools)) {
      rows.push({ type: "picture", key: `picture:${entry.id ?? tools.indexOf(entry)}`, kept: true, side, entry });
    }
  }
  for (const subagent of context.subagents) {
    if (!context.placed.has(subagent.id)) rows.push({ type: "subagent", key: `subagent:${subagent.id}`, kept: true, side, subagent });
  }
  return rows;
}

export function planWorkRows(input: WorkPlanInput): readonly WorkRowPlan[] {
  const { msg, live, activity, approvalWaitingId, hasTodos } = input;
  const approvalWaiting = input.approvalWaiting || approvalWaitingId !== undefined;
  const t = worklogT();
  const tools = msg.toolCalls ?? [];
  const models = new Map<number, ToolRowModel>();
  for (const [index, entry] of tools.entries()) models.set(index, toolRowModel(entry, { live, t }));
  const context: ToolContext = {
    models,
    gated: live && approvalWaiting ? gatedIndex(tools, models, approvalWaitingId) : -1,
    subagents: msg.subagents ?? [],
    placed: new Set<string>(),
    latestCompaction: tools.reduce((latest, entry, index) => (entry.kind === "compaction" ? index : latest), -1),
  };
  const segments = workSegments(msg, live, context);
  const liveKey = `live:${msg.id ?? "message"}`;
  const endSide: WorkSide = msg.answerBeforeTool === undefined ? "before" : "after";
  const plan: WorkRowPlan[] = [
    ...(hasTodos ? [{ type: "todo" as const, key: "todos", kept: false, side: "before" as const }] : []),
    ...segmentPlans(segments, { stretch: liveStretchOf(segments, live, activity), key: liveKey }, approvalWaiting, t),
    ...closingRows(tools, context, live, endSide),
  ];
  const liveRowShown = plan.some((item) => item.key === liveKey || (item.type === "thought" && item.active));
  if (thinkingRowShown({ live, activity, liveRowShown, approvalWaiting })) {
    plan.push({
      type: "thinking",
      key: liveKey,
      kept: false,
      side: endSide,
      label: activity ?? i18n.t(($) => $.ai.chat.timeline.thinking),
    });
  }
  return plan;
}
