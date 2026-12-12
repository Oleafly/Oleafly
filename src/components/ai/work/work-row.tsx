import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { WORK_ICON, WORK_LINE, type WorkRowIcon } from "./work-line";

export const WORK_BUTTON = cn(
  WORK_LINE,
  "group/row select-none rounded-md text-left transition-colors focus-visible:bg-focus focus-visible:text-focus-foreground focus-visible:**:text-focus-foreground",
);

export const WORK_LABEL = "min-w-0 truncate text-muted-foreground group-hover/row:text-foreground";

export const WORK_TRAILING = "shrink-0 truncate text-xs text-muted-foreground";

export const WORK_DETAIL = "ml-7 min-w-0 select-text pb-1";

export const WORK_PANEL = "mb-1.5 ml-1 mt-0.5 min-w-0 select-text space-y-2 pb-2 text-xs";

export const WORK_REVEAL = "animate-in fade-in duration-150 motion-reduce:animate-none";

export function WorkIcon({ icon: Icon, className }: Readonly<{ icon: WorkRowIcon; className?: string }>) {
  return (
    <span className={WORK_ICON}>
      <Icon aria-hidden className={cn("size-4 opacity-70", className)} />
    </span>
  );
}

export function WorkChevron({ expanded }: Readonly<{ expanded: boolean }>) {
  return (
    <span className="ml-auto flex size-4 shrink-0 items-center justify-center text-muted-foreground">
      <ChevronRight
        aria-hidden
        className={cn(
          "size-3 opacity-70 transition-transform duration-200 motion-reduce:transition-none",
          expanded && "rotate-90",
        )}
      />
    </span>
  );
}
