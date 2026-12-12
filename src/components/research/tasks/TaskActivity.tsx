import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, CircleDot, Paperclip } from "lucide-react";
import { LiveActivityRow } from "@/components/ai/work/LiveActivityRow";
import { InterimTextRow } from "@/components/ai/work/reasoning-rows";
import { stretchItemNode, workRowItems } from "@/components/ai/work/turn-rows";
import { planWorkRows, type StretchItem } from "@/components/ai/work/work-groups";
import { WORK_LINE } from "@/components/ai/work/work-line";
import { WORK_BUTTON, WORK_LABEL, WorkIcon } from "@/components/ai/work/work-row";
import { useWorklogCatalog } from "@/components/ai/work/worklog-catalog";
import { cn } from "@/lib/utils";
import type { TaskArtifact } from "@/lib/research-tasks";
import type { ChatMessage, ReasoningBlockData, ToolEntry } from "@/store/chats";
import type { TaskTimelineItem } from "./task-timeline";

type WorkItem = Extract<TaskTimelineItem, { kind: "tool" | "reasoning" }>;
type SingleItem = Exclude<TaskTimelineItem, WorkItem>;

type ActivityBlock =
  | { readonly kind: "work"; readonly key: string; readonly items: WorkItem[] }
  | { readonly kind: "single"; readonly key: string; readonly item: SingleItem };

export interface TaskActivityRowsProps {
  readonly items: readonly TaskTimelineItem[];
  readonly live: boolean;
  readonly liveLabel: string;
  readonly scope: string;
  readonly taskError: string | null;
  readonly previewingPath: string | null;
  readonly onOpenArtifact: (artifact: TaskArtifact) => void;
}

function isWork(item: TaskTimelineItem): item is WorkItem {
  return item.kind === "tool" || item.kind === "reasoning";
}

function activityBlocks(items: readonly TaskTimelineItem[]): ActivityBlock[] {
  const blocks: ActivityBlock[] = [];
  let work: WorkItem[] | null = null;
  for (const item of items) {
    if (isWork(item)) {
      if (!work) {
        work = [];
        blocks.push({ kind: "work", key: `work:${item.key}`, items: work });
      }
      work.push(item);
    } else {
      work = null;
      blocks.push({ kind: "single", key: item.key, item });
    }
  }
  return blocks;
}

function shallowEqual(left: object, right: object): boolean {
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function sameItem(left: TaskTimelineItem, right: TaskTimelineItem): boolean {
  if (left === right) return true;
  if (left.key !== right.key || left.createdAt !== right.createdAt) return false;
  if (left.kind === "tool") return right.kind === "tool" && shallowEqual(left.tool, right.tool);
  if (left.kind === "artifact") return right.kind === "artifact" && shallowEqual(left.artifact, right.artifact);
  return right.kind === left.kind && "text" in right && left.text === right.text;
}

function sameItems(left: readonly TaskTimelineItem[], right: readonly TaskTimelineItem[]): boolean {
  return left.length === right.length && left.every((item, index) => sameItem(item, right[index]));
}

function thoughtMs(item: WorkItem, next: WorkItem | undefined): number | undefined {
  if (!next) return undefined;
  const ms = next.createdAt - item.createdAt;
  return ms > 0 ? ms : undefined;
}

function stretchMessage(key: string, items: readonly WorkItem[]): ChatMessage {
  const toolCalls: ToolEntry[] = [];
  const reasoningBlocks: ReasoningBlockData[] = [];
  items.forEach((item, index) => {
    if (item.kind === "tool") toolCalls.push(item.tool);
    else reasoningBlocks.push({ id: item.key, text: item.text, ms: thoughtMs(item, items[index + 1]), beforeTool: toolCalls.length });
  });
  return { id: key, role: "assistant", content: "", toolCalls, reasoningBlocks };
}

function runsTool(items: readonly WorkItem[]): boolean {
  return items.some((item) => item.kind === "tool" && item.tool.status === "running");
}

function liveTail(blocks: readonly ActivityBlock[]): boolean {
  const last = blocks.at(-1);
  if (last?.kind !== "work") return false;
  return last.items.at(-1)?.kind === "reasoning" || runsTool(last.items);
}

function isErrorMilestone(text: string, error: string | null): boolean {
  const value = text.trim();
  if (!value) return false;
  if (value === error?.trim()) return true;
  return /^error\b/i.test(value);
}

interface WorkStretchProps {
  readonly stretchKey: string;
  readonly items: readonly WorkItem[];
  readonly live: boolean;
  readonly scope: string;
}

const WorkStretch = memo(
  function WorkStretch({ stretchKey, items, live, scope }: WorkStretchProps) {
    const catalog = useWorklogCatalog();
    const msg = useMemo(() => stretchMessage(stretchKey, items), [stretchKey, items]);
    const plan = useMemo(() => {
      void catalog;
      return planWorkRows({ msg, live, activity: null, approvalWaiting: false, hasTodos: false });
    }, [catalog, live, msg]);
    const renderItem = useCallback(
      (item: StretchItem) => stretchItemNode(item, { working: live, expansionScope: scope }),
      [live, scope],
    );
    return (
      <>
        {workRowItems(plan, { working: live, expansionScope: scope, renderItem }).map((row) => (
          <div key={row.key} className="flex min-w-0 flex-col">
            {row.node}
          </div>
        ))}
      </>
    );
  },
  (previous, next) =>
    previous.stretchKey === next.stretchKey &&
    previous.live === next.live &&
    previous.scope === next.scope &&
    sameItems(previous.items, next.items),
);

function MilestoneRow({ text, failing }: Readonly<{ text: string; failing: boolean }>) {
  return (
    <div className={cn(WORK_LINE, "items-start")} data-testid="research-task-milestone" data-failing={failing || undefined}>
      <WorkIcon icon={failing ? AlertCircle : CircleDot} className={cn(failing && "text-destructive opacity-100")} />
      <span
        className={cn(
          "min-w-0 select-text break-words py-0.5",
          failing ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {text}
      </span>
    </div>
  );
}

function ArtifactRow({
  artifact,
  loading,
  onOpen,
}: Readonly<{ artifact: TaskArtifact; loading: boolean; onOpen: (artifact: TaskArtifact) => void }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  return (
    <button
      type="button"
      data-testid="research-task-artifact"
      disabled={loading}
      onClick={() => onOpen(artifact)}
      className={cn(WORK_BUTTON, "disabled:opacity-70")}
    >
      <WorkIcon icon={Paperclip} />
      <span className={WORK_LABEL}>
        {loading
          ? t(($) => $.researchTools.tasks.detail.loading)
          : t(($) => $.researchTools.tasks.detail.savedArtifact, { label: artifact.label })}
      </span>
    </button>
  );
}

interface SingleRowProps {
  readonly item: SingleItem;
  readonly live: boolean;
  readonly failing: boolean;
  readonly loadingArtifact: boolean;
  readonly onOpenArtifact: (artifact: TaskArtifact) => void;
}

const SingleRow = memo(
  function SingleRow({ item, live, failing, loadingArtifact, onOpenArtifact }: SingleRowProps) {
    if (item.kind === "message") return <InterimTextRow text={item.text} streaming={live} />;
    if (item.kind === "milestone") return <MilestoneRow text={item.text} failing={failing} />;
    return <ArtifactRow artifact={item.artifact} loading={loadingArtifact} onOpen={onOpenArtifact} />;
  },
  (previous, next) =>
    previous.live === next.live &&
    previous.failing === next.failing &&
    previous.loadingArtifact === next.loadingArtifact &&
    previous.onOpenArtifact === next.onOpenArtifact &&
    sameItem(previous.item, next.item),
);

export function TaskActivityRows({
  items,
  live,
  liveLabel,
  scope,
  taskError,
  previewingPath,
  onOpenArtifact,
}: TaskActivityRowsProps) {
  const blocks = activityBlocks(items);
  const working = live && !liveTail(blocks);
  return (
    <div data-testid="research-task-activity-rows" className="flex min-w-0 flex-col">
      {blocks.map((block, index) => {
        const last = live && index === blocks.length - 1;
        if (block.kind === "work") {
          const active = last || (live && runsTool(block.items));
          return <WorkStretch key={block.key} stretchKey={block.key} items={block.items} live={active} scope={scope} />;
        }
        const { item } = block;
        return (
          <SingleRow
            key={block.key}
            item={item}
            live={last}
            failing={item.kind === "milestone" && isErrorMilestone(item.text, taskError)}
            loadingArtifact={item.kind === "artifact" && previewingPath === item.artifact.path}
            onOpenArtifact={onOpenArtifact}
          />
        );
      })}
      {working ? <LiveActivityRow label={liveLabel} testId="research-task-working" /> : null}
    </div>
  );
}
