import { useEffect, useMemo, useRef, useState } from "react";
import { tableHighlights, type MetricDirection, type TableHighlight } from "@oleafly/conversion-registry/table";
import { useTranslation } from "react-i18next";
import { Copy, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  closeDialogThen,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { SectionHeading } from "@/components/ui/section-heading";
import { Switch } from "@/components/ui/switch";
import { pickTableImportPath } from "@/lib/native-file-dialog";
import { logError } from "@/lib/log";
import { readOnlyEditMessage } from "@/lib/read-only-files";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useTableImportStore } from "@/store/table-import";
import { insertAtCursor } from "@/components/editor/cm/controller";
import {
  emitLinkedTable,
  emitTable,
  hasValidTableLabel,
  planLinkedTable,
  readTableFile,
  resultColumns,
  writeLinkedTableData,
  type TableFile,
  type TableTarget,
} from "@/features/table-import";

import { ToolPane, ToolPreviewSurface, ToolSegmentedControl, ToolSplitView } from "@/components/tools/ToolWorkspace";
import { basename } from "@/lib/path-utils";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

const PREVIEW_ROWS = 6;
const PREVIEW_COLUMNS = 6;
const PREVIEW_COLUMN_KEYS = Array.from({ length: PREVIEW_COLUMNS }, (_, column) => `column-${column}`);

type DirectionChoice = MetricDirection | "skip";

interface TableImportContext {
  projectId: string | null;
  activePath: string | null;
  target: TableTarget;
}

function contextMatches(context: TableImportContext): boolean {
  const files = useFilesStore.getState();
  return files.projectId === context.projectId && files.activePath === context.activePath;
}

export function TableImportDialog() {
  const { t } = useTranslation(["editor"]);
  const open = useTableImportStore((state) => state.open);
  const setOpen = useTableImportStore((state) => state.setOpen);
  const engine = useFilesStore((state) => state.engine);
  const tree = useFilesStore((state) => state.tree);
  const [rows, setRows] = useState<string[][]>([]);
  const [tableFile, setTableFile] = useState<TableFile | null>(null);
  const [linked, setLinked] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [header, setHeader] = useState(true);
  const [caption, setCaption] = useState("");
  const [label, setLabel] = useState("tab:imported");
  const [boldBest, setBoldBest] = useState(false);
  const [underlineSecond, setUnderlineSecond] = useState(false);
  const [directionChoices, setDirectionChoices] = useState<Record<number, DirectionChoice>>({});
  const [error, setError] = useState<string | null>(null);
  const selectionRequest = useRef(0);
  const busyRef = useRef(false);
  const [tableContext, setTableContext] = useState<TableImportContext | null>(null);

  const target: TableTarget = engine?.id === "typst" ? "typst" : "latex";

  useEffect(() => {
    if (!open) {
      selectionRequest.current += 1;
      setRows([]);
      setTableFile(null);
      setFileName(null);
      setDirectionChoices({});
      setError(null);
      setTableContext(null);
      busyRef.current = false;
      setBusy(false);
    }
  }, [open]);

  const tableTarget = tableContext?.target ?? target;
  const linkedPlan = linked && tableFile && fileName && tableContext?.activePath
    ? planLinkedTable(tableFile, fileName, tree, tableContext.activePath)
    : null;
  const columnCount = rows.reduce((count, row) => Math.max(count, row.length), 0);
  const highlightable = !(linked && target === "typst");
  const highlighting = highlightable && (boldBest || underlineSecond);
  const metricColumns = useMemo(() => (highlighting ? resultColumns(rows, header) : []), [highlighting, rows, header]);
  const directionOf = (column: number, direction: MetricDirection | null): DirectionChoice =>
    directionChoices[column] ?? direction ?? "skip";
  const highlight = useMemo((): TableHighlight | undefined => {
    if (!highlighting) return undefined;
    const chosen = new Map(metricColumns.map(({ column, direction }) => [column, directionChoices[column] ?? direction]));
    return {
      directions: Array.from({ length: columnCount }, (_, column) => {
        const choice = chosen.get(column);
        return choice === "higher" || choice === "lower" ? choice : null;
      }),
      best: boldBest,
      second: underlineSecond,
    };
  }, [highlighting, boldBest, underlineSecond, metricColumns, directionChoices, columnCount]);
  const previewMarks = useMemo(() => (highlight ? tableHighlights(rows, { header, highlight }) : []), [rows, header, highlight]);

  const validLabel = (): string | null => {
    const trimmedLabel = label.trim();
    if (trimmedLabel && !hasValidTableLabel(trimmedLabel)) {
      setError(t(($) => $.editor.tableImport.invalidLabel));
      return null;
    }
    return trimmedLabel;
  };

  const source = (): string | null => {
    const trimmedLabel = validLabel();
    if (trimmedLabel === null) return null;
    return emitTable(rows, {
      header,
      caption: caption.trim() || undefined,
      label: trimmedLabel || undefined,
      highlight,
      target: tableTarget,
    });
  };

  const chooseFile = async () => {
    if (busyRef.current) return;
    const request = ++selectionRequest.current;
    const context: TableImportContext = {
      projectId: useFilesStore.getState().projectId,
      activePath: useFilesStore.getState().activePath,
      target,
    };
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const selection = await pickTableImportPath();
      if (typeof selection !== "string") return;
      if (!contextMatches(context)) {
        throw new Error(t(($) => $.editor.tableImport.activeChangedPicker));
      }
      const parsed = await readTableFile(selection);
      if (parsed.rows.length === 0) {
        throw new Error(t(($) => $.editor.tableImport.noRows));
      }
      if (request === selectionRequest.current && contextMatches(context)) {
        setRows(parsed.rows);
        setTableFile(parsed);
        setDirectionChoices({});
        setFileName(basename(selection));
        setTableContext(context);
      } else if (request === selectionRequest.current) {
        throw new Error(t(($) => $.editor.tableImport.activeChangedLoading));
      }
    } catch (e) {
      if (request === selectionRequest.current) {
        void logError("import table", e);
        setError(e instanceof Error ? e.message : t(($) => $.editor.tableImport.readFailed));
        setRows([]);
        setTableFile(null);
        setFileName(null);
      }
    } finally {
      if (request === selectionRequest.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const insert = () => {
    if (rows.length === 0) return;
    if (!tableContext || !contextMatches(tableContext)) {
      setError(t(($) => $.editor.tableImport.activeChangedInsert));
      return;
    }
    const readOnly = readOnlyEditMessage(tableContext.activePath);
    if (readOnly) {
      setError(readOnly);
      return;
    }
    if (linkedPlan) {
      void insertLinked(tableContext, linkedPlan);
      return;
    }
    const tableSource = source();
    if (!tableSource) return;
    closeDialogThen(() => setOpen(false), () => insertAtCursor(`\n${tableSource}\n`));
    toast.success(
      tableContext.target === "typst"
        ? t(($) => $.editor.tableImport.insertedTypst)
        : t(($) => $.editor.tableImport.insertedLatex),
    );
  };

  const insertLinked = async (context: TableImportContext, plan: NonNullable<typeof linkedPlan>) => {
    const trimmedLabel = validLabel();
    if (trimmedLabel === null || !context.projectId || busyRef.current) return;
    const tableSource = emitLinkedTable(rows, {
      header,
      caption: caption.trim() || undefined,
      label: trimmedLabel || undefined,
      highlight,
      target: context.target,
    }, plan);
    const request = selectionRequest.current;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await writeLinkedTableData(context.projectId, plan);
    } catch (e) {
      void logError("link table data", e);
      if (request === selectionRequest.current) setError(t(($) => $.editor.tableImport.linkFailed));
      return;
    } finally {
      if (request === selectionRequest.current) {
        busyRef.current = false;
        setBusy(false);
      }
    }
    if (request !== selectionRequest.current) return;
    if (!contextMatches(context)) {
      setError(t(($) => $.editor.tableImport.activeChangedInsert));
      return;
    }
    closeDialogThen(() => setOpen(false), () => insertAtCursor(`\n${tableSource}\n`));
    toast.success(
      context.target === "typst"
        ? t(($) => $.editor.tableImport.insertedLinked, { path: plan.dataPath })
        : t(($) => $.editor.tableImport.insertedLinkedLatex, { path: plan.dataPath }),
    );
  };

  const copy = async () => {
    if (rows.length === 0) return;
    const tableSource = source();
    if (!tableSource) return;
    setError(null);
    try {
      await navigator.clipboard.writeText(tableSource);
      toast.success(t(($) => $.editor.tableImport.copied));
    } catch (e) {
      void logError("copy table source", e);
      setError(t(($) => $.editor.tableImport.copyFailed));
    }
  };

  const engineFooter = target === "typst" ? t(($) => $.editor.tableImport.footerTypst) : t(($) => $.editor.tableImport.footerLatex);
  const linkedFooter = (path: string) => target === "typst"
    ? t(($) => $.editor.tableImport.footerLinked, { path })
    : t(($) => $.editor.tableImport.footerLinkedLatex, { path });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent data-testid="table-import-dialog" className="flex h-[min(42rem,85dvh)] max-w-5xl flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <div className="flex items-center gap-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted">
              <FileSpreadsheet aria-hidden className="size-4" />
            </div>
            <div className="space-y-1">
              <DialogTitle className="text-sm leading-tight">{t(($) => $.editor.tableImport.title)}</DialogTitle>
              <DialogDescription className="text-xs">{t(($) => $.editor.tableImport.description)}</DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <ToolSplitView>
          <ToolPane
            title={t(($) => $.editor.tableImport.spreadsheetPane)}
            badge={target === "typst" ? "Typst" : "LaTeX"}
            footer={<p className="text-xs leading-relaxed text-muted-foreground">{linkedPlan ? linkedFooter(linkedPlan.dataPath) : engineFooter}</p>}
          >
            <div className="space-y-5 p-5">
              <div className="space-y-2">
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void chooseFile()}>
                  {busy ? <Spinner size="sm" /> : <FileSpreadsheet aria-hidden className="size-3.5" />}
                  {fileName ? t(($) => $.editor.tableImport.chooseAnother) : t(($) => $.editor.tableImport.chooseFile)}
                </Button>
                {fileName && <p className="break-all text-xs text-muted-foreground" data-testid="table-import-file">{t(($) => $.editor.tableImport.selectedSummary, { file: fileName, rows: rows.length, columns: columnCount })}</p>}
              </div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="table-import-header" className="text-sm">{t(($) => $.editor.tableImport.firstRowHeader)}</label>
                <Switch id="table-import-header" checked={header} onCheckedChange={setHeader} aria-label={t(($) => $.editor.tableImport.firstRowHeader)} />
              </div>
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <label htmlFor="table-import-linked" className="text-sm">{t(($) => $.editor.tableImport.keepLinked)}</label>
                  <p className="text-xs leading-relaxed text-muted-foreground">{target === "typst" ? t(($) => $.editor.tableImport.keepLinkedHint) : t(($) => $.editor.tableImport.keepLinkedHintLatex)}</p>
                </div>
                <Switch id="table-import-linked" data-testid="table-import-linked" checked={linked} onCheckedChange={setLinked} aria-label={t(($) => $.editor.tableImport.keepLinked)} />
              </div>
              {highlightable && <fieldset aria-labelledby="table-import-results" className="min-w-0 space-y-3">
                <SectionHeading as="p" id="table-import-results">{t(($) => $.editor.tableImport.resultsTable)}</SectionHeading>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="table-import-best" className="text-sm">{t(($) => $.editor.tableImport.boldBest)}</label>
                  <Switch id="table-import-best" checked={boldBest} onCheckedChange={setBoldBest} aria-label={t(($) => $.editor.tableImport.boldBest)} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="table-import-second" className="text-sm">{t(($) => $.editor.tableImport.underlineSecond)}</label>
                  <Switch id="table-import-second" checked={underlineSecond} onCheckedChange={setUnderlineSecond} aria-label={t(($) => $.editor.tableImport.underlineSecond)} />
                </div>
                {metricColumns.map(({ column, title, direction }) => {
                  const name = title || t(($) => $.editor.tableImport.columnNumber, { number: column + 1 });
                  return (
                    <div key={column} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-xs">{name}</span>
                      <ToolSegmentedControl
                        label={t(($) => $.editor.tableImport.columnDirection, { column: name })}
                        value={directionOf(column, direction)}
                        options={[
                          { value: "higher", label: t(($) => $.editor.tableImport.higherBetter) },
                          { value: "lower", label: t(($) => $.editor.tableImport.lowerBetter) },
                          { value: "skip", label: t(($) => $.editor.tableImport.skipColumn) },
                        ]}
                        onChange={(choice) => setDirectionChoices((choices) => ({ ...choices, [column]: choice }))}
                      />
                    </div>
                  );
                })}
              </fieldset>}
              <div className="grid gap-2">
                <label htmlFor="table-import-caption" className="text-xs text-muted-foreground">{t(($) => $.editor.tableImport.captionLabel)}</label>
                <Input id="table-import-caption" value={caption} onChange={(event) => setCaption(event.target.value)} placeholder={t(($) => $.editor.tableImport.captionPlaceholder)} />
              </div>
              <div className="grid gap-2">
                <label htmlFor="table-import-label" className="text-xs text-muted-foreground">{t(($) => $.editor.tableImport.labelLabel)}</label>
                <Input {...LITERAL_INPUT} id="table-import-label" value={label} onChange={(event) => { setLabel(event.target.value); setError(null); }} placeholder={t(($) => $.editor.tableImport.labelPlaceholder)} />
              </div>
              {error && <p role="alert" className="select-text text-sm text-destructive">{error}</p>}
            </div>
          </ToolPane>
          <ToolPane title={t(($) => $.editor.tableImport.preview)} badge={rows.length ? t(($) => $.editor.tableImport.rowCount, { count: rows.length }) : undefined}>
            <ToolPreviewSurface className="justify-center">
              {rows.length ? <div className="space-y-3">
                <div className="overflow-auto">
                  <table className="w-full select-text border-y-2 border-foreground/40 text-left text-xs" data-testid="table-import-preview">
                    <tbody>{rows.slice(0, PREVIEW_ROWS).map((row, rowIndex) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: positional spreadsheet rows
                      <tr key={rowIndex} className={header && rowIndex === 0 ? "border-b border-foreground/30 font-semibold" : "border-b border-border/60 last:border-b-0"}>
                        {row.slice(0, PREVIEW_COLUMNS).map((cell, cellIndex) => {
                          const Cell = header && rowIndex === 0 ? "th" : "td";
                          const mark = previewMarks[rowIndex]?.[cellIndex];
                          return (
                            <Cell key={PREVIEW_COLUMN_KEYS[cellIndex]} scope={Cell === "th" ? "col" : undefined} className={cn("min-w-20 max-w-64 whitespace-pre-wrap break-words px-3 py-2", mark === "best" && "font-semibold", mark === "second" && "underline")}>{cell}</Cell>
                          );
                        })}
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
                {caption.trim() && <p className="text-center text-xs text-muted-foreground">{caption.trim()}</p>}
                {(rows.length > PREVIEW_ROWS || columnCount > PREVIEW_COLUMNS) && <p className="text-xs text-muted-foreground">{t(($) => $.editor.tableImport.previewSummary, { rows: Math.min(rows.length, PREVIEW_ROWS), columns: Math.min(columnCount, PREVIEW_COLUMNS) })}</p>}
              </div> : <div className="mx-auto max-w-xs space-y-2 text-center">
                <FileSpreadsheet aria-hidden className="mx-auto mb-4 size-8 text-muted-foreground/60" />
                <p className="text-sm font-medium">{t(($) => $.editor.tableImport.emptyTitle)}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{t(($) => $.editor.tableImport.emptyBody)}</p>
              </div>}
            </ToolPreviewSurface>
          </ToolPane>
        </ToolSplitView>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3">
          {!linkedPlan && <Button type="button" variant="outline" size="sm" disabled={busy || rows.length === 0} onClick={() => void copy()}><Copy aria-hidden className="size-3.5" /> {t(($) => $.editor.tableImport.copySource)}</Button>}
          <Button type="button" size="sm" disabled={busy || rows.length === 0} data-testid="table-import-insert" onClick={insert}>{t(($) => $.editor.tableImport.insertAtCursor)}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
