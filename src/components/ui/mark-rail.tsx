import { ChevronDown, ChevronUp } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn, FROSTED } from "@/lib/utils";

const ROW_PX = 10;
const MIN_ROW_PX = 8;
const PAGE = 0.8;
const NO_VIEW = { top: 0, height: 0, content: 0 };

export interface RailMark {
  readonly key: string | number;
  readonly label: string;
}

export interface RailPreview {
  readonly title: ReactNode;
  readonly detail?: ReactNode;
  readonly body?: string;
}

interface MarkRailProps {
  readonly label: string;
  readonly marks: readonly RailMark[];
  readonly current: number;
  readonly edge: "left" | "right";
  readonly width: (mark: number, lens: number | null) => number;
  readonly preview: (mark: number) => RailPreview | null;
  readonly onSelect: (mark: number) => void;
  readonly onPointedChange?: (pointed: boolean) => void;
  readonly rowHeight?: number;
  readonly className?: string;
  readonly markClassName?: string;
}

function PreviewCard({
  preview,
  edge,
  top,
}: Readonly<{ preview: RailPreview; edge: MarkRailProps["edge"]; top: number }>) {
  return (
    <div
      data-testid="rail-preview"
      style={{ top }}
      className={cn(
        "pointer-events-none absolute z-30 w-80 max-w-[70vw] -translate-y-1/2 rounded-xl border p-3 text-xs shadow-lg",
        edge === "left" ? "left-full ml-2" : "right-full mr-2",
        FROSTED,
      )}
    >
      <div className="flex items-center gap-2 font-medium text-foreground">
        <span className="min-w-0 flex-1 truncate">{preview.title}</span>
        {preview.detail}
      </div>
      {preview.body && (
        <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">{preview.body}</p>
      )}
    </div>
  );
}

function MoreMarks({
  side,
  edge,
  more,
  onClick,
}: Readonly<{ side: "above" | "below"; edge: MarkRailProps["edge"]; more: boolean; onClick: () => void }>) {
  const Icon = side === "above" ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      data-testid={`rail-more-${side}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "mx-px my-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground",
        edge === "left" ? "self-start" : "self-end",
        !more && "invisible",
      )}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

function useListView(marks: number) {
  const list = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(NO_VIEW);
  const measure = useCallback(() => {
    if (!list.current) return;
    const { scrollTop: top, clientHeight: height, scrollHeight: content } = list.current;
    setView((last) => (last.top === top && last.height === height && last.content === content ? last : { top, height, content }));
  }, []);
  useLayoutEffect(() => {
    if (!list.current) return;
    const sizes = new ResizeObserver(measure);
    sizes.observe(list.current);
    return () => sizes.disconnect();
  }, [measure]);
  useLayoutEffect(() => {
    if (marks > 0) measure();
  }, [marks, measure]);
  return { list, view, measure, pitch: marks > 0 ? view.content / marks : 0 };
}

function tone(position: number, current: number, lens: number | null): string {
  if (position === current) return "bg-primary";
  return position === lens ? "bg-foreground/70" : "bg-muted-foreground/40";
}

export function MarkRail({
  label,
  marks,
  current,
  edge,
  width,
  preview,
  onSelect,
  onPointedChange,
  rowHeight = ROW_PX,
  className,
  markClassName,
}: MarkRailProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [roving, setRoving] = useState(0);
  const [inside, setInside] = useState(false);
  const { list, view, measure, pitch } = useListView(marks.length);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const pointedAt = hovered ?? focused;
  const lens = pointedAt !== null && pointedAt < marks.length ? pointedAt : null;
  const pointed = lens !== null;
  const card = lens === null ? null : preview(lens);

  useEffect(() => {
    onPointedChange?.(pointed);
  }, [onPointedChange, pointed]);

  const following = !inside && focused === null && current >= 0;
  const centred = (current + 0.5) * pitch - view.height / 2;
  useLayoutEffect(() => {
    if (following && list.current) list.current.scrollTop = centred;
  }, [centred, following, list]);

  const hiddenBelow = view.content - view.height - view.top;
  const overflowing = view.content - view.height > 1;
  const page = (direction: number) =>
    list.current?.scrollBy({
      top: direction * view.height * PAGE,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });

  const moveTo = (position: number) => {
    const next = Math.max(0, Math.min(marks.length - 1, position));
    setRoving(next);
    buttons.current[next]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, position: number) => {
    if (event.key === "ArrowDown") moveTo(position + 1);
    else if (event.key === "ArrowUp") moveTo(position - 1);
    else if (event.key === "Home") moveTo(0);
    else if (event.key === "End") moveTo(marks.length - 1);
    else if (event.key === "Escape") {
      setFocused(null);
      event.currentTarget.blur();
    } else return;
    event.preventDefault();
  };

  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label={label}
      onMouseEnter={() => setInside(true)}
      onMouseLeave={() => setInside(false)}
      className={cn("group/rail pointer-events-auto flex max-h-full flex-col items-center", className)}
    >
      {overflowing ? <MoreMarks side="above" edge={edge} more={view.top > 1} onClick={() => page(-1)} /> : null}
      <div className="relative flex min-h-0 flex-col">
        <div
          ref={list}
          data-testid="rail-marks"
          onScroll={measure}
          className="no-scrollbar flex min-h-0 flex-col overflow-y-auto overscroll-contain"
        >
          {marks.map((mark, position) => (
            <div
              key={mark.key}
              className="flex shrink"
              style={{ height: rowHeight, minHeight: Math.min(rowHeight, MIN_ROW_PX) }}
            >
              <button
                type="button"
                ref={(element) => {
                  buttons.current[position] = element;
                }}
                tabIndex={position === Math.min(roving, marks.length - 1) ? 0 : -1}
                aria-label={mark.label}
                aria-current={position === current ? "location" : undefined}
                data-rail-mark=""
                onClick={() => onSelect(position)}
                onKeyDown={(event) => onKeyDown(event, position)}
                onFocus={() => {
                  setFocused(position);
                  setRoving(position);
                }}
                onBlur={() => setFocused((value) => (value === position ? null : value))}
                onMouseEnter={() => setHovered(position)}
                onMouseLeave={() => setHovered((value) => (value === position ? null : value))}
                className={cn(
                  "flex items-center rounded-sm focus-visible:bg-focus",
                  edge === "left" ? "justify-start" : "justify-end",
                  markClassName,
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "block h-0.5 rounded-full transition-[width,background-color] duration-150 motion-reduce:transition-none",
                    tone(position, current, lens),
                  )}
                  style={{ width: `${width(position, lens)}rem` }}
                />
              </button>
            </div>
          ))}
        </div>
        {card && lens !== null ? <PreviewCard preview={card} edge={edge} top={(lens + 0.5) * pitch - view.top} /> : null}
      </div>
      {overflowing ? <MoreMarks side="below" edge={edge} more={hiddenBelow > 1} onClick={() => page(1)} /> : null}
    </div>
  );
}
