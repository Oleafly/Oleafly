import {
  memo,
  useCallback,
  useId,
  useMemo,
  useState,
  type MemoExoticComponent,
  type ReactElement,
  type ReactNode,
} from "react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ChatMessage, TurnTiming } from "@/store/chats";
import type { AgentTodo } from "@/store/agent-todos";
import { usePersistentExpansion } from "@/components/ai/activity/expansion-state";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import { turnTiming } from "@/components/ai/turn-timing";
import type { ResearchChatActions } from "@/lib/chat-activity";
import { cn } from "@/lib/utils";
import { formatWorkDuration } from "./duration";
import { ElapsedTime } from "./ElapsedTime";
import {
  scopedExpansionKey,
  stretchItemNode,
  workRowItems,
  type TurnWorkSegment,
  type WorkRowItem,
} from "./turn-rows";
import { planWorkRows, type StretchItem, type WorkSide } from "./work-groups";
import { WORK_REVEAL } from "./work-row";
import { useWorklogCatalog } from "./worklog-catalog";

interface TurnWorkProps {
  msg: ChatMessage;
  live: boolean;
  latest?: boolean;
  turn?: TurnTiming;
  todos?: readonly AgentTodo[];
  actions?: ResearchChatActions;
  expansionScope?: string;
  segment?: TurnWorkSegment;
  activity?: string | null;
  approvalWaiting?: boolean;
  approvalWaitingId?: string;
}

type Translate = TFunction<["common", "ai"]>;

const DURATION_MARK = "\uE000";
const HEADER_FRAME = "border-b border-border/60 pb-2 pt-1";
const HEADER_LINE = "flex h-6 items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-muted-foreground tabular-nums";

function stoppedTurn(timing: TurnTiming): boolean {
  return timing.status === "stopped" || timing.status === "cancelled";
}

function foldLabel(t: Translate, timing: TurnTiming): string {
  const duration = timing.workMs ? formatWorkDuration(timing.workMs) : null;
  if (stoppedTurn(timing)) {
    return duration
      ? t(($) => $.ai.chat.timeline.stoppedAfter, { duration })
      : t(($) => $.ai.chat.timeline.stoppedResponse);
  }
  if (timing.continued) {
    return duration ? t(($) => $.ai.chat.timeline.continuedFor, { duration }) : t(($) => $.ai.chat.timeline.continued);
  }
  return duration ? t(($) => $.ai.chat.timeline.workedFor, { duration }) : t(($) => $.ai.chat.timeline.worked);
}

export function WorkingLabel({ since }: Readonly<{ since: number | null }>) {
  const { t } = useTranslation(["common", "ai"]);
  if (since === null) return <>{t(($) => $.ai.chat.timeline.working)}</>;
  const [before, after = ""] = t(($) => $.ai.chat.timeline.workingFor, { duration: DURATION_MARK }).split(
    DURATION_MARK,
  );
  return (
    <>
      {before}
      <ElapsedTime since={since} />
      {after}
    </>
  );
}

function WorkingHeader({ since }: Readonly<{ since: number | null }>) {
  return (
    <div data-testid="working-header" className={HEADER_FRAME}>
      <p className={HEADER_LINE}>
        <span className="truncate">
          <WorkingLabel since={since} />
        </span>
      </p>
    </div>
  );
}

function FoldHeader({
  label,
  open,
  controls,
  onToggle,
}: Readonly<{ label: string; open: boolean; controls: string; onToggle: () => void }>) {
  return (
    <div className={HEADER_FRAME}>
      <button
        type="button"
        data-testid="worked-steps-toggle"
        aria-controls={controls}
        aria-expanded={open}
        onClick={(event) => {
          holdChatAnchor(event.currentTarget);
          onToggle();
        }}
        className={cn(
          HEADER_LINE,
          "max-w-full transition-colors hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground",
        )}
      >
        <span className="truncate">{label}</span>
        <ChevronRight
          aria-hidden
          className={cn("size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90")}
        />
      </button>
    </div>
  );
}

function visibleRows(rows: readonly WorkRowItem[], hidden: boolean, revealed: boolean): ReactNode[] {
  return rows.flatMap<ReactNode>((row) => {
    if (hidden && !row.kept) return [];
    return [
      <div key={row.key} className={cn("flex min-w-0 flex-col", revealed && !row.kept && WORK_REVEAL)}>
        {row.node}
      </div>,
    ];
  });
}

function useRevealed(open: boolean, chosen: boolean): boolean {
  const [seen, setSeen] = useState(open);
  const [revealed, setRevealed] = useState(false);
  if (seen !== open) {
    setSeen(open);
    if (open && chosen) setRevealed(true);
  }
  return revealed;
}

function sameTurn(left: TurnTiming | undefined, right: TurnTiming | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.startedAt === right.startedAt &&
    left.endedAt === right.endedAt &&
    left.workMs === right.workMs &&
    left.status === right.status &&
    left.continued === right.continued
  );
}

function sameProps(left: Readonly<TurnWorkProps>, right: Readonly<TurnWorkProps>): boolean {
  return (
    left.msg === right.msg &&
    left.live === right.live &&
    left.latest === right.latest &&
    left.todos === right.todos &&
    left.actions === right.actions &&
    left.expansionScope === right.expansionScope &&
    left.segment === right.segment &&
    left.activity === right.activity &&
    left.approvalWaiting === right.approvalWaiting &&
    left.approvalWaitingId === right.approvalWaitingId &&
    sameTurn(left.turn, right.turn)
  );
}

const SEGMENT_SIDE: Readonly<Record<TurnWorkSegment, WorkSide | null>> = {
  all: null,
  beforeAnswer: "before",
  afterAnswer: "after",
};

function foldControls(
  segment: TurnWorkSegment,
  foldKey: string | undefined,
  msg: ChatMessage,
  list: { readonly base: string; readonly id: string },
): string {
  const trailing = segment === "beforeAnswer" && Boolean(foldKey) && msg.answerBeforeTool !== undefined;
  return trailing ? `${list.id} ${list.base}:after` : list.id;
}

function TurnWorkBody({
  msg,
  live,
  latest = false,
  turn,
  todos,
  actions,
  expansionScope,
  segment = "all",
  activity,
  approvalWaiting = false,
  approvalWaitingId,
}: Readonly<TurnWorkProps>): ReactElement | null {
  const { t } = useTranslation(["common", "ai"]);
  const catalog = useWorklogCatalog();
  const timing = turn ?? turnTiming([msg], 0, live);
  const working = live || timing.status === "running";
  const foldKey = scopedExpansionKey(expansionScope ?? msg.id, "steps");
  const [open, setOpen, chosen] = usePersistentExpansion(foldKey, stoppedTurn(timing) && latest);
  const revealed = useRevealed(open, chosen);
  const ownId = useId();
  const hasTodos = Boolean(todos?.length);
  const assistant = msg.role === "assistant";
  const plan = useMemo(() => {
    void catalog;
    return assistant ? planWorkRows({ msg, live: working, activity, approvalWaiting, approvalWaitingId, hasTodos }) : [];
  }, [assistant, msg, working, activity, approvalWaiting, approvalWaitingId, hasTodos, catalog]);
  const renderItem = useCallback(
    (item: StretchItem) => stretchItemNode(item, { working, actions, expansionScope }),
    [working, actions, expansionScope],
  );
  if (!assistant || (segment === "afterAnswer" && msg.answerBeforeTool === undefined)) return null;
  const listBase = foldKey ?? ownId;
  const listId = `${listBase}:${segment === "afterAnswer" ? "after" : "before"}`;
  const side = SEGMENT_SIDE[segment];
  const start = segment !== "afterAnswer";
  const folded = !working && timing.status !== "failed" && plan.some((item) => !item.kept);
  const rows = workRowItems(side ? plan.filter((item) => item.side === side) : plan, {
    working,
    actions,
    expansionScope,
    todos,
    renderItem,
  });
  const shown = visibleRows(rows, folded && !open && (Boolean(foldKey) || start), revealed);
  let header: ReactNode = null;
  if (start && working) header = <WorkingHeader since={timing.startedAt} />;
  else if (start && folded) {
    header = (
      <FoldHeader
        label={foldLabel(t, timing)}
        open={open}
        controls={foldControls(segment, foldKey, msg, { base: listBase, id: listId })}
        onToggle={() => setOpen((value) => !value)}
      />
    );
  }
  if (!header && shown.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col" data-turn-work={segment}>
      {header}
      {shown.length > 0 && (
        <div id={listId} className={cn("flex min-w-0 flex-col", header && "pt-1")}>
          {shown}
        </div>
      )}
    </div>
  );
}

export const TurnWork: MemoExoticComponent<(props: TurnWorkProps) => ReactElement | null> = memo(
  TurnWorkBody,
  sameProps,
);
