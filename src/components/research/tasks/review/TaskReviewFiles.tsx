import { Fragment, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check } from "lucide-react";
import { ChangesFiles, type PendingReveal } from "@/components/editor/diff/changes/ChangesPanel";
import { sessionFor, useChangesSession } from "@/components/editor/diff/changes/changes-session";
import {
  DiffFileSection,
  type DiffSectionPreview,
  type DiffSectionSource,
} from "@/components/editor/diff/changes/FileSection";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { InlineAlert } from "@/components/ui/inline-alert";
import type { TurnChange } from "@/lib/agent-turns";
import type { TaskFileChange, TaskFilePreview, TaskPreviewContent } from "@/lib/research-tasks";
import { blocksApply, changedSinceStart, type TaskReviewState } from "./use-task-review";

type Translate = ReturnType<typeof useTranslation<["common", "researchTools"]>>["t"];

function undiffable(side: TaskPreviewContent): boolean {
  return side.exists && (side.truncated || side.binary || side.text === null);
}

function sectionPreview(preview: TaskFilePreview): DiffSectionPreview {
  const binary = preview.before.binary || preview.after.binary;
  return {
    before: preview.before.exists ? preview.before.text : null,
    after: preview.after.exists ? preview.after.text : null,
    binary,
    tooLarge: !binary && (undiffable(preview.before) || undiffable(preview.after)),
  };
}

function sizesNotice(preview: TaskFilePreview, t: Translate): string | null {
  if (!undiffable(preview.before) && !undiffable(preview.after)) return null;
  const before = preview.before.exists
    ? t(($) => $.researchTools.tasks.detail.beforeBytes, { size: preview.before.size })
    : t(($) => $.researchTools.tasks.detail.beforeAbsent);
  const after = preview.after.exists
    ? t(($) => $.researchTools.tasks.detail.afterBytes, { size: preview.after.size })
    : t(($) => $.researchTools.tasks.detail.afterAbsent);
  return `${before} · ${after}`;
}

function sectionNotice(preview: TaskFilePreview | undefined, awaiting: boolean, t: Translate): string | null {
  if (!preview) return null;
  if (awaiting && changedSinceStart(preview) && !blocksApply(preview)) {
    return t(($) => $.researchTools.tasks.detail.mergesOnApply);
  }
  return sizesNotice(preview, t);
}

function turnChangeOf(
  change: TaskFileChange,
  index: number,
  preview: TaskFilePreview | undefined,
  counted: boolean,
): TurnChange {
  return {
    index,
    path: change.path,
    change: change.kind,
    beforeSize: change.beforeSize,
    afterSize: change.afterSize,
    added: counted ? (preview?.added ?? null) : null,
    removed: counted ? (preview?.removed ?? null) : null,
    alsoEditedHere: false,
    build: false,
  };
}

function RecordHeading() {
  const { t } = useTranslation(["common", "researchTools"]);
  return (
    <div data-testid="research-task-record-heading" className="border-b bg-muted/40 px-3 py-1.5">
      <p className="text-xs font-medium">{t(($) => $.researchTools.tasks.detail.researchRecord)}</p>
      <p className="text-xs text-muted-foreground">{t(($) => $.researchTools.tasks.detail.researchRecordHint)}</p>
    </div>
  );
}

function SelectAll({ review, disabled }: Readonly<{ review: TaskReviewState; disabled: boolean }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const { selectable, selected } = review;
  const all = selectable.length > 0 && selectable.every((path) => selected.includes(path));
  const some = !all && selected.length > 0;
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Checkbox
        aria-label={
          all
            ? t(($) => $.researchTools.tasks.detail.clearSelection)
            : t(($) => $.researchTools.tasks.detail.selectAll)
        }
        data-testid="research-task-select-all"
        checked={all ? true : some ? "indeterminate" : false}
        disabled={disabled || selectable.length === 0}
        onCheckedChange={() => review.select(all ? [] : selectable)}
      />
      <span className="min-w-0 truncate text-xs font-medium">
        {t(($) => $.researchTools.tasks.detail.fileChanges)}
      </span>
      {review.counted ? null : (
        <span data-testid="research-task-counting" className="shrink-0 text-xs text-muted-foreground">
          {t(($) => $.researchTools.tasks.detail.countingChanges)}
        </span>
      )}
    </span>
  );
}

function useRecordFolded(review: TaskReviewState, tabKey: string, group: string) {
  const recordKey = review.changes
    .map((change) => change.path)
    .filter((path) => review.inRecord(path))
    .join("\n");
  useLayoutEffect(() => {
    if (!recordKey) return;
    const known = sessionFor(useChangesSession.getState(), tabKey).collapsed[group] ?? {};
    const fresh = recordKey.split("\n").filter((path) => !(path in known));
    if (fresh.length > 0) useChangesSession.getState().setCollapsed(tabKey, group, fresh, true);
  }, [group, recordKey, tabKey]);
}

function FileBadge({ review, path }: Readonly<{ review: TaskReviewState; path: string }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  if (review.drifted.includes(path)) {
    return (
      <Badge variant="warning" size="sm" className="gap-1">
        <AlertTriangle aria-hidden="true" className="size-3" />
        {t(($) => $.researchTools.tasks.detail.changedSince)}
      </Badge>
    );
  }
  if (review.written?.has(path)) {
    return (
      <Badge variant="success" size="sm" className="gap-1">
        <Check aria-hidden="true" className="size-3" />
        {t(($) => $.researchTools.tasks.detail.appliedFile)}
      </Badge>
    );
  }
  return null;
}

function DriftAlert({ drifted }: Readonly<{ drifted: readonly string[] }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  if (drifted.length === 0) return null;
  return (
    <InlineAlert tone="warning" icon={AlertTriangle}>
      {drifted.length === 1
        ? t(($) => $.researchTools.tasks.detail.driftedOne, { path: drifted[0] })
        : t(($) => $.researchTools.tasks.detail.driftedMany, { fileCount: drifted.length })}
    </InlineAlert>
  );
}

function taskSource(review: TaskReviewState, path: string): DiffSectionSource<DiffSectionPreview> {
  return {
    key: `${review.runKey}:${path}`,
    cached: () => {
      const known = review.cached(path);
      return known ? sectionPreview(known) : null;
    },
    load: () => review.load(path).then(sectionPreview),
  };
}

export function TaskReviewFiles({
  review,
  taskId,
  projectId,
  editable,
  above,
  footer,
}: Readonly<{
  review: TaskReviewState;
  taskId: string;
  projectId: string;
  editable: boolean;
  above?: ReactNode;
  footer?: ReactNode;
}>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const tabKey = `research-task:${taskId}`;
  const group = review.runKey;
  const [reveal, setReveal] = useState<PendingReveal | null>(null);
  const ordered = useMemo(
    () => [
      ...review.changes.filter((change) => !review.inRecord(change.path)),
      ...review.changes.filter((change) => review.inRecord(change.path)),
    ],
    [review],
  );
  const files = useMemo(
    () => ordered.map((change, index) => turnChangeOf(change, index, review.previews[change.path], review.counted)),
    [ordered, review.previews, review.counted],
  );
  const muted = useMemo(
    () => new Set(review.changes.map((change) => change.path).filter((path) => !review.selected.includes(path))),
    [review.changes, review.selected],
  );
  useRecordFolded(review, tabKey, group);
  const firstRecord = ordered.find((change) => review.inRecord(change.path))?.path ?? null;
  return (
    <ChangesFiles
      tabKey={tabKey}
      group={group}
      files={files}
      muted={muted}
      maximizable={false}
      picker={<SelectAll review={review} disabled={!editable} />}
      treeLabel={t(($) => $.researchTools.tasks.detail.fileChanges)}
      above={
        <>
          {above}
          {review.drifted.length > 0 ? (
            <div className="shrink-0 px-2 pt-2">
              <DriftAlert drifted={review.drifted} />
            </div>
          ) : null}
        </>
      }
      footer={footer}
      reveal={reveal}
      onReveal={(path) => {
        useChangesSession.getState().setCollapsed(tabKey, group, [path], false);
        setReveal((current) => ({ path, id: (current?.id ?? 0) + 1 }));
      }}
      onRevealed={() => setReveal(null)}
      renderSection={(file, place) => {
        const preview = review.previews[file.path];
        const drifted = review.drifted.includes(file.path);
        const section = (
          <DiffFileSection
            key={`${group}:${file.path}`}
            {...place}
            projectId={projectId}
            file={file}
            source={taskSource(review, file.path)}
            openable={false}
            notice={sectionNotice(preview, review.awaiting, t)}
            leading={
              <Checkbox
                aria-label={t(($) => $.researchTools.tasks.detail.applyAria, { path: file.path })}
                className="mx-1"
                checked={review.selected.includes(file.path)}
                disabled={!editable || drifted}
                onCheckedChange={(checked) => review.toggle(file.path, checked === true)}
              />
            }
            action={<FileBadge review={review} path={file.path} />}
          />
        );
        if (file.path !== firstRecord) return section;
        return (
          <Fragment key={`${group}:record`}>
            <RecordHeading />
            {section}
          </Fragment>
        );
      }}
    />
  );
}
