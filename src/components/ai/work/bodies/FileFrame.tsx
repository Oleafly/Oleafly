import { useTranslation } from "react-i18next";
import { PATH_TOOLTIP_CLASS, PathTooltipLabel } from "@/components/ui/path-chip";
import { Tooltip } from "@/components/ui/tooltip";
import { useDisplayPath } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import "../worklog-catalog";

const FRAMED_LINES = 2_000;

function fileLines(content: string): string[] {
  const lines = content.split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines;
}

export function FileFrame({
  path,
  content,
  start = 1,
  partial,
  note,
}: Readonly<{
  path: string;
  content: string;
  start?: number;
  partial: boolean;
  note?: string;
}>) {
  const { t } = useTranslation("worklog");
  const displayPath = useDisplayPath();
  const lines = fileLines(content);
  if (lines.length > FRAMED_LINES) return null;
  const shown = displayPath(path);
  const cut = Math.max(shown.lastIndexOf("/"), shown.lastIndexOf("\\")) + 1;
  const last = start + lines.length - 1;
  return (
    <div data-testid="file-frame" className="overflow-hidden rounded-md border border-border/70 bg-muted/45 font-mono text-xs leading-relaxed">
      <div className="flex items-baseline justify-between gap-2 border-b border-border/60 px-2.5 py-1.5">
        <Tooltip label={<PathTooltipLabel path={shown} />} bubbleClassName={PATH_TOOLTIP_CLASS} side="top" className="min-w-0">
          <span className="flex min-w-0">
            <span className="min-w-0 truncate text-muted-foreground/70">{shown.slice(0, cut)}</span>
            <span className="shrink-0 text-foreground/90">{shown.slice(cut)}</span>
          </span>
        </Tooltip>
        {partial && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {t(($) => $.worklog.body.lines, { start, end: last })}
          </span>
        )}
      </div>
      <section
        aria-label={t(($) => $.worklog.body.fileContents)}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the lines scroll inside the frame, so the region takes a tab stop for keyboard scrolling
        tabIndex={0}
        className={cn(
          "max-h-64 cursor-text select-text overflow-auto overscroll-contain px-2.5 py-1.5 focus-visible:bg-focus",
          partial && "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3",
        )}
      >
        {lines.map((line, index) => {
          const number = start + index;
          return partial ? (
            <span key={number} className="contents">
              <span aria-hidden className="select-none text-right text-muted-foreground/80 tabular-nums">
                {number}
              </span>
              <span className="min-w-0 whitespace-pre-wrap break-all text-foreground/90">{line || " "}</span>
            </span>
          ) : (
            <div key={number} className="min-w-0 whitespace-pre-wrap break-all text-foreground/90">
              {line || " "}
            </div>
          );
        })}
      </section>
      {note && <p className="border-t border-border/60 px-2.5 py-1.5 text-muted-foreground">{note}</p>}
    </div>
  );
}
