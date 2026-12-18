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

type SessionUsage = NonNullable<UsageSnapshot["session"]>;

export function sessionTokenTotal(session: SessionUsage): number {
  return (session.inputTokens ?? 0) + (session.outputTokens ?? 0);
}

export function sessionHasUsage(session: SessionUsage): boolean {
  return sessionTokenTotal(session) > 0 || (session.steps ?? 0) > 0 || (session.costUsd ?? 0) > 0;
}

export function turnHasUsage(turn: NonNullable<UsageSnapshot["lastTurn"]>): boolean {
  return turn.inputTokens !== undefined || turn.outputTokens !== undefined || Boolean(turn.steps);
}

export function hasUsage({ context, lastTurn, session, models, plan, credit, budget, planMarkdown }: UsageSnapshot): boolean {
  return Boolean(
    context ||
      (lastTurn && turnHasUsage(lastTurn)) ||
      (session && sessionHasUsage(session)) ||
      models?.length ||
      plan?.windows.length ||
      credit?.remainingUsd !== undefined ||
      budget ||
      planMarkdown,
  );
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
