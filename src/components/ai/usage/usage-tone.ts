import { i18n } from "@/i18n";
import { formatNumber } from "@/lib/intl";
import type { UsageSnapshot, UsageWindow } from "./types";

export type UsageTone = "normal" | "warning" | "critical";

export function usageTone(fraction: number): UsageTone {
  if (!Number.isFinite(fraction)) return "normal";
  if (fraction > 0.9) return "critical";
  if (fraction >= 0.75) return "warning";
  return "normal";
}

export const USAGE_TONE_TEXT: Record<UsageTone, string> = {
  normal: "text-primary",
  warning: "text-amber-600 dark:text-amber-400",
  critical: "text-destructive",
};

export const USAGE_TONE_BAR: Record<UsageTone, string> = {
  normal: "bg-primary",
  warning: "bg-amber-500",
  critical: "bg-destructive",
};

export function contextFraction(snapshot: UsageSnapshot): number | null {
  const context = snapshot.context;
  if (!context || Number.isNaN(context.size) || context.size <= 0 || !Number.isFinite(context.used)) return null;
  return Math.min(1, Math.max(0, context.used / context.size));
}

export function windowTone(window: UsageWindow): UsageTone {
  if (window.status === "blocked") return "critical";
  if (window.status === "warning") return "warning";
  return usageTone(window.utilization);
}

export function usageTooltipLine(snapshot: UsageSnapshot): string | null {
  const share = contextFraction(snapshot);
  if (share === null) return null;
  const percent = formatNumber(share, { style: "percent", maximumFractionDigits: 0 });
  return i18n.t(($) => $.ai.usage.contextShare, { percent });
}
