import { useTranslation } from "react-i18next";
import { LayoutGrid, List, Table2 } from "lucide-react";
import { SlidingHighlight } from "@/components/ui/sliding-highlight";
import { Tooltip } from "@/components/ui/tooltip";
import type { HomeProjectLayout } from "@/store/settings";
import { cn } from "@/lib/utils";

function segmentTone(selected: boolean, primary: boolean): string {
  if (!selected) return "hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground";
  if (primary) return "border-2 border-transparent text-primary-foreground focus-visible:border-primary-foreground";
  return "text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground";
}

export function LayoutToggle<T extends HomeProjectLayout | "table" = HomeProjectLayout>({
  value,
  onChange,
  groupLabel,
  tableLabel,
  size = "default",
  tone = "accent",
  className,
}: Readonly<{
  value: T;
  onChange: (layout: T) => void;
  groupLabel?: string;
  tableLabel?: string;
  size?: "default" | "sm";
  tone?: "accent" | "primary";
  className?: string;
}>) {
  const { t } = useTranslation(["library"]);
  const modes = [
    { mode: "list" as T, label: t(($) => $.library.home.listView), icon: List },
    { mode: "grid" as T, label: t(($) => $.library.home.gridView), icon: LayoutGrid },
    ...(tableLabel ? [{ mode: "table" as T, label: tableLabel, icon: Table2 }] : []),
  ];
  return (
    <fieldset
      aria-label={groupLabel ?? t(($) => $.library.home.layoutGroup)}
      className={cn("relative isolate flex items-center rounded-xl p-1", className)}
    >
      <SlidingHighlight
        className={cn(tone === "primary" ? "bg-primary" : "bg-accent", size === "sm" ? "rounded-[0.4375rem]" : "rounded-lg")}
      />
      {modes.map(({ mode, label, icon: Icon }) => (
        <Tooltip key={mode} label={label} side="bottom">
          <button
            type="button"
            onClick={() => onChange(mode)}
            aria-label={label}
            aria-pressed={value === mode}
            className={cn(
              "flex items-center justify-center text-muted-foreground transition-colors",
              size === "sm" ? "h-6 w-[1.875rem] rounded-[0.4375rem]" : "size-8 rounded-lg",
              segmentTone(value === mode, tone === "primary"),
            )}
          >
            <Icon aria-hidden className={size === "sm" ? "size-3.5" : "size-4"} />
          </button>
        </Tooltip>
      ))}
    </fieldset>
  );
}
