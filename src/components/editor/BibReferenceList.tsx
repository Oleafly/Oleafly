import { BookOpen, SearchX } from "lucide-react";
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyMedia, EmptyState } from "@/components/ui/empty";
import { ROW_WINDOW_ITEM, useRowWindow } from "@/hooks/use-row-window";
import { cn } from "@/lib/utils";
import { bibViewKey, clearBibSearch, useBibViewStore } from "@/store/bib-view";
import { useFilesStore } from "@/store/files";
import {
  BibTypeTile,
  type BibRow,
  CiteCount,
  matchesBibRow,
  useBibContent,
  useBibRows,
  useCitations,
  useProjectSnapshot,
} from "./bib-entries";

const selections = new Map<string, string>();

export function BibReferenceList({ path, onReveal }: Readonly<{ path: string; onReveal: (from: number) => void }>) {
  const projectId = useFilesStore((state) => state.projectId);
  const viewKey = bibViewKey(projectId, path);
  return <BibList key={viewKey} viewKey={viewKey} path={path} onReveal={onReveal} />;
}

function BibList({
  viewKey,
  path,
  onReveal,
}: Readonly<{ viewKey: string; path: string; onReveal: (from: number) => void }>) {
  const { t } = useTranslation(["editor"]);
  const rows = useBibRows(useBibContent(path));
  const citations = useCitations(useProjectSnapshot());
  const search = useBibViewStore((state) => state.searches[viewKey] ?? "");
  const [selected, setSelected] = useState(() => selections.get(viewKey) ?? null);
  const query = useDeferredValue(search.trim().toLowerCase());
  const shown = useMemo(() => rows.filter((row) => matchesBibRow(row, query)), [rows, query]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowWindow = useRowWindow({ count: shown.length, scrollRef, listRef });
  const { rowHeight, scrollToIndex } = rowWindow;
  const selectedIndex = selected === null ? -1 : shown.findIndex((row) => row.key === selected);
  const revealedFor = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (selectedIndex < 0) {
      revealedFor.current = null;
      return;
    }
    if (rowHeight <= 0 || revealedFor.current === query) return;
    revealedFor.current = query;
    scrollToIndex(selectedIndex);
  }, [query, rowHeight, scrollToIndex, selectedIndex]);

  const pick = (row: BibRow) => {
    selections.set(viewKey, row.key);
    setSelected(row.key);
    onReveal(row.from);
  };

  const renderEmpty = () =>
    rows.length === 0 ? (
      <EmptyState
        icon={
          <EmptyMedia>
            <BookOpen aria-hidden className="size-6" />
          </EmptyMedia>
        }
        description={t(($) => $.editor.bibList.empty)}
        className="min-h-full px-6 py-10"
      />
    ) : (
      <EmptyState
        icon={
          <EmptyMedia variant="icon">
            <SearchX aria-hidden className="size-6" />
          </EmptyMedia>
        }
        description={t(($) => $.editor.bibList.noMatch)}
        className="min-h-full px-6 py-10"
      >
        <Button variant="outline" size="sm" onClick={() => clearBibSearch(viewKey)}>
          {t(($) => $.editor.bibList.clearSearch)}
        </Button>
      </EmptyState>
    );

  return (
    <div data-testid="bib-reference-list" className="flex h-full min-h-0 flex-col bg-background">
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 ? (
          renderEmpty()
        ) : (
          <div ref={listRef} style={{ paddingTop: rowWindow.paddingTop, paddingBottom: rowWindow.paddingBottom }}>
            {shown.slice(rowWindow.start, rowWindow.end).map((row) => {
              const current = row.key === selected;
              return (
                <button
                  key={`${row.key}\n${row.from}`}
                  type="button"
                  {...{ [ROW_WINDOW_ITEM]: "" }}
                  aria-current={current ? "true" : undefined}
                  onClick={() => pick(row)}
                  className={cn(
                    "flex h-14 w-full min-w-0 items-center gap-3 border-b px-4 text-left transition-colors motion-reduce:transition-none",
                    current
                      ? "bg-primary/10 hover:bg-primary/15 focus-visible:bg-focus focus-visible:text-focus-foreground"
                      : "hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground",
                  )}
                >
                  <BibTypeTile type={row.type} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium">{row.title || row.key}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[row.authors, row.venue].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {row.year ? (
                    <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{row.year}</span>
                  ) : null}
                  <Badge variant="muted" size="sm" className="max-w-44 shrink-0 truncate font-mono">
                    {row.key}
                  </Badge>
                  {citations ? <CiteCount count={citations.get(row.key)?.length ?? 0} /> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
