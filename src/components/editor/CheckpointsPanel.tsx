import { currentLocale, i18n } from "@/i18n";
import { CheckBadge } from "@/components/ui/check-badge";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ArchiveRestore,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileUp,
  FolderOpen,
  Pencil,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { Badge } from "@/components/ui/badge";
import { Button, DANGER_HOVER } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { useCopyStatus } from "@/components/ui/use-copy-status";
import { decodeAppError } from "@/lib/app-error";
import {
  checkpointDelete,
  checkpointEngineLabel,
  checkpointExport,
  checkpointFiles,
  checkpointImport,
  checkpointInspect,
  checkpointKeepLatest,
  checkpointList,
  checkpointReset,
  checkpointRestore,
  checkpointRevealStore,
  checkpointSaveFile,
  checkpointSetLabel,
  checkpointStats,
  type CheckpointCaptureNotice,
  type CheckpointFileSummary,
  type CheckpointStoreInspection,
  type CheckpointStoreStats,
  type CheckpointSummary,
} from "@/lib/checkpoints";
import { useDisplayPath } from "@/lib/display-path";
import { formatBytes } from "@/lib/format-bytes";
import { formatNumber, formatRelativeTimeFrom } from "@/lib/intl";
import { logError } from "@/lib/log";
import { pickOpenPath, pickSavePath } from "@/lib/native-file-dialog";
import { notifyError, toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { showInFileManagerLabel } from "@/lib/file-manager-label";
import { runWithEditorMutationLease, useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { Spinner } from "@/components/ui/spinner";
import { Collapse } from "@/components/ui/collapse";

export interface CheckpointSource {
  projectId: string;
  name: string;
  summary: string;
  emptyHint: string;
  saveLabel: string;
  restoreLabel: string;
  save: () => Promise<void>;
  restore: (snapshotRoot: string) => Promise<boolean>;
  preview: (snapshotRoot: string) => ReactNode;
  close: () => void;
}

type Confirmation =
  | { kind: "restore" | "delete"; snapshotRoot: string }
  | { kind: "keep-latest" | "reset" }
  | null;

type FileState =
  | { status: "loading" }
  | { status: "ready"; files: CheckpointFileSummary[] }
  | { status: "error" };

type PanelActionToken = {
  projectId: string;
  session: number;
  request: number;
};

function checkpointsPanelIsActive(): boolean {
  const settings = useSettingsStore.getState();
  return settings.versioningOpen;
}

function formatCompletedAt(value: number): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? i18n.t(($) => $.editor.checkpoints.timeNotRecorded)
    : new Intl.DateTimeFormat(currentLocale(), {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      }).format(date);
}

function formatCheckpointAge(value: number, now: number): string {
  if (!Number.isFinite(value)) return i18n.t(($) => $.editor.checkpoints.timeNotRecorded);
  return formatRelativeTimeFrom(value, now, { justNow: i18n.t(($) => $.editor.checkpoints.justNow) });
}

function isoTimestamp(value: number): string | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function shortRoot(snapshotRoot: string): string {
  return snapshotRoot.slice(0, 8);
}

function safeArchiveName(name: string): string {
  const collapsed = name.trim().replaceAll(/[^\w.-]+/g, "_");
  let start = 0;
  while (start < collapsed.length && collapsed[start] === ".") start += 1;
  let end = collapsed.length;
  while (end > start && collapsed[end - 1] === ".") end -= 1;
  return collapsed.slice(start, end) || "project";
}

function captureNoticeText(notice: CheckpointCaptureNotice | undefined): string | null {
  if (!notice) return null;
  if (notice.paused) {
    return i18n.t(($) => $.editor.checkpoints.capture.paused, {
      files: formatNumber(notice.paused.file_limit),
      size: formatBytes(notice.paused.byte_limit),
    });
  }
  const { links, unsupported_names, large, cloud, other } = notice.skipped;
  const count = links + unsupported_names + large + cloud + other;
  if (count === 0) return null;
  return i18n.t(($) => $.editor.checkpoints.capture.skipped, {
    count,
    formattedCount: formatNumber(count),
  });
}

function checkpointFileName(file: CheckpointFileSummary): string {
  return file.folder_settings ? i18n.t(($) => $.editor.checkpoints.files.folderSettings) : file.path;
}

function unstoredSentence(count: number): string {
  return i18n.t(($) => $.editor.checkpoints.unstored, { count });
}

function AdvancedCard({
  id,
  title,
  description,
  children,
}: Readonly<{
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}>) {
  const headingId = `checkpoints-advanced-${id}`;
  return (
    <section aria-labelledby={headingId} className="overflow-hidden rounded-xl border bg-card/60">
      <div className="border-b px-4 py-3">
        <h3 id={headingId} className="text-sm font-medium">
          {title}
        </h3>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-3 px-4 py-4 text-sm">{children}</div>
    </section>
  );
}

function StoreSummary({ stats }: Readonly<{ stats: CheckpointStoreStats }>) {
  const { t } = useTranslation(["common", "editor"]);
  const items = [
    {
      label: t(($) => $.editor.checkpoints.storeSummary.checkpoints),
      value: formatNumber(stats.checkpoint_count),
    },
    { label: t(($) => $.editor.checkpoints.storeSummary.stored), value: formatBytes(stats.stored_pack_bytes) },
    { label: t(($) => $.editor.checkpoints.storeSummary.sourceSize), value: formatBytes(stats.logical_bytes) },
    {
      label: t(($) => $.editor.checkpoints.storeSummary.reclaimable),
      value: formatBytes(stats.reclaimable_bytes),
    },
  ];

  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-[0.6875rem] text-muted-foreground">{item.label}</dt>
          <dd className="truncate text-sm font-medium tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CatalogFacts({ inspection }: Readonly<{ inspection: CheckpointStoreInspection }>) {
  const { t } = useTranslation(["common", "editor"]);
  const displayPath = useDisplayPath();
  const counts = inspection.table_counts;
  const facts: [string, string][] = [
    [t(($) => $.editor.checkpoints.catalog.formatVersion), formatNumber(inspection.format_version)],
    [
      t(($) => $.editor.checkpoints.catalog.lineage),
      inspection.lineage || t(($) => $.editor.checkpoints.catalog.lineageMissing),
    ],
    [
      t(($) => $.editor.checkpoints.catalog.catalogFile),
      inspection.catalog_path
        ? displayPath(inspection.catalog_path)
        : t(($) => $.editor.checkpoints.catalog.catalogFileMissing),
    ],
    [t(($) => $.editor.checkpoints.catalog.checkpoints), formatNumber(counts.checkpoints)],
    [t(($) => $.editor.checkpoints.catalog.manifests), formatNumber(counts.manifests)],
    [t(($) => $.editor.checkpoints.catalog.packs), formatNumber(counts.packs)],
    [t(($) => $.editor.checkpoints.catalog.chunks), formatNumber(counts.chunks)],
    [t(($) => $.editor.checkpoints.catalog.manifestChunks), formatNumber(counts.manifest_chunks)],
  ];
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
      {facts.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-muted-foreground">{term}</dt>
          <dd className="min-w-0 select-text break-all font-mono">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function PackTable({ inspection }: Readonly<{ inspection: CheckpointStoreInspection }>) {
  const { t } = useTranslation(["common", "editor"]);
  if (inspection.packs.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">{t(($) => $.editor.checkpoints.catalog.noPacks)}</p>
    );
  }
  return (
    <table className="w-full text-left text-xs">
      <caption className="sr-only">{t(($) => $.editor.checkpoints.catalog.packsCaption)}</caption>
      <thead className="text-muted-foreground">
        <tr>
          <th scope="col" className="py-1 font-medium">
            {t(($) => $.editor.checkpoints.catalog.pack)}
          </th>
          <th scope="col" className="py-1 text-right font-medium">
            {t(($) => $.editor.checkpoints.catalog.size)}
          </th>
          <th scope="col" className="py-1 text-right font-medium">
            {t(($) => $.editor.checkpoints.catalog.chunkCount)}
          </th>
        </tr>
      </thead>
      <tbody>
        {inspection.packs.map((pack) => (
          <tr key={pack.file_name} className="border-t">
            <td className="py-1 pr-2 font-mono">{pack.file_name}</td>
            <td className="py-1 text-right tabular-nums">{formatBytes(pack.bytes)}</td>
            <td className="py-1 text-right tabular-nums">{formatNumber(pack.chunk_count)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CheckpointFileRows({ state }: Readonly<{ state: FileState | undefined }>) {
  const { t } = useTranslation(["common", "editor"]);
  if (!state || state.status === "loading") {
    return (
      <output className="flex items-center gap-2 py-1 text-[0.6875rem] text-muted-foreground">
        <Spinner size="xs" />
        {t(($) => $.editor.checkpoints.files.loading)}
      </output>
    );
  }
  if (state.status === "error") {
    return (
      <p className="py-1 text-[0.6875rem] text-destructive" role="alert">
        {t(($) => $.editor.checkpoints.files.loadFailed)}
      </p>
    );
  }
  if (state.files.length === 0) {
    return (
      <p className="py-1 text-[0.6875rem] text-muted-foreground">
        {t(($) => $.editor.checkpoints.files.noneRecorded)}
      </p>
    );
  }
  return (
    <ul className="list-none space-y-1 p-0">
      {state.files.map((file) => (
        <li key={file.path} className="flex items-center gap-1.5 text-[0.6875rem]">
          <Tooltip label={checkpointFileName(file)} className="min-w-0 flex-1">
            <span className="block select-text truncate font-mono">{checkpointFileName(file)}</span>
          </Tooltip>
          {file.stored ? null : (
            <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[0.625rem]">
              {t(($) => $.editor.checkpoints.files.notStored)}
            </Badge>
          )}
          <Badge variant="muted" size="sm" className="shrink-0 tabular-nums">
            {formatBytes(file.bytes)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

interface FileListProps {
  id: string;
  label: string;
  state: FileState | undefined;
  busy: boolean;
  onRetry: () => void;
  onSaveFile: (file: CheckpointFileSummary) => void;
}

function canSaveFile(file: CheckpointFileSummary): boolean {
  return file.stored && file.path.toLowerCase().endsWith(".pdf");
}

function FileList({ id, label, state, busy, onRetry, onSaveFile }: Readonly<FileListProps>) {
  const { t } = useTranslation(["common", "editor"]);
  if (!state || state.status === "loading") {
    return (
      <LoadingState
        id={id}
        size="compact"
        className="mt-2 rounded-md border bg-muted/20 px-3 py-2"
        label={t(($) => $.editor.checkpoints.files.loading)}
      />
    );
  }

  if (state.status === "error") {
    return (
      <div id={id} className="mt-2 rounded-md border bg-muted/20 px-3 py-2 text-xs">
        <p className="text-destructive" role="alert">
          {t(($) => $.editor.checkpoints.files.loadFailed)}
        </p>
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          {t(($) => $.editor.checkpoints.files.tryAgain)}
        </Button>
      </div>
    );
  }

  if (state.files.length === 0) {
    return (
      <p id={id} className="mt-2 rounded-md border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
        {t(($) => $.editor.checkpoints.files.noneInCheckpoint)}
      </p>
    );
  }

  return (
    <ul
      id={id}
      aria-label={t(($) => $.editor.checkpoints.files.listLabel, { version: label })}
      className="mt-2 list-none rounded-md border bg-muted/20 p-0"
    >
      {state.files.map((file) => (
        <li
          key={file.path}
          data-testid="checkpoint-file"
          data-path={file.path}
          className="flex min-h-10 items-center gap-2 border-b px-3 py-1.5 last:border-b-0"
        >
          <Tooltip label={checkpointFileName(file)} className="min-w-0 flex-1">
            <span className="block truncate font-mono text-xs">{checkpointFileName(file)}</span>
          </Tooltip>
          {file.stored ? null : (
            <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[0.625rem]">
              {t(($) => $.editor.checkpoints.files.notStored)}
            </Badge>
          )}
          <Badge variant="muted" size="sm" className="shrink-0 tabular-nums">
            {formatBytes(file.bytes)}
          </Badge>
          {canSaveFile(file) ? (
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0"
              disabled={busy}
              aria-label={t(($) => $.editor.checkpoints.files.savePdfFor, {
                name: checkpointFileName(file),
              })}
              onClick={() => onSaveFile(file)}
            >
              <Download className="size-3.5" />
              {t(($) => $.editor.checkpoints.files.savePdf)}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

interface TimelineEntryProps {
  checkpoint: CheckpointSummary;
  version: string;
  age: string;
  busy: boolean;
  expanded: boolean;
  confirmation: Confirmation;
  fileState: FileState | undefined;
  copied: boolean;
  editingLabel: boolean;
  labelDraft: string;
  savingLabel: boolean;
  preview?: ReactNode;
  restoreLabel?: string;
  onToggleFiles: () => void;
  onConfirm: (confirmation: Confirmation) => void;
  onRestore: () => void;
  onDelete: () => void;
  onCopyRoot: () => void;
  onRetryFiles: () => void;
  onSaveFile: (file: CheckpointFileSummary) => void;
  onStartLabelEdit: () => void;
  onLabelDraftChange: (value: string) => void;
  onSaveLabel: () => void;
  onCancelLabel: () => void;
  onRemoveLabel: () => void;
}

function TimelineEntry({
  checkpoint,
  version,
  age,
  busy,
  expanded,
  confirmation,
  fileState,
  copied,
  editingLabel,
  labelDraft,
  savingLabel,
  preview,
  restoreLabel,
  onToggleFiles,
  onConfirm,
  onRestore,
  onDelete,
  onCopyRoot,
  onRetryFiles,
  onSaveFile,
  onStartLabelEdit,
  onLabelDraftChange,
  onSaveLabel,
  onCancelLabel,
  onRemoveLabel,
}: Readonly<TimelineEntryProps>) {
  const { t } = useTranslation(["common", "editor"]);
  const root = checkpoint.snapshot_root;
  const label = checkpoint.label?.trim() ? checkpoint.label.trim() : null;
  const title = label ?? version;
  const restoring = confirmation?.kind === "restore" && confirmation.snapshotRoot === root;
  const deleting = confirmation?.kind === "delete" && confirmation.snapshotRoot === root;
  const filesId = `checkpoint-files-${root}`;
  const unstored =
    fileState?.status === "ready" ? fileState.files.filter((file) => !file.stored).length : 0;

  const renderActions = () => {
    if (restoring) {
      return (
        <>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={onRestore}
            title={restoreLabel ? undefined : t(($) => $.editor.checkpoints.entry.restoreTooltip, { version })}
          >
            {restoreLabel ?? t(($) => $.editor.checkpoints.entry.restoreFiles)}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onConfirm(null)}>
            {t(($) => $.common.actions.cancel)}
          </Button>
        </>
      );
    }
    if (deleting) {
      return (
        <>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={onDelete}
            title={t(($) => $.editor.checkpoints.entry.deleteTooltip, { version })}
          >
            {t(($) => $.editor.checkpoints.entry.deleteCheckpoint)}
          </Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onConfirm(null)}>
            {t(($) => $.common.actions.cancel)}
          </Button>
        </>
      );
    }
    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t(($) => $.editor.checkpoints.entry.restoreFor, { version })}
          disabled={busy}
          onClick={() => onConfirm({ kind: "restore", snapshotRoot: root })}
        >
          <RotateCcw className="size-3.5" />
          {t(($) => $.editor.checkpoints.entry.restore)}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          aria-label={t(($) => $.editor.checkpoints.entry.deleteFor, { version })}
          disabled={busy}
          onClick={() => onConfirm({ kind: "delete", snapshotRoot: root })}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </>
    );
  };

  const renderCheckpointId = () => {
    if (!root) return null;
    return (
      <>
        <span aria-hidden>·</span>
        <Tooltip
          label={
            copied
              ? t(($) => $.editor.checkpoints.entry.idCopied)
              : t(($) => $.editor.checkpoints.entry.copyId)
          }
          side="top"
        >
          <button
            type="button"
            aria-label={t(($) => $.editor.checkpoints.entry.copyIdFor, {
              id: shortRoot(root),
            })}
            onClick={onCopyRoot}
            className="inline-flex items-center gap-1 rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 font-mono text-[0.6875rem] text-foreground/80 hover:border-primary/40 hover:bg-accent hover:text-foreground"
          >
            {shortRoot(root)}
            {copied ? (
              <Check className="size-2.5 text-emerald-500" />
            ) : (
              <Copy className="size-2.5 opacity-60" />
            )}
          </button>
        </Tooltip>
      </>
    );
  };

  const renderLabelRow = () => {
    if (editingLabel) {
      return (
        <>
          <Input
            autoFocus
            aria-label={t(($) => $.editor.checkpoints.entry.labelInput)}
            data-modal-escape-inner=""
            maxLength={80}
            value={labelDraft}
            disabled={savingLabel}
            placeholder={t(($) => $.editor.checkpoints.entry.labelPlaceholder)}
            className="h-7 w-48 text-sm"
            onChange={(event) => onLabelDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onSaveLabel();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                onCancelLabel();
              }
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t(($) => $.editor.checkpoints.entry.saveLabel)}
            disabled={savingLabel}
            onClick={onSaveLabel}
          >
            <Check className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t(($) => $.editor.checkpoints.entry.cancelLabel)}
            disabled={savingLabel}
            onClick={onCancelLabel}
          >
            <X className="size-3.5" />
          </Button>
        </>
      );
    }
    return (
      <>
        <span className="min-w-0 truncate text-sm font-medium tabular-nums">
          {title}
        </span>
        {label ? (
          <Badge variant="outline" className="px-1.5 py-0 text-[0.625rem] tabular-nums">
            {version}
          </Badge>
        ) : null}
        {checkpoint.current ? (
          <Badge data-testid="checkpoint-current" variant="primaryGhost" size="sm">
            {t(($) => $.editor.checkpoints.entry.current)}
          </Badge>
        ) : null}
        <Tooltip label={t(($) => $.editor.checkpoints.entry.editLabel)} side="top">
          <button
            type="button"
            aria-label={t(($) => $.editor.checkpoints.entry.editLabelFor, { version })}
            disabled={busy}
            onClick={onStartLabelEdit}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-all hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
          >
            <Pencil className="size-3" />
          </button>
        </Tooltip>
        {label ? (
          <Tooltip label={t(($) => $.editor.checkpoints.entry.removeLabel)} side="top">
            <button
              type="button"
              aria-label={t(($) => $.editor.checkpoints.entry.removeLabelNamed, { label })}
              disabled={busy}
              onClick={onRemoveLabel}
              className={cn("flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-all hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100", DANGER_HOVER)}
            >
              <X className="size-3" />
            </button>
          </Tooltip>
        ) : null}
        <time
          dateTime={isoTimestamp(checkpoint.completed_at_unix_ms)}
          className="text-xs text-muted-foreground"
        >
          {age}
        </time>
      </>
    );
  };

  return (
    <li
      data-testid="checkpoint-entry"
      data-version={version}
      data-root={root}
      data-label={label ?? undefined}
      aria-current={checkpoint.current ? "true" : undefined}
      className="group relative rounded-md py-3 pl-10 pr-2 hover:bg-accent/60"
    >
      <CheckBadge className="absolute left-[9px] top-[13px] z-10 size-5 border-2 border-popover [&_svg]:size-3" />
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {renderLabelRow()}
          </div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {t(($) => $.editor.checkpoints.engineAndDocument, {
              engine: checkpoint.engine
                ? checkpointEngineLabel(checkpoint.engine)
                : t(($) => $.editor.checkpoints.unknownEngine),
              document:
                checkpoint.main_document ||
                t(($) => $.editor.checkpoints.mainDocumentNotRecorded),
            })}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>{formatCompletedAt(checkpoint.completed_at_unix_ms)}</span>
            <span aria-hidden>·</span>
            <span>
              {t(($) => $.editor.checkpoints.fileCount, {
                count: checkpoint.file_count,
                formattedCount: formatNumber(checkpoint.file_count),
              })}
            </span>
            <span aria-hidden>·</span>
            <span>{formatBytes(checkpoint.logical_bytes)}</span>
            {renderCheckpointId()}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {renderActions()}
        </div>
      </div>

      {restoring && preview ? <div className="mt-2">{preview}</div> : null}

      {restoring && unstored > 0 ? (
        <output className="mt-2 block rounded-md bg-amber-500/10 px-3 py-2 text-xs">
          {unstoredSentence(unstored)}
        </output>
      ) : null}

      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? filesId : undefined}
        aria-label={
          expanded
            ? t(($) => $.editor.checkpoints.files.hideFor, { version })
            : t(($) => $.editor.checkpoints.files.showFor, { version })
        }
        onClick={onToggleFiles}
        className="mt-1.5 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight
          aria-hidden
          className={cn("size-3 transition-transform", expanded && "rotate-90")}
        />
        {expanded
          ? t(($) => $.editor.checkpoints.files.hide)
          : t(($) => $.editor.checkpoints.files.show)}
      </button>

      <Collapse open={expanded}>
        <FileList
          id={filesId}
          label={version}
          state={fileState}
          busy={busy}
          onRetry={onRetryFiles}
          onSaveFile={onSaveFile}
        />
      </Collapse>
    </li>
  );
}

interface TimelineActions {
  toggleFiles: (snapshotRoot: string) => void;
  confirm: (next: Confirmation) => void;
  restore: (checkpoint: CheckpointSummary) => void;
  remove: (checkpoint: CheckpointSummary) => void;
  copyRoot: (snapshotRoot: string) => void;
  retryFiles: (snapshotRoot: string) => void;
  saveFile: (snapshotRoot: string, file: CheckpointFileSummary) => void;
  startLabelEdit: (checkpoint: CheckpointSummary) => void;
  setLabelDraft: (value: string) => void;
  saveLabel: (snapshotRoot: string) => void;
  cancelLabel: () => void;
  removeLabel: (snapshotRoot: string) => void;
}

type TimelineRowProps = Pick<
  TimelineEntryProps,
  | "checkpoint"
  | "version"
  | "age"
  | "busy"
  | "expanded"
  | "confirmation"
  | "fileState"
  | "copied"
  | "editingLabel"
  | "labelDraft"
  | "savingLabel"
  | "preview"
  | "restoreLabel"
> & { actions: TimelineActions };

const TimelineRow = memo(function TimelineRow({ actions, ...entry }: Readonly<TimelineRowProps>) {
  const { checkpoint } = entry;
  const root = checkpoint.snapshot_root;
  return (
    <TimelineEntry
      {...entry}
      onToggleFiles={() => actions.toggleFiles(root)}
      onConfirm={actions.confirm}
      onRestore={() => actions.restore(checkpoint)}
      onDelete={() => actions.remove(checkpoint)}
      onCopyRoot={() => actions.copyRoot(root)}
      onRetryFiles={() => actions.retryFiles(root)}
      onSaveFile={(file) => actions.saveFile(root, file)}
      onStartLabelEdit={() => actions.startLabelEdit(checkpoint)}
      onLabelDraftChange={actions.setLabelDraft}
      onSaveLabel={() => actions.saveLabel(root)}
      onCancelLabel={actions.cancelLabel}
      onRemoveLabel={() => actions.removeLabel(root)}
    />
  );
});

const TIMELINE_PAGE = 40;

function entryConfirmation(confirmation: Confirmation, snapshotRoot: string): Confirmation {
  return confirmation && "snapshotRoot" in confirmation && confirmation.snapshotRoot === snapshotRoot
    ? confirmation
    : null;
}

function panelTarget(
  source: CheckpointSource | undefined,
  versioningOpen: boolean,
  openProjectId: string | null,
  openProjectName: string | null,
) {
  if (!source) return { open: versioningOpen, projectId: openProjectId, projectName: openProjectName };
  return { open: true, projectId: source.projectId, projectName: source.name };
}

function CheckpointSourceAction({
  source,
  busy,
  saving,
  onSave,
}: Readonly<{ source?: CheckpointSource; busy: boolean; saving: boolean; onSave: () => void }>) {
  const { t } = useTranslation(["common", "editor"]);
  if (!source) {
    return (
      <Badge variant="primaryGhost" size="sm">
        {t(($) => $.editor.checkpoints.panel.sourceOnly)}
      </Badge>
    );
  }
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={onSave}>
      {saving ? <Spinner size="sm" /> : <Save className="size-3.5" />}
      {source.saveLabel}
    </Button>
  );
}

export function CheckpointsPanel({
  onBusyChange,
  source,
  actionSlot,
}: Readonly<{ onBusyChange?: (busy: boolean) => void; source?: CheckpointSource; actionSlot?: HTMLElement | null }>) {
  const { t } = useTranslation(["common", "editor"]);
  const displayPath = useDisplayPath();
  const versioningOpen = useSettingsStore((state) => state.versioningOpen);
  const closeVersioning = useSettingsStore((state) => state.closeVersioning);
  const checkpointsRevision = useSettingsStore((state) => state.checkpointsRevision);
  const publishingProjectId = useSettingsStore((state) => state.checkpointPublishingProjectId);
  const openProjectId = useFilesStore((state) => state.projectId);
  const openProjectName = useFilesStore((state) => state.projectName);
  const { open, projectId, projectName } = panelTarget(source, versioningOpen, openProjectId, openProjectName);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const [checkpoints, setCheckpoints] = useState<CheckpointSummary[]>([]);
  const [stats, setStats] = useState<CheckpointStoreStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [password, setPassword] = useState("");
  const [passwordTooShort, setPasswordTooShort] = useState(false);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [fileStates, setFileStates] = useState<Record<string, FileState>>({});
  const {
    copiedText: copiedRoot,
    copy: copyRoot,
    reset: resetCopiedRoot,
  } = useCopyStatus({
    onError: (error) =>
      notifyError("copy checkpoint id", error, t(($) => $.editor.checkpoints.toast.copyIdFailed)),
  });
  const [editingLabelRoot, setEditingLabelRoot] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [inspection, setInspection] = useState<CheckpointStoreInspection | null>(null);
  const [inspectionLoading, setInspectionLoading] = useState(false);
  const [inspectionFailed, setInspectionFailed] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogExpanded, setCatalogExpanded] = useState<string[]>([]);
  const [timelineLimit, setTimelineLimit] = useState(TIMELINE_PAGE);
  const timelineEndRef = useRef<HTMLLIElement>(null);
  const timelineActionsRef = useRef<TimelineActions | null>(null);
  const timelineActions = useMemo<TimelineActions>(
    () => ({
      toggleFiles: (snapshotRoot) => timelineActionsRef.current?.toggleFiles(snapshotRoot),
      confirm: (next) => timelineActionsRef.current?.confirm(next),
      restore: (checkpoint) => timelineActionsRef.current?.restore(checkpoint),
      remove: (checkpoint) => timelineActionsRef.current?.remove(checkpoint),
      copyRoot: (snapshotRoot) => timelineActionsRef.current?.copyRoot(snapshotRoot),
      retryFiles: (snapshotRoot) => timelineActionsRef.current?.retryFiles(snapshotRoot),
      saveFile: (snapshotRoot, file) => timelineActionsRef.current?.saveFile(snapshotRoot, file),
      startLabelEdit: (checkpoint) => timelineActionsRef.current?.startLabelEdit(checkpoint),
      setLabelDraft: (value) => timelineActionsRef.current?.setLabelDraft(value),
      saveLabel: (snapshotRoot) => timelineActionsRef.current?.saveLabel(snapshotRoot),
      cancelLabel: () => timelineActionsRef.current?.cancelLabel(),
      removeLabel: (snapshotRoot) => timelineActionsRef.current?.removeLabel(snapshotRoot),
    }),
    [],
  );
  const loadRequest = useRef(0);
  const inspectRequest = useRef(0);
  const sessionRequest = useRef(0);
  const actionRequest = useRef(0);
  const fileRequests = useRef(new Map<string, number>());
  const seenRevision = useRef(checkpointsRevision);
  const renderedIdentity = useRef({ open, projectId });
  const renderIdentityChanged =
    renderedIdentity.current.open !== open || renderedIdentity.current.projectId !== projectId;
  const busy = busyAction !== null;

  const isCurrentSession = useCallback(
    (targetProjectId: string | null, session: number) =>
      session === sessionRequest.current &&
      (sourceRef.current
        ? sourceRef.current.projectId === targetProjectId
        : useFilesStore.getState().projectId === targetProjectId && checkpointsPanelIsActive()),
    [],
  );

  const beginAction = useCallback(
    (targetProjectId: string): PanelActionToken | null => {
      if (renderIdentityChanged) return null;
      return {
        projectId: targetProjectId,
        session: sessionRequest.current,
        request: ++actionRequest.current,
      };
    },
    [renderIdentityChanged],
  );

  const isCurrentAction = useCallback(
    (token: PanelActionToken) =>
      token.request === actionRequest.current && isCurrentSession(token.projectId, token.session),
    [isCurrentSession],
  );

  const refresh = useCallback(
    async (targetProjectId: string | null, showLoading: boolean, session: number) => {
      if (!isCurrentSession(targetProjectId, session)) return;
      const request = ++loadRequest.current;
      if (!targetProjectId) {
        setCheckpoints([]);
        setStats(null);
        setLoading(false);
        setLoadFailed(false);
        return;
      }
      if (showLoading) setLoading(true);
      setLoadFailed(false);
      try {
        const [nextCheckpoints, nextStats] = await Promise.all([
          checkpointList(targetProjectId),
          checkpointStats(targetProjectId),
        ]);
        if (request !== loadRequest.current || !isCurrentSession(targetProjectId, session)) return;
        setCheckpoints(nextCheckpoints);
        setStats(nextStats);
      } catch (error) {
        if (request !== loadRequest.current || !isCurrentSession(targetProjectId, session)) return;
        void logError("load checkpoints", error);
        setLoadFailed(true);
      } finally {
        if (request === loadRequest.current && isCurrentSession(targetProjectId, session)) {
          setLoading(false);
        }
      }
    },
    [isCurrentSession],
  );

  const loadInspection = useCallback(
    (targetProjectId: string | null, session: number) => {
      const request = ++inspectRequest.current;
      setInspection(null);
      setInspectionFailed(false);
      if (!targetProjectId) {
        setInspectionLoading(false);
        return;
      }
      const stillCurrent = () =>
        request === inspectRequest.current && isCurrentSession(targetProjectId, session);
      setInspectionLoading(true);
      void checkpointInspect(targetProjectId)
        .then((next) => {
          if (!stillCurrent()) return;
          setInspection(next);
        })
        .catch(() => {
          if (!stillCurrent()) return;
          setInspectionFailed(true);
        })
        .finally(() => {
          if (stillCurrent()) setInspectionLoading(false);
        });
    },
    [isCurrentSession],
  );

  const loadFiles = useCallback(
    async (targetProjectId: string, snapshotRoot: string, session: number) => {
      if (!isCurrentSession(targetProjectId, session)) return;
      const request = (fileRequests.current.get(snapshotRoot) ?? 0) + 1;
      fileRequests.current.set(snapshotRoot, request);
      const stillCurrent = () =>
        request === fileRequests.current.get(snapshotRoot) &&
        isCurrentSession(targetProjectId, session);
      setFileStates((current) => ({ ...current, [snapshotRoot]: { status: "loading" } }));
      try {
        const files = await checkpointFiles(targetProjectId, snapshotRoot);
        if (!stillCurrent()) return;
        setFileStates((current) => ({
          ...current,
          [snapshotRoot]: { status: "ready", files },
        }));
      } catch (error) {
        if (!stillCurrent()) return;
        void logError("load checkpoint files", error);
        setFileStates((current) => ({ ...current, [snapshotRoot]: { status: "error" } }));
      }
    },
    [isCurrentSession],
  );

  useLayoutEffect(() => {
    renderedIdentity.current = { open, projectId };
    const session = ++sessionRequest.current;
    actionRequest.current += 1;
    loadRequest.current += 1;
    inspectRequest.current += 1;
    fileRequests.current.clear();
    resetCopiedRoot();
    setBusyAction(null);
    setConfirmation(null);
    setPassword("");
    setPasswordTooShort(false);
    setExpanded([]);
    setFileStates({});
    setEditingLabelRoot(null);
    setLabelDraft("");
    setAdvancedOpen(false);
    setCatalogOpen(false);
    setCatalogExpanded([]);
    setTimelineLimit(TIMELINE_PAGE);
    setInspection(null);
    setInspectionFailed(false);
    setInspectionLoading(false);
    if (!open) {
      setLoading(false);
      return;
    }
    setCheckpoints([]);
    setStats(null);
    void refresh(projectId, true, session);
    return () => {
      sessionRequest.current += 1;
      actionRequest.current += 1;
      loadRequest.current += 1;
      inspectRequest.current += 1;
      fileRequests.current.clear();
    };
  }, [open, projectId, refresh, resetCopiedRoot]);

  useEffect(() => {
    if (seenRevision.current === checkpointsRevision) return;
    seenRevision.current = checkpointsRevision;
    if (!open || !projectId) return;
    void refresh(projectId, false, sessionRequest.current);
    if (advancedOpen) loadInspection(projectId, sessionRequest.current);
  }, [checkpointsRevision, open, projectId, refresh, advancedOpen, loadInspection]);

  useEffect(() => {
    if (!open || !advancedOpen) return;
    loadInspection(projectId, sessionRequest.current);
  }, [open, advancedOpen, projectId, loadInspection]);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  const visibleCheckpoints = renderIdentityChanged ? [] : checkpoints;
  const progressiveTimeline = typeof IntersectionObserver !== "undefined";
  const timelineMore =
    progressiveTimeline && visibleCheckpoints.length > timelineLimit;
  const shownCheckpoints = useMemo(
    () => (timelineMore ? visibleCheckpoints.slice(0, timelineLimit) : visibleCheckpoints),
    [timelineLimit, timelineMore, visibleCheckpoints],
  );

  const pagedTimelineLimit = timelineMore ? timelineLimit : null;
  useEffect(() => {
    const end = timelineEndRef.current;
    if (pagedTimelineLimit === null || !end) return;
    const root = end.closest<HTMLElement>("[data-checkpoint-scroller]");
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setTimelineLimit((limit) => limit + TIMELINE_PAGE);
      },
      { root, rootMargin: "0px 0px 1200px 0px" },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [pagedTimelineLimit]);

  if (!open) return null;

  const visibleStats = renderIdentityChanged ? null : stats;
  const captureNotice = captureNoticeText(visibleStats?.capture);
  const visibleInspection = renderIdentityChanged ? null : inspection;
  const visibleLoading = Boolean(projectId) && (renderIdentityChanged || loading);
  const checkpointCount = visibleStats?.checkpoint_count ?? visibleCheckpoints.length;
  const publishing = Boolean(projectId) && publishingProjectId === projectId;
  const now = Date.now();
  const storePath = visibleInspection?.store_path ?? null;
  const packBytes =
    visibleInspection?.packs.reduce((total, pack) => total + pack.bytes, 0) ?? 0;
  const labelFor = (checkpoint: CheckpointSummary) =>
    checkpoint.number ? `V${checkpoint.number}` : t(($) => $.editor.checkpoints.fallbackName);
  const keepLatestDeletes = visibleCheckpoints.slice(1).some((entry) => !entry.current);

  const ensureFiles = (snapshotRoot: string) => {
    if (!projectId) return;
    if (fileStates[snapshotRoot]?.status === "ready") return;
    void loadFiles(projectId, snapshotRoot, sessionRequest.current);
  };

  const toggleFiles = (snapshotRoot: string) => {
    const willExpand = !expanded.includes(snapshotRoot);
    setExpanded((current) =>
      willExpand
        ? [...current, snapshotRoot]
        : current.filter((entry) => entry !== snapshotRoot),
    );
    if (willExpand) ensureFiles(snapshotRoot);
  };

  const toggleCatalogFiles = (snapshotRoot: string) => {
    const willExpand = !catalogExpanded.includes(snapshotRoot);
    setCatalogExpanded((current) =>
      willExpand
        ? [...current, snapshotRoot]
        : current.filter((entry) => entry !== snapshotRoot),
    );
    if (willExpand) ensureFiles(snapshotRoot);
  };

  const confirm = (next: Confirmation) => {
    setConfirmation(next);
    if (next?.kind === "restore") ensureFiles(next.snapshotRoot);
  };

  const startLabelEdit = (checkpoint: CheckpointSummary) => {
    setEditingLabelRoot(checkpoint.snapshot_root);
    setLabelDraft(checkpoint.label ?? "");
  };

  const cancelLabelEdit = () => {
    setEditingLabelRoot(null);
    setLabelDraft("");
  };

  const saveLabel = async (snapshotRoot: string, value: string) => {
    if (!projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    setBusyAction(`label:${snapshotRoot}`);
    try {
      const updated = await checkpointSetLabel(action.projectId, snapshotRoot, value.trim());
      if (!isCurrentAction(action)) return;
      setCheckpoints((current) =>
        current.map((entry) =>
          entry.snapshot_root === updated.snapshot_root
            ? { ...updated, current: entry.current }
            : entry,
        ),
      );
      if (editingLabelRoot === snapshotRoot) {
        setEditingLabelRoot(null);
        setLabelDraft("");
      }
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError("save checkpoint label", error, t(($) => $.editor.checkpoints.toast.saveLabelFailed));
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const restore = async (checkpoint: CheckpointSummary) => {
    if (!projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    setBusyAction(`restore:${checkpoint.snapshot_root}`);
    try {
      if (source) {
        if (await source.restore(checkpoint.snapshot_root)) source.close();
        return;
      }
      const restored = await runWithEditorMutationLease(action.projectId, async () => {
        const files = useFilesStore.getState();
        const expectedGeneration = await files.prepareExternalMutation(action.projectId);
        if (!isCurrentAction(action)) return false;
        const event = await checkpointRestore(
          action.projectId,
          checkpoint.snapshot_root,
          expectedGeneration,
        );
        if (!isCurrentAction(action)) return false;
        await useFilesStore.getState().applyProjectStateChanged(event);
        return true;
      });
      if (!restored || !isCurrentAction(action)) return;
      toast.success(
        t(($) => $.editor.checkpoints.toast.restored, {
          version: checkpoint.label?.trim() || labelFor(checkpoint),
        }),
      );
      closeVersioning();
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError(
        "restore checkpoint",
        error,
        decodeAppError(error) ? undefined : t(($) => $.editor.checkpoints.toast.restoreFailed),
      );
    } finally {
      if (isCurrentAction(action)) {
        setBusyAction(null);
        setConfirmation(null);
      }
    }
  };

  const saveVersion = async () => {
    if (!source || !projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    setBusyAction("save");
    try {
      await source.save();
      if (isCurrentAction(action)) await refresh(action.projectId, false, action.session);
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const deleteCheckpoint = async (checkpoint: CheckpointSummary) => {
    if (!projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    setBusyAction(`delete:${checkpoint.snapshot_root}`);
    try {
      await checkpointDelete(action.projectId, checkpoint.snapshot_root);
      if (!isCurrentAction(action)) return;
      setConfirmation(null);
      await refresh(action.projectId, false, action.session);
      if (!isCurrentAction(action)) return;
      toast.success(t(($) => $.editor.checkpoints.toast.deleted));
      if (advancedOpen) loadInspection(action.projectId, action.session);
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError("delete checkpoint", error, t(($) => $.editor.checkpoints.toast.deleteFailed));
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const keepLatest = async () => {
    if (!projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    setBusyAction("keep-latest");
    try {
      await checkpointKeepLatest(action.projectId);
      if (!isCurrentAction(action)) return;
      setConfirmation(null);
      await refresh(action.projectId, false, action.session);
      if (!isCurrentAction(action)) return;
      toast.success(t(($) => $.editor.checkpoints.toast.olderDeleted));
      if (advancedOpen) loadInspection(action.projectId, action.session);
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError("keep latest checkpoint", error, t(($) => $.editor.checkpoints.toast.keepLatestFailed));
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const reset = async () => {
    if (!projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    setBusyAction("reset");
    try {
      await checkpointReset(action.projectId);
      if (!isCurrentAction(action)) return;
      setConfirmation(null);
      await refresh(action.projectId, false, action.session);
      if (!isCurrentAction(action)) return;
      toast.success(t(($) => $.editor.checkpoints.toast.allDeleted));
      if (advancedOpen) loadInspection(action.projectId, action.session);
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError("reset checkpoints", error, t(($) => $.editor.checkpoints.toast.resetFailed));
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const archivePasswordIsValid = () => {
    if (Array.from(password).length >= 8) return true;
    setPasswordTooShort(true);
    return false;
  };

  const saveCheckpointFile = async (snapshotRoot: string, file: CheckpointFileSummary) => {
    if (!projectId) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    const dest = await pickSavePath({
      defaultPath: name,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!dest || !isCurrentAction(action)) return;
    setBusyAction(`save-file:${snapshotRoot}`);
    try {
      await checkpointSaveFile(action.projectId, snapshotRoot, file.path, dest);
      if (!isCurrentAction(action)) return;
      toast.success(t(($) => $.editor.checkpoints.toast.pdfSaved, { name }));
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError("save checkpoint PDF", error, t(($) => $.editor.checkpoints.toast.pdfSaveFailed));
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const exportArchive = async () => {
    if (!projectId || checkpointCount === 0 || !archivePasswordIsValid()) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    const archivePassword = password;
    const dest = await pickSavePath({
      defaultPath: `${safeArchiveName(projectName || "project")}-checkpoints.oleafly-checkpoints`,
      filters: [
        {
          name: t(($) => $.editor.checkpoints.archive.fileType),
          extensions: ["oleafly-checkpoints"],
        },
      ],
    });
    if (!dest || !isCurrentAction(action)) return;
    setBusyAction("export");
    try {
      await checkpointExport(action.projectId, dest, archivePassword);
      if (!isCurrentAction(action)) return;
      setPassword("");
      setPasswordTooShort(false);
      toast.success(t(($) => $.editor.checkpoints.toast.exported));
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError(
        "export checkpoints",
        error,
        decodeAppError(error) ? undefined : t(($) => $.editor.checkpoints.toast.exportFailed),
      );
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  const importArchive = async () => {
    if (!projectId || !archivePasswordIsValid()) return;
    const action = beginAction(projectId);
    if (!action || !isCurrentAction(action)) return;
    const archivePassword = password;
    const source = await pickOpenPath({
      multiple: false,
      directory: false,
      filters: [
        {
          name: t(($) => $.editor.checkpoints.archive.fileType),
          extensions: ["oleafly-checkpoints"],
        },
      ],
    });
    if (typeof source !== "string" || !isCurrentAction(action)) return;
    setBusyAction("import");
    try {
      await checkpointImport(action.projectId, source, archivePassword);
      if (!isCurrentAction(action)) return;
      setPassword("");
      setPasswordTooShort(false);
      await refresh(action.projectId, false, action.session);
      if (!isCurrentAction(action)) return;
      toast.success(t(($) => $.editor.checkpoints.toast.imported));
      if (advancedOpen) loadInspection(action.projectId, action.session);
    } catch (error) {
      if (!isCurrentAction(action)) return;
      notifyError(
        "import checkpoints",
        error,
        decodeAppError(error) ? undefined : t(($) => $.editor.checkpoints.toast.importFailed),
      );
    } finally {
      if (isCurrentAction(action)) setBusyAction(null);
    }
  };

  timelineActionsRef.current = {
    toggleFiles,
    confirm,
    restore: (checkpoint) => void restore(checkpoint),
    remove: (checkpoint) => void deleteCheckpoint(checkpoint),
    copyRoot: (snapshotRoot) => void copyRoot(snapshotRoot),
    retryFiles: ensureFiles,
    saveFile: (snapshotRoot, file) => void saveCheckpointFile(snapshotRoot, file),
    startLabelEdit,
    setLabelDraft,
    saveLabel: (snapshotRoot) => void saveLabel(snapshotRoot, labelDraft),
    cancelLabel: cancelLabelEdit,
    removeLabel: (snapshotRoot) => void saveLabel(snapshotRoot, ""),
  };

  const railVisible = visibleCheckpoints.length + (publishing ? 1 : 0) > 1;

  const overviewFallback = (): string => {
    if (!projectId) return t(($) => $.editor.checkpoints.overview.noProject);
    if (loadFailed) return t(($) => $.editor.checkpoints.panel.loadFailed);
    return t(($) => $.editor.checkpoints.overview.loading);
  };

  const renderTimeline = () => {
    if (!projectId) {
      return (
        <EmptyState
          className="min-h-44"
          icon={<ArchiveRestore className="size-7 text-muted-foreground" />}
          title={t(($) => $.editor.checkpoints.panel.noProject)}
        />
      );
    }
    if (visibleLoading) {
      return (
        <LoadingState
          className="min-h-44 justify-center"
          label={t(($) => $.editor.checkpoints.panel.loading)}
        />
      );
    }
    if (loadFailed) {
      return (
        <ErrorState
          className="min-h-44 items-center justify-center text-center"
          message={t(($) => $.editor.checkpoints.panel.loadFailed)}
        >
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refresh(projectId, true, sessionRequest.current)}
          >
            {t(($) => $.editor.checkpoints.panel.tryAgain)}
          </Button>
        </ErrorState>
      );
    }
    if (visibleCheckpoints.length === 0 && !publishing) {
      return (
        <EmptyState
          className="min-h-44"
          icon={<ShieldCheck className="size-7 text-muted-foreground" />}
          title={t(($) => $.editor.checkpoints.panel.empty)}
          description={source?.emptyHint ?? t(($) => $.editor.checkpoints.panel.emptyHint)}
        />
      );
    }
    return (
      <ol
        data-testid="checkpoint-timeline"
        aria-label={t(($) => $.editor.checkpoints.panel.timeline)}
        className="relative list-none p-0"
      >
        {railVisible ? (
          <span
            data-testid="checkpoint-rail"
            aria-hidden
            className="absolute bottom-6 left-[18px] top-6 w-0.5 rounded-full bg-emerald-600/40 dark:bg-emerald-500/40"
          />
        ) : null}
        {publishing ? (
          <li data-testid="checkpoint-publishing" className="relative py-3 pl-10 pr-2">
            <span
              aria-hidden
              className="absolute left-[9px] top-[13px] z-10 size-5 rounded-full border-2 border-dashed border-emerald-600/60 bg-popover dark:border-emerald-500/60"
            />
            <LoadingState size="compact" label={t(($) => $.editor.checkpoints.panel.publishing)} />
          </li>
        ) : null}
        {shownCheckpoints.map((checkpoint) => {
          const root = checkpoint.snapshot_root;
          const editingLabel = editingLabelRoot === root;
          const restoring = confirmation?.kind === "restore" && confirmation.snapshotRoot === root;
          return (
            <TimelineRow
              key={root}
              checkpoint={checkpoint}
              version={labelFor(checkpoint)}
              age={formatCheckpointAge(checkpoint.completed_at_unix_ms, now)}
              busy={busy}
              expanded={expanded.includes(root)}
              confirmation={entryConfirmation(confirmation, root)}
              fileState={fileStates[root]}
              copied={copiedRoot === root}
              editingLabel={editingLabel}
              labelDraft={editingLabel ? labelDraft : ""}
              savingLabel={busyAction === `label:${root}`}
              preview={source && restoring ? source.preview(root) : undefined}
              restoreLabel={source?.restoreLabel}
              actions={timelineActions}
            />
          );
        })}
        {timelineMore ? <li ref={timelineEndRef} aria-hidden className="h-px" /> : null}
      </ol>
    );
  };

  const renderStorageCard = () => {
    if (!projectId) {
      return (
        <p className="text-xs text-muted-foreground">
          {t(($) => $.editor.checkpoints.storage.noProject)}
        </p>
      );
    }
    if (inspectionLoading) {
      return (
        <LoadingState size="compact" label={t(($) => $.editor.checkpoints.storage.reading)} />
      );
    }
    if (inspectionFailed) {
      return (
        <ErrorState
          size="compact"
          className="gap-2"
          message={t(($) => $.editor.checkpoints.storage.readFailed)}
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="bg-transparent"
            onClick={() => loadInspection(projectId, sessionRequest.current)}
          >
            {t(($) => $.editor.checkpoints.storage.tryAgain)}
          </Button>
        </ErrorState>
      );
    }
    if (!storePath) {
      return (
        <p className="text-xs text-muted-foreground">
          {t(($) => $.editor.checkpoints.storage.noStore)}
        </p>
      );
    }
    return (
      <>
        <div className="flex items-start gap-2">
          <code className="min-w-0 flex-1 select-text break-all rounded-lg border bg-background p-3 text-xs">
            {displayPath(storePath)}
          </code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="bg-transparent"
            onClick={() => void checkpointRevealStore(projectId)}
          >
            <FolderOpen className="size-3.5" aria-hidden />
            {showInFileManagerLabel()}
          </Button>
        </div>
        <dl className="grid grid-cols-3 gap-x-4 gap-y-1">
          <div className="min-w-0">
            <dt className="text-[0.6875rem] text-muted-foreground">
              {t(($) => $.editor.checkpoints.storage.catalogSize)}
            </dt>
            <dd className="truncate text-sm font-medium tabular-nums">
              {formatBytes(visibleInspection?.catalog_bytes ?? 0)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[0.6875rem] text-muted-foreground">
              {t(($) => $.editor.checkpoints.storage.packs)}
            </dt>
            <dd className="truncate text-sm font-medium tabular-nums">
              {formatNumber(visibleInspection?.table_counts.packs ?? 0)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[0.6875rem] text-muted-foreground">
              {t(($) => $.editor.checkpoints.storage.packSize)}
            </dt>
            <dd className="truncate text-sm font-medium tabular-nums">
              {formatBytes(packBytes)}
            </dd>
          </div>
        </dl>
      </>
    );
  };

  const renderCatalog = () => {
    if (!visibleInspection) return null;
    return (
      <Collapse open={catalogOpen} id="checkpoint-catalog" className="mt-3 space-y-4">
        <CatalogFacts inspection={visibleInspection} />
        <PackTable inspection={visibleInspection} />
        <div>
          <h4 className="text-xs font-medium">
            {t(($) => $.editor.checkpoints.catalog.checkpoints)}
          </h4>
          {visibleCheckpoints.length === 0 ? (
            <p className="mt-1 text-[0.6875rem] text-muted-foreground">
              {t(($) => $.editor.checkpoints.catalog.noCheckpoints)}
            </p>
          ) : (
            <ul className="mt-1 list-none space-y-1 p-0">
              {visibleCheckpoints.map((checkpoint) => {
                const version = labelFor(checkpoint);
                const isOpen = catalogExpanded.includes(checkpoint.snapshot_root);
                return (
                  <li key={checkpoint.snapshot_root} className="border-t pt-1">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-label={
                        isOpen
                          ? t(($) => $.editor.checkpoints.catalog.hideFilesFor, { version })
                          : t(($) => $.editor.checkpoints.catalog.showFilesFor, { version })
                      }
                      onClick={() => toggleCatalogFiles(checkpoint.snapshot_root)}
                      className="flex w-full items-center gap-1.5 rounded-md py-0.5 text-left text-[0.6875rem] hover:text-foreground"
                    >
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          "size-3 shrink-0 transition-transform",
                          isOpen && "rotate-90",
                        )}
                      />
                      <span className="font-medium tabular-nums">{version}</span>
                      <span className="truncate text-muted-foreground">
                        {formatCompletedAt(checkpoint.completed_at_unix_ms)}
                      </span>
                    </button>
                    <Collapse open={isOpen} className="pl-4">
                      <CheckpointFileRows
                        state={fileStates[checkpoint.snapshot_root]}
                      />
                    </Collapse>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Collapse>
    );
  };

  const renderArchiveCard = () => (
    <AdvancedCard
      id="archive"
      title={t(($) => $.editor.checkpoints.archive.title)}
      description={t(($) => $.editor.checkpoints.archive.description)}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label
            htmlFor="checkpoint-archive-password"
            className="text-[0.6875rem] font-medium text-muted-foreground"
          >
            {t(($) => $.editor.checkpoints.archive.password)}
          </label>
          <Input
            id="checkpoint-archive-password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            value={password}
            disabled={busy || !projectId}
            aria-invalid={passwordTooShort}
            aria-describedby="checkpoint-password-help"
            onChange={(event) => {
              const next = event.target.value;
              setPassword(next);
              if (Array.from(next).length >= 8) setPasswordTooShort(false);
            }}
            className="mt-1 h-8 w-40"
          />
        </div>
        <Button
          variant="outline"
          size="sm"
            className="bg-transparent"
          disabled={busy || !projectId || checkpointCount === 0}
          onClick={() => void exportArchive()}
        >
          {busyAction === "export" ? (
            <Spinner size="sm" />
          ) : (
            <Download className="size-3.5" />
          )}
          {t(($) => $.editor.checkpoints.archive.export)}
        </Button>
        <Button
          variant="outline"
          size="sm"
            className="bg-transparent"
          disabled={busy || !projectId}
          onClick={() => void importArchive()}
        >
          {busyAction === "import" ? (
            <Spinner size="sm" />
          ) : (
            <FileUp className="size-3.5" />
          )}
          {t(($) => $.editor.checkpoints.archive.import)}
        </Button>
      </div>
      <p
        id="checkpoint-password-help"
        className={cn(
          "text-[0.6875rem]",
          passwordTooShort ? "text-destructive" : "text-muted-foreground",
        )}
        role={passwordTooShort ? "alert" : undefined}
      >
        {passwordTooShort
          ? t(($) => $.editor.checkpoints.archive.passwordTooShort)
          : t(($) => $.editor.checkpoints.archive.passwordHelp)}
      </p>
    </AdvancedCard>
  );

  const renderAdvancedPanel = () => {
    return (
      <>
        <AdvancedCard
          id="overview"
          title={t(($) => $.editor.checkpoints.overview.title)}
          description={t(($) => $.editor.checkpoints.overview.description)}
        >
          {visibleStats ? (
            <StoreSummary stats={visibleStats} />
          ) : (
            <p className="text-xs text-muted-foreground">{overviewFallback()}</p>
          )}
        </AdvancedCard>

        <AdvancedCard
          id="storage"
          title={t(($) => $.editor.checkpoints.storage.title)}
          description={t(($) => $.editor.checkpoints.storage.description)}
        >
          {renderStorageCard()}

          <div className="border-t pt-3">
            <button
              type="button"
              aria-expanded={catalogOpen}
              aria-controls={catalogOpen ? "checkpoint-catalog" : undefined}
              disabled={!projectId || !visibleInspection}
              onClick={() => setCatalogOpen((current) => !current)}
              className="inline-flex items-center gap-1 rounded-md text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              <ChevronRight
                aria-hidden
                className={cn("size-3 transition-transform", catalogOpen && "rotate-90")}
              />
              {t(($) => $.editor.checkpoints.catalog.inspect)}
            </button>

            {renderCatalog()}
          </div>
        </AdvancedCard>

        {renderArchiveCard()}

        <AdvancedCard
          id="maintenance"
          title={t(($) => $.editor.checkpoints.maintenance.title)}
          description={t(($) => $.editor.checkpoints.maintenance.description)}
        >
          {confirmation?.kind === "keep-latest" ? (
            <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs" role="status">
              <p>{t(($) => $.editor.checkpoints.maintenance.keepLatestPrompt)}</p>
              <div className="mt-2 flex gap-2">
                <Button
                  autoFocus
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => void keepLatest()}
                >
                  {t(($) => $.editor.checkpoints.maintenance.deleteOlder)}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirmation(null)}
                >
                  {t(($) => $.editor.checkpoints.maintenance.keepAll)}
                </Button>
              </div>
            </div>
          ) : null}

          {confirmation?.kind === "reset" ? (
            <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs" role="status">
              <p>{t(($) => $.editor.checkpoints.maintenance.resetPrompt)}</p>
              <div className="mt-2 flex gap-2">
                <Button
                  autoFocus
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => void reset()}
                >
                  {t(($) => $.editor.checkpoints.maintenance.deleteAll)}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirmation(null)}
                >
                  {t(($) => $.editor.checkpoints.maintenance.keepCheckpoints)}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              danger
              variant="outline"
              size="sm"
            className="bg-transparent"
              disabled={busy || !projectId || !keepLatestDeletes}
              onClick={() => setConfirmation({ kind: "keep-latest" })}
            >
              {t(($) => $.editor.checkpoints.maintenance.keepLatest)}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy || !projectId || checkpointCount === 0}
              onClick={() => setConfirmation({ kind: "reset" })}
            >
              {t(($) => $.editor.checkpoints.maintenance.reset)}
            </Button>
          </div>
        </AdvancedCard>
      </>
    );
  };

  const toggleAdvanced = (next: boolean) => {
    if (!next) {
      setConfirmation((current) => (current && "snapshotRoot" in current ? current : null));
    }
    setAdvancedOpen(next);
  };

  const sourceAction = (
    <CheckpointSourceAction
      source={source}
      busy={busy}
      saving={busyAction === "save"}
      onSave={() => void saveVersion()}
    />
  );

  const renderSourceAction = () => {
    if (actionSlot) return createPortal(sourceAction, actionSlot);
    if (actionSlot === null) return null;
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {source?.summary ?? t(($) => $.editor.checkpoints.panel.summary)}
        </p>
        {sourceAction}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {renderSourceAction()}
      {captureNotice ? (
        <p
          data-testid="checkpoint-capture-notice"
          className="shrink-0 px-4 pb-3 text-xs text-muted-foreground"
        >
          {captureNotice}
        </p>
      ) : null}

      <div data-checkpoint-scroller className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {renderTimeline()}

        <CollapsibleSection
          id="checkpoints-advanced"
          className="mx-2 mt-4 rounded-xl bg-card/60"
          open={advancedOpen}
          onOpenChange={toggleAdvanced}
          leading={
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Settings aria-hidden className="size-4" />
            </span>
          }
          title={t(($) => $.editor.checkpoints.panel.advanced)}
          description={[
            t(($) => $.editor.checkpoints.overview.title),
            t(($) => $.editor.checkpoints.storage.title),
            t(($) => $.editor.checkpoints.archive.title),
            t(($) => $.editor.checkpoints.maintenance.title),
          ].join(" · ")}
        >
          {renderAdvancedPanel()}
        </CollapsibleSection>
      </div>
    </div>
  );
}
