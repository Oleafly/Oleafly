import { type ReactNode, useEffect, useMemo } from "react";
import { MarkRail } from "@/components/ui/mark-rail";

const OUTLINE_RAIL_MAX_MARKS = 32;
export const OUTLINE_RAIL_ROOM = "2rem";
export const OUTLINE_RAIL_ROOM_PX = 32;

const MARK_REM = [0.875, 0.625, 0.375] as const;
const LENS_REM = 1.25;

interface Leveled {
  readonly level: number;
}

interface RailMarks {
  readonly depths: readonly number[];
  readonly shown: readonly number[];
  readonly markOf: readonly number[];
}

export function railMarks(items: readonly Leveled[], maxMarks = OUTLINE_RAIL_MAX_MARKS): RailMarks {
  if (items.length === 0) return { depths: [], shown: [], markOf: [] };
  const base = Math.min(...items.map((item) => item.level));
  const depths = items.map((item) => Math.min(2, item.level - base));
  const within = (deepest: number) => depths.filter((depth) => depth <= deepest).length <= maxMarks;
  const deepest = [2, 1].find(within) ?? 0;
  const shown: number[] = [];
  const markOf = depths.map((depth, index) => {
    if (depth <= deepest) shown.push(index);
    return shown.length - 1;
  });
  return { depths, shown, markOf };
}

export interface OutlineRailRow {
  readonly label: string;
  readonly ariaLabel?: string;
  readonly detail?: ReactNode;
}

interface OutlineRailProps<Item extends Leveled> {
  readonly items: readonly Item[];
  readonly itemKey: (item: Item) => string;
  readonly row: (item: Item, index: number) => OutlineRailRow;
  readonly excerpt: (item: Item, index: number) => string;
  readonly onSelect: (item: Item, index: number) => void;
  readonly activeIndex: number;
  readonly title: string;
  readonly hidden?: boolean;
  readonly top?: number;
  readonly onPointedChange?: (pointed: boolean) => void;
  readonly onShownChange?: (shown: boolean) => void;
}

export function OutlineRail<Item extends Leveled>({
  items,
  itemKey,
  row,
  excerpt,
  onSelect,
  activeIndex,
  title,
  hidden = false,
  top = 0,
  onPointedChange,
  onShownChange,
}: OutlineRailProps<Item>) {
  const { depths, shown, markOf } = useMemo(() => railMarks(items), [items]);
  const visible = !hidden && shown.length >= 2;

  useEffect(() => {
    onShownChange?.(visible);
    if (!visible) onPointedChange?.(false);
  }, [visible, onPointedChange, onShownChange]);

  if (!visible) return null;
  const rows = shown.map((index) => row(items[index], index));

  return (
    <div
      data-testid="outline-rail"
      className="pointer-events-none absolute right-2.5 bottom-0 z-10 flex items-center"
      style={{ top }}
    >
      <MarkRail
        label={title}
        edge="right"
        marks={rows.map((entry, mark) => ({
          key: itemKey(items[shown[mark]]),
          label: entry.ariaLabel ?? entry.label,
        }))}
        current={activeIndex < 0 ? -1 : markOf[activeIndex]}
        width={(mark, lens) => (mark === lens ? LENS_REM : MARK_REM[depths[shown[mark]]])}
        preview={(mark) => ({
          title: rows[mark].label,
          detail: rows[mark].detail,
          body: excerpt(items[shown[mark]], shown[mark]),
        })}
        onSelect={(mark) => onSelect(items[shown[mark]], shown[mark])}
        onPointedChange={onPointedChange}
        className="rounded-md py-2 hover:bg-background/85"
        markClassName="w-5.5 pr-1 transition-[width] duration-150 group-hover/rail:w-7 group-focus-within/rail:w-7 motion-reduce:transition-none"
      />
    </div>
  );
}
