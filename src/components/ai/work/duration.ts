import { formatList, formatNumber } from "@/lib/intl";

type DurationUnit = "second" | "minute" | "hour";
type DurationWords = "narrow" | "long";

function unitPart(value: number, unit: DurationUnit, words: DurationWords, decimals = 0): string {
  return formatNumber(value, {
    style: "unit",
    unit,
    unitDisplay: words,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function wholeDuration(total: number, words: DurationWords): string {
  const part = (value: number, unit: DurationUnit) => unitPart(value, unit, words);
  const join = (parts: readonly string[]) => formatList(parts, { type: "unit", style: words });
  if (total < 60) return part(total, "second");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  if (hours === 0) return join([part(minutes, "minute"), part(seconds, "second")]);
  if (minutes > 0) return join([part(hours, "hour"), part(minutes, "minute"), part(seconds, "second")]);
  return seconds > 0 ? join([part(hours, "hour"), part(seconds, "second")]) : part(hours, "hour");
}

function spanOf(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function formatWorkDuration(ms: number, words: DurationWords = "narrow"): string {
  const span = spanOf(ms);
  if (span === 0) return unitPart(0, "second", words);
  const tenths = Math.max(1, Math.round(span / 100));
  if (tenths < 100) return unitPart(tenths / 10, "second", words, 1);
  return wholeDuration(Math.round(span / 1000), words);
}

export function formatElapsed(ms: number): string {
  return wholeDuration(Math.floor(spanOf(ms) / 1000), "narrow");
}
