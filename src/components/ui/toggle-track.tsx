import { type ButtonHTMLAttributes, forwardRef, type ReactNode } from "react";
import { TabIndicator } from "@/components/ui/tab-indicator";
import { tabsListVariants, tabsTriggerVariants } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export function ToggleTrack({ label, className, children }: Readonly<{ label: string; className?: string; children: ReactNode }>) {
  return (
    <fieldset aria-label={label} className={cn(tabsListVariants(), "m-0 min-w-0 shrink-0 gap-0.5 rounded-lg", className)}>
      {children}
    </fieldset>
  );
}

export function ToggleTrackDivider() {
  return <span aria-hidden className="mx-0.5 my-1.5 w-px shrink-0 bg-border" />;
}

export const ToggleTrackItem = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { readonly pressed: boolean; readonly toggle?: boolean }
>(({ pressed, toggle = true, className, children, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-pressed={toggle ? pressed : undefined}
    className={cn(
      tabsTriggerVariants(),
      "relative min-h-7 w-7 rounded-sm px-0 py-0 [&_svg]:size-4 [&_svg]:shrink-0",
      pressed ? "text-foreground" : "hover:text-foreground",
      className,
    )}
    {...props}
  >
    {children}
    {pressed && <TabIndicator className="-bottom-1 w-6" />}
  </button>
));
ToggleTrackItem.displayName = "ToggleTrackItem";
