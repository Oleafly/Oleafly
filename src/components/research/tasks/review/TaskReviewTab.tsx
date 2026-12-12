import { Suspense, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { ScanSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty";
import { InlineAlert } from "@/components/ui/inline-alert";
import { typesetSource } from "@/features/pdf-review/model";
import { loadNamespace } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import type { ResearchTask } from "@/lib/research-tasks";
import { researchTasksEnabled } from "@/store/research-tasks-flag";
import { useSettingsStore } from "@/store/settings";
import { PlanReview } from "../PlanReview";
import type { TaskReviewState } from "./use-task-review";
import { OpeningIndicator } from "@/components/ui/opening-indicator";

const TaskReviewFiles = lazy(
  () =>
    Promise.all([import("./TaskReviewFiles"), loadNamespace("annotations")]).then(([module]) => ({
      default: module.TaskReviewFiles,
    })),
  { warm: researchTasksEnabled },
);

function SourceNote({ task }: Readonly<{ task: ResearchTask }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  if (!task.sourceRevision) return null;
  return (
    <div className="shrink-0 border-b px-3 py-1.5 text-xs text-muted-foreground" data-testid="research-task-source">
      <p className="select-text truncate">
        <Trans
          ns="researchTools"
          i18nKey={($) => $.researchTools.tasks.detail.sourceRevision}
          values={{
            isolation:
              task.isolation?.kind === "git_worktree"
                ? t(($) => $.researchTools.tasks.detail.isolationWorktree)
                : t(($) => $.researchTools.tasks.detail.isolationStaged),
            revision: task.sourceRevision.slice(0, 28),
          }}
          components={{ revision: <span className="font-mono" /> }}
        />
      </p>
      <p>{t(($) => $.researchTools.tasks.detail.originalUnchanged)}</p>
    </div>
  );
}

interface ReviewBarProps {
  review: TaskReviewState;
  busy: boolean;
  onDiscard: () => void;
  onReviewPdf: () => void;
}

function ReviewBar({ review, busy, onDiscard, onReviewPdf }: Readonly<ReviewBarProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const reviewing = useSettingsStore((state) => state.pdfReview);
  const pdf = reviewing && review.changes.some((change) => !review.inRecord(change.path) && typesetSource(change.path));
  return (
    <div className="shrink-0 space-y-1.5 border-b px-3 py-2" data-testid="research-task-review-bar">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {review.unread ? (
          <p className="mr-auto min-w-0 text-xs text-muted-foreground">
            {t(($) => $.researchTools.tasks.detail.reviewBeforeApply)}
          </p>
        ) : null}
        <Button danger size="xs" variant="outline" disabled={busy} onClick={onDiscard}>
          {t(($) => $.researchTools.tasks.detail.discardChanges)}
        </Button>
        {pdf ? (
          <Button
            size="xs"
            variant="outline"
            className="gap-1"
            data-testid="research-task-review-pdf"
            disabled={busy || review.applying}
            onClick={onReviewPdf}
          >
            <ScanSearch aria-hidden />
            {t(($) => $.researchTools.tasks.detail.reviewOnPdf)}
          </Button>
        ) : null}
        <Button
          size="xs"
          disabled={busy || review.applying || !review.decided || review.applied.paths.length === 0 || review.unread}
          onClick={() => void review.apply()}
        >
          {review.applying
            ? t(($) => $.researchTools.tasks.detail.applying)
            : t(($) => $.researchTools.tasks.detail.applySelected, { selected: review.applied.paths.length })}
        </Button>
      </div>
      {review.decisionsFailed ? (
        <InlineAlert tone="warning" className="flex items-center justify-between gap-2 py-1">
          {t(($) => $.researchTools.tasks.detail.reviewDecisionsFailed)}
          <Button size="xs" variant="ghost" onClick={() => void review.readDecisions()}>
            {t(($) => $.common.actions.retry)}
          </Button>
        </InlineAlert>
      ) : null}
      {review.leftOut > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t(($) => $.researchTools.tasks.detail.reviewLeavesOut, { count: review.leftOut })}
        </p>
      ) : null}
    </div>
  );
}

function ReviewEmpty({ task, busy, onAccept }: Readonly<{ task: ResearchTask; busy: boolean; onAccept: () => Promise<void> }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  if (task.status !== "awaiting_review") {
    return <EmptyState size="compact" className="py-6" description={t(($) => $.researchTools.tasks.detail.nothingToReview)} />;
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-0.5 py-2">
      <p className="text-sm text-muted-foreground">{t(($) => $.researchTools.tasks.detail.noFilesChanged)}</p>
      <Button size="xs" disabled={busy} onClick={() => void onAccept().catch(() => {})}>
        {t(($) => $.researchTools.tasks.detail.markReviewed)}
      </Button>
    </div>
  );
}

export function TaskReviewTab({
  task,
  review,
  busy,
  onAccept,
  onApprovePlan,
  onCancelPlan,
  onDiscard,
  onReviewPdf,
  evidence,
}: Readonly<{
  task: ResearchTask;
  review: TaskReviewState;
  busy: boolean;
  onAccept: () => Promise<void>;
  onApprovePlan?: (editedPlan?: string) => Promise<void>;
  onCancelPlan: () => void;
  onDiscard: () => void;
  onReviewPdf: () => void;
  evidence: ReactNode;
}>) {
  if (task.status === "plan_ready" && onApprovePlan) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <PlanReview
          task={task}
          busy={busy}
          onApprove={onApprovePlan}
          onDiscard={() => {
            onCancelPlan();
            return Promise.resolve();
          }}
        />
      </div>
    );
  }
  if (review.changes.length === 0) {
    return (
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        <ReviewEmpty task={task} busy={busy} onAccept={onAccept} />
        {evidence}
      </div>
    );
  }
  const awaiting = task.status === "awaiting_review";
  return (
    <Suspense fallback={<OpeningIndicator />}>
      <TaskReviewFiles
        review={review}
        taskId={task.id}
        projectId={task.projectId}
        editable={awaiting && !busy}
        above={
          <>
            <SourceNote task={task} />
            {awaiting ? (
              <ReviewBar
                review={review}
                busy={busy}
                onDiscard={onDiscard}
                onReviewPdf={onReviewPdf}
              />
            ) : null}
          </>
        }
        footer={evidence ? <div className="px-3 py-3">{evidence}</div> : null}
      />
    </Suspense>
  );
}
