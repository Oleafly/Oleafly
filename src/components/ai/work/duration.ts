import { formatList, formatNumber } from "@/lib/intl";

type DurationUnit = "second" | "minute" | "hour";

function unitPart(value: number, unit: DurationUnit, decimals = 0): string {
  return formatNumber(value, {
    style: "unit",
    unit,
    unitDisplay: "narrow",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function joinParts(parts: readonly string[]): string {
  return formatList(parts, { type: "unit", style: "narrow" });
}

function wholeDuration(total: number): string {
  if (total < 60) return unitPart(total, "second");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  if (hours === 0) return joinParts([unitPart(minutes, "minute"), unitPart(seconds, "second")]);
  if (minutes > 0) {
    return joinParts([unitPart(hours, "hour"), unitPart(minutes, "minute"), unitPart(seconds, "second")]);
  }
  return seconds > 0 ? joinParts([unitPart(hours, "hour"), unitPart(seconds, "second")]) : unitPart(hours, "hour");
}

function spanOf(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function formatWorkDuration(ms: number): string {
  const span = spanOf(ms);
  if (span === 0) return unitPart(0, "second");
  const tenths = Math.max(1, Math.round(span / 100));
  if (tenths < 100) return unitPart(tenths / 10, "second", 1);
  return wholeDuration(Math.round(span / 1000));
}

export function formatElapsed(ms: number): string {
  return wholeDuration(Math.floor(spanOf(ms) / 1000));
}
