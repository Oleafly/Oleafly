import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cn, FROSTED } from "@/lib/utils";

const ROW_PX = 10;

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
  readonly before?: ReactNode;
  readonly after?: ReactNode;
  readonly className?: string;
  readonly markClassName?: string;
}

function PreviewCard({ preview, edge }: Readonly<{ preview: RailPreview; edge: MarkRailProps["edge"] }>) {
  return (
    <div
      data-testid="rail-preview"
      className={cn(
        "pointer-events-none absolute top-1/2 z-30 w-80 max-w-[70vw] -translate-y-1/2 rounded-xl border p-3 text-xs shadow-lg",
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
  before,
  after,
  className,
  markClassName,
}: MarkRailProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [roving, setRoving] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const pointedAt = hovered ?? focused;
  const lens = pointedAt !== null && pointedAt < marks.length ? pointedAt : null;
  const pointed = lens !== null;
  const card = lens === null ? null : preview(lens);

  useEffect(() => {
    onPointedChange?.(pointed);
  }, [onPointedChange, pointed]);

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
      className={cn("group/rail pointer-events-auto flex max-h-full flex-col items-center gap-1", className)}
    >
      {before}
      <div className="flex min-h-0 flex-col">
        {marks.map((mark, position) => (
          <div
            key={mark.key}
            className="relative flex min-h-1 shrink"
            style={{ height: rowHeight }}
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
            {card && position === lens ? <PreviewCard preview={card} edge={edge} /> : null}
          </div>
        ))}
      </div>
      {after}
    </div>
  );
}
