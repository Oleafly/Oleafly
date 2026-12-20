import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface LevelStop {
  readonly value: string;
  readonly label: string;
  readonly badge?: string;
}

interface LevelSliderProps {
  readonly label: string;
  readonly stops: readonly LevelStop[];
  readonly value: string | null;
  readonly fallback?: string;
  readonly onValueChange: (value: string) => void;
  readonly disabled?: boolean;
  readonly trailing?: ReactNode;
  readonly colors?: readonly string[];
  readonly testId?: string;
}

const LEVEL_COLORS = ["#6abd79", "#00b3be", "#3b82f6"] as const;

const HOVER_REACH_PX = 10;
const THUMB_PX = 28;
const MOVE = "duration-200 ease-out motion-reduce:transition-none";

const BUBBLES = [
  { top: "14%", size: 3, seconds: 5.2, phase: 0.06 },
  { top: "62%", size: 4, seconds: 6.4, phase: 0.18 },
  { top: "34%", size: 2, seconds: 4.4, phase: 0.31 },
  { top: "76%", size: 2, seconds: 5.8, phase: 0.42 },
  { top: "24%", size: 4, seconds: 7, phase: 0.53 },
  { top: "50%", size: 3, seconds: 4.8, phase: 0.64 },
  { top: "10%", size: 2, seconds: 6, phase: 0.72 },
  { top: "70%", size: 3, seconds: 5, phase: 0.83 },
  { top: "40%", size: 4, seconds: 6.8, phase: 0.94 },
] as const;

function Bubbles() {
  return (
    <span data-level-bubbles="" className="absolute inset-0 motion-reduce:hidden">
      {BUBBLES.map(({ top, size, seconds, phase }) => (
        <span
          key={phase}
          className="absolute inset-x-0 animate-[level-bubble_linear_infinite] opacity-0"
          style={{ top, animationDuration: `${seconds}s`, animationDelay: `${-seconds * phase}s` }}
        >
          <span className="block rounded-full bg-white" style={{ width: size, height: size }} />
        </span>
      ))}
    </span>
  );
}

const FILL_END = "calc(0.875rem + (100% - 1.75rem) * var(--level))";

function Track({
  share,
  top,
  shown,
  colors,
}: Readonly<{ share: number; top: boolean; shown: boolean; colors: readonly string[] }>) {
  const clip = shown && share > 0 ? `inset(0 calc(100% - ${FILL_END}) 0 0 round 9999px)` : "inset(0 100% 0 0 round 9999px)";
  return (
    <span className="absolute inset-x-0 top-1 h-6 overflow-hidden rounded-full bg-foreground/10">
      <span className="absolute inset-0 rounded-full border border-foreground/10" />
      <span
        data-level-fill=""
        className={cn("absolute inset-0 overflow-hidden rounded-full transition-[clip-path]", MOVE)}
        style={{
          backgroundColor: colors[0],
          backgroundImage: colors.length > 1 ? `linear-gradient(to right, ${colors.join(", ")})` : undefined,
          clipPath: clip,
          WebkitClipPath: clip,
        }}
      >
        {top && <Bubbles />}
      </span>
    </span>
  );
}

export function LevelSlider({
  label,
  stops,
  value,
  fallback,
  onValueChange,
  disabled = false,
  trailing,
  colors = LEVEL_COLORS,
  testId,
}: LevelSliderProps) {
  const [held, setHeld] = useState<number | null>(null);
  const [near, setNear] = useState<number | null>(null);
  const range = useRef<HTMLInputElement>(null);
  const last = stops.length - 1;
  const chosen = stops.findIndex((stop) => stop.value === value);
  const at = held !== null && held <= last ? held : chosen;
  const stop = stops.at(at);
  const name = at >= 0 && stop ? stop.label : fallback;
  const share = at > 0 ? at / last : 0;
  const top = last > 1 && at === last;

  const settle = () => {
    const next = stops.at(Number(range.current?.value));
    if (disabled || !next || next.value === value) setHeld(null);
    else onValueChange(next.value);
  };
  const settled = useRef(settle);
  settled.current = settle;
  useEffect(() => {
    const input = range.current;
    const onChange = () => settled.current();
    input?.addEventListener("change", onChange);
    return () => input?.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (!disabled && value !== undefined) setHeld(null);
  }, [value, disabled]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const layer = range.current?.closest("[role='menu'], [role='dialog']");
      if (layer && document.activeElement === layer) range.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <div className="flex min-h-6 min-w-0 items-center gap-2">
        <span className="shrink-0 text-sm text-muted-foreground">{label}</span>
        <span className="min-w-0 overflow-hidden">
          <span
            key={name}
            className="block truncate text-base font-medium motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200"
          >
            {name}
          </span>
        </span>
        {at >= 0 && stop?.badge && (
          <Badge variant="muted" size="sm">
            {stop.badge}
          </Badge>
        )}
        {trailing && <span className="ml-auto flex shrink-0 items-center">{trailing}</span>}
      </div>
      {last > 0 && (
        <div
          data-disabled={disabled || undefined}
          className="group/level relative h-8 w-full transition-opacity duration-200 data-[disabled]:opacity-50 data-[disabled]:delay-500"
          style={{ "--level": share } as CSSProperties}
        >
          <span aria-hidden>
            <Track share={share} top={top} shown={at >= 0} colors={colors} />
            <span className="absolute inset-x-3 inset-y-0 flex items-center justify-between">
              {stops.map((entry, index) => (
                <span
                  key={entry.value}
                  data-level-stop={entry.value}
                  data-filled={(at > 0 && index <= at) || undefined}
                  data-near={(near === index && !disabled) || undefined}
                  className={cn(
                    "size-1 rounded-full bg-foreground/30 transition-[scale,opacity] data-[filled]:bg-white/40 data-[near]:scale-175",
                    MOVE,
                  )}
                />
              ))}
            </span>
            {at >= 0 && (
              <span
                data-level-thumb=""
                className={cn(
                  "absolute left-[calc((100%-1.75rem)*var(--level))] top-0.5 size-7 rounded-full border-2 border-white bg-white shadow-md transition-[left,scale,border-color] group-has-[:focus-visible]/level:border-focus motion-safe:group-active/level:scale-95",
                  MOVE,
                )}
              />
            )}
          </span>
          <input
            ref={range}
            type="range"
            min={0}
            max={last}
            step={1}
            value={Math.max(at, 0)}
            aria-label={label}
            aria-valuetext={name}
            aria-disabled={disabled || undefined}
            data-testid={testId}
            onChange={(event) => {
              if (!disabled) setHeld(Number(event.currentTarget.value));
            }}
            onKeyDown={(event) => {
              if (disabled && event.key !== "Tab" && event.key !== "Escape") event.preventDefault();
            }}
            onPointerUp={(event) => {
              event.currentTarget.focus();
              if (chosen < 0 && held === null) settle();
            }}
            onPointerLeave={() => setNear(null)}
            onPointerMove={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              const step = (box.width - THUMB_PX) / last;
              const along = event.clientX - box.left - THUMB_PX / 2;
              const index = Math.round(along / step);
              setNear(event.pointerType !== "touch" && Math.abs(along - index * step) <= HOVER_REACH_PX ? index : null);
            }}
            className="absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none opacity-0 aria-disabled:pointer-events-none [&::-moz-range-thumb]:size-7 [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none"
          />
        </div>
      )}
    </div>
  );
}
