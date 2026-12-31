import { ChevronDown, ChevronUp } from "lucide-react";
import { Input } from "@/components/ui/input";
import { tabsListVariants } from "@/components/ui/tabs";
import { textWidth } from "@/components/ui/text-width";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { cn } from "@/lib/utils";

export interface PageStepperLabels {
  readonly previous: string;
  readonly next: string;
  readonly number: string;
  readonly total: string;
  readonly summary: string;
}

export interface PageStepperProps {
  readonly page: number;
  readonly pages: number;
  readonly shown?: readonly number[];
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly onCommit: () => void;
  readonly onGo: (page: number) => void;
  readonly compact?: boolean;
  readonly labels: PageStepperLabels;
  readonly className?: string;
}

const COMPACT_WIDTH = 88;
const DIGIT_WIDTH = 8;
const TOTAL_CHROME = 19;
const NUMBER_WIDTHS = ["w-7", "w-7", "w-7", "w-9", "w-11"] as const;
const STEP_BUTTON =
  "size-6 rounded-full bg-background text-foreground hover:bg-background hover:text-foreground disabled:bg-transparent disabled:text-muted-foreground [&_svg]:size-3.5";

function digits(pages: number): number {
  return String(Math.max(1, Math.trunc(pages))).length;
}

export function pageStepperWidth(pages: number, total: string | null): number {
  const number = COMPACT_WIDTH + Math.max(0, digits(pages) - 2) * DIGIT_WIDTH;
  return total === null ? number : number + TOTAL_CHROME + textWidth(total);
}

export function PageStepper({
  page,
  pages,
  shown,
  value,
  onValueChange,
  onCommit,
  onGo,
  compact = false,
  labels,
  className,
}: PageStepperProps) {
  const first = shown?.[0] ?? page;
  const last = shown?.at(-1) ?? page;
  return (
    <div className={cn(tabsListVariants({ size: "sm" }), "h-auto shrink-0 items-center gap-0.5", className)}>
      <TooltipIconButton label={labels.previous} className={STEP_BUTTON} disabled={first <= 1} onClick={() => onGo(first - 1)}>
        <ChevronUp className="size-3.5" />
      </TooltipIconButton>
      <div className="flex shrink-0 items-center gap-1 px-0.5 text-xs tabular-nums">
        <Tooltip label={labels.summary} suppressed={!compact}>
          <Input
            value={value}
            onChange={(event) => onValueChange(event.target.value.replaceAll(/\D/g, ""))}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.blur();
            }}
            onBlur={(event) => {
              // Browsers scroll whatever takes the focus into view, so the jump goes last.
              if (event.relatedTarget) setTimeout(onCommit);
              else onCommit();
            }}
            onFocus={(event) => event.target.select()}
            aria-label={labels.number}
            className={cn(
              "h-6 rounded-full border-transparent bg-transparent px-1 py-0 text-center text-xs font-medium leading-none text-foreground hover:bg-background focus-visible:bg-background",
              NUMBER_WIDTHS[digits(pages)] ?? "w-13",
            )}
          />
        </Tooltip>
        {compact ? null : <span className="pr-2.5">{labels.total}</span>}
      </div>
      <TooltipIconButton label={labels.next} className={STEP_BUTTON} disabled={last >= pages} onClick={() => onGo(last + 1)}>
        <ChevronDown className="size-3.5" />
      </TooltipIconButton>
    </div>
  );
}
