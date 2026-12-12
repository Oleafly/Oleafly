import { memo, useId, type ReactNode } from "react";
import { Brain } from "lucide-react";
import { usePersistentExpansion } from "@/components/ai/activity/expansion-state";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import { useDisplayText } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import { LiveActivityRow, shineIcon, SweepLabel, useOnScreen } from "./LiveActivityRow";
import type { ToolRowKind } from "./tool-kind";
import type { StretchItem } from "./work-groups";
import { KIND_ICONS } from "./work-icons";
import { WORK_ICON } from "./work-line";
import { WORK_REVEAL } from "./work-row";

const LIVE_BUTTON =
  "group/row flex w-full min-w-0 select-none flex-col items-start rounded-md px-0.5 text-left text-sm leading-relaxed transition-colors focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:**:text-focus-foreground";
const LIVE_LINE = "flex min-h-6 max-w-full min-w-0 items-center gap-1.5";

interface LiveToolRowProps {
  readonly label: string;
  readonly kind: ToolRowKind;
  readonly thinking: boolean;
  readonly thought: string | null;
  readonly shining: boolean;
  readonly items: readonly StretchItem[];
  readonly expansionKey?: string;
  readonly renderItem: (item: StretchItem) => ReactNode;
}

function sameItem(left: StretchItem, right: StretchItem): boolean {
  if (left.key !== right.key) return false;
  if (left.type === "tool" && right.type === "tool") return left.entry === right.entry && left.model === right.model;
  return left.type === "thought" && right.type === "thought" && left.block === right.block && left.active === right.active;
}

function sameProps(left: LiveToolRowProps, right: LiveToolRowProps): boolean {
  return (
    left.label === right.label &&
    left.kind === right.kind &&
    left.thinking === right.thinking &&
    left.thought === right.thought &&
    left.shining === right.shining &&
    left.expansionKey === right.expansionKey &&
    left.renderItem === right.renderItem &&
    left.items.length === right.items.length &&
    left.items.every((item, index) => sameItem(item, right.items[index]))
  );
}

export const LiveToolRow = memo(function LiveToolRow({
  label,
  kind,
  thinking,
  thought,
  shining,
  items,
  expansionKey,
  renderItem,
}: LiveToolRowProps) {
  const displayText = useDisplayText();
  const [open, setOpen] = usePersistentExpansion(expansionKey, false);
  const [rowRef, onScreen] = useOnScreen<HTMLButtonElement>();
  const listId = useId();
  if (items.length === 0) {
    return (
      <div data-testid="thinking-row" className="flex min-w-0 flex-col">
        <LiveActivityRow label={label} />
      </div>
    );
  }
  const animate = shining && onScreen;
  const Icon = thinking ? Brain : KIND_ICONS[kind];
  return (
    <div data-testid="live-tool-row" data-live-shining={animate || undefined} className="flex min-w-0 flex-col">
      <button
        ref={rowRef}
        type="button"
        aria-controls={listId}
        aria-expanded={open}
        onClick={(event) => {
          holdChatAnchor(event.currentTarget);
          setOpen((value) => !value);
        }}
        className={LIVE_BUTTON}
      >
        {thought && !open && (
          <span className={LIVE_LINE}>
            <span className={WORK_ICON}>
              <Brain aria-hidden className="size-4 opacity-70" />
            </span>
            <span className="line-clamp-4 min-w-0 text-muted-foreground">{displayText(thought)}</span>
          </span>
        )}
        <span className={LIVE_LINE}>
          <span className={WORK_ICON}>
            <Icon aria-hidden className={cn("size-4", shineIcon(animate))} />
          </span>
          <SweepLabel label={label} animate={animate} />
        </span>
      </button>
      {open && (
        <div id={listId} className={cn("flex min-w-0 flex-col", WORK_REVEAL)}>
          {items.map(renderItem)}
        </div>
      )}
    </div>
  );
}, sameProps);
