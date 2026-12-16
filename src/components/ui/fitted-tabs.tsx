import type { LucideIcon } from "lucide-react";
import * as React from "react";
import { TabCount, Tabs, TabsList, TabsTrigger, tabsListVariants, tabsTriggerVariants } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export interface FittedTab<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
  count?: number;
  ariaLabel?: string;
  countTestId?: string;
}

type Size = "default" | "sm";

function TabLabel<T extends string>({ tab, probe = false }: Readonly<{ tab: FittedTab<T>; probe?: boolean }>) {
  const Icon = tab.icon;
  return (
    <>
      {Icon ? <Icon aria-hidden /> : null}
      <span className="min-w-0 truncate">{tab.label}</span>
      {tab.count === undefined ? null : <TabCount value={tab.count} testId={probe ? undefined : tab.countTestId} />}
    </>
  );
}

function neededWidth(probe: HTMLElement): number {
  const tabs = [...probe.children] as HTMLElement[];
  const widest = Math.max(0, ...tabs.map((tab) => tab.offsetWidth));
  const chrome = probe.offsetWidth - tabs.reduce((sum, tab) => sum + tab.offsetWidth, 0);
  return chrome + widest * tabs.length;
}

function useTabsFit(box: HTMLElement | null, probe: HTMLElement | null): boolean {
  const [fits, setFits] = React.useState(true);
  React.useLayoutEffect(() => {
    if (!box || !probe) return;
    const check = () => {
      const room = box.clientWidth;
      setFits(room === 0 || neededWidth(probe) <= room);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(box);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [box, probe]);
  return fits;
}

export function FittedTabs<T extends string>({
  value,
  onValueChange,
  tabs,
  label,
  size = "default",
  tabClassName,
  testId,
  className,
}: Readonly<{
  value: T;
  onValueChange: (value: T) => void;
  tabs: readonly FittedTab<T>[];
  label: string;
  size?: Size;
  tabClassName?: string;
  testId?: string;
  className?: string;
}>) {
  const [box, setBox] = React.useState<HTMLDivElement | null>(null);
  const [probe, setProbe] = React.useState<HTMLDivElement | null>(null);
  const fits = useTabsFit(box, probe);
  const tabClass = cn(tabsTriggerVariants({ size }), "gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0", tabClassName);
  return (
    <div ref={setBox} className={cn("relative min-w-0", className)}>
      <div
        ref={setProbe}
        aria-hidden
        className={cn(tabsListVariants({ size }), "pointer-events-none invisible absolute left-0 top-0 flex w-max gap-1")}
      >
        {tabs.map((tab) => (
          <span key={tab.value} className={tabClass}>
            <TabLabel tab={tab} probe />
          </span>
        ))}
      </div>
      <Tabs value={value} onValueChange={(next) => onValueChange(next as T)}>
        <TabsList
          aria-label={label}
          size={size}
          fill={fits}
          scrollable={!fits}
          data-fitted={fits ? "fill" : "scroll"}
          data-testid={testId}
        >
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              size={size}
              aria-label={tab.ariaLabel}
              onClick={() => {
                if (tab.value !== value) onValueChange(tab.value);
              }}
              className={tabClass}
            >
              <TabLabel tab={tab} />
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}
