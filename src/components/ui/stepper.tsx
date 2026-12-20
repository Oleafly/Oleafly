import { Check } from "lucide-react";
import { Fragment } from "react";
import { cn } from "@/lib/utils";

export interface StepperStep {
  id: string;
  label: string;
}

type StepState = "done" | "current" | "ahead";

function stateOf(index: number, current: number): StepState {
  if (index < current) return "done";
  return index === current ? "current" : "ahead";
}

const MARK = "flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-[0.6875rem] font-medium tabular-nums transition-colors";
const STEP = "flex min-w-0 items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2 text-xs font-medium transition-colors";

export function Stepper({
  steps,
  current,
  onStepChange,
  ariaLabel,
  className,
}: Readonly<{
  steps: readonly StepperStep[];
  current: number;
  onStepChange?: (index: number) => void;
  ariaLabel: string;
  className?: string;
}>) {
  return (
    <ol aria-label={ariaLabel} className={cn("m-0 flex min-w-0 list-none items-center gap-2 p-0", className)}>
      {steps.map((step, index) => {
        const state = stateOf(index, current);
        const done = state === "done";
        const active = state === "current";
        const body = (
          <>
            <span
              aria-hidden
              className={cn(
                MARK,
                done && "border-transparent bg-primary text-primary-foreground",
                active && "border-primary text-primary",
                !done && !active && "border-border text-muted-foreground",
              )}
            >
              {done ? <Check className="size-3" /> : index + 1}
            </span>
            <span className="truncate">{step.label}</span>
          </>
        );
        return (
          <Fragment key={step.id}>
            {index > 0 && <li aria-hidden className={cn("h-0.5 min-w-3 flex-1 rounded-full", done || active ? "bg-primary/50" : "bg-border")} />}
            <li className="flex min-w-0 shrink-0" aria-current={active ? "step" : undefined} data-step={step.id} data-state={state}>
              {done && onStepChange ? (
                <button
                  type="button"
                  onClick={() => onStepChange(index)}
                  className={cn(STEP, "text-foreground hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground")}
                >
                  {body}
                </button>
              ) : (
                <span className={cn(STEP, active ? "text-foreground" : "text-muted-foreground")}>{body}</span>
              )}
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}
