import { useTranslation } from "react-i18next";
import { useDisplayPath } from "@/lib/display-path";
import { fieldsOf, numberOf, textOf, type ToolFields } from "../tool-view";
import "../worklog-catalog";

interface SearchHitView {
  readonly path: string;
  readonly line?: number;
  readonly preview?: string;
}

const GREP_LINE = /^(.+?):(\d+):(.*)$/;
const HIT_LISTS = ["results", "matches", "hits"] as const;

function listedHits(data: ToolFields | null): SearchHitView[] {
  for (const key of HIT_LISTS) {
    const list = data?.[key];
    if (!Array.isArray(list)) continue;
    return list.flatMap((item): SearchHitView[] => {
      const hit = fieldsOf(item);
      const path = textOf(hit?.path) ?? textOf(hit?.file) ?? textOf(hit?.relativePath);
      if (!path) return [];
      return [{ path, line: numberOf(hit?.line), preview: textOf(hit?.preview) ?? textOf(hit?.text) ?? textOf(hit?.snippet) }];
    });
  }
  return [];
}

function grepHits(output: string): SearchHitView[] {
  const hits: SearchHitView[] = [];
  for (const line of output.split("\n")) {
    if (!line.trim() || line.trim() === "--") continue;
    const match = GREP_LINE.exec(line);
    if (!match) return [];
    hits.push({ path: match[1], line: Number(match[2]), preview: match[3] });
  }
  return hits;
}

export function searchHits(data: ToolFields | null, output: string): SearchHitView[] {
  const listed = listedHits(data);
  return listed.length > 0 ? listed : grepHits(output);
}

interface KeyedHit extends SearchHitView {
  readonly key: string;
}

function byFile(hits: readonly SearchHitView[]): Array<{ path: string; hits: KeyedHit[] }> {
  const files = new Map<string, KeyedHit[]>();
  const seen = new Map<string, number>();
  for (const hit of hits) {
    const base = `${hit.path}:${hit.line ?? ""}`;
    const repeat = seen.get(base) ?? 0;
    seen.set(base, repeat + 1);
    files.set(hit.path, [...(files.get(hit.path) ?? []), { ...hit, key: `${base}:${repeat}` }]);
  }
  return [...files].map(([path, list]) => ({ path, hits: list }));
}

export function SearchResults({ hits }: Readonly<{ hits: readonly SearchHitView[] }>) {
  const { t } = useTranslation("worklog");
  const displayPath = useDisplayPath();
  return (
    <div
      data-testid="search-results"
      className="max-h-96 select-text divide-y divide-border/60 overflow-auto rounded-md border border-border/70 bg-muted/45 font-mono text-xs leading-relaxed"
    >
      {byFile(hits).map((file) => (
        <div key={file.path} className="px-2.5 py-1.5">
          <div className="flex items-baseline gap-2">
            <span className="min-w-0 truncate text-foreground/90">{displayPath(file.path)}</span>
            {file.hits.length > 1 && (
              <span className="shrink-0 text-muted-foreground/60">
                {t(($) => $.worklog.body.matches, { count: file.hits.length })}
              </span>
            )}
          </div>
          {file.hits.some((hit) => hit.preview !== undefined) && (
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
              {file.hits.map((hit) => (
                <span key={hit.key} className="contents">
                  <span aria-hidden className="select-none text-right text-muted-foreground/45 tabular-nums">
                    {hit.line ?? ""}
                  </span>
                  <span className="line-clamp-3 min-w-0 whitespace-pre-wrap break-all text-muted-foreground">
                    {hit.preview ?? ""}
                  </span>
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
