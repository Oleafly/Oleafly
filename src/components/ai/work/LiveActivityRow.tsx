import { useEffect, useState, type ReactNode } from "react";
import { Brain } from "lucide-react";
import { watchVisibility } from "@/hooks/use-near-viewport";
import { cn } from "@/lib/utils";
import { WORK_ICON, WORK_LINE } from "./work-line";

export function useOnScreen<T extends Element>(): readonly [(node: T | null) => void, boolean] {
  const [node, setNode] = useState<T | null>(null);
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => (node ? watchVisibility(node, setOnScreen, "0px") : undefined), [node]);
  return [setNode, onScreen] as const;
}

export function shineIcon(animate: boolean): string {
  return animate ? "ai-shimmer-icon ai-shimmer-timeline opacity-100" : "opacity-70";
}

export function SweepLabel({
  label,
  animate,
  className,
}: Readonly<{ label: string; animate: boolean; className?: string }>) {
  return (
    <span className={cn("relative min-w-0 truncate text-muted-foreground", className)}>
      {label}
      {animate && (
        <span aria-hidden className="ai-shimmer-overlay">
          {label}
        </span>
      )}
    </span>
  );
}

export function LiveActivityRow({
  label,
  icon,
  testId,
}: Readonly<{ label: string; icon?: ReactNode; testId?: string }>) {
  const [ref, onScreen] = useOnScreen<HTMLDivElement>();
  return (
    <div ref={ref} data-testid={testId} data-live-activity="" className={WORK_LINE}>
      <span className={WORK_ICON}>{icon ?? <Brain aria-hidden className={cn("size-4", shineIcon(onScreen))} />}</span>
      <SweepLabel label={label} animate={onScreen} />
    </div>
  );
}
