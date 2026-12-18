import { Suspense } from "react";
import { useTranslation } from "react-i18next";
import { LoadingState } from "@/components/ui/empty";
import { Popover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { lazy } from "@/lib/preloadable";
import { ContextRing } from "./ContextRing";
import type { UsageSnapshot } from "./types";
import { hasUsage, usageTooltipLine } from "./usage-tone";

const UsagePopover = lazy(() => import("./UsagePopover").then((module) => ({ default: module.UsagePopover })), {
  warm: true,
});

export function UsageMeter({
  snapshot,
  loadExtras,
  onRefreshPlan,
  refreshing,
}: Readonly<{
  snapshot: UsageSnapshot;
  loadExtras?: () => Promise<Partial<UsageSnapshot>>;
  onRefreshPlan?: () => void;
  refreshing?: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  if (!hasUsage(snapshot)) return null;
  return (
    <span data-testid="ai-usage-meter" className="inline-flex shrink-0">
      <Tooltip label={usageTooltipLine(snapshot) ?? t(($) => $.ai.usage.tooltip)} side="top">
        <Popover
          align="right"
          side="top"
          closeOnClick={false}
          ariaLabel={t(($) => $.ai.usage.ariaLabel)}
          triggerClassName="size-7 shrink-0 justify-center rounded-full px-0"
          className="w-72 p-0"
          trigger={<ContextRing snapshot={snapshot} />}
        >
          <Suspense fallback={<LoadingState size="compact" label={t(($) => $.ai.usage.loading)} />}>
            <UsagePopover
              snapshot={snapshot}
              loadExtras={loadExtras}
              onRefreshPlan={onRefreshPlan}
              refreshing={refreshing}
            />
          </Suspense>
        </Popover>
      </Tooltip>
    </span>
  );
}
