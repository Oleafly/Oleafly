import { useTranslation } from "react-i18next";
import { formatCompactNumber } from "@/lib/intl";
import { cn } from "@/lib/utils";

type DiffStatLayout = "inline" | "aligned";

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

export function DiffStat({
  added,
  removed,
  layout = "inline",
  className,
}: Readonly<{
  added: number | null;
  removed: number | null;
  layout?: DiffStatLayout;
  className?: string;
}>) {
  const { t } = useTranslation(["common"]);
  if (added === null && removed === null) return null;
  const aligned = layout === "aligned";
  const spoken = [
    added === null ? null : t(($) => $.common.diffStat.added, { lines: added }),
    removed === null ? null : t(($) => $.common.diffStat.removed, { lines: removed }),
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
