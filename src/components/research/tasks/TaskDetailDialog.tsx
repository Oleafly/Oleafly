import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type RefObject } from "react";
import { lazy } from "@/lib/preloadable";
import { researchTasksEnabled } from "@/store/research-tasks-flag";
import { useTranslation } from "react-i18next";
import { FileText, MessageSquareText, Pencil, Play, RefreshCw, RotateCcw, Square, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatCompactCount } from "@/lib/format";
import { formatDateTime, formatNumber } from "@/lib/intl";
import { describeError } from "@/lib/app-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SECTION_HEADING_CLASS } from "@/components/ui/section-heading";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { AgentLogo } from "@/components/ai/acp/AgentLogo";
import { ProviderLogo } from "@/components/ai/ProviderLogo";
import { InterimTextRow } from "@/components/ai/work/reasoning-rows";
import { WORK_BUTTON, WORK_LABEL, WORK_TRAILING, WorkIcon } from "@/components/ai/work/work-row";
import { LazySessionTranscriptDialog } from "@/components/ai/conversation-lazy";
import {
  loadResearchTaskEventsBefore,
  NEWEST_EVENTS,
  previewResearchTaskArtifact,
  progressResearchTask,
  researchTaskSession,
  setResearchTaskKeepRunning,
} from "@/lib/research-tasks";
import { getConfig } from "@/lib/tauri";
import { notifyError } from "@/lib/toast";
import { openPdfReview } from "@/features/pdf-review/open";
import type {
  ResearchTask,
  RetryMode,
  RunRecord,
  StopReason,
  TaskAgentSession,
  TaskArtifact,
  TaskArtifactPreview,
  TaskTranscriptEvent,
} from "@/lib/research-tasks";
import { i18n } from "@/i18n";
import type { ResearchTaskDetailTab } from "@/store/research-tasks";
import { phaseLabel, relativeTime, statusLabel } from "./task-status";
import { TaskOwnerBadge, TaskStatusBadge } from "./TaskChips";
import {
  buildTaskTimeline,
  buildTaskTimelineIncremental,
  latestTimelineUsage,
  type TaskTimeline,
  type TaskTimelineCache,
  type TaskTimelineItem,
  type TaskToolContext,
} from "./task-timeline";
import { TaskActivityRows } from "./TaskActivity";
import { EmptyState, LoadingState } from "@/components/ui/empty";
import { PendingApprovals } from "./PendingApprovals";
import { TaskReviewTab } from "./review/TaskReviewTab";
import { useTaskReview } from "./review/use-task-review";

const TaskProgressTab = lazy(() =>
  import("./progress/TaskProgressTab").then((module) => ({ default: module.TaskProgressTab })), { warm: researchTasksEnabled });
const EvidenceChecklist = lazy(() =>
  import("./evidence/EvidenceChecklist").then((module) => ({ default: module.EvidenceChecklist })), { warm: researchTasksEnabled });

function stopReasonText(reason: StopReason): string {
  switch (reason) {
    case "budget_time":
      return i18n.t(($) => $.researchTools.tasks.detail.stopReason.budgetTime);
    case "budget_cost":
      return i18n.t(($) => $.researchTools.tasks.detail.stopReason.budgetCost);
    case "budget_runs":
      return i18n.t(($) => $.researchTools.tasks.detail.stopReason.budgetRuns);
  }
}

export interface TaskDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  task: ResearchTask;
  tasks: ResearchTask[];
  events: TaskTranscriptEvent[];
  eventsLoading: boolean;
  canLoadMoreEvents: boolean;
  busy: boolean;
  agentName?: string;
  initialTab?: ResearchTaskDetailTab | null;
  onStart: () => Promise<void>;
  onCancel: () => Promise<void>;
  onRetry: (mode?: RetryMode) => Promise<void>;
  onApprovePlan?: (editedPlan?: string) => Promise<void>;
  onRefreshEvidence?: () => Promise<void>;
  onEdit: () => void;
  onApply: (paths: string[], units?: Readonly<Record<string, string[]>>) => Promise<void>;
  onAccept: () => Promise<void>;
  onDelete: () => void;
  onLoadMoreEvents: () => Promise<void>;
  error?: string | null;
  onDismissError?: () => void;
}

const EARLIER_PAGES = 10;
const EARLIER_PAGE_SIZE = 200;

interface EarlierGeneration {
  generation: number;
  events: TaskTranscriptEvent[];
  truncated: boolean;
  resumedFrom: number | null;
}

const NO_TIMELINE: TaskTimeline = { items: [], usage: { inputTokens: null, outputTokens: null } };

const SHOWN_ITEMS = 200;

const ACTION_CLASS = "text-muted-foreground hover:text-foreground";

function itemSize(item: TaskTimelineItem | undefined): number {
  if (!item) return 0;
  if (item.kind === "tool") return (item.tool.input?.length ?? 0) + (item.tool.output?.length ?? 0);
  return "text" in item ? item.text.length : 0;
}

function waitingDependents(taskId: string, tasks: readonly ResearchTask[]): ResearchTask[] {
  const failing: ResearchTask[] = [];
  const seen = new Set([taskId]);
  const pending = [taskId];
  while (pending.length > 0) {
    const stopped = pending.pop();
    for (const candidate of tasks) {
      if (
        stopped !== undefined &&
        !seen.has(candidate.id) &&
        candidate.status === "queued" &&
        candidate.startRequested &&
        candidate.dependencyIds.includes(stopped)
      ) {
        seen.add(candidate.id);
        failing.push(candidate);
        pending.push(candidate.id);
      }
    }
  }
  return failing;
}

type StopAction = "stop" | "cancel" | "discard";

function autoTabFor(task: ResearchTask): string {
  if (task.status === "awaiting_review" || task.status === "plan_ready") return "review";
  if (task.status === "queued" || task.status === "running") return "activity";
  if (task.result) return "output";
  return "activity";
}

function toolContext(task: ResearchTask): TaskToolContext {
  return { runtime: task.runtimeId === "acp" ? "acp" : "builtin", root: task.isolation?.executionRoot ?? null };
}

function TaskStatusNotes({ task, running }: Readonly<{ task: ResearchTask; running: boolean }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  return (
    <>
      {running && task.phase ? (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="research-task-phase">
          {phaseLabel(task.phase)}
        </p>
      ) : null}
      {task.status === "queued" && task.runAfter ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t(($) => $.researchTools.tasks.detail.startsAt, {
            time: formatDateTime(new Date(task.runAfter)),
          })}
        </p>
      ) : null}
      {task.stopReason && !running ? (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="research-task-stop-reason">
          {stopReasonText(task.stopReason)}
        </p>
      ) : null}
    </>
  );
}

interface KeepRunningToggleProps {
  task: ResearchTask;
  busy: boolean;
  saving: boolean;
  unfinished: boolean;
  backgroundEnabled: boolean;
  desktopAppsKeepConflict: boolean;
  onToggle: (keep: boolean) => void;
}

function KeepRunningToggle({
  task,
  busy,
  saving,
  unfinished,
  backgroundEnabled,
  desktopAppsKeepConflict,
  onToggle,
}: Readonly<KeepRunningToggleProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const keeps = task.keepRunningAfterQuit === true && backgroundEnabled;
  return (
    <label
      htmlFor={`research-task-keep-running-${task.id}`}
      data-testid="research-task-keep-running"
      className="mt-2 flex items-start gap-2 text-xs"
    >
      <Checkbox
        id={`research-task-keep-running-${task.id}`}
        checked={keeps}
        disabled={busy || saving || !unfinished || !backgroundEnabled || desktopAppsKeepConflict}
        onCheckedChange={(next) => onToggle(next === true)}
      />
      <span>
        <span className="font-medium">{t(($) => $.researchTools.brief.keepRunning)}</span>
        {!backgroundEnabled ? (
          <span className="block text-muted-foreground">
            {t(($) => $.researchTools.brief.keepRunningHint)}
          </span>
        ) : null}
        {backgroundEnabled && unfinished && desktopAppsKeepConflict ? (
          <span className="block text-muted-foreground">
            {t(($) => $.researchTools.tasks.detail.keepRunningDesktopApps)}
          </span>
        ) : null}
      </span>
    </label>
  );
}

interface HeaderAlertsProps {
  task: ResearchTask;
  tasks: ResearchTask[];
  error?: string | null;
  onDismissError?: () => void;
}

function HeaderAlerts({ task, tasks, error, onDismissError }: Readonly<HeaderAlertsProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  return (
    <>
      {task.pendingApprovals > 0 ? (
        <PendingApprovals projectId={task.projectId} tasks={tasks} taskId={task.id} />
      ) : null}
      {task.error ? (
        <InlineAlert bordered size="sm">
          <span className="block font-medium">{t(($) => $.researchTools.tasks.detail.needsAttention)}</span>
          <span className="mt-1 block select-text break-words text-foreground">{describeError(task.error)}</span>
        </InlineAlert>
      ) : null}
      {error ? (
        <InlineAlert bordered size="sm">
          <span className="flex items-start justify-between gap-3">
            <span className="min-w-0 select-text break-words">{error}</span>
            {onDismissError ? (
              <Button size="xs" variant="ghost" onClick={onDismissError}>
                {t(($) => $.researchTools.tasks.detail.dismiss)}
              </Button>
            ) : null}
          </span>
        </InlineAlert>
      ) : null}
    </>
  );
}

interface DependencyListProps {
  dependencies: ReadonlyArray<{ id: string; title: string; status: ResearchTask["status"] | null }>;
}

function DependencyList({ dependencies }: Readonly<DependencyListProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  if (dependencies.length === 0) return null;
  return (
    <section aria-labelledby="research-task-dependencies" className="mb-3">
      <h4 id="research-task-dependencies" className={SECTION_HEADING_CLASS}>
        {t(($) => $.researchTools.tasks.detail.dependencies)}
      </h4>
      <ul className="mt-1 flex flex-col">
        {dependencies.map((dependency) => (
          <li key={dependency.id} className="flex min-h-6 items-center justify-between gap-3 px-0.5 text-sm">
            <span className="min-w-0 truncate">{dependency.title}</span>
            <span className={WORK_TRAILING}>
              {dependency.status
                ? statusLabel(dependency.status)
                : t(($) => $.researchTools.tasks.detail.dependencyUnavailable)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface ActivityRowsShared {
  scope: string;
  liveLabel: string;
  taskError: string | null;
  previewingPath: string | null;
  onOpenArtifact: (artifact: TaskArtifact) => void;
}

interface EarlierActivityProps {
  canShow: boolean;
  loading: boolean;
  timelines: Array<EarlierGeneration & { timeline: TaskTimeline }>;
  onShow: () => void;
  rows: ActivityRowsShared;
}

function EarlierActivity({ canShow, loading, timelines, onShow, rows }: Readonly<EarlierActivityProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  return (
    <>
      {canShow ? (
        <Button
          size="xs"
          variant="ghost"
          data-testid="research-task-earlier"
          className={cn("mb-2", ACTION_CLASS)}
          disabled={loading}
          onClick={onShow}
        >
          {t(($) => $.researchTools.backgroundHelper.earlierActivity)}
        </Button>
      ) : null}
      {timelines.length > 0 ? (
        <div data-testid="research-task-earlier-activity" className="mb-3 space-y-3 border-b pb-3">
          {timelines.map((entry) => (
            <div key={entry.generation}>
              {entry.timeline.items.length > 0 ? (
                <TaskActivityRows items={entry.timeline.items} live={false} {...rows} scope={`${rows.scope}:${entry.generation}`} />
              ) : null}
              {entry.truncated ? (
                <p className="mt-2 px-0.5 text-xs text-muted-foreground">
                  {t(($) => $.researchTools.backgroundHelper.earlierTruncated, {
                    limit: formatNumber(EARLIER_PAGES * EARLIER_PAGE_SIZE),
                  })}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

interface ActivityTimelineProps {
  timeline: TaskTimeline;
  shown: number;
  executionGeneration: number;
  running: boolean;
  loading: boolean;
  canLoadMore: boolean;
  onShowOlder: () => void;
  rows: ActivityRowsShared;
}

function ActivityTimeline({
  timeline,
  shown,
  executionGeneration,
  running,
  loading,
  canLoadMore,
  onShowOlder,
  rows,
}: Readonly<ActivityTimelineProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const items = timeline.items.length > shown ? timeline.items.slice(-shown) : timeline.items;
  const older = canLoadMore || items.length < timeline.items.length;
  const empty = timeline.items.length === 0 && !loading && !canLoadMore && !running;
  return (
    <>
      {empty ? (
        <EmptyState
          size="compact"
          className="py-6"
          description={
            executionGeneration > 0
              ? t(($) => $.researchTools.tasks.detail.noActivity)
              : t(($) => $.researchTools.tasks.detail.startToRecord)
          }
        />
      ) : null}
      {older ? (
        <div
          data-testid="research-task-activity-older"
          className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b pb-2 text-xs text-muted-foreground"
        >
          <span className="px-0.5">{t(($) => $.researchTools.tasks.detail.olderActivity)}</span>
          <Button size="xs" variant="ghost" className={ACTION_CLASS} disabled={loading} onClick={onShowOlder}>
            {t(($) => $.researchTools.tasks.detail.loadMore)}
          </Button>
        </div>
      ) : null}
      {items.length > 0 || running ? <TaskActivityRows items={items} live={running} {...rows} /> : null}
      {loading ? (
        <LoadingState
          size="compact"
          className="mt-3"
          label={t(($) => $.researchTools.tasks.detail.loadingActivity)}
        />
      ) : null}
    </>
  );
}

function TokenUsage({ usage }: Readonly<{ usage: { inputTokens: number | null; outputTokens: number | null } }>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const tokenCount = (value: number | null): string =>
    value === null ? t(($) => $.researchTools.tasks.detail.unknownTokens) : formatCompactCount(value);
  return (
    <p className="text-[0.6875rem] tabular-nums text-muted-foreground">
      {usage.inputTokens === null && usage.outputTokens === null
        ? t(($) => $.researchTools.tasks.detail.noTokenUsage)
        : t(($) => $.researchTools.tasks.detail.tokenUsage, {
            input: tokenCount(usage.inputTokens),
            output: tokenCount(usage.outputTokens),
          })}
    </p>
  );
}

interface StopConfirmationProps {
  action: StopAction | null;
  title: string;
  dependents: readonly ResearchTask[];
  runs: readonly RunRecord[];
  onConfirm: () => void;
  onCancel: () => void;
}

function StopConfirmation({ action, title, dependents, runs, onConfirm, onCancel }: Readonly<StopConfirmationProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  let heading = "";
  let description = "";
  let confirmLabel = "";
  let keepLabel = t(($) => $.researchTools.tasks.confirm.keepTask);
  if (action === "stop") {
    heading = t(($) => $.researchTools.tasks.confirm.stopTitle);
    description = t(($) => $.researchTools.tasks.confirm.stopDescription, { title });
    confirmLabel = t(($) => $.researchTools.tasks.detail.stopTask);
  } else if (action === "cancel") {
    heading = t(($) => $.researchTools.tasks.confirm.cancelTitle);
    description = t(($) => $.researchTools.tasks.confirm.cancelDescription, { title });
    confirmLabel = t(($) => $.researchTools.tasks.confirm.cancelTask);
  } else if (action === "discard") {
    heading = t(($) => $.researchTools.tasks.confirm.discardTitle);
    description = t(($) => $.researchTools.tasks.confirm.discardDescription, { title });
    confirmLabel = t(($) => $.researchTools.tasks.detail.discardChanges);
    keepLabel = t(($) => $.researchTools.tasks.confirm.keepChanges);
  }
  return (
    <ConfirmationDialog
      open={action !== null}
      destructive
      title={heading}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={keepLabel}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {dependents.length > 0 ? (
        <div className="mt-3 text-xs" data-testid="research-task-confirm-dependents">
          <p className="font-medium">
            {t(($) => $.researchTools.tasks.confirm.dependents, { count: dependents.length })}
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
            {dependents.map((dependent) => (
              <li key={dependent.id} className="break-words">
                {dependent.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {runs.length > 0 ? (
        <div className="mt-3 text-xs" data-testid="research-task-confirm-runs">
          <p className="font-medium">{t(($) => $.researchTools.tasks.confirm.runs, { count: runs.length })}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
            {runs.map((run) => (
              <li key={run.runId} className="break-words">
                {run.name} <span className="font-mono">{run.runId}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </ConfirmationDialog>
  );
}

function FollowNewestItem({
  open,
  tab,
  running,
  scroller,
  nearBottom,
}: Readonly<{
  open: boolean;
  tab: string;
  running: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  nearBottom: RefObject<boolean>;
}>) {
  useEffect(() => {
    if (!open || tab !== "activity" || !running) return;
    const container = scroller.current;
    if (!container || !nearBottom.current) return;
    container.scrollTop = container.scrollHeight;
  }, [open, tab, running, scroller, nearBottom]);
  return null;
}

function useTaskSession(task: ResearchTask, open: boolean): TaskAgentSession | null {
  const [session, setSession] = useState<TaskAgentSession | null>(null);
  const acp = task.runtimeId === "acp";
  useEffect(() => {
    setSession(null);
    if (!open || !acp || !task.nativeSessionId) return;
    let current = true;
    void Promise.resolve()
      .then(() => researchTaskSession(task.id))
      .then(
        (found) => {
          if (current) setSession(found ?? null);
        },
        () => {},
      );
    return () => {
      current = false;
    };
  }, [acp, open, task.id, task.nativeSessionId]);
  return session;
}

function TaskLogo({ task }: Readonly<{ task: ResearchTask }>) {
  return (
    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center" data-testid="research-task-logo">
      {task.runtimeId === "acp" ? (
        <AgentLogo agentId={task.agentId} size={20} />
      ) : (
        <ProviderLogo providerId={task.agentId} size={20} />
      )}
    </span>
  );
}

function ActionButton({
  icon: Icon,
  label,
  className,
  ...props
}: Readonly<{ icon: typeof Play; label: string } & Omit<ComponentProps<typeof Button>, "children">>) {
  return (
    <Button size="xs" variant="ghost" className={cn(ACTION_CLASS, className)} {...props}>
      <Icon aria-hidden />
      {label}
    </Button>
  );
}

interface HeaderActionsProps {
  task: ResearchTask;
  busy: boolean;
  blocked: boolean;
  session: TaskAgentSession | null;
  onEdit: () => void;
  onStart: () => Promise<void>;
  onRetry: (mode?: RetryMode) => Promise<void>;
  onAskStop: (action: StopAction) => void;
  onOpenSession: () => void;
  onDelete: () => void;
}

function HeaderActions({
  task,
  busy,
  blocked,
  session,
  onEdit,
  onStart,
  onRetry,
  onAskStop,
  onOpenSession,
  onDelete,
}: Readonly<HeaderActionsProps>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const running = task.status === "running";
  const settledBadly = task.status === "failed" || task.status === "cancelled";
  let startLabel = t(($) => $.researchTools.tasks.detail.start);
  if (task.startRequested) startLabel = t(($) => $.researchTools.tasks.detail.waiting);
  else if (blocked) startLabel = t(($) => $.researchTools.tasks.detail.startWhenReady);
  return (
    <div className="flex flex-wrap items-center justify-end gap-1" data-testid="research-task-actions">
      {task.status === "queued" ? (
        <>
          <ActionButton icon={Pencil} label={t(($) => $.common.actions.edit)} disabled={busy} onClick={onEdit} />
          <ActionButton
            icon={Play}
            label={startLabel}
            disabled={busy || task.startRequested}
            onClick={() => void onStart().catch(() => {})}
          />
          <ActionButton
            icon={X}
            label={t(($) => $.common.actions.cancel)}
            disabled={busy}
            onClick={() => onAskStop("cancel")}
          />
        </>
      ) : null}
      {running ? (
        <ActionButton
          danger
          icon={Square}
          label={
            task.cancelRequested
              ? t(($) => $.researchTools.tasks.detail.stopping)
              : t(($) => $.researchTools.tasks.detail.stopTask)
          }
          className="text-destructive"
          disabled={busy || task.cancelRequested}
          onClick={() => onAskStop("stop")}
        />
      ) : null}
      {settledBadly && task.isolation ? (
        <>
          <Tooltip label={t(($) => $.researchTools.tasks.detail.resumeHint)}>
            <ActionButton
              icon={RotateCcw}
              label={t(($) => $.researchTools.tasks.detail.resume)}
              disabled={busy}
              onClick={() => void onRetry("resume").catch(() => {})}
            />
          </Tooltip>
          <Tooltip label={t(($) => $.researchTools.tasks.detail.startOverHint)}>
            <ActionButton
              icon={RefreshCw}
              label={t(($) => $.researchTools.tasks.detail.startOver)}
              disabled={busy}
              onClick={() => void onRetry("fresh").catch(() => {})}
            />
          </Tooltip>
        </>
      ) : null}
      {settledBadly && !task.isolation ? (
        <ActionButton
          icon={RotateCcw}
          label={t(($) => $.common.actions.retry)}
          disabled={busy}
          onClick={() => void onRetry("fresh").catch(() => {})}
        />
      ) : null}
      {session ? (
        <ActionButton
          icon={MessageSquareText}
          label={t(($) => $.researchTools.tasks.detail.openSession)}
          data-testid="research-task-open-session"
          onClick={onOpenSession}
        />
      ) : null}
      {running ? null : (
        <ActionButton
          danger
          icon={Trash2}
          label={t(($) => $.common.actions.delete)}
          aria-label={t(($) => $.researchTools.tasks.detail.deleteAria, { title: task.title })}
          disabled={busy}
          onClick={onDelete}
        />
      )}
    </div>
  );
}

function OutputTab({
  task,
  previewingPath,
  preview,
  error,
  onPreview,
}: Readonly<{
  task: ResearchTask;
  previewingPath: string | null;
  preview: TaskArtifactPreview | null;
  error: string | null;
  onPreview: (artifact: TaskArtifact) => void;
}>) {
  const { t } = useTranslation(["common", "researchTools"]);
  const artifacts = task.result?.artifacts ?? [];
  const binary = (shown: TaskArtifactPreview) =>
    shown.content.base64 && shown.content.mediaType ? (
      <img
        className="mt-2 max-h-72 max-w-full rounded border object-contain"
        alt={shown.artifact.label}
        src={`data:${shown.content.mediaType};base64,${shown.content.base64}`}
      />
    ) : (
      <p className="mt-2 text-xs text-muted-foreground">
        {t(($) => $.researchTools.tasks.detail.binaryArtifact, { size: shown.content.size ?? 0 })}
      </p>
    );
  return (
    <>
      {task.result ? (
        <section aria-labelledby="research-task-result" className="min-w-0">
          <h4 id="research-task-result" className={SECTION_HEADING_CLASS}>
            {t(($) => $.researchTools.tasks.detail.result)}
          </h4>
          <InterimTextRow text={task.result.summary || t(($) => $.researchTools.tasks.detail.noSummary)} />
        </section>
      ) : (
        <EmptyState size="compact" className="py-6" description={t(($) => $.researchTools.tasks.detail.noResult)} />
      )}
      {artifacts.length > 0 ? (
        <section aria-labelledby="research-task-artifacts" className="min-w-0">
          <h5 id="research-task-artifacts" className={SECTION_HEADING_CLASS}>
            {t(($) => $.researchTools.tasks.detail.artifacts)}
          </h5>
          <div className="mt-1 flex min-w-0 flex-col">
            {artifacts.map((artifact) => (
              <button
                key={`${artifact.path}:${artifact.label}`}
                type="button"
                disabled={previewingPath === artifact.path}
                onClick={() => onPreview(artifact)}
                className={cn(WORK_BUTTON, "disabled:opacity-70")}
              >
                <WorkIcon icon={FileText} />
                <span className={WORK_LABEL}>
                  {previewingPath === artifact.path ? t(($) => $.researchTools.tasks.detail.loading) : artifact.label}
                </span>
                <span className={cn(WORK_TRAILING, "ml-auto max-w-[45%] font-mono")}>{artifact.path}</span>
              </button>
            ))}
          </div>
          {preview ? (
            <div className="ml-7 mt-1 min-w-0">
              <p className="truncate text-xs font-medium">{preview.artifact.label}</p>
              {preview.content.text !== null ? (
                <pre
                  data-select-all-scope
                  className="mt-1 max-h-80 select-text overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-all rounded-md bg-muted/45 px-2.5 py-1.5 font-mono text-xs leading-relaxed text-muted-foreground"
                >
                  {preview.content.text}
                </pre>
              ) : (
                binary(preview)
              )}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="ml-7 mt-1 select-text break-words text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

export function TaskDetailDialog({
  open,
  onOpenChange,
  task,
  tasks,
  events,
  eventsLoading,
  canLoadMoreEvents,
  busy,
  agentName,
  initialTab,
  onStart,
  onCancel,
  onRetry,
  onApprovePlan,
  onRefreshEvidence,
  onEdit,
  onApply,
  onAccept,
  onDelete,
  onLoadMoreEvents,
  error,
  onDismissError,
}: Readonly<TaskDetailDialogProps>) {
  const { t, i18n: instance } = useTranslation(["common", "researchTools"]);
  const language = instance.language;
  const taskRunKey = `${task.id}:${task.executionGeneration}`;
  const activeTaskRun = useRef(taskRunKey);
  activeTaskRun.current = taskRunKey;
  const running = task.status === "running";
  const context = useMemo(() => toolContext(task), [task]);
  const contextKey = `${context.runtime}:${context.root ?? ""}`;
  const timelineUsage = useMemo(() => latestTimelineUsage(events), [events]);
  const [chosenTab, setChosenTab] = useState<string | null>(initialTab ?? null);
  const tab = chosenTab ?? autoTabFor(task);
  const review = useTaskReview({ task, open, active: open && tab === "review", onApply });
  const session = useTaskSession(task, open);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [previewingPath, setPreviewingPath] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [artifactPreview, setArtifactPreview] = useState<TaskArtifactPreview | null>(null);
  const activityRef = useRef<HTMLDivElement | null>(null);
  const nearBottom = useRef(true);

  useEffect(() => {
    if (initialTab) setChosenTab(initialTab);
  }, [initialTab]);

  const activityShown = open && tab === "activity";

  const timelineCache = useRef<{ key: string; cache: TaskTimelineCache | null }>({ key: "", cache: null });
  const shownTimeline = useRef<TaskTimeline>(NO_TIMELINE);
  const timeline = useMemo(() => {
    if (!activityShown) return shownTimeline.current;
    const key = `${language}:${contextKey}:${canLoadMoreEvents}`;
    const reusable = timelineCache.current.key === key ? timelineCache.current.cache : null;
    const built = buildTaskTimelineIncremental(events, running, reusable, context, canLoadMoreEvents);
    timelineCache.current = { key, cache: built.cache };
    shownTimeline.current = built.timeline;
    return built.timeline;
  }, [activityShown, events, running, language, context, contextKey, canLoadMoreEvents]);
  const timelineCount = timeline.items.length;
  const lastItemSize = itemSize(timeline.items.at(-1));
  const [shownItems, setShownItems] = useState(SHOWN_ITEMS);

  const showOlderActivity = () => {
    if (timeline.items.length > shownItems) {
      setShownItems((current) => current + SHOWN_ITEMS);
      return;
    }
    setShownItems(timeline.items.length + SHOWN_ITEMS);
    void onLoadMoreEvents().catch(() => {});
  };

  const [backgroundEnabled, setBackgroundEnabled] = useState(true);
  const [savingKeepRunning, setSavingKeepRunning] = useState(false);
  const [earlier, setEarlier] = useState<EarlierGeneration[]>([]);
  const [earlierLoading, setEarlierLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let current = true;
    void Promise.resolve()
      .then(() => getConfig())
      .then((config) => {
        if (current) setBackgroundEnabled(config?.research_background_enabled !== false);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [open]);

  const [earlierRunKey, setEarlierRunKey] = useState(taskRunKey);
  if (earlierRunKey !== taskRunKey) {
    setEarlierRunKey(taskRunKey);
    setEarlier([]);
    setEarlierLoading(false);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the timeline carries translated milestone text, so it is rebuilt on a language switch
  const earlierTimelines = useMemo(
    () =>
      earlier
        .map((entry) => ({ ...entry, timeline: buildTaskTimeline(entry.events, false, context, entry.truncated) }))
        .filter((entry) => entry.timeline.items.length > 0 || entry.truncated),
    [earlier, language, context],
  );
  const oldestShown = earlier.length > 0 ? earlier[0] : null;
  const nextEarlier = oldestShown ? oldestShown.resumedFrom : (task.resumedFrom ?? null);
  const canShowEarlier = nextEarlier !== null && nextEarlier >= 1;
  const unfinished = task.status === "queued" || task.status === "running" || task.status === "plan_ready";
  const desktopAppsKeepConflict = task.brief.permissions.desktopApps && task.keepRunningAfterQuit !== true;

  const toggleKeepRunning = async (keep: boolean) => {
    setSavingKeepRunning(true);
    try {
      await setResearchTaskKeepRunning(task.id, keep);
    } catch (error_) {
      notifyError(
        "research-task-keep-running",
        error_,
        t(($) => $.researchTools.backgroundHelper.keepRunningFailed),
      );
    } finally {
      setSavingKeepRunning(false);
    }
  };

  const [confirming, setConfirming] = useState<StopAction | null>(null);
  const [confirmRuns, setConfirmRuns] = useState<RunRecord[]>([]);
  const dependentsToFail = useMemo(
    () => (confirming ? waitingDependents(task.id, tasks) : []),
    [confirming, task.id, tasks],
  );
  const contentRef = useRef<HTMLDivElement | null>(null);

  const confirmRequest = useRef(0);
  const askToStop = (action: StopAction) => {
    const request = ++confirmRequest.current;
    setConfirming(action);
    setConfirmRuns([]);
    if (task.executionGeneration === 0) return;
    void Promise.resolve()
      .then(() => progressResearchTask(task.id))
      .then((progress) => {
        if (confirmRequest.current === request) setConfirmRuns(progress?.runsInFlight ?? []);
      })
      .catch(() => {});
  };

  const confirmStop = () => {
    confirmRequest.current += 1;
    setConfirming(null);
    void onCancel().catch(() => {});
  };

  const keepGoing = () => {
    confirmRequest.current += 1;
    setConfirming(null);
  };

  const showEarlierActivity = async () => {
    if (nextEarlier === null) return;
    const generation = nextEarlier;
    const requestRunKey = taskRunKey;
    setEarlierLoading(true);
    try {
      const pages: TaskTranscriptEvent[][] = [];
      let before = NEWEST_EVENTS;
      let more = false;
      let resumedFrom: number | null = null;
      for (let page = 0; page < EARLIER_PAGES; page += 1) {
        const result = await loadResearchTaskEventsBefore(task.id, generation, before, EARLIER_PAGE_SIZE);
        if (page === 0) resumedFrom = result.resumedFrom ?? null;
        pages.unshift(result.events);
        const previous = result.previousSequence ?? null;
        more = previous !== null;
        if (previous === null) break;
        before = previous;
      }
      if (activeTaskRun.current !== requestRunKey) return;
      const loaded = pages.flat();
      setEarlier((current) => [{ generation, events: loaded, truncated: more, resumedFrom }, ...current]);
    } catch (error_) {
      if (activeTaskRun.current === requestRunKey) notifyError("research-task-earlier-activity", error_);
    } finally {
      if (activeTaskRun.current === requestRunKey) setEarlierLoading(false);
    }
  };

  const previewArtifact = async (artifact: TaskArtifact) => {
    const requestRunKey = taskRunKey;
    setPreviewingPath(artifact.path);
    setPreviewError(null);
    try {
      const preview = await previewResearchTaskArtifact(task.id, artifact.path);
      if (activeTaskRun.current !== requestRunKey) return;
      setArtifactPreview(preview);
    } catch (error_) {
      if (activeTaskRun.current !== requestRunKey) return;
      setPreviewError(describeError(error_));
    } finally {
      if (activeTaskRun.current === requestRunKey) setPreviewingPath(null);
    }
  };

  const dependencies = useMemo(
    () =>
      task.dependencyIds.map(
        (id) => tasks.find((candidate) => candidate.id === id) ?? { id, title: id, status: null },
      ),
    [task.dependencyIds, tasks],
  );
  const blocked = dependencies.some((dependency) => dependency.status !== "completed");
  const usage = {
    inputTokens: timelineUsage.inputTokens ?? task.result?.inputTokens ?? null,
    outputTokens: timelineUsage.outputTokens ?? task.result?.outputTokens ?? null,
  };

  const openArtifact = (artifact: TaskArtifact) => {
    setChosenTab("output");
    void previewArtifact(artifact);
  };
  const openArtifactRef = useRef(openArtifact);
  openArtifactRef.current = openArtifact;
  const openArtifactFromRow = useCallback((artifact: TaskArtifact) => openArtifactRef.current(artifact), []);

  const showEvidence =
    Boolean(task.evidence) || task.phase === "checking_evidence" || task.status === "awaiting_review";
  const evidence =
    showEvidence && onRefreshEvidence ? (
      <Suspense fallback={null}>
        <EvidenceChecklist
          report={task.evidence}
          checking={task.phase === "checking_evidence"}
          onRefresh={onRefreshEvidence}
        />
      </Suspense>
    ) : null;

  const rows: ActivityRowsShared = {
    scope: `research-task:${taskRunKey}`,
    liveLabel: task.phase ? phaseLabel(task.phase) : i18n.t(($) => $.ai.chat.timeline.working),
    taskError: task.error,
    previewingPath,
    onOpenArtifact: openArtifactFromRow,
  };
  const reviewFiles = review.changes.length > 0 && !(task.status === "plan_ready" && onApprovePlan);
  const agentLine = [agentName?.trim() || task.agentId, task.modelId || null].filter(Boolean).join(" · ");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        data-testid="research-task-detail"
        className="flex h-[min(92vh,980px)] w-[min(96vw,1180px)] max-w-none flex-col gap-0 overflow-hidden p-0"
        onEscapeKeyDown={(event) => {
          if (contentRef.current?.querySelector('[role="alertdialog"]')) event.preventDefault();
        }}
      >
        <article
          aria-labelledby="research-task-detail-title"
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <header className="max-h-[45vh] shrink-0 space-y-2 overflow-y-auto border-b px-5 py-3 pr-14">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 basis-64 items-start gap-2.5">
                <TaskLogo task={task} />
                <div className="min-w-0 flex-1">
                  <DialogTitle
                    id="research-task-detail-title"
                    className="break-words text-base font-semibold"
                  >
                    {task.title}
                  </DialogTitle>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <TaskStatusBadge status={task.status} />
                    <TaskOwnerBadge task={task} />
                    <Tooltip label={agentLine} className="min-w-0">
                      <span className="block min-w-0 truncate" data-testid="task-agent-chip">
                        {agentLine}
                      </span>
                    </Tooltip>
                    <span className="tabular-nums">{relativeTime(task.updatedAt)}</span>
                  </div>
                  <TaskStatusNotes task={task} running={running} />
                  <KeepRunningToggle
                    task={task}
                    busy={busy}
                    saving={savingKeepRunning}
                    unfinished={unfinished}
                    backgroundEnabled={backgroundEnabled}
                    desktopAppsKeepConflict={desktopAppsKeepConflict}
                    onToggle={(keep) => void toggleKeepRunning(keep)}
                  />
                </div>
              </div>
              <HeaderActions
                task={task}
                busy={busy}
                blocked={blocked}
                session={session}
                onEdit={onEdit}
                onStart={onStart}
                onRetry={onRetry}
                onAskStop={askToStop}
                onOpenSession={() => setTranscriptOpen(true)}
                onDelete={onDelete}
              />
            </div>
            <DialogDescription className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-sm text-muted-foreground">
              {task.prompt}
            </DialogDescription>
            <HeaderAlerts task={task} tasks={tasks} error={error} onDismissError={onDismissError} />
          </header>

          <Tabs
            value={tab}
            onValueChange={setChosenTab}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <TabsList scrollable className="mx-5 mt-3 shrink-0 self-start">
              <TabsTrigger value="activity">
                {t(($) => $.researchTools.tasks.detail.tabActivity)}
              </TabsTrigger>
              <TabsTrigger value="progress">
                {t(($) => $.researchTools.tasks.detail.tabProgress)}
              </TabsTrigger>
              <TabsTrigger value="review">
                {t(($) => $.researchTools.tasks.detail.tabReview)}
              </TabsTrigger>
              <TabsTrigger value="output">
                {t(($) => $.researchTools.tasks.detail.tabOutput)}
              </TabsTrigger>
            </TabsList>

            <FollowNewestItem
              key={`${timelineCount}:${lastItemSize}`}
              open={open}
              tab={tab}
              running={running}
              scroller={activityRef}
              nearBottom={nearBottom}
            />
            <TabsContent
              value="activity"
              ref={activityRef}
              onScroll={(event) => {
                const element = event.currentTarget;
                nearBottom.current =
                  element.scrollHeight - element.scrollTop - element.clientHeight < 100;
              }}
              className="min-h-0 flex-1 overflow-y-auto px-5 py-3"
            >
              <DependencyList dependencies={dependencies} />

              <section aria-labelledby="research-task-activity" className="min-w-0">
                <h4 id="research-task-activity" className="sr-only">
                  {t(($) => $.researchTools.tasks.detail.tabActivity)}
                </h4>
                <EarlierActivity
                  canShow={canShowEarlier}
                  loading={earlierLoading}
                  timelines={earlierTimelines}
                  onShow={() => void showEarlierActivity()}
                  rows={rows}
                />
                <ActivityTimeline
                  timeline={timeline}
                  shown={shownItems}
                  executionGeneration={task.executionGeneration}
                  running={running}
                  loading={eventsLoading}
                  canLoadMore={canLoadMoreEvents}
                  onShowOlder={showOlderActivity}
                  rows={rows}
                />
              </section>
            </TabsContent>

            <TabsContent value="progress" className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
              <Suspense
                fallback={
                  <LoadingState size="compact" label={t(($) => $.researchTools.tasks.progress.loading)} />
                }
              >
                <TaskProgressTab task={task} />
              </Suspense>
            </TabsContent>

            <TabsContent
              value="review"
              className={cn(
                "flex min-h-0 flex-1 flex-col overflow-hidden",
                reviewFiles && "mx-5 mb-3 mt-2 rounded-md border",
              )}
            >
              <TaskReviewTab
                task={task}
                review={review}
                busy={busy}
                onAccept={onAccept}
                onApprovePlan={onApprovePlan}
                onCancelPlan={() => askToStop("cancel")}
                onDiscard={() => askToStop("discard")}
                onReviewPdf={() => {
                  onOpenChange(false);
                  void openPdfReview({ kind: "task", task });
                }}
                evidence={evidence}
              />
            </TabsContent>

            <TabsContent value="output" className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-3">
              <OutputTab
                task={task}
                previewingPath={previewingPath}
                preview={artifactPreview}
                error={previewError}
                onPreview={(artifact) => void previewArtifact(artifact)}
              />
            </TabsContent>
          </Tabs>

          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-5 py-2">
            <TokenUsage usage={usage} />
          </footer>
        </article>
        <StopConfirmation
          action={confirming}
          title={task.title}
          dependents={dependentsToFail}
          runs={confirmRuns}
          onConfirm={confirmStop}
          onCancel={keepGoing}
        />
        {transcriptOpen && session ? (
          <LazySessionTranscriptDialog
            acp={{ projectId: session.projectId, sessionId: session.sessionId }}
            onClose={() => setTranscriptOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
