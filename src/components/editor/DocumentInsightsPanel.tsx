import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ChevronRight, Copy, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ErrorState, LoadingState } from "@/components/ui/empty";
import { InfoHint } from "@/components/ui/info-hint";
import {
  formatSubmissionMetadata,
  hasSubmissionMetadata,
  type DocumentInsightsBase,
  type InsightEntry,
  type InsightsEngine,
  type SourceLocation,
} from "@/features/document-insights";
import { insightsEngineFor, loadDocumentInsights, type LoadedInsights } from "@/features/document-insights-load";
import { describeError } from "@/lib/app-error";
import { logError } from "@/lib/log";
import { openProjectLocation } from "@/lib/open-location";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { SectionLabel } from "./ProjectInfo";
import { Collapse } from "@/components/ui/collapse";

type InsightList = "headings" | "figures" | "tables" | "equations" | "labels" | "citations" | "todos";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; loaded: LoadedInsights }
  | { status: "error"; message: string };

const LISTS: readonly InsightList[] = ["headings", "figures", "tables", "equations", "labels", "citations", "todos"];

function labelText(engine: InsightsEngine, label: string): string {
  if (engine === "typst") return `<${label}>`;
  if (engine === "markdown") return `#${label}`;
  return label;
}

function SourceRow({
  location,
  onOpen,
  children,
  testId,
}: Readonly<{
  location: SourceLocation | null;
  onOpen: (location: SourceLocation) => void;
  children: ReactNode;
  testId?: string;
}>) {
  const { t } = useTranslation(["editor"]);
  const className = "flex w-full items-start gap-2 rounded-md px-2 py-1 text-left text-xs";
  if (!location) {
    return (
      <div data-testid={testId} className={cn(className, "text-muted-foreground")} title={t(($) => $.editor.typstInsights.notInSource)}>
        {children}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid={testId}
      className={cn(className, "transition-colors hover:bg-accent/60 focus-visible:bg-focus focus-visible:text-focus-foreground")}
      title={t(($) => $.editor.typstInsights.openSource, { file: location.path, line: location.line })}
      onClick={() => onOpen(location)}
    >
      {children}
    </button>
  );
}

function Meta({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return <span className={cn("ml-auto shrink-0 font-mono text-[0.6875rem] tabular-nums text-muted-foreground", className)}>{children}</span>;
}

function EntryList({
  engine,
  entries,
  onOpen,
}: Readonly<{ engine: InsightsEngine; entries: readonly InsightEntry[]; onOpen: (location: SourceLocation) => void }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <ul className="space-y-0.5">
      {entries.map((entry) => (
        <li key={entry.id}>
          <SourceRow location={entry.location} onOpen={onOpen} testId="document-insight-entry">
            <span
              className={cn(
                "flex min-w-0 flex-1 items-baseline gap-2",
                entry.kind === "heading" && entry.level === 1 && "font-medium",
              )}
              style={entry.kind === "heading" ? { paddingLeft: `${Math.max(0, (entry.level ?? 1) - 1) * 0.75}rem` } : undefined}
            >
              {entry.number && (
                <span className="shrink-0 font-mono text-[0.6875rem] tabular-nums text-muted-foreground">
                  {entry.kind === "equation" ? `(${entry.number})` : entry.number}
                </span>
              )}
              <span className={cn("min-w-0 truncate", entry.kind === "equation" && "font-mono text-xs")}>
                {entry.text || t(($) => $.editor.typstInsights.untitled)}
              </span>
            </span>
            {entry.label && <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">{labelText(engine, entry.label)}</span>}
            {!entry.numbered && entry.kind !== "heading" && <Meta>{t(($) => $.editor.typstInsights.unnumbered)}</Meta>}
            {entry.page !== null && <Meta>{t(($) => $.editor.typstInsights.page, { page: entry.page })}</Meta>}
          </SourceRow>
        </li>
      ))}
    </ul>
  );
}

function MetadataField({ label, value }: Readonly<{ label: string; value: string | null }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-2 py-1 text-xs">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("min-w-0 whitespace-pre-wrap break-words", value ? "line-clamp-4 select-text" : "text-muted-foreground/70")}>
        {value || t(($) => $.editor.typstInsights.metadata.missing)}
      </dd>
    </div>
  );
}

function CompileDiagnostics({ loaded, onOpen }: Readonly<{ loaded: LoadedInsights; onOpen: (location: SourceLocation) => void }>) {
  const { t } = useTranslation(["editor"]);
  if (loaded.engine !== "typst" || loaded.insights.compiled?.status !== "failed") return null;
  return (
    <ErrorState size="compact" message={t(($) => $.editor.typstInsights.compileFailed)}>
      <ul className="w-full space-y-0.5" data-testid="document-insights-diagnostics">
        {loaded.insights.compiled.diagnostics.map((diagnostic) => {
          const location = diagnostic.file && diagnostic.line
            ? { path: diagnostic.file, line: diagnostic.line, column: diagnostic.column ?? 1 }
            : null;
          return (
            <li key={`${diagnostic.file}:${diagnostic.line}:${diagnostic.column}:${diagnostic.message}`}>
              <SourceRow location={location} onOpen={onOpen}>
                <span className="min-w-0 flex-1 break-words">{diagnostic.message}</span>
                {location && <Meta>{`${location.path}:${location.line}`}</Meta>}
              </SourceRow>
            </li>
          );
        })}
      </ul>
    </ErrorState>
  );
}

function ListRow({
  label,
  count,
  open,
  onToggle,
  children,
}: Readonly<{ label: string; count: number; open: boolean; onToggle: () => void; children: ReactNode }>) {
  const value = <span className="shrink-0 font-mono text-xs tabular-nums text-foreground">{count}</span>;
  if (count === 0) {
    return (
      <div className="flex items-center gap-2 py-1.5 pl-5 pr-1 text-sm">
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
        {value}
      </div>
    );
  }
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 rounded-md py-1.5 pr-1 text-left text-sm transition-colors hover:bg-accent/50 focus-visible:bg-focus focus-visible:text-focus-foreground"
        onClick={onToggle}
      >
        <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
        {value}
      </button>
      <Collapse open={open} className="pb-1.5">{children}</Collapse>
    </div>
  );
}

function ListEntries({
  list,
  engine,
  insights,
  onOpen,
}: Readonly<{ list: InsightList; engine: InsightsEngine; insights: DocumentInsightsBase; onOpen: (location: SourceLocation) => void }>) {
  const { t } = useTranslation(["editor"]);
  if (list === "labels") {
    return (
      <ul className="space-y-0.5">
        {insights.labels.map((label) => (
          <li key={label.name}>
            <SourceRow location={label.location} onOpen={onOpen}>
              <span className="min-w-0 flex-1 truncate font-mono">{labelText(engine, label.name)}</span>
              <Meta>{t(($) => $.editor.typstInsights.labelKinds[label.kind])}</Meta>
            </SourceRow>
          </li>
        ))}
      </ul>
    );
  }
  if (list === "citations") {
    return (
      <ul className="space-y-0.5">
        {insights.citations.map((citation) => (
          <li key={citation.key}>
            <SourceRow location={citation.location} onOpen={onOpen} testId="document-insight-citation">
              <span className="min-w-0 flex-1 truncate font-mono">{citation.key}</span>
              {citation.unresolved && (
                <Meta className="font-sans text-amber-700 dark:text-amber-300">{t(($) => $.editor.documentInsights.unresolved)}</Meta>
              )}
              <Meta className={citation.unresolved ? "ml-0" : undefined}>{t(($) => $.editor.typstInsights.cited, { count: citation.count })}</Meta>
            </SourceRow>
          </li>
        ))}
      </ul>
    );
  }
  if (list === "todos") {
    return (
      <ul className="space-y-0.5">
        {insights.todos.map((todo) => (
          <li key={`${todo.location.path}:${todo.location.line}:${todo.location.column}`}>
            <SourceRow location={todo.location} onOpen={onOpen}>
              <span className="min-w-0 flex-1 break-words">{todo.text}</span>
              <Meta>{`${todo.location.path}:${todo.location.line}`}</Meta>
            </SourceRow>
          </li>
        ))}
      </ul>
    );
  }
  return <EntryList engine={engine} entries={insights[list]} onOpen={onOpen} />;
}

function compileNote(loaded: LoadedInsights | null, t: TFunction<["editor"]>): string | null {
  if (!loaded) return null;
  if (loaded.engine === "typst") {
    const { compiled } = loaded.insights;
    if (!compiled) return null;
    const version = t(($) => $.editor.typstInsights.versionNote, { version: compiled.typstVersion, method: compiled.method });
    return compiled.status === "ready" && compiled.truncated ? `${version} ${t(($) => $.editor.typstInsights.truncated)}` : version;
  }
  if (loaded.engine === "markdown") return t(($) => $.editor.documentInsights.sourceOrder);
  if (loaded.numbers === "current") return t(($) => $.editor.documentInsights.numbersCurrent);
  if (loaded.numbers === "stale") return t(($) => $.editor.documentInsights.numbersStale);
  return t(($) => $.editor.documentInsights.numbersMissing);
}

export function DocumentInsightsPanel({ onClose }: Readonly<{ onClose: () => void }>) {
  const { t } = useTranslation(["editor"]);
  const [engine] = useState(() => insightsEngineFor(useFilesStore.getState().engine));
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [expanded, setExpanded] = useState<InsightList | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const request = useRef(0);
  const typst = engine === "typst";

  const load = useCallback(async () => {
    const id = ++request.current;
    setState({ status: "loading" });
    try {
      if (!engine) throw new Error("no document engine");
      const loaded = await loadDocumentInsights(engine);
      if (id === request.current) setState({ status: "ready", loaded });
    } catch (error) {
      void logError("document insights", error);
      if (id !== request.current) return;
      let message: string;
      if (!useFilesStore.getState().projectId || !engine) {
        message = typst ? t(($) => $.editor.typstInsights.noProject) : t(($) => $.editor.documentInsights.noProject);
      } else message = describeError(error);
      setState({ status: "error", message });
    }
  }, [engine, t, typst]);

  useEffect(() => {
    void load();
    return () => {
      request.current += 1;
    };
  }, [load]);

  const openSource = (location: SourceLocation) => {
    onClose();
    void openProjectLocation({ path: location.path, line: location.line, column: location.column }, { pdfView: "editor" });
  };

  const loaded = state.status === "ready" ? state.loaded : null;
  const insights: DocumentInsightsBase | null = loaded?.insights ?? null;
  const unresolved = insights ? insights.citations.filter((citation) => citation.unresolved).length : 0;

  const copyMetadata = async () => {
    if (!insights) return;
    setCopyError(null);
    const text = formatSubmissionMetadata(insights.metadata, {
      title: t(($) => $.editor.typstInsights.metadata.title),
      authors: t(($) => $.editor.typstInsights.metadata.authors),
      keywords: t(($) => $.editor.typstInsights.metadata.keywords),
      abstract: t(($) => $.editor.typstInsights.metadata.abstract),
    });
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t(($) => $.editor.typstInsights.metadataCopied));
    } catch (error) {
      void logError("copy submission metadata", error);
      setCopyError(t(($) => $.editor.typstInsights.copyFailed));
    }
  };

  const toggle = (list: InsightList) => setExpanded((current) => (current === list ? null : list));
  const note = compileNote(loaded, t);

  return (
    <div data-testid="document-insights" className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-3 pt-3">
        <div className="flex items-center gap-1">
          <p className="text-sm font-semibold text-foreground">{t(($) => $.editor.typstInsights.title)}</p>
          {note ? (
            <InfoHint label={note} side="bottom">
              {note}
            </InfoHint>
          ) : null}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {typst ? t(($) => $.editor.typstInsights.description) : t(($) => $.editor.documentInsights.description)}
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-2 pt-1">
        {state.status === "loading" && (
          <LoadingState
            size="compact"
            className="py-6"
            label={typst ? t(($) => $.editor.typstInsights.loading) : t(($) => $.editor.documentInsights.loading)}
            testId="document-insights-loading"
          />
        )}
        {state.status === "error" && <ErrorState size="compact" message={state.message} />}
        {loaded && insights && engine && (
          <>
            <CompileDiagnostics loaded={loaded} onOpen={openSource} />
            {unresolved > 0 && (
              <button
                type="button"
                data-testid="document-insights-unresolved"
                className="mt-2 w-full rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-left text-xs text-amber-800 transition-colors hover:bg-amber-500/15 focus-visible:bg-amber-500/15 dark:text-amber-300"
                onClick={() => setExpanded("citations")}
              >
                {t(($) => $.editor.documentInsights.unresolvedCount, { count: unresolved })}
              </button>
            )}
            <SectionLabel>{t(($) => $.editor.projectInfo.document)}</SectionLabel>
            <div className="divide-y divide-border/60">
              {LISTS.map((list) => (
                <ListRow
                  key={list}
                  label={t(($) => $.editor.typstInsights.tabs[list])}
                  count={insights[list].length}
                  open={expanded === list}
                  onToggle={() => toggle(list)}
                >
                  <ListEntries list={list} engine={engine} insights={insights} onOpen={openSource} />
                </ListRow>
              ))}
            </div>
            <SectionLabel>{t(($) => $.editor.typstInsights.metadata.heading)}</SectionLabel>
            <dl data-testid="document-insights-metadata" className="rounded-lg border bg-muted/30 px-3 py-1.5">
              <MetadataField label={t(($) => $.editor.typstInsights.metadata.title)} value={insights.metadata.title} />
              <MetadataField label={t(($) => $.editor.typstInsights.metadata.authors)} value={insights.metadata.authors.join(", ") || null} />
              <MetadataField label={t(($) => $.editor.typstInsights.metadata.keywords)} value={insights.metadata.keywords.join(", ") || null} />
              <MetadataField label={t(($) => $.editor.typstInsights.metadata.date)} value={insights.metadata.date} />
              <MetadataField label={t(($) => $.editor.typstInsights.metadata.abstract)} value={insights.metadata.abstract} />
            </dl>
          </>
        )}
      </div>
      <div className="shrink-0 space-y-2 px-3 pb-3 pt-1">
        {copyError && (
          <p role="alert" className="text-xs text-destructive">
            {copyError}
          </p>
        )}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={state.status === "loading"} onClick={() => void load()}>
            <RefreshCw aria-hidden className="size-3.5" /> {t(($) => $.editor.typstInsights.refresh)}
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="document-insights-copy-metadata"
            disabled={!insights || !hasSubmissionMetadata(insights.metadata)}
            onClick={() => void copyMetadata()}
          >
            <Copy aria-hidden className="size-3.5" /> {t(($) => $.editor.typstInsights.copyMetadata)}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function DocumentInsightsDialog({ onClose }: Readonly<{ onClose: () => void }>) {
  const { t } = useTranslation(["editor"]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="flex max-h-[min(40rem,88dvh)] max-w-sm flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{t(($) => $.editor.typstInsights.title)}</DialogTitle>
        <DocumentInsightsPanel onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
