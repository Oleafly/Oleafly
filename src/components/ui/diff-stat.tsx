import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { formatCompactNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";

type DiffStatLayout = "inline" | "aligned";
type DiffStatUnit = "lines" | "words";

const INK = {
  added: "text-diff-insert-text",
  removed: "text-diff-delete-text",
} as const;

function Count({
  value,
  side,
  aligned,
}: Readonly<{ value: number; side: keyof typeof INK; aligned: boolean }>) {
  return (
    <span
      aria-hidden
      data-diff-stat={side}
      className={cn(aligned && "min-w-[4ch] text-right", value === 0 ? "text-muted-foreground" : INK[side])}
    >
      {side === "added" ? "+" : "-"}
      {formatCompactNumber(value)}
    </span>
  );
}

function spokenCount(t: TFunction<["common"]>, side: keyof typeof INK, count: number, unit: DiffStatUnit): string {
  if (unit === "words") {
    return side === "added"
      ? t(($) => $.common.diffStat.wordsAdded, { words: count })
      : t(($) => $.common.diffStat.wordsRemoved, { words: count });
  }
  return side === "added"
    ? t(($) => $.common.diffStat.added, { lines: count })
    : t(($) => $.common.diffStat.removed, { lines: count });
}

export function DiffStat({
  added,
  removed,
  layout = "inline",
  unit = "lines",
  className,
}: Readonly<{
  added: number | null;
  removed: number | null;
  layout?: DiffStatLayout;
  unit?: DiffStatUnit;
  className?: string;
}>) {
  const { t } = useTranslation(["common"]);
  if (added === null && removed === null) return null;
  const aligned = layout === "aligned";
  const spoken = [
    added === null ? null : spokenCount(t, "added", added, unit),
    removed === null ? null : spokenCount(t, "removed", removed, unit),
  ].filter((part) => part !== null);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center font-mono tabular-nums",
        aligned ? "gap-2" : "gap-1",
        className,
      )}
    >
      {added === null ? null : <Count value={added} side="added" aligned={aligned} />}
      {removed === null ? null : <Count value={removed} side="removed" aligned={aligned} />}
      <span className="sr-only">{spoken.join(" ")}</span>
    </span>
  );
}
