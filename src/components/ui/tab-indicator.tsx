import { cn } from "@/lib/utils";

export function TabIndicator({ className }: Readonly<{ className?: string }>) {
  return (
    <span
      aria-hidden
      data-slot="tab-indicator"
      className={cn("absolute -bottom-px left-1/2 h-[3px] w-7 -translate-x-1/2 rounded-t-[3px] bg-primary", className)}
    />
  );
}
