import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

function snap(value: number, min: number, max: number, step: number): number {
  const steps = Math.round((Math.min(max, Math.max(min, value)) - min) / step);
  return Math.round((min + steps * step) * 100) / 100;
}

function stops(min: number, max: number, every: number): number[] {
  const count = Math.round((max - min) / every);
  return Array.from({ length: count + 1 }, (_, index) => Math.round((min + index * every) * 100) / 100);
}

export function TickSlider({
  label,
  min,
  max,
  step,
  value,
  onValueChange,
  format,
  tickEvery = step,
  labelEvery,
  disabled = false,
  testId,
  className,
}: Readonly<{
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onValueChange: (value: number) => void;
  format: (value: number) => string;
  tickEvery?: number;
  labelEvery: number;
  disabled?: boolean;
  testId?: string;
  className?: string;
}>) {
  const input = useRef<HTMLInputElement>(null);
  const [held, setHeld] = useState<number | null>(null);
  const shown = snap(held ?? value, min, max, step);
  const share = (shown - min) / (max - min);
  const commit = useRef(onValueChange);
  commit.current = onValueChange;

  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setHeld(null);
  }

  useEffect(() => {
    const element = input.current;
    if (!element) return;
    const settle = () => commit.current(snap(Number(element.value), min, max, step));
    element.addEventListener("change", settle);
    return () => element.removeEventListener("change", settle);
  }, [min, max, step]);

  const at = (point: number) => `${((point - min) / (max - min)) * 100}%`;

  return (
    <div className={cn("flex w-72 shrink-0 items-start gap-3", disabled && "opacity-50", className)}>
      <div className="relative min-w-0 flex-1 pt-1.5">
        <div className="group/slider relative h-4">
          <span aria-hidden className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-foreground/15" />
          <span
            aria-hidden
            className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary"
            style={{ width: `${share * 100}%` }}
          />
          <span
            aria-hidden
            className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-background group-has-[input:focus-visible]/slider:bg-primary/30"
            style={{ left: `${share * 100}%` }}
          />
          <input
            ref={input}
            type="range"
            aria-label={label}
            aria-valuetext={format(shown)}
            data-testid={testId}
            min={min}
            max={max}
            step={step}
            value={shown}
            disabled={disabled}
            onChange={(event) => setHeld(Number(event.target.value))}
            onPointerUp={(event) => event.currentTarget.focus()}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none"
          />
        </div>
        <div aria-hidden className="relative mt-1 h-5">
          {stops(min, max, tickEvery).map((point) => {
            const steps = (point - min) / labelEvery;
            const labelled = Math.abs(steps - Math.round(steps)) < 0.001;
            return (
              <span
                key={point}
                className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
                style={{ left: at(point) }}
              >
                <span className={cn("w-px bg-foreground/30", labelled ? "h-1.5" : "h-1")} />
                {labelled ? (
                  <span className="mt-0.5 text-[0.625rem] tabular-nums text-muted-foreground">{format(point)}</span>
                ) : null}
              </span>
            );
          })}
        </div>
      </div>
      <output className="w-12 shrink-0 pt-1 text-right text-sm tabular-nums text-foreground">
        {format(shown)}
      </output>
    </div>
  );
}
