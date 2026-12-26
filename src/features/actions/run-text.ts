import { i18n } from "@/i18n";
import { formatNumber } from "@/lib/intl";

export function durationText(ms: number): string {
  if (ms < 60_000) return i18n.t(($) => $.automation.output.seconds, { value: formatNumber(Math.max(0, ms) / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
  return i18n.t(($) => $.automation.output.minutes, { minutes: Math.floor(ms / 60_000), seconds: Math.round((ms % 60_000) / 1000) });
}
