import { useEffect, useId, useMemo, useState } from "react";
import type { TFunction } from "i18next";
import { ChevronRight, FileDiff, GitCommitHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { type DiffChangeControl, editorPositions, useChangeControls } from "@/components/editor/diff/change-controls";
import { i18n } from "@/i18n";
import type { TurnChange, TurnFilePreview, TurnFileState, TurnUnavailable } from "@/lib/agent-turns";
import { describeError } from "@/lib/app-error";
import { type ReviewConversation, typesetSource } from "@/features/pdf-review/model";
import { openPdfReview } from "@/features/pdf-review/open";
import { cn } from "@/lib/utils";
import type { ChatTurnChanges } from "@/store/chats";
import { useSettingsStore } from "@/store/settings";
import { DiffPreview } from "./DiffPreview";
import {
  changeKey,
  turnReviewFor,
  useTurnReviewStore,
  type TurnAction,
  type TurnOutcome,
  type TurnReview,
} from "./turn-review-store";
import { useProjectAgentBusy } from "./use-project-agent-busy";

export function turnUnavailableText(reason: TurnUnavailable): string {
  switch (reason) {
    case "too_large":
      return i18n.t(($) => $.ai.turnChanges.unavailable.tooLarge);
    case "too_many_files":
      return i18n.t(($) => $.ai.turnChanges.unavailable.tooManyFiles);
    case "timeout":
      return i18n.t(($) => $.ai.turnChanges.unavailable.timeout);
    default:
      return i18n.t(($) => $.ai.turnChanges.unavailable.error);
  }
}

function changeKindText(change: TurnChange["change"]): string {
  if (change === "added") return i18n.t(($) => $.ai.turnChanges.kind.added);
  if (change === "deleted") return i18n.t(($) => $.ai.turnChanges.kind.deleted);
  return i18n.t(($) => $.ai.turnChanges.kind.modified);
}

function doneText(outcome: TurnOutcome): string {
  const count = outcome.done;
  if (outcome.scope === "changes") {
    return outcome.action === "undo"
      ? i18n.t(($) => $.ai.turnChanges.undidChanges, { count })
      : i18n.t(($) => $.ai.turnChanges.redidChanges, { count });
  }
  return outcome.action === "undo"
    ? i18n.t(($) => $.ai.turnChanges.undid, { count })
    : i18n.t(($) => $.ai.turnChanges.redid, { count });
}

function outcomeText(outcome: TurnOutcome | null): string {
  if (!outcome || outcome.failed) return "";
  const parts: string[] = [];
  if (outcome.done > 0) parts.push(doneText(outcome));
  if (outcome.edited) {
    parts.push(
      outcome.scope === "changes"
        ? i18n.t(($) => $.ai.turnChanges.changeSkippedEdited)
        : i18n.t(($) => $.ai.turnChanges.skippedEdited),
    );
  }
  if (outcome.failedWrites) parts.push(i18n.t(($) => $.ai.turnChanges.skippedFailed));
  return parts.join(" ");
}

function LineCounts({ added, removed }: Readonly<{ added: number; removed: number }>) {
  return (
    <span className="shrink-0 tabular-nums">
      <span className="text-emerald-600 dark:text-emerald-400">+{added}</span>{" "}
      <span className="text-destructive">-{removed}</span>
    </span>
  );
}

function lineTotals(files: readonly TurnChange[]): { added: number; removed: number } | null {
  const counted = files.filter((file) => file.added !== null || file.removed !== null);
  if (counted.length === 0) return null;
  return counted.reduce(
    (sum, file) => ({ added: sum.added + (file.added ?? 0), removed: sum.removed + (file.removed ?? 0) }),
    { added: 0, removed: 0 },
  );
}

interface HeaderAction {
  action: TurnAction;
  indices: number[] | null;
}

function headerActionFor(
  changes: ChatTurnChanges,
  source: readonly TurnChange[],
  states: Readonly<Record<number, TurnFileState>>,
  undoable: boolean,
): HeaderAction | null {
  if (!undoable || changes.overlapped) return null;
  const stateOf = (file: TurnChange): TurnFileState => states[file.index] ?? "applied";
  const committed = changes.committed ?? {};
  const eligible = source.filter(
    (file) => !file.alsoEditedHere && !committed[file.path] && stateOf(file) !== "edited",
  );
  const toUndo = eligible.filter((file) => stateOf(file) === "applied" || stateOf(file) === "partial");
  const toRedo = eligible.filter((file) => stateOf(file) === "undone");
  const anyCommitted = Object.keys(committed).length > 0;
  if (changes.moreFiles > 0 && !anyCommitted) {
    const listed = new Set(changes.files.map((file) => file.index));
    const unlistedUndone = Object.entries(states).some(
      ([index, state]) => state === "undone" && !listed.has(Number(index)),
    );
    if (toUndo.length === 0 && (toRedo.length > 0 || unlistedUndone)) {
      return { action: "redo", indices: null };
    }
    return { action: "undo", indices: null };
  }
  const anyUndone = source.some((file) => stateOf(file) === "undone");
  if (toUndo.length > 0) {
    return {
      action: "undo",
      indices: anyUndone || anyCommitted ? toUndo.map((file) => file.index) : null,
    };
  }
  if (toRedo.length > 0) return { action: "redo", indices: toRedo.map((file) => file.index) };
  return null;
}

function changeControlsFor(
  t: TFunction<["common", "ai"]>,
  preview: TurnFilePreview,
  review: TurnReview,
  busy: boolean,
  run: (action: TurnAction, id: string) => void,
): DiffChangeControl[] {
  const inA = editorPositions(preview.before ?? "");
  const inB = editorPositions(preview.after ?? "");
  return preview.units.map((unit, position) => {
    const pendingHere = review.pending === changeKey(preview.index, unit.id);
    const where = { number: position + 1, line: unit.line, path: preview.path };
    const control = {
      fromA: inA(unit.fromA),
      toA: inA(unit.toA),
      fromB: inB(unit.fromB),
      toB: inB(unit.toB),
      muted: unit.state === "undone",
      disabled: busy || (review.pending !== null && !pendingHere),
      busy: pendingHere,
      title: busy ? t(($) => $.ai.turnChanges.waitForRun) : undefined,
    };
    if (unit.state === "edited") {
      return {
        ...control,
        label: t(($) => $.ai.turnChanges.changeEdited),
        name: t(($) => $.ai.turnChanges.changeEditedLabel, where),
        title: t(($) => $.ai.turnChanges.editedAfter),
      };
    }
    const action: TurnAction = unit.state === "undone" ? "redo" : "undo";
    return {
      ...control,
      label: action === "undo" ? t(($) => $.ai.turnChanges.undo) : t(($) => $.ai.turnChanges.redo),
      name:
        action === "undo"
          ? t(($) => $.ai.turnChanges.undoChange, where)
          : t(($) => $.ai.turnChanges.redoChange, where),
      run: () => {
        if (!pendingHere) run(action, unit.id);
      },
    };
  });
}

function PreviewBody({
  file,
  review,
  projectId,
  snapshotId,
  busy,
  controllable,
}: Readonly<{
  file: TurnChange;
  review: TurnReview;
  projectId: string;
  snapshotId: string;
  busy: boolean;
  controllable: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const preview = review.previews[file.index];
  const reviewing = useSettingsStore((state) => state.pdfReview);
  const runChange = useTurnReviewStore((store) => store.runChange);
  const controls = useMemo(
    () =>
      reviewing && controllable && preview && preview.units.length > 0
        ? changeControlsFor(t, preview, review, busy, (action, id) => {
            void runChange(projectId, snapshotId, action, preview.index, id);
          })
        : undefined,
    [busy, controllable, preview, projectId, review, reviewing, runChange, snapshotId, t],
  );
  const setup = useChangeControls(controls);
  if (review.previewFailed === file.index) {
    return (
      <p role="alert" className="text-[0.6875rem] text-destructive">
        {t(($) => $.ai.turnChanges.previewFailed)}
      </p>
    );
  }
  if (!preview) return <p className="text-[0.6875rem]">{t(($) => $.ai.turnChanges.previewLoading)}</p>;
  if (preview.binary) return <p className="text-[0.6875rem]">{t(($) => $.ai.turnChanges.binary)}</p>;
  if (preview.tooLarge) return <p className="text-[0.6875rem]">{t(($) => $.ai.turnChanges.tooLarge)}</p>;
  return (
    <DiffPreview
      path={preview.path}
      oldText={preview.before ?? ""}
      newText={preview.after ?? ""}
      label={t(($) => $.ai.turnChanges.diffLabel, { path: preview.path })}
      loadingLabel={t(($) => $.ai.turnChanges.previewLoading)}
      setup={setup}
    />
  );
}

function fileActionFor(undoable: boolean, commit: string | undefined, state: TurnFileState): TurnAction | null {
  if (!undoable || commit || state === "edited") return null;
  return state === "undone" ? "redo" : "undo";
}

function FileRowStatus({
  file,
  commit,
  state,
}: Readonly<{ file: TurnChange; commit: string | undefined; state: TurnFileState }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <>
      <span className="shrink-0">{changeKindText(file.change)}</span>
      {file.added !== null || file.removed !== null ? (
        <LineCounts added={file.added ?? 0} removed={file.removed ?? 0} />
      ) : null}
      {commit ? (
        <span className="shrink-0">
          {t(($) => $.ai.turnChanges.committed, { commit: commit.slice(0, 7) })}
        </span>
      ) : null}
      {!commit && state === "undone" ? <span className="shrink-0">{t(($) => $.ai.turnChanges.undone)}</span> : null}
      {!commit && state === "partial" ? <span className="shrink-0">{t(($) => $.ai.turnChanges.partial)}</span> : null}
      {!commit && state === "edited" ? (
        <span className="shrink-0">{t(($) => $.ai.turnChanges.editedAfter)}</span>
      ) : null}
    </>
  );
}

function FileRowAction({
  action,
  path,
  busy,
  blocked,
  pendingHere,
  onRun,
}: Readonly<{
  action: TurnAction;
  path: string;
  busy: boolean;
  blocked: boolean;
  pendingHere: boolean;
  onRun: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={blocked}
      aria-busy={pendingHere || undefined}
      aria-disabled={pendingHere || undefined}
      title={busy ? t(($) => $.ai.turnChanges.waitForRun) : undefined}
      aria-label={
        action === "undo"
          ? t(($) => $.ai.turnChanges.undoFile, { path })
          : t(($) => $.ai.turnChanges.redoFile, { path })
      }
      onClick={onRun}
    >
      {action === "undo" ? t(($) => $.ai.turnChanges.undo) : t(($) => $.ai.turnChanges.redo)}
    </Button>
  );
}

function FileRow({
  file,
  projectId,
  snapshotId,
  review,
  state,
  commit,
  undoable,
  busy,
}: Readonly<{
  file: TurnChange;
  projectId: string;
  snapshotId: string | null;
  review: TurnReview;
  state: TurnFileState;
  commit: string | undefined;
  undoable: boolean;
  busy: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const panelId = useId();
  const togglePreview = useTurnReviewStore((store) => store.togglePreview);
  const run = useTurnReviewStore((store) => store.run);
  const open = review.open === file.index;
  const previewable = !!snapshotId && undoable;
  const action = fileActionFor(undoable, commit, state);
  const pendingHere = review.pending === file.index;
  const blocked = busy || (review.pending !== null && !pendingHere);
  const path = file.path;
  return (
    <li className="py-1">
      <div className="flex min-w-0 items-center gap-2">
        {previewable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => {
              if (snapshotId) void togglePreview(projectId, snapshotId, file.index);
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left text-foreground transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <ChevronRight
              aria-hidden
              className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
            />
            <span className="min-w-0 flex-1 truncate font-mono">{path}</span>
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate px-1 font-mono text-foreground">{path}</span>
        )}
        <FileRowStatus file={file} commit={commit} state={state} />
        {action ? (
          <FileRowAction
            action={action}
            path={path}
            busy={busy}
            blocked={blocked}
            pendingHere={pendingHere}
            onRun={() => {
              if (!snapshotId || pendingHere) return;
              void run(projectId, snapshotId, action, [file.index], file.index);
            }}
          />
        ) : null}
      </div>
      {file.alsoEditedHere ? (
        <p className="pl-6 text-[0.625rem] text-amber-700 dark:text-amber-300">
          {t(($) => $.ai.turnChanges.alsoEdited)}
        </p>
      ) : null}
      {open && snapshotId ? (
        <div id={panelId} className="mt-1.5">
          <PreviewBody
            file={file}
            review={review}
            projectId={projectId}
            snapshotId={snapshotId}
            busy={busy}
            controllable={!commit}
          />
        </div>
      ) : null}
    </li>
  );
}

function HeaderActionButton({
  action,
  busy,
  pending,
  onRun,
}: Readonly<{
  action: TurnAction;
  busy: boolean;
  pending: TurnReview["pending"];
  onRun: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const pendingAll = pending === "all";
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={busy || (pending !== null && !pendingAll)}
      aria-busy={pendingAll || undefined}
      aria-disabled={pendingAll || undefined}
      title={busy ? t(($) => $.ai.turnChanges.waitForRun) : undefined}
      onClick={onRun}
    >
      {action === "undo" ? t(($) => $.ai.turnChanges.undoAll) : t(($) => $.ai.turnChanges.redoAll)}
    </Button>
  );
}

function TurnNotes({
  changes,
  showUnavailable,
  expired,
  undoable,
}: Readonly<{
  changes: ChatTurnChanges;
  showUnavailable: boolean;
  expired: boolean;
  undoable: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <>
      {showUnavailable && changes.unavailable ? <p className="mt-1">{turnUnavailableText(changes.unavailable)}</p> : null}
      {changes.snapshotId && expired ? <p className="mt-1">{t(($) => $.ai.turnChanges.expired)}</p> : null}
      {undoable && changes.overlapped ? <p className="mt-1">{t(($) => $.ai.turnChanges.overlapped)}</p> : null}
    </>
  );
}

function TurnFileList({
  id,
  buildId,
  projectId,
  changes,
  source,
  build,
  review,
  undoable,
  busy,
  onToggleBuild,
}: Readonly<{
  id: string;
  buildId: string;
  projectId: string;
  changes: ChatTurnChanges;
  source: readonly TurnChange[];
  build: readonly TurnChange[];
  review: TurnReview;
  undoable: boolean;
  busy: boolean;
  onToggleBuild: () => void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const committed = changes.committed ?? {};
  const stateOf = (file: TurnChange): TurnFileState => review.states[file.index] ?? "applied";
  return (
    <div id={id} className="mt-1.5 space-y-1.5">
      {source.length > 0 ? (
        <ul className="divide-y divide-border/60">
          {source.map((file) => (
            <FileRow
              key={file.index}
              file={file}
              projectId={projectId}
              snapshotId={changes.snapshotId}
              review={review}
              state={stateOf(file)}
              commit={committed[file.path]}
              undoable={undoable}
              busy={busy}
            />
          ))}
        </ul>
      ) : null}
      {changes.moreFiles > 0 ? (
        <p>{t(($) => $.ai.turnChanges.moreFiles, { count: changes.moreFiles })}</p>
      ) : null}
      {changes.skipped.length > 0 ? (
        <p>{t(($) => $.ai.turnChanges.skipped, { count: changes.skipped.length })}</p>
      ) : null}
      {build.length > 0 ? (
        <div>
          <button
            type="button"
            aria-expanded={review.buildExpanded}
            aria-controls={buildId}
            onClick={onToggleBuild}
            className="flex items-center gap-1.5 rounded px-1 py-0.5 transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground"
          >
            <ChevronRight
              aria-hidden
              className={cn("size-3 shrink-0 transition-transform", review.buildExpanded && "rotate-90")}
            />
            {t(($) => $.ai.turnChanges.buildFiles)}
          </button>
          {review.buildExpanded ? (
            <ul id={buildId} className="pl-6">
              {build.map((file) => (
                <li key={file.index} className="truncate font-mono">
                  {file.path}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function TurnOutcomeMessages({ status, failed }: Readonly<{ status: string; failed: TurnAction | null }>) {
  const { t } = useTranslation(["common", "ai"]);
  return (
    <>
      <output aria-live="polite" className={cn("block", status ? "mt-1" : "sr-only")}>
        {status}
      </output>
      {failed ? (
        <p role="alert" className="mt-1 text-destructive">
          {failed === "undo" ? t(($) => $.ai.turnChanges.undoFailed) : t(($) => $.ai.turnChanges.redoFailed)}
        </p>
      ) : null}
    </>
  );
}

function CommitTurnForm({
  files,
  defaultMessage,
  onCommit,
  onClose,
}: Readonly<{
  files: readonly string[];
  defaultMessage: string;
  onCommit(paths: string[], message: string): Promise<void>;
  onClose(): void;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const [message, setMessage] = useState(defaultMessage);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(files));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fieldId = useId();
  const trimmed = message.trim();
  const valid = trimmed.length > 0 && trimmed.length <= 2000 && chosen.size > 0;
  return (
    <form
      data-testid="turn-changes-commit-form"
      aria-label={t(($) => $.ai.acp.commit.title)}
      className="mt-2 space-y-2 border-t pt-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!valid || saving) return;
        setSaving(true);
        setError(null);
        void onCommit(files.filter((path) => chosen.has(path)), trimmed)
          .then(onClose)
          .catch((cause: unknown) => setError(describeError(cause)))
          .finally(() => setSaving(false));
      }}
    >
      <label htmlFor={`${fieldId}-message`} className="block space-y-1">
        <span className="font-medium text-foreground">{t(($) => $.ai.acp.commit.message)}</span>
        <Textarea
          id={`${fieldId}-message`}
          value={message}
          maxLength={2000}
          rows={2}
          className="min-h-0 text-xs"
          onChange={(event) => setMessage(event.target.value)}
        />
      </label>
      <fieldset className="space-y-1">
        <legend className="font-medium text-foreground">{t(($) => $.ai.acp.commit.files)}</legend>
        {files.map((path, index) => (
          <label key={path} htmlFor={`${fieldId}-file-${index}`} className="flex items-center gap-2">
            <Checkbox
              id={`${fieldId}-file-${index}`}
              checked={chosen.has(path)}
              onCheckedChange={(checked) => setChosen((current) => {
                const next = new Set(current);
                if (checked === true) next.add(path);
                else next.delete(path);
                return next;
              })}
            />
            <span className="min-w-0 truncate font-mono">{path}</span>
          </label>
        ))}
      </fieldset>
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="xs" disabled={!valid || saving}>{t(($) => $.ai.acp.commit.submit)}</Button>
        <Button type="button" size="xs" variant="ghost" onClick={onClose}>{t(($) => $.ai.acp.commit.cancel)}</Button>
      </div>
    </form>
  );
}

function ReviewOnPdfButton({
  projectId,
  snapshotId,
  available,
  files,
  conversation,
  busy,
}: Readonly<{
  projectId: string;
  snapshotId: string | null | undefined;
  available: boolean;
  files: ChatTurnChanges["files"];
  conversation: ReviewConversation | null;
  busy: boolean;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const reviewing = useSettingsStore((state) => state.pdfReview);
  if (!reviewing || !available || !snapshotId) return null;
  if (!files.some((file) => !file.build && typesetSource(file.path))) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      data-testid="turn-changes-review-pdf"
      disabled={busy}
      title={busy ? t(($) => $.ai.turnChanges.waitForRun) : undefined}
      onClick={() => void openPdfReview({ kind: "turn", projectId, snapshotId, files, conversation })}
    >
      {t(($) => $.ai.turnChanges.reviewOnPdf)}
    </Button>
  );
}

export function TurnChangesCard({
  projectId,
  changes,
  showUnavailable = false,
  className,
  onCommit,
  commitDefaultMessage = "",
  conversation = null,
}: Readonly<{
  projectId: string;
  changes: ChatTurnChanges;
  showUnavailable?: boolean;
  className?: string;
  onCommit?: (paths: string[], message: string) => Promise<void>;
  commitDefaultMessage?: string;
  conversation?: ReviewConversation | null;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const snapshotId = changes.snapshotId;
  const localKey = useId();
  const reviewKey = snapshotId ?? `local${localKey}`;
  const review = useTurnReviewStore((store) => turnReviewFor(store.reviews, reviewKey));
  const loadStatus = useTurnReviewStore((store) => store.loadStatus);
  const toggleExpanded = useTurnReviewStore((store) => store.toggleExpanded);
  const toggleBuild = useTurnReviewStore((store) => store.toggleBuild);
  const run = useTurnReviewStore((store) => store.run);
  const busy = useProjectAgentBusy(projectId);
  const listId = useId();
  const buildId = useId();
  const hasFiles = changes.files.length + changes.moreFiles > 0;
  const undoable = !!snapshotId && !changes.unavailable && !review.expired;
  const [committing, setCommitting] = useState(false);

  useEffect(() => {
    if (hasFiles && snapshotId && !changes.unavailable) void loadStatus(projectId, snapshotId);
  }, [changes.unavailable, hasFiles, loadStatus, projectId, snapshotId]);

  if (!hasFiles) {
    return showUnavailable && changes.unavailable ? (
      <p data-testid="turn-changes-unavailable" className={cn("px-1 text-[0.6875rem] text-muted-foreground", className)}>
        {turnUnavailableText(changes.unavailable)}
      </p>
    ) : null;
  }

  const source = changes.files.filter((file) => !file.build);
  const build = changes.files.filter((file) => file.build);
  const total = source.length + changes.moreFiles;
  const header = headerActionFor(changes, source, review.states, undoable);
  const totals = lineTotals(source);
  const status = outcomeText(review.outcome);
  const failed = review.outcome?.failed ? review.outcome.action : null;
  const pendingAll = review.pending === "all";
  const committable = onCommit
    ? source
        .filter((file) => !changes.committed?.[file.path] && (review.states[file.index] ?? "applied") !== "undone")
        .map((file) => file.path)
    : [];

  return (
    <fieldset
      data-testid="turn-changes"
      data-tour="ai-turn-changes"
      aria-label={t(($) => $.ai.turnChanges.ariaLabel)}
      className={cn("min-w-0 rounded-md border bg-muted/40 px-2.5 py-1.5 text-[0.6875rem] text-muted-foreground", className)}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <FileDiff aria-hidden className="size-3.5 shrink-0" />
        <span className="font-medium text-foreground">
          {total > 0
            ? t(($) => $.ai.turnChanges.changed, { count: total })
            : t(($) => $.ai.turnChanges.buildOnly)}
        </span>
        {totals ? <LineCounts added={totals.added} removed={totals.removed} /> : null}
        <span className="ml-auto flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={review.expanded}
            aria-controls={listId}
            onClick={() => {
              if (!review.expanded && undoable && snapshotId) void loadStatus(projectId, snapshotId, true);
              toggleExpanded(reviewKey);
            }}
          >
            {t(($) => $.ai.turnChanges.review)}
          </Button>
          <ReviewOnPdfButton
            projectId={projectId}
            snapshotId={snapshotId}
            available={undoable}
            files={changes.files}
            conversation={conversation}
            busy={busy}
          />
          {header ? (
            <HeaderActionButton
              action={header.action}
              busy={busy}
              pending={review.pending}
              onRun={() => {
                if (!snapshotId || pendingAll) return;
                void run(projectId, snapshotId, header.action, header.indices, "all");
              }}
            />
          ) : null}
          {committable.length > 0 && !committing ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-testid="turn-changes-commit"
              disabled={busy}
              onClick={() => setCommitting(true)}
            >
              <GitCommitHorizontal className="size-3" />
              {t(($) => $.ai.acp.commit.button)}
            </Button>
          ) : null}
        </span>
      </div>
      {committing && onCommit && committable.length > 0 ? (
        <CommitTurnForm
          files={committable}
          defaultMessage={commitDefaultMessage}
          onCommit={onCommit}
          onClose={() => setCommitting(false)}
        />
      ) : null}
      <TurnNotes changes={changes} showUnavailable={showUnavailable} expired={review.expired} undoable={undoable} />
      {review.expanded ? (
        <TurnFileList
          id={listId}
          buildId={buildId}
          projectId={projectId}
          changes={changes}
          source={source}
          build={build}
          review={review}
          undoable={undoable}
          busy={busy}
          onToggleBuild={() => toggleBuild(reviewKey)}
        />
      ) : null}
      <TurnOutcomeMessages status={status} failed={failed} />
    </fieldset>
  );
}
