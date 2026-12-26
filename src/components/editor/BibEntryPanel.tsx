import { CircleAlert, TriangleAlert } from "lucide-react";
import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { getEditorDocumentPath } from "@oleafly/editor";
import { bibEntryRemovalAt } from "@/components/editor/cm/bib-cite-gutter";
import { getEditorView } from "@/components/editor/cm/controller";
import { editorCursorRevision, subscribeEditorCursor } from "@/components/editor/cm/cursor-signal";
import { FileTypeIcon, fileTypeIconKind } from "@/components/icons/FileTypeIcon";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ROW_WINDOW_ITEM, useRowWindow } from "@/hooks/use-row-window";
import { navigateToProjectRange } from "@/lib/project-intelligence/navigation";
import { projectDiagnosticText } from "@/lib/project-intelligence/reason";
import { safeLinePreview } from "@/lib/project-intelligence/selectors";
import type { ProjectDiagnostic, ProjectUse } from "@/lib/project-intelligence/types";
import { cn } from "@/lib/utils";
import { bibViewKey, useBibViewStore } from "@/store/bib-view";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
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

const SHOWN_CITES = 4;

function useEditorHead(path: string): number | null {
  useSyncExternalStore(subscribeEditorCursor, editorCursorRevision);
  const view = getEditorView();
  return view && getEditorDocumentPath() === path ? view.state.selection.main.head : null;
}

function entryAt(rows: readonly BibRow[], head: number | null): number {
  if (head === null) return -1;
  let found = -1;
  for (const [index, row] of rows.entries()) {
    if (row.from > head) break;
    found = index;
  }
  return found;
}

function removeEntryAt(path: string, from: number, key: string): void {
  const view = getEditorView();
  if (!view || getEditorDocumentPath() !== path) return;
  const removal = bibEntryRemovalAt(view.state.doc, from, key);
  if (!removal) return;
  view.dispatch({ changes: removal, userEvent: "delete" });
  view.focus();
}

function CitedIn({ uses }: Readonly<{ uses: readonly ProjectUse[] }>) {
  const { t } = useTranslation(["editor"]);
  const [all, setAll] = useState(false);
  const texts = useIndexStore.getState().texts;
  const shown = all ? uses : uses.slice(0, SHOWN_CITES);
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-medium">{t(($) => $.editor.bibList.citedIn)}</h4>
      <ul className="overflow-hidden rounded-lg border">
        {shown.map((use) => (
          <li key={use.id} className="border-b last:border-b-0">
            <button
              type="button"
              onClick={() =>
                void navigateToProjectRange({ path: use.location.file, range: use.location.range, source: "references" })
              }
              className="block w-full space-y-0.5 px-3 py-2 text-left hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
            >
              <span className="flex items-center gap-1.5 text-xs">
                <FileTypeIcon kind={fileTypeIconKind(use.location.file)} className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{use.location.file}</span>
                <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
                  {t(($) => $.editor.bibList.atLine, { line: use.location.range.startLine })}
                </span>
              </span>
              <span className="block truncate font-mono text-[0.6875rem] text-muted-foreground">
                {safeLinePreview(texts, use.location, 160)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!all && uses.length > SHOWN_CITES ? (
        <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setAll(true)}>
          {t(($) => $.editor.bibList.showAllCites, { count: uses.length })}
        </Button>
      ) : null}
    </section>
  );
}

function EntryCard({
  path,
  row,
  uses,
  issues,
}: Readonly<{
  path: string;
  row: BibRow;
  uses: readonly ProjectUse[] | null;
  issues: readonly ProjectDiagnostic[];
}>) {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <section data-testid="bib-entry-card" aria-label={row.title || row.key} className="space-y-3 border-b p-4">
      <div className="flex items-start gap-3">
        <BibTypeTile type={row.type} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">{row.title || row.key}</h3>
          <p className="truncate text-xs text-muted-foreground">{[row.authors, row.year].filter(Boolean).join(" · ")}</p>
        </div>
        {uses ? <CiteCount count={uses.length} /> : null}
      </div>
      {uses?.length === 0 ? (
        <InlineAlert
          tone="warning"
          bordered
          live={false}
          icon={TriangleAlert}
          actions={
            <Button variant="ghost" size="xs" onClick={() => removeEntryAt(path, row.from, row.key)}>
              {t(($) => $.common.actions.remove)}
            </Button>
          }
        >
          <span className="block font-medium">{t(($) => $.editor.bibList.notCitedTitle)}</span>
          <span className="block">{t(($) => $.editor.bibList.notCitedBody, { key: row.key })}</span>
        </InlineAlert>
      ) : null}
      {issues.map((issue) => (
        <InlineAlert
          key={issue.id}
          tone={issue.severity === "error" ? "destructive" : "warning"}
          bordered
          live={false}
          icon={issue.severity === "error" ? CircleAlert : TriangleAlert}
        >
          {projectDiagnosticText(issue.message)}
        </InlineAlert>
      ))}
      {uses && uses.length > 0 ? <CitedIn key={row.key} uses={uses} /> : null}
    </section>
  );
}

export function BibEntryPanel({ path, onReveal }: Readonly<{ path: string; onReveal: (from: number) => void }>) {
  const { t } = useTranslation(["editor"]);
  const projectId = useFilesStore((state) => state.projectId);
  const content = useBibContent(path);
  const rows = useBibRows(content);
  const snapshot = useProjectSnapshot();
  const citations = useCitations(snapshot);
  const search = useBibViewStore((state) => state.searches[bibViewKey(projectId, path)] ?? "");
  const query = useDeferredValue(search.trim().toLowerCase());
  const shown = useMemo(() => rows.filter((row) => matchesBibRow(row, query)), [rows, query]);
  const head = useEditorHead(path);
  const currentIndex = entryAt(rows, head);
  const current = currentIndex < 0 ? null : rows[currentIndex];
  const currentEnd = rows[currentIndex + 1]?.from ?? content.length;
  const issues = useMemo(
    () =>
      current && snapshot
        ? snapshot.diagnostics.filter(
            (issue) =>
              issue.location.file === path &&
              issue.location.range.from >= current.from &&
              issue.location.range.from < currentEnd,
          )
        : [],
    [current, currentEnd, path, snapshot],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowWindow = useRowWindow({ count: shown.length, scrollRef, listRef });
  const { rowHeight, scrollToIndex } = rowWindow;
  const shownIndex = current ? shown.indexOf(current) : -1;
  const followed = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (shownIndex < 0 || rowHeight <= 0 || followed.current === current?.key) return;
    followed.current = current?.key ?? null;
    scrollToIndex(shownIndex);
  }, [current?.key, rowHeight, scrollToIndex, shownIndex]);

  return (
    <div data-testid="bib-entry-panel" className="flex h-full min-h-0 flex-col bg-background">
      {current ? (
        <EntryCard path={path} row={current} uses={citations ? (citations.get(current.key) ?? []) : null} issues={issues} />
      ) : (
        <p className="border-b px-4 py-3 text-xs text-muted-foreground">{t(($) => $.editor.bibList.noEntryHere)}</p>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div ref={listRef} style={{ paddingTop: rowWindow.paddingTop, paddingBottom: rowWindow.paddingBottom }}>
          {shown.slice(rowWindow.start, rowWindow.end).map((row) => (
            <button
              key={`${row.key}\n${row.from}`}
              type="button"
              {...{ [ROW_WINDOW_ITEM]: "" }}
              aria-current={row === current ? "true" : undefined}
              onClick={() => onReveal(row.from)}
              className={cn(
                "flex h-10 w-full min-w-0 items-center gap-2 border-b px-4 text-left",
                row === current
                  ? "bg-primary/10 hover:bg-primary/15 focus-visible:bg-focus focus-visible:text-focus-foreground"
                  : "hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground",
              )}
            >
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{row.title || row.key}</span>
              {row.year ? <span className="shrink-0 text-[0.6875rem] tabular-nums text-muted-foreground">{row.year}</span> : null}
              {citations ? <CiteCount count={citations.get(row.key)?.length ?? 0} /> : null}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
