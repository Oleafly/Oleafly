import { CheckCircle2, FileText, Minus, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PdfLoadState } from "@/components/pdf/PdfViewer";
import { Spinner } from "@/components/ui/spinner";
import { i18n } from "@/i18n";
import type { LanguageServiceReadiness, ProjectAnalysisStatus } from "@/lib/analysis/project-snapshot";
import type { AnalysisReasonKey } from "@/lib/analysis/reason";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { cn } from "@/lib/utils";
import type { CompilePhase, CompileStatus } from "@/store/compile";
import { useWorkspace } from "./preview-host";

export type StartupStageStatus =
  | "pending"
  | "running"
  | "complete"
  | "skipped"
  | "error";

export interface DocumentStartupStage {
  id: "language-service" | "analysis" | "compile" | "render";
  label: string;
  detail: string;
  status: StartupStageStatus;
}

export interface DocumentStartupState {
  projectActive: boolean;
  projectLoading: boolean;
  engineLoaded: boolean;
  languageReadiness: LanguageServiceReadiness;
  languageReason: string;
  analysisStatus: ProjectAnalysisStatus;
  analysisReason: string;
  analysisReasonKey: AnalysisReasonKey | null;
  compileStatus: CompileStatus;
  compilePhase: CompilePhase;
  compileCurrent: boolean;
  compileFailureReason: string | null;
  hasPdfCandidate: boolean;
  viewerIdentity: string | null;
  pdfCurrent: boolean;
  pdfLoadState: PdfLoadState;
  retainedLoadFailure: string | null;
}

const ANALYSIS_IN_PROGRESS_REASON_KEYS: ReadonlySet<AnalysisReasonKey> =
  new Set(["indexRebuilding"]);

const stageOf =
  (id: DocumentStartupStage["id"], label: () => string) =>
  (detail: string, status: StartupStageStatus): DocumentStartupStage => ({ id, label: label(), detail, status });
const serviceStage = stageOf("language-service", () => i18n.t(($) => $.preview.startup.language.serviceLabel));
const analysisStage = stageOf("analysis", () => i18n.t(($) => $.preview.startup.language.analysisLabel));
const compileStage = stageOf("compile", () => i18n.t(($) => $.preview.startup.compile.label));
const renderStage = stageOf("render", () => i18n.t(($) => $.preview.startup.render.label));

function languageServiceStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  if (!state.projectActive) {
    return serviceStage(i18n.t(($) => $.preview.startup.noProject), "skipped");
  }
  if (state.projectLoading) {
    return serviceStage(i18n.t(($) => $.preview.startup.language.openingFiles), "running");
  }

  switch (state.languageReadiness) {
    case "starting":
      return serviceStage(state.languageReason || i18n.t(($) => $.preview.startup.language.starting), "running");
    case "restarting":
      return serviceStage(state.languageReason || i18n.t(($) => $.preview.startup.language.restarting), "running");
    case "installing":
      return serviceStage(state.languageReason || i18n.t(($) => $.preview.startup.language.installing), "running");
    case "syncing":
      return serviceStage(i18n.t(($) => $.preview.startup.language.connected), "complete");
    case "ready":
      return serviceStage(i18n.t(($) => $.preview.startup.language.ready), "complete");
    case "local_only":
      return serviceStage(i18n.t(($) => $.preview.startup.language.localOnly), "skipped");
    case "unsupported":
    case "stopped":
      return serviceStage(state.languageReason || i18n.t(($) => $.preview.startup.language.notApplicable), "skipped");
    case "setup_required":
    case "unavailable":
      return serviceStage(state.languageReason || i18n.t(($) => $.preview.startup.language.unavailable), "skipped");
    case "not_run":
      return serviceStage(state.engineLoaded ? state.languageReason || i18n.t(($) => $.preview.startup.language.waitingToStart) : i18n.t(($) => $.preview.startup.waitingForEngine), state.engineLoaded ? "pending" : "running");
  }
}

function languageAnalysisStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  if (!state.projectActive) {
    return analysisStage(i18n.t(($) => $.preview.startup.noProject), "skipped");
  }
  if (state.projectLoading) {
    return analysisStage(i18n.t(($) => $.preview.startup.language.waitingForFiles), "pending");
  }
  if (
    state.languageReadiness === "syncing" ||
    state.analysisStatus === "running" ||
    (state.analysisStatus === "partial" &&
      state.analysisReasonKey !== null &&
      ANALYSIS_IN_PROGRESS_REASON_KEYS.has(state.analysisReasonKey))
  ) {
    return analysisStage(state.analysisReason || (state.languageReadiness === "syncing" ? i18n.t(($) => $.preview.startup.language.syncing) : i18n.t(($) => $.preview.startup.language.analyzing)), "running");
  }

  switch (state.analysisStatus) {
    case "success":
      return analysisStage(i18n.t(($) => $.preview.startup.language.analyzed), "complete");
    case "partial":
      return analysisStage(state.analysisReason || i18n.t(($) => $.preview.startup.language.partial), "complete");
    case "error":
      return analysisStage(state.analysisReason || i18n.t(($) => $.preview.startup.language.needsAttention), "error");
    case "unsupported":
    case "unavailable":
      return analysisStage(state.analysisReason || i18n.t(($) => $.preview.startup.language.notAvailable), "skipped");
    case "not_run":
      if (
        state.languageReadiness === "setup_required" ||
        state.languageReadiness === "unavailable" ||
        state.languageReadiness === "unsupported" ||
        state.languageReadiness === "stopped"
      ) {
        return analysisStage(state.analysisReason || i18n.t(($) => $.preview.startup.language.notAvailable), "skipped");
      }
      return analysisStage(state.analysisReason || i18n.t(($) => $.preview.startup.language.queued), "pending");
  }
}

function compileStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  if (!state.projectActive) {
    return compileStage(i18n.t(($) => $.preview.startup.noProject), "skipped");
  }
  if (state.compileStatus === "compiling") {
    const nonSavingDetail =
      state.compilePhase === "downloading"
        ? i18n.t(($) => $.preview.startup.compile.downloading)
        : i18n.t(($) => $.preview.startup.compile.producing);
    const detail =
      state.compilePhase === "saving"
        ? i18n.t(($) => $.preview.startup.compile.saving)
        : nonSavingDetail;
    return compileStage(detail, "running");
  }
  if (
    state.compileStatus === "error" ||
    state.compileStatus === "unavailable"
  ) {
    return compileStage(state.compileFailureReason || (state.compileStatus === "unavailable" ? i18n.t(($) => $.preview.startup.compile.unavailable) : i18n.t(($) => $.preview.startup.compile.failed)), "error");
  }
  if (state.compileCurrent) {
    return compileStage(i18n.t(($) => $.preview.startup.compile.accepted), "complete");
  }
  return compileStage(state.engineLoaded ? i18n.t(($) => $.preview.startup.compile.waiting) : i18n.t(($) => $.preview.startup.waitingForEngine), "pending");
}

function renderStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  const loadMatchesViewer =
    state.viewerIdentity !== null &&
    state.pdfLoadState.documentIdentity === state.viewerIdentity;
  if (loadMatchesViewer && state.pdfLoadState.status === "loading") {
    return renderStage(state.pdfLoadState.progress === undefined ? i18n.t(($) => $.preview.startup.render.preparing) : i18n.t(($) => $.preview.startup.render.reading, { percent: Math.round(state.pdfLoadState.progress * 100), }), "running");
  }
  if (
    state.retainedLoadFailure ||
    (loadMatchesViewer &&
      (state.pdfLoadState.status === "empty" ||
        state.pdfLoadState.status === "invalid" ||
        state.pdfLoadState.status === "unavailable" ||
        state.pdfLoadState.status === "error" ||
        state.pdfLoadState.status === "password_required"))
  ) {
    return renderStage(state.retainedLoadFailure || state.pdfLoadState.message || (state.pdfLoadState.status === "password_required" ? i18n.t(($) => $.preview.startup.render.passwordRequired) : i18n.t(($) => $.preview.startup.render.needsAttention)), "error");
  }
  if (
    state.pdfCurrent &&
    loadMatchesViewer &&
    state.pdfLoadState.status === "ready"
  ) {
    return renderStage(i18n.t(($) => $.preview.startup.render.ready), "complete");
  }
  if (
    state.compileStatus === "success" &&
    state.hasPdfCandidate &&
    state.compileCurrent
  ) {
    return renderStage(i18n.t(($) => $.preview.startup.render.waitingForRenderer), "running");
  }
  return renderStage(i18n.t(($) => $.preview.startup.render.waitingForCompile), "pending");
}

function mergedLanguageStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  const service = languageServiceStartupStage(state);
  const analysis = languageAnalysisStartupStage(state);
  const merge = (status: StartupStageStatus, detail: string) => analysisStage(detail, status);

  const analysisSettled =
    analysis.status === "complete" || analysis.status === "skipped";
  for (const status of ["error", "running", "pending"] as const) {
    if (analysis.status === status) return merge(status, analysis.detail);
    if (service.status === status) {
      return merge(
        status,
        analysisSettled ? i18n.t(($) => $.preview.startup.language.waitingForService) : service.detail,
      );
    }
  }
  if (analysis.status === "skipped") return merge("skipped", analysis.detail);
  return merge("complete", analysis.detail);
}

export function documentStartupStages(
  state: DocumentStartupState,
): DocumentStartupStage[] {
  return [
    mergedLanguageStartupStage(state),
    compileStartupStage(state),
    renderStartupStage(state),
  ];
}

export type PreviewStartupInputs = Omit<
  DocumentStartupState,
  | "languageReadiness"
  | "languageReason"
  | "analysisStatus"
  | "analysisReason"
  | "analysisReasonKey"
  | "compileCurrent"
  | "projectLoading"
  | "engineLoaded"
  | "compileStatus"
  | "compilePhase"
  | "compileFailureReason"
>;

export function PreviewStartupProgress({ inputs }: Readonly<{ inputs: PreviewStartupInputs }>) {
  const workspace = useWorkspace((current) => current);
  const stages = documentStartupStages({
    ...inputs,
    projectLoading: workspace?.projectLoading ?? false,
    engineLoaded: workspace?.engineLoaded ?? false,
    compileStatus: workspace?.status ?? "idle",
    compilePhase: workspace?.phase ?? "idle",
    compileFailureReason: workspace?.failureReason ?? null,
    languageReadiness: workspace?.analysis.readiness ?? "not_run",
    languageReason: workspace?.analysis.languageReason ?? "",
    analysisStatus: workspace?.analysis.status ?? "not_run",
    analysisReason: workspace?.analysis.reason ?? "",
    analysisReasonKey: workspace?.analysis.reasonKey ?? null,
    compileCurrent: workspace?.checkpointCurrent ?? false,
  });
  return <DocumentStartupProgress stages={stages} />;
}

export function StaleTooltipLabel({
  checkpoint,
  pdfIsStale,
  retainedLoadFailure,
  syncTexAvailable,
}: Readonly<{
  checkpoint: CompileSuccessCheckpoint | null;
  pdfIsStale: boolean;
  retainedLoadFailure: string | null;
  syncTexAvailable: boolean;
}>) {
  const { t } = useTranslation(["preview"]);
  const activeRevision = useWorkspace((workspace) => workspace?.analysis.revision ?? 0);
  const revisionExplanation = checkpoint
    ? t(($) => $.preview.stale.revisionExplanation, {
        displayed: checkpoint.projectRevision,
        active: activeRevision,
      })
    : t(($) => $.preview.stale.noIdentity);
  return t(($) => $.preview.stale.tooltip, {
    explanation:
      retainedLoadFailure ??
      (pdfIsStale ? revisionExplanation : t(($) => $.preview.stale.explanation)),
    syncTex: syncTexAvailable
      ? t(($) => $.preview.stale.syncTexAvailable)
      : t(($) => $.preview.stale.syncTexUnavailable),
  });
}

function startupStatusLabel(status: StartupStageStatus): string {
  switch (status) {
    case "complete":
      return i18n.t(($) => $.preview.startup.status.done);
    case "running":
      return i18n.t(($) => $.preview.startup.status.running);
    case "pending":
      return i18n.t(($) => $.preview.startup.status.queued);
    case "skipped":
      return i18n.t(($) => $.preview.startup.status.skipped);
    case "error":
      return i18n.t(($) => $.preview.startup.status.failed);
  }
}

const STARTUP_STATUS_TEXT: Record<StartupStageStatus, string> = {
  complete: "text-emerald-500",
  running: "text-blue-500 dark:text-blue-400",
  pending: "text-muted-foreground/70",
  skipped: "text-muted-foreground/70",
  error: "text-destructive",
};

const STARTUP_STATUS_FILL: Record<StartupStageStatus, string> = {
  complete: "bg-emerald-500",
  running: "bg-blue-500",
  pending: "bg-muted-foreground/25",
  skipped: "bg-muted-foreground/30",
  error: "bg-destructive",
};

function StartupStageIcon({ status }: Readonly<{ status: StartupStageStatus }>) {
  if (status === "complete") return <CheckCircle2 className="size-4 text-emerald-500" />;
  if (status === "running") return <Spinner size="md" className="text-blue-500 dark:text-blue-400" />;
  if (status === "error") return <XCircle className="size-4 text-destructive" />;
  if (status === "skipped") return <Minus className="size-4 text-muted-foreground/60" />;
  return <span className="block size-1.5 rounded-full bg-muted-foreground/40" />;
}

function StartupStageRow({ stage }: Readonly<{ stage: DocumentStartupStage }>) {
  return (
    <li className="flex min-w-0 items-center gap-3 py-2.5" aria-current={stage.status === "running" ? "step" : undefined}>
      <span className="flex size-5 shrink-0 items-center justify-center">
        <StartupStageIcon status={stage.status} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-xs font-medium",
            (stage.status === "pending" || stage.status === "skipped") && "text-muted-foreground",
            stage.status === "error" && "text-destructive",
          )}
        >
          {stage.label}
        </span>
        <span className="mt-0.5 block truncate text-[0.625rem] text-muted-foreground">{stage.detail}</span>
      </span>
      <span className={cn("shrink-0 font-mono text-[0.625rem] uppercase tracking-wide", STARTUP_STATUS_TEXT[stage.status])}>
        {startupStatusLabel(stage.status)}
      </span>
    </li>
  );
}

function countStagesWithStatus(stages: readonly DocumentStartupStage[], status: DocumentStartupStage["status"]): number {
  return stages.filter((stage) => stage.status === status).length;
}

function countSettledStages(stages: readonly DocumentStartupStage[]): number {
  return stages.filter((stage) => stage.status === "complete" || stage.status === "skipped").length;
}

export function DocumentStartupProgress({ stages }: Readonly<{ stages: DocumentStartupStage[] }>) {
  const { t } = useTranslation(["common", "preview"]);
  const activeStage = [...stages].reverse().find((stage) => stage.status === "running");
  const failedStage = stages.find((stage) => stage.status === "error");
  const completedCount = countSettledStages(stages);
  const runningCount = countStagesWithStatus(stages, "running");
  const queuedCount = countStagesWithStatus(stages, "pending");
  const failedCount = countStagesWithStatus(stages, "error");
  const meta = [
    runningCount > 0 ? t(($) => $.preview.startup.metaRunning, { stages: runningCount }) : null,
    queuedCount > 0 ? t(($) => $.preview.startup.metaQueued, { stages: queuedCount }) : null,
    failedCount > 0 ? t(($) => $.preview.startup.metaFailed, { stages: failedCount }) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const inactiveHeading = (): string => {
    if (failedStage) return t(($) => $.preview.startup.headingAttention);
    if (completedCount === stages.length) return t(($) => $.preview.startup.headingReady);
    return t(($) => $.preview.startup.headingPreparing);
  };

  return (
    <output
      className="block w-full max-w-lg text-left text-foreground"
      aria-live="polite"
      aria-label={t(($) => $.preview.startup.progressLabel, { completed: completedCount, total: stages.length })}
    >
      <div className="flex items-center gap-2.5">
        <FileText className="size-4 shrink-0 text-muted-foreground" />
        <h2 className={cn("min-w-0 truncate text-sm font-semibold", activeStage && "ai-shimmer")}>
          {activeStage ? activeStage.label : inactiveHeading()}
        </h2>
        {activeStage && (
          <span
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-blue-500 motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        <span className="ml-auto shrink-0 font-mono text-[0.625rem] tabular-nums text-muted-foreground">
          {t(($) => $.preview.startup.doneCount, { completed: completedCount, total: stages.length })}
        </span>
      </div>
      <div className="mt-2.5 flex gap-1" aria-hidden="true">
        {stages.map((stage) => (
          <span
            key={stage.id}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors duration-500",
              STARTUP_STATUS_FILL[stage.status],
              stage.status === "running" && "animate-pulse motion-reduce:animate-none",
            )}
          />
        ))}
      </div>
      {meta && <p className="mt-1.5 font-mono text-[0.625rem] text-muted-foreground">{meta}</p>}
      <ol className="mt-3 divide-y divide-border/50">
        {stages.map((stage) => (
          <StartupStageRow key={stage.id} stage={stage} />
        ))}
      </ol>
    </output>
  );
}
