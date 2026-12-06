import { previewWindowState } from "@/lib/preview-state";
import { SavePreviewDialog } from "./SavePreviewDialog";
import { currentOutputId, usePdfSync } from "./use-pdf-sync";
import { CompileLogControls } from "./CompileLogControls";
import { PdfShowToolbarButton, PdfToolbarControls } from "./PdfToolbarControls";
import { openHtmlInBrowser } from "./open-compiled-html";
import { copyOutputPath, savePdfToProject, saveWebPage, webPageName } from "./web-page-output";
import { present } from "@/features/presentation/launch";
import { PdfOutlinePanel } from "./PdfOutlinePanel";
import { PdfSearchBar } from "./PdfSearchBar";
import { PdfViewerOverlay } from "./PdfViewerOverlay";
import type { PdfAnnotationsView } from "./use-pdf-annotations";
import type { PdfReviewView } from "./use-pdf-review";
import { PdfStateMessage } from "./PdfStateMessage";
import {
  INITIAL_PDF_LOAD_STATE,
  INITIAL_PDF_OUTLINE_STATE,
  INITIAL_PDF_SEARCH_STATE,
  useHtmlDarkMode,
  usePdfReader,
} from "./use-pdf-reader";
import { Suspense, useEffect, useRef, useState, useMemo } from "react";
import { lazy } from "@/lib/preloadable";
import { Trans, useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  FileText,
  Minus,
  Play,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCommentsRail } from "@/components/collab/comments-rail";
import { Tooltip } from "@/components/ui/tooltip";
import { PdfViewer, type PdfLoadState } from "@/components/pdf/PdfViewer";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { LogPane } from "@/components/editor/LogPane";
import {
  isCompileCheckpointApplicable,
  isCompileCheckpointCurrent,
  useCompileStore,
  type CompilePhase,
  type CompileStatus,
} from "@/store/compile";
import { CompileOfferButton } from "./CompileOfferButton";
import { notebookOutput, shownHtmlOutput } from "@/lib/notebook-engines";
import { useFilesStore } from "@/store/files";
import { effectiveMainDocMissing, insideQuartoProject, useCompileTarget } from "@/lib/tex-root";
import { exportCurrentDocument } from "@/features/export";
import { opensWithoutRunningCode } from "@/lib/open-compile";
import { usePdfViewStore } from "@/store/pdf-view";
import { useSettingsStore } from "@/store/settings";
import { SidebarCollapseToggle } from "@/components/layout/WorkspaceControls";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { projectFilesystemEpoch, useIndexStore } from "@/store/project-index";
import { useTourStore } from "@/store/tours";
import { useZenStore } from "@/store/zen";
import {
  canUseSyncTexForCheckpoint,
  inverseFromClick,
} from "@/features/synctex";
import { askAiAboutCompileErrors } from "@/features/ask-ai-compile-errors";
import {
  revealInDir,
  saveFileBase64,
  uint8ToBase64,
  writeBytesFile,
} from "@/lib/tauri";
import { pickSavePath } from "@/lib/native-file-dialog";
import { downloadBytes } from "@/lib/download-blob";
import {
  openPreviewWindow,
} from "@/lib/preview-window";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import type {
  LanguageServiceReadiness,
  ProjectAnalysisStatus,
} from "@/lib/analysis/project-snapshot";
import {
  analysisReasonText,
  type AnalysisReason,
  type AnalysisReasonKey,
} from "@/lib/analysis/reason";
import { i18n } from "@/i18n";
import { logError, logWarning } from "@/lib/log";
import { notifyError, toast } from "@/lib/toast";
import { decodeAppError, describeError } from "@/lib/app-error";
import { cn } from "@/lib/utils";
import { keyText } from "@/lib/keyboard";
import { useShortcutKey } from "@/store/shortcuts";
import { basename, exportFileStem, UNSAFE_FILE_NAME_CHARACTERS } from "@/lib/path-utils";
import { sessionZoomByProject } from "./preview-zoom";
import { Spinner } from "@/components/ui/spinner";

interface PreviewDocument {
  bytes: Uint8Array;
  checkpoint: CompileSuccessCheckpoint | null;
  identity: string;
}

const HtmlOutputPanel = lazy(() =>
  import("./HtmlOutputPanel").then((module) => ({ default: module.HtmlOutputPanel })),
);
const PdfAnnotationsHost = lazy(
  () => import("./use-pdf-annotations").then((module) => ({ default: module.PdfAnnotationsHost })),
  { warm: () => useSettingsStore.getState().pdfReview },
);
const PdfReviewHost = lazy(
  () => import("./use-pdf-review").then((module) => ({ default: module.PdfReviewHost })),
  { warm: () => useSettingsStore.getState().pdfReview },
);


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

export function trimEdgeCharacter(value: string, character: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === character) start += 1;
  while (end > start && value[end - 1] === character) end -= 1;
  return value.slice(start, end);
}

function languageServiceStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  if (!state.projectActive) {
    return {
      id: "language-service",
      label: i18n.t(($) => $.preview.startup.language.serviceLabel),
      detail: i18n.t(($) => $.preview.startup.noProject),
      status: "skipped",
    };
  }
  if (state.projectLoading) {
    return {
      id: "language-service",
      label: i18n.t(($) => $.preview.startup.language.serviceLabel),
      detail: i18n.t(($) => $.preview.startup.language.openingFiles),
      status: "running",
    };
  }

  switch (state.languageReadiness) {
    case "starting":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: state.languageReason || i18n.t(($) => $.preview.startup.language.starting),
        status: "running",
      };
    case "restarting":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: state.languageReason || i18n.t(($) => $.preview.startup.language.restarting),
        status: "running",
      };
    case "installing":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: state.languageReason || i18n.t(($) => $.preview.startup.language.installing),
        status: "running",
      };
    case "syncing":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: i18n.t(($) => $.preview.startup.language.connected),
        status: "complete",
      };
    case "ready":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: i18n.t(($) => $.preview.startup.language.ready),
        status: "complete",
      };
    case "local_only":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: i18n.t(($) => $.preview.startup.language.localOnly),
        status: "skipped",
      };
    case "unsupported":
    case "stopped":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: state.languageReason || i18n.t(($) => $.preview.startup.language.notApplicable),
        status: "skipped",
      };
    case "setup_required":
    case "unavailable":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail:
          state.languageReason ||
          i18n.t(($) => $.preview.startup.language.unavailable),
        status: "skipped",
      };
    case "not_run":
      return {
        id: "language-service",
        label: i18n.t(($) => $.preview.startup.language.serviceLabel),
        detail: state.engineLoaded
          ? state.languageReason || i18n.t(($) => $.preview.startup.language.waitingToStart)
          : i18n.t(($) => $.preview.startup.waitingForEngine),
        status: state.engineLoaded ? "pending" : "running",
      };
  }
}

function languageAnalysisStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  if (!state.projectActive) {
    return {
      id: "analysis",
      label: i18n.t(($) => $.preview.startup.language.analysisLabel),
      detail: i18n.t(($) => $.preview.startup.noProject),
      status: "skipped",
    };
  }
  if (state.projectLoading) {
    return {
      id: "analysis",
      label: i18n.t(($) => $.preview.startup.language.analysisLabel),
      detail: i18n.t(($) => $.preview.startup.language.waitingForFiles),
      status: "pending",
    };
  }
  if (
    state.languageReadiness === "syncing" ||
    state.analysisStatus === "running" ||
    (state.analysisStatus === "partial" &&
      state.analysisReasonKey !== null &&
      ANALYSIS_IN_PROGRESS_REASON_KEYS.has(state.analysisReasonKey))
  ) {
    return {
      id: "analysis",
      label: i18n.t(($) => $.preview.startup.language.analysisLabel),
      detail:
        state.analysisReason ||
        (state.languageReadiness === "syncing"
          ? i18n.t(($) => $.preview.startup.language.syncing)
          : i18n.t(($) => $.preview.startup.language.analyzing)),
      status: "running",
    };
  }

  switch (state.analysisStatus) {
    case "success":
      return {
        id: "analysis",
        label: i18n.t(($) => $.preview.startup.language.analysisLabel),
        detail: i18n.t(($) => $.preview.startup.language.analyzed),
        status: "complete",
      };
    case "partial":
      return {
        id: "analysis",
        label: i18n.t(($) => $.preview.startup.language.analysisLabel),
        detail: state.analysisReason || i18n.t(($) => $.preview.startup.language.partial),
        status: "complete",
      };
    case "error":
      return {
        id: "analysis",
        label: i18n.t(($) => $.preview.startup.language.analysisLabel),
        detail: state.analysisReason || i18n.t(($) => $.preview.startup.language.needsAttention),
        status: "error",
      };
    case "unsupported":
    case "unavailable":
      return {
        id: "analysis",
        label: i18n.t(($) => $.preview.startup.language.analysisLabel),
        detail: state.analysisReason || i18n.t(($) => $.preview.startup.language.notAvailable),
        status: "skipped",
      };
    case "not_run":
      if (
        state.languageReadiness === "setup_required" ||
        state.languageReadiness === "unavailable" ||
        state.languageReadiness === "unsupported" ||
        state.languageReadiness === "stopped"
      ) {
        return {
          id: "analysis",
          label: i18n.t(($) => $.preview.startup.language.analysisLabel),
          detail: state.analysisReason || i18n.t(($) => $.preview.startup.language.notAvailable),
          status: "skipped",
        };
      }
      return {
        id: "analysis",
        label: i18n.t(($) => $.preview.startup.language.analysisLabel),
        detail: state.analysisReason || i18n.t(($) => $.preview.startup.language.queued),
        status: "pending",
      };
  }
}

function compileStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  if (!state.projectActive) {
    return {
      id: "compile",
      label: i18n.t(($) => $.preview.startup.compile.label),
      detail: i18n.t(($) => $.preview.startup.noProject),
      status: "skipped",
    };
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
    return {
      id: "compile",
      label: i18n.t(($) => $.preview.startup.compile.label),
      detail,
      status: "running",
    };
  }
  if (
    state.compileStatus === "error" ||
    state.compileStatus === "unavailable"
  ) {
    return {
      id: "compile",
      label: i18n.t(($) => $.preview.startup.compile.label),
      detail:
        state.compileFailureReason ||
        (state.compileStatus === "unavailable"
          ? i18n.t(($) => $.preview.startup.compile.unavailable)
          : i18n.t(($) => $.preview.startup.compile.failed)),
      status: "error",
    };
  }
  if (state.compileCurrent) {
    return {
      id: "compile",
      label: i18n.t(($) => $.preview.startup.compile.label),
      detail: i18n.t(($) => $.preview.startup.compile.accepted),
      status: "complete",
    };
  }
  return {
    id: "compile",
    label: i18n.t(($) => $.preview.startup.compile.label),
    detail: state.engineLoaded
      ? i18n.t(($) => $.preview.startup.compile.waiting)
      : i18n.t(($) => $.preview.startup.waitingForEngine),
    status: "pending",
  };
}

function renderStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  const loadMatchesViewer =
    state.viewerIdentity !== null &&
    state.pdfLoadState.documentIdentity === state.viewerIdentity;
  if (loadMatchesViewer && state.pdfLoadState.status === "loading") {
    return {
      id: "render",
      label: i18n.t(($) => $.preview.startup.render.label),
      detail:
        state.pdfLoadState.progress === undefined
          ? i18n.t(($) => $.preview.startup.render.preparing)
          : i18n.t(($) => $.preview.startup.render.reading, {
              percent: Math.round(state.pdfLoadState.progress * 100),
            }),
      status: "running",
    };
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
    return {
      id: "render",
      label: i18n.t(($) => $.preview.startup.render.label),
      detail:
        state.retainedLoadFailure ||
        state.pdfLoadState.message ||
        (state.pdfLoadState.status === "password_required"
          ? i18n.t(($) => $.preview.startup.render.passwordRequired)
          : i18n.t(($) => $.preview.startup.render.needsAttention)),
      status: "error",
    };
  }
  if (
    state.pdfCurrent &&
    loadMatchesViewer &&
    state.pdfLoadState.status === "ready"
  ) {
    return {
      id: "render",
      label: i18n.t(($) => $.preview.startup.render.label),
      detail: i18n.t(($) => $.preview.startup.render.ready),
      status: "complete",
    };
  }
  if (
    state.compileStatus === "success" &&
    state.hasPdfCandidate &&
    state.compileCurrent
  ) {
    return {
      id: "render",
      label: i18n.t(($) => $.preview.startup.render.label),
      detail: i18n.t(($) => $.preview.startup.render.waitingForRenderer),
      status: "running",
    };
  }
  return {
    id: "render",
    label: i18n.t(($) => $.preview.startup.render.label),
    detail: i18n.t(($) => $.preview.startup.render.waitingForCompile),
    status: "pending",
  };
}

function mergedLanguageStartupStage(
  state: DocumentStartupState,
): DocumentStartupStage {
  const service = languageServiceStartupStage(state);
  const analysis = languageAnalysisStartupStage(state);
  const merge = (status: StartupStageStatus, detail: string) => ({
    id: "analysis" as const,
    label: i18n.t(($) => $.preview.startup.language.analysisLabel),
    detail,
    status,
  });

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

export function checkpointIdentity(
  checkpoint: CompileSuccessCheckpoint | null,
  bytes: Uint8Array,
): string {
  if (!checkpoint) {
    return JSON.stringify({
      projectId: "unverified",
      mainDocument: "unknown",
      projectRevision: -1,
      requestGeneration: -1,
      outputRevision: -1,
      byteLength: bytes.byteLength,
    });
  }
  return JSON.stringify({
    projectId: checkpoint.projectId,
    mainDocument: checkpoint.mainDocument,
    projectRevision: checkpoint.projectRevision,
    requestGeneration: checkpoint.requestGeneration,
    outputRevision: checkpoint.outputRevision,
    outputId: checkpoint.outputId,
  });
}

const PREVIEW_DOWNLOAD_TOAST_KEY = "preview-download";

function useCheckpointCurrent(
  checkpoint: CompileSuccessCheckpoint | null,
): boolean {
  const cache = useRef<{ inputs: readonly unknown[]; current: boolean } | null>(
    null,
  );
  return useProjectAnalysisStore((state) => {
    const files = useFilesStore.getState();
    const compile = useCompileStore.getState();
    const inputs = [
      checkpoint,
      state.snapshot.identity,
      files.projectId,
      files.mainDoc,
      files.activePath,
      files.files,
      files.tree,
      files.loading,
      compile.lastCompileCheckpoint,
      compile.compiledSources,
      useIndexStore.getState().texts,
      projectFilesystemEpoch(),
    ];
    const known = cache.current;
    if (known?.inputs.every((input, index) => input === inputs[index])) {
      return known.current;
    }
    const current = isCompileCheckpointCurrent(checkpoint);
    cache.current = { inputs, current };
    return current;
  });
}

type PreviewStartupInputs = Omit<
  DocumentStartupState,
  | "languageReadiness"
  | "languageReason"
  | "analysisStatus"
  | "analysisReason"
  | "analysisReasonKey"
  | "compileCurrent"
>;

function PreviewStartupProgress({
  projectId,
  compileCheckpoint,
  inputs,
}: Readonly<{
  projectId: string | null;
  compileCheckpoint: CompileSuccessCheckpoint | null;
  inputs: PreviewStartupInputs;
}>) {
  const languageReadiness = useProjectAnalysisStore(
    (state): LanguageServiceReadiness =>
      state.snapshot.identity.projectId === projectId
        ? state.snapshot.languageService.readiness
        : "not_run",
  );
  const languageReasonSource = useProjectAnalysisStore(
    (state): AnalysisReason | null =>
      state.snapshot.identity.projectId === projectId
        ? (state.snapshot.languageService.reason ?? null)
        : null,
  );
  const analysisStatus = useProjectAnalysisStore(
    (state): ProjectAnalysisStatus =>
      state.snapshot.identity.projectId === projectId
        ? state.snapshot.projectIndex.status
        : "not_run",
  );
  const analysisReasonSource = useProjectAnalysisStore(
    (state): AnalysisReason | null => {
      if (state.snapshot.identity.projectId !== projectId) return null;
      const slot = state.snapshot.projectIndex;
      if ("failure" in slot) return slot.failure.reason ?? null;
      return "reason" in slot ? (slot.reason ?? null) : null;
    },
  );
  const analysisFailureMessage = useProjectAnalysisStore((state) => {
    if (state.snapshot.identity.projectId !== projectId) return "";
    const slot = state.snapshot.projectIndex;
    return "failure" in slot ? slot.failure.message : "";
  });
  const compileCurrent = useCheckpointCurrent(compileCheckpoint);
  const stages = documentStartupStages({
    ...inputs,
    languageReadiness,
    languageReason: analysisReasonText(languageReasonSource) ?? "",
    analysisStatus,
    analysisReason:
      analysisReasonText(analysisReasonSource) ?? analysisFailureMessage,
    analysisReasonKey:
      analysisReasonSource && "key" in analysisReasonSource
        ? analysisReasonSource.key
        : null,
    compileCurrent,
  });
  return <DocumentStartupProgress stages={stages} />;
}

function StaleTooltipLabel({
  projectId,
  checkpoint,
  pdfIsStale,
  retainedLoadFailure,
  syncTexAvailable,
}: Readonly<{
  projectId: string | null;
  checkpoint: CompileSuccessCheckpoint | null;
  pdfIsStale: boolean;
  retainedLoadFailure: string | null;
  syncTexAvailable: boolean;
}>) {
  const { t } = useTranslation(["preview"]);
  const activeRevision = useProjectAnalysisStore((state) =>
    state.snapshot.identity.projectId === projectId
      ? state.snapshot.identity.projectRevision
      : 0,
  );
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

export function PreviewPane({ active = true }: { active?: boolean } = {}) {
  const { t } = useTranslation(["common", "preview", "shell"]);
  const paneBar = usePaneBar();
  const status = useCompileStore((s) => s.status);
  const compileMode = useCompileStore((s) => s.compileMode);
  const phase = useCompileStore((s) => s.phase);
  const pdfBytes = useCompileStore((s) => s.pdfBytes);
  const recompile = useCompileStore((s) => s.recompile);
  const errors = useCompileStore((s) => s.errors);
  const offer = useCompileStore((s) => s.offer);
  const logCleared = useCompileStore((s) => s.clearedLog !== null && s.clearedLog === s.log);
  const compileTimeMs = useCompileStore((s) => s.compileTimeMs);
  const compileCheckpoint = useCompileStore(
    (state) => state.lastCompileCheckpoint,
  );
  const lastAttemptIdentity = useCompileStore(
    (state) => state.lastAttemptIdentity,
  );
  const compileFailureReason = useCompileStore(
    (state) => state.failureReason,
  );
  const htmlOutput = useCompileStore((state) => state.htmlOutput);
  const autoCompile = useCompileStore((state) => state.autoCompile);
  const projectId = useFilesStore((s) => s.projectId);
  const htmlEngine = useFilesStore((s) => notebookOutput(s.engine) === "html");
  const projectEngine = useFilesStore((s) => s.engine);
  const compileTarget = useCompileTarget((target) => target.mainDoc);
  const projectName = useFilesStore((s) => s.projectName);
  const refreshTree = useFilesStore((s) => s.refreshTree);
  const mainDoc = useFilesStore((s) => s.mainDoc);
  const projectLoading = useFilesStore((s) => s.loading);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const noMainDocument = useCompileTarget(effectiveMainDocMissing);
  const projectKindForPreview = useFilesStore((s) => s.projectKind);
  const isImage = projectKindForPreview === "image" || projectKindForPreview === "diagram";
  const viewMode = useSettingsStore((state) => state.viewMode);
  const [tab, setTab] = useState<"pdf" | "logs">("pdf");
  const activeTourId = useTourStore((state) => state.activeTourId);
  const zen = useZenStore((state) => state.active);
  const zenLogsRequested = useZenStore((state) => state.active && state.logsOpen);
  const zenLogsShown = useRef(false);
  const tourTabRef = useRef<"pdf" | "logs" | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pdfReloadGeneration, setPdfReloadGeneration] = useState(0);
  const [hasRendered, setHasRendered] = useState(false);
  const [viewerDocument, setViewerDocument] =
    useState<PreviewDocument | null>(null);
  const [retainedLoadFailure, setRetainedLoadFailure] = useState<
    string | null
  >(null);
  const pendingZoomProjectRef = useRef<string | null>(null);
  const {
    rootRef,
    pdfRef,
    scrollBoxRef,
    searchInputRef,
    userAdjustedZoomRef,
    scale,
    setScale,
    setClampedScale,
    fitMode,
    setFitMode,
    fitPreview,
    userZoom,
    layout,
    setLayout,
    rotation,
    setRotation,
    rotationPending,
    setRotationPending,
    rotateClockwise,
    inverted,
    setInverted,
    screenReaderMode,
    setScreenReaderMode,
    pdfPageColors,
    page,
    setPage,
    numPages,
    setNumPages,
    pageInput,
    setPageInput,
    jumpToPage,
    searchOpen,
    setSearchOpen,
    searchInput,
    setSearchInput,
    deferredSearch,
    searchState,
    setSearchState,
    outlineOpen,
    setOutlineOpen,
    outlineState,
    setOutlineState,
    pdfLoadState,
    setPdfLoadState,
    pdfPassword,
    setPdfPassword,
    passwordDraft,
    setPasswordDraft,
    markLoadState,
    markPage,
    isFs,
    fsToolbarHidden,
    setFsToolbarHidden,
    toggleFullscreen,
  } = usePdfReader({
    positionKey: projectId,
    hasDocument: viewerDocument !== null,
    surfaceKey: tab === "pdf" ? (viewerDocument?.bytes ?? null) : null,
    active,
    keyboard: tab === "pdf",
    onUserZoom: () => {
      pendingZoomProjectRef.current = projectId;
    },
  });
  const lastReadyDocumentRef = useRef<PreviewDocument | null>(null);
  const rejectedDocumentIdentitiesRef = useRef(new Set<string>());
  const adoptedOutputRef = useRef<{
    checkpoint: typeof compileCheckpoint;
    bytes: typeof pdfBytes;
  } | null>(null);
  const closeSave = () => setSaveOpen(false);

  useEffect(() => {
    void projectId;
    lastReadyDocumentRef.current = null;
    adoptedOutputRef.current = null;
    rejectedDocumentIdentitiesRef.current.clear();
    setViewerDocument(null);
    setRetainedLoadFailure(null);
    setPdfLoadState(INITIAL_PDF_LOAD_STATE);
    setSearchState(INITIAL_PDF_SEARCH_STATE);
    setOutlineState(INITIAL_PDF_OUTLINE_STATE);
    setSearchInput("");
    setPdfPassword("");
    setPdfReloadGeneration(0);
    setPasswordDraft("");
    setRotation(0);
    setRotationPending(false);
    setScreenReaderMode(false);
    setHasRendered(false);
  }, [projectId, setPasswordDraft, setPdfPassword, setOutlineState, setRotationPending, setRotation, setSearchState, setPdfLoadState, setSearchInput, setScreenReaderMode]);

  useEffect(() => {
    if (!active) return;
    const adopted = adoptedOutputRef.current;
    if (adopted?.checkpoint === compileCheckpoint && adopted.bytes === pdfBytes) {
      return;
    }
    adoptedOutputRef.current = { checkpoint: compileCheckpoint, bytes: pdfBytes };
    if (!pdfBytes) {
      if (!lastReadyDocumentRef.current) setViewerDocument(null);
      return;
    }
    if (!isCompileCheckpointApplicable(compileCheckpoint)) return;
    const identity = checkpointIdentity(compileCheckpoint, pdfBytes);
    if (rejectedDocumentIdentitiesRef.current.has(identity)) return;
    setViewerDocument((current) => {
      if (
        current?.identity === identity &&
        current.bytes === pdfBytes
      ) {
        return current;
      }
      return {
        bytes: pdfBytes,
        checkpoint: compileCheckpoint,
        identity,
      };
    });
    setPdfLoadState({
      status: "loading",
      documentIdentity: identity,
      message: i18n.t(($) => $.preview.viewer.loadingLatest),
    });
    setSearchState(INITIAL_PDF_SEARCH_STATE);
    setOutlineState({
      status: "loading",
      items: [],
    });
    if (!lastReadyDocumentRef.current) {
      setPage(1);
      setNumPages(0);
    }
    setPdfPassword("");
    setPasswordDraft("");
    setRetainedLoadFailure(null);
  }, [active, compileCheckpoint, pdfBytes, setPasswordDraft, setPage, setOutlineState, setPdfLoadState, setSearchState, setPdfPassword, setNumPages]);

  const displayedCheckpoint = viewerDocument?.checkpoint ?? null;
  const displayedCheckpointCurrent = useCheckpointCurrent(displayedCheckpoint);
  const pdfIsCurrent =
    viewerDocument !== null &&
    displayedCheckpoint !== null &&
    displayedCheckpointCurrent;
  const pdfIsStale = viewerDocument !== null && !pdfIsCurrent;
  const displayedBytes = viewerDocument?.bytes ?? null;
  const shownHtml = shownHtmlOutput(htmlOutput, { projectId, mainDoc, engine: projectEngine }, compileTarget);
  const htmlBuiltAt = shownHtml?.builtAt ?? null;
  const opensUnbuilt =
    htmlBuiltAt === null && lastAttemptIdentity === null && opensWithoutRunningCode(projectEngine, autoCompile);
  const showHtmlOutput =
    projectId !== null &&
    !noMainDocument &&
    (htmlBuiltAt !== null ||
      (htmlEngine &&
        !opensUnbuilt &&
        compileTarget === mainDoc &&
        !displayedBytes &&
        status !== "error" &&
        status !== "unavailable"));
  const pageShown = showHtmlOutput && shownHtml !== null;
  const savablePage = useFilesStore((s) => pageShown && !insideQuartoProject(s.tree, shownHtml.mainDocument));
  const htmlDark = useHtmlDarkMode();
  const pdfSync = usePdfSync({
    projectId,
    available: isTauri() && !isImage && (!showHtmlOutput || (savablePage && shownHtml?.mainDocument === mainDoc)),
    outputId: currentOutputId(displayedCheckpoint, pdfIsCurrent),
    fastCompile: compileMode === "fast",
    page: showHtmlOutput,
  });
  const syncTexAvailable = canUseSyncTexForCheckpoint(displayedCheckpoint);
  const staleSyncTexAvailable = pdfIsStale && syncTexAvailable;
  const pdfReview = useSettingsStore((state) => state.pdfReview);
  const commentable = useCommentsRail((state) => state.canCompose);
  const annotationLayerRef = useRef<HTMLDivElement>(null);
  const [annotationSlot, setAnnotationSlot] = useState<HTMLDivElement | null>(null);
  const [annotations, setAnnotations] = useState<PdfAnnotationsView | null>(null);
  const [review, setReview] = useState<PdfReviewView | null>(null);
  const [reviewLoad, setReviewLoad] = useState<PdfLoadState | null>(null);
  const reviewDocument = pdfReview ? (review?.document ?? null) : null;
  const viewerMarks = useMemo(() => {
    const own = review?.marks ?? [];
    if (reviewDocument) return own;
    const notes = annotations?.viewerProps.marks ?? [];
    return own.length === 0 ? notes : [...notes, ...own];
  }, [annotations?.viewerProps.marks, review?.marks, reviewDocument]);
  useEffect(() => {
    if (review?.panelOpen) setOutlineOpen(false);
  }, [review?.panelOpen, setOutlineOpen]);
  const shownBytes = showHtmlOutput ? null : displayedBytes;
  const targetUnbuilt =
    projectId !== null &&
    !noMainDocument &&
    !showHtmlOutput &&
    status !== "compiling" &&
    displayedCheckpoint?.mainDocument !== compileTarget &&
    (lastAttemptIdentity === null
      ? opensWithoutRunningCode(projectEngine, autoCompile)
      : lastAttemptIdentity.mainDocument !== compileTarget);
  const staleAnnouncement = displayedCheckpoint
    ? t(($) => $.preview.stale.explanation)
    : t(($) => $.preview.stale.noIdentity);
  const startupProgress = (
    <PreviewStartupProgress
      projectId={projectId}
      compileCheckpoint={compileCheckpoint}
      inputs={{
        projectActive: projectId !== null,
        projectLoading,
        engineLoaded,
        compileStatus: status,
        compilePhase: phase,
        compileFailureReason,
        hasPdfCandidate: pdfBytes !== null,
        viewerIdentity: viewerDocument?.identity ?? null,
        pdfCurrent: pdfIsCurrent,
        pdfLoadState,
        retainedLoadFailure,
      }}
    />
  );
  useEffect(() => {
    if (!displayedBytes) {
      setNumPages(0);
      setPage(1);
    }
  }, [displayedBytes, setPage, setNumPages]);

  const autoFitProjectRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (autoFitProjectRef.current === projectId) return;
    const remembered = projectId
      ? sessionZoomByProject.get(projectId)
      : undefined;
    if (remembered === undefined || remembered.fitMode !== null) {
      autoFitProjectRef.current = undefined;
      userAdjustedZoomRef.current = false;
      return;
    }
    autoFitProjectRef.current = projectId;
    userAdjustedZoomRef.current = true;
    pendingZoomProjectRef.current = projectId;
    setFitMode(null);
    setScale(remembered.scale);
  }, [projectId, userAdjustedZoomRef, setScale, setFitMode]);
  useEffect(() => {
    if (numPages <= 0 || autoFitProjectRef.current === projectId || userAdjustedZoomRef.current) return;
    const remembered = projectId
      ? sessionZoomByProject.get(projectId)
      : undefined;
    const mode = remembered?.fitMode ?? "width";
    const raf = requestAnimationFrame(() => {
      if (userAdjustedZoomRef.current) return;
      if (!fitPreview(mode)) return;
      autoFitProjectRef.current = projectId;
      if (remembered) {
        userAdjustedZoomRef.current = true;
        pendingZoomProjectRef.current = projectId;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [fitPreview, numPages, projectId, userAdjustedZoomRef]);

  useEffect(() => {
    const target = pendingZoomProjectRef.current;
    if (!target || target !== projectId) return;
    sessionZoomByProject.set(target, { scale, fitMode });
  }, [fitMode, projectId, scale]);

  const refreshTreeQuietly = () =>
    refreshTree().catch((error) => void logError("refresh files after preview save", error));

  const saveShownOutput = async (id: string, bytes: Uint8Array | null): Promise<string | null> => {
    if (showHtmlOutput) {
      if (!shownHtml) return null;
      await saveWebPage(id, shownHtml.mainDocument, webPageName(saveName.trim() || exportBaseName()));
      return t(($) => $.preview.save.htmlSaved);
    }
    if (!bytes) return null;
    if (!isImage) {
      await savePdfToProject(id, saveName, exportBaseName(), bytes);
      return t(($) => $.preview.save.pdfSaved);
    }
    const base = saveName.trim().replace(/\.(png|pdf)$/i, "") || "figure";
    const { pdfPageToPng } = await import("@/lib/pdf-image");
    const dataUrl = await pdfPageToPng(bytes, 1, 3);
    await saveFileBase64(id, `${base}.png`, dataUrl.slice(dataUrl.indexOf(",") + 1));
    return t(($) => $.preview.save.imageSaved);
  };

  const submitSavePdf = async () => {
    if (!projectId || saving) return;
    setSaving(true);
    try {
      const saved = await saveShownOutput(projectId, displayedBytes);
      if (saved) {
        await refreshTreeQuietly();
        setSaveOpen(false);
        setSaveName("");
        toast.success(saved);
      }
    } catch (e) {
      notifyError(
        showHtmlOutput ? "save web page to project" : "save to project",
        e,
        decodeAppError(e) ? undefined : t(($) => $.preview.save.failed),
      );
    } finally {
      setSaving(false);
    }
  };

  const reportExportFailure = (error: unknown) => {
    const nonErrorDetail = typeof error === "string" ? error : "";
    const plainDetail = error instanceof Error ? error.message : nonErrorDetail;
    const detail = decodeAppError(error) ? describeError(error) : plainDetail;
    const withDetail = isImage
      ? t(($) => $.preview.download.imageFailedDetail, { detail })
      : t(($) => $.preview.download.pdfFailedDetail, { detail });
    const withoutDetail = isImage
      ? t(($) => $.preview.download.imageFailed)
      : t(($) => $.preview.download.pdfFailed);
    notifyError("download preview", error, detail ? withDetail : withoutDetail);
  };

  const exportBaseName = () => exportFileStem(projectName, isImage ? "figure" : "document");

  const showDownloadSaved = (destination: string, fileName: string) => {
    toast.successUnique(
      PREVIEW_DOWNLOAD_TOAST_KEY,
      isImage
        ? t(($) => $.preview.download.imageSaved, { name: fileName })
        : t(($) => $.preview.download.pdfSaved, { name: fileName }),
      {
        label: t(($) => $.preview.download.showInFolder),
        onClick: () => {
          revealInDir(destination).catch((error) => {
            void logError("reveal downloaded preview", error);
            toast.info(t(($) => $.preview.download.folderUnavailable));
          });
        },
      },
    );
  };

  const exportDisplayedPreview = async () => {
    if (!displayedBytes || exporting) return;
    const baseName = exportBaseName();
    setExporting(true);
    try {
      let exportBytes = displayedBytes;
      let extension = "pdf";
      let mimeType = "application/pdf";
      if (isImage) {
        const { pdfPageToPng } = await import("@/lib/pdf-image");
        const dataUrl = await pdfPageToPng(displayedBytes, 1, 3);
        exportBytes = Uint8Array.from(
          atob(dataUrl.slice(dataUrl.indexOf(",") + 1)),
          (character) => character.codePointAt(0) ?? 0,
        );
        extension = "png";
        mimeType = "image/png";
      }
      const filename = `${baseName}.${extension}`;

      if (!isTauri()) {
        downloadBytes(exportBytes, mimeType, filename);
        return;
      }

      const destination = await pickSavePath({
        defaultPath: filename,
        filters: [
          {
            name: isImage ? t(($) => $.preview.download.pngFilter) : "PDF",
            extensions: [extension],
          },
        ],
      });
      if (!destination) return;
      await writeBytesFile(destination, uint8ToBase64(exportBytes));
      const fileName =
        basename(destination) || (isImage ? "image.png" : "document.pdf");
      showDownloadSaved(destination, fileName);
    } catch (error) {
      reportExportFailure(error);
    } finally {
      setExporting(false);
    }
  };

  const handlePdfLoadState = (next: PdfLoadState) => {
    const current = viewerDocument;
    if (!current || next.documentIdentity !== current.identity) return;
    markLoadState(next);
    if (next.status === "ready") {
      setHasRendered(true);
      lastReadyDocumentRef.current = current;
      rejectedDocumentIdentitiesRef.current.delete(current.identity);
      if (current.checkpoint === compileCheckpoint) {
        setRetainedLoadFailure(null);
      }
      return;
    }
    if (
      next.status !== "invalid" &&
      next.status !== "unavailable" &&
      next.status !== "error" &&
      next.status !== "empty"
    ) {
      return;
    }
    const lastReady = lastReadyDocumentRef.current;
    if (!lastReady || lastReady.identity === current.identity) return;
    rejectedDocumentIdentitiesRef.current.add(current.identity);
    setRetainedLoadFailure(
      t(($) => $.preview.viewer.retainedFailure, {
        detail:
          next.message ?? t(($) => $.preview.viewer.retainedFailureDetail),
      }),
    );
    setViewerDocument(lastReady);
    setPdfPassword("");
    setPasswordDraft("");
  };

  const retryPdfLoad = () => {
    if (!viewerDocument) return;
    rejectedDocumentIdentitiesRef.current.delete(viewerDocument.identity);
    setPdfReloadGeneration((generation) => generation + 1);
    setPdfLoadState({
      status: "loading",
      documentIdentity: viewerDocument.identity,
      message: t(($) => $.preview.viewer.retryingLoad),
    });
  };

  const submitPdfPassword = () => {
    if (!passwordDraft) return;
    setPdfPassword(passwordDraft);
  };

  useEffect(() => {
    if (activeTourId === "workspace") return;
    if (targetUnbuilt) setTab("pdf");
    else if (status === "error" && !displayedBytes) setTab("logs");
    if (status === "success") setTab("pdf");
  }, [activeTourId, displayedBytes, status, targetUnbuilt]);

  useEffect(() => {
    if (zenLogsRequested) {
      zenLogsShown.current = true;
      setTab("logs");
    } else if (zenLogsShown.current) {
      zenLogsShown.current = false;
      setTab("pdf");
    }
  }, [zenLogsRequested]);

  useEffect(() => {
    if (activeTourId === "workspace" && tourTabRef.current === null) {
      tourTabRef.current = tab;
      setTab("pdf");
    }
    if (activeTourId !== "workspace" && tourTabRef.current !== null) {
      setTab(tourTabRef.current);
      tourTabRef.current = null;
    }
  }, [activeTourId, tab]);

  const hasError = status === "error" || status === "unavailable" || errors.some((error) => error.kind === "error");
  const pageAnnouncement = (): string =>
    numPages > 0 ? t(($) => $.preview.a11y.page, { page, total: numPages }) : "";
  const pdfLoadFailureTitle = (): string => {
    if (pdfLoadState.status === "invalid") return t(($) => $.preview.viewer.invalidTitle);
    if (pdfLoadState.status === "empty") return t(($) => $.preview.viewer.emptyTitle);
    if (pdfLoadState.status === "unavailable") {
      return t(($) => $.preview.viewer.unavailableTitle);
    }
    return t(($) => $.preview.viewer.loadFailedTitle);
  };
  const emptyPreviewMessage = (): string => {
    if (noMainDocument) return t(($) => $.shell.openedFolder.noMain);
    if (status === "unavailable") {
      return compileFailureReason ?? t(($) => $.preview.empty.compileUnavailable);
    }
    return compileFailureReason ?? t(($) => $.preview.empty.compileFailed);
  };
  const downloadActionLabel = (): string => {
    if (isImage) return t(($) => $.preview.actions.downloadImage);
    if (pdfIsStale) return t(($) => $.preview.actions.downloadStalePdf);
    return t(($) => $.preview.actions.downloadPdf);
  };

  const exportShownPage = () => {
    if (!pageShown || projectEngine.id !== "quarto") return undefined;
    return () => exportCurrentDocument("pdf", shownHtml.mainDocument);
  };

  const copyPathFor = () => {
    if (!projectId || !isTauri()) return undefined;
    if (pageShown) return () => void copyOutputPath(projectId, shownHtml.mainDocument, true);
    const shownDocument = displayedCheckpoint?.mainDocument;
    if (!shownBytes || !shownDocument) return undefined;
    return () => void copyOutputPath(projectId, shownDocument, false);
  };

  const renderPreviewToolbar = () => (
    <div
      {...paneBar}
      className={cn(
        "flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1 [&_button]:shrink-0",
        PANE_BAR_CLASS,
        isFs && fsToolbarHidden && "hidden",
      )}
    >
      {viewMode === "pdf" && <SidebarCollapseToggle />}
      <CompileLogControls active={tab === "logs"} onToggle={() => setTab(tab === "logs" ? "pdf" : "logs")}
        status={status} errors={logCleared ? [] : errors} compileTimeMs={compileTimeMs} />

      {tab === "logs" && (hasError || offer !== null) && (
        <div className="ml-auto flex items-center gap-1">
          <CompileOfferButton placement="log" />
          {hasError && (
            <Button variant="ghostPrimary" size="xs" onClick={() => void askAiAboutCompileErrors()}>
              <Sparkles data-icon="inline-start" />
              {t(($) => $.preview.toolbar.askAi)}
            </Button>
          )}
        </div>
      )}

      {tab === "pdf" && (
        <PdfToolbarControls
          isImage={isImage} hasDocument={!!shownBytes || pageShown} numPages={numPages} webPage={showHtmlOutput}
          page={page} pageInput={pageInput} setPageInput={setPageInput} jumpToPage={jumpToPage}
          pdfRef={pdfRef} layout={layout} setLayout={setLayout}
          outlineOpen={outlineOpen} setOutlineOpen={setOutlineOpen}
          searchOpen={searchOpen} setSearchOpen={setSearchOpen}
          searchInputRef={searchInputRef} setSearchInput={setSearchInput}
          scale={scale} setScale={setScale} setClampedScale={setClampedScale}
          userZoom={userZoom} fitPreview={fitPreview} exporting={exporting}
          exportDisplayedPreview={showHtmlOutput ? exportShownPage() : exportDisplayedPreview}
          downloadActionLabel={showHtmlOutput ? undefined : downloadActionLabel}
          pdfSync={pdfSync}
          annotations={annotations?.toolbar ?? null}
          review={review?.toolbar ?? null}
          onSave={showHtmlOutput && !savablePage ? undefined : () => {
            const base = isImage
              ? trimEdgeCharacter((projectName || "figure").replace(UNSAFE_FILE_NAME_CHARACTERS, "-"), "-") || "figure"
              : exportBaseName();
            let extension = "pdf";
            if (isImage) extension = "png";
            if (showHtmlOutput) extension = "html";
            setSaveName(`${base}.${extension}`);
            setSaveOpen(true);
          }}
          onCopyPath={copyPathFor()}
          inverted={showHtmlOutput ? htmlDark.shown : inverted}
          setInverted={showHtmlOutput ? htmlDark.setShown : setInverted}
          screenReaderMode={screenReaderMode} setScreenReaderMode={setScreenReaderMode}
          rotation={rotation} rotationPending={rotationPending}
          onRotate={rotateClockwise}
          isFs={isFs} setFsToolbarHidden={setFsToolbarHidden} toggleFullscreen={toggleFullscreen}
          onWindow={() => {
            if (!projectId) return;
            void openPreviewWindow(projectId, projectName,
              previewWindowState(status, lastAttemptIdentity, compileCheckpoint, compileFailureReason))
              .catch((error) => void logError("open preview window", error));
          }}
          onSettings={() => useSettingsStore.getState().openSettingsAt("appearance", "pdf")}
          onOpenInBrowser={
            showHtmlOutput && htmlBuiltAt !== null && projectId
              ? () => void openHtmlInBrowser(projectId, shownHtml?.mainDocument)
              : undefined
          }
          onPresent={(mode) =>
            void present({
              projectId,
              mode,
              page,
              mainDoc,
              typst: useFilesStore.getState().engine.source_format === "typst",
            })
          }
        />
      )}
    </div>
  );

  const renderStaleMarker = () => (
    (pdfIsStale || retainedLoadFailure) && (
      <div className={cn("absolute bottom-3 z-30", annotations?.toolbar?.panelOpen ? "right-[21rem]" : "right-3")}>
      <Tooltip
        label={
          <StaleTooltipLabel
            projectId={projectId}
            checkpoint={displayedCheckpoint}
            pdfIsStale={pdfIsStale}
            retainedLoadFailure={retainedLoadFailure}
            syncTexAvailable={staleSyncTexAvailable}
          />
        }
        side="left"
      >
        <button
          type="button"
          onClick={() => void recompile()}
          data-testid="preview-stale-badge"
          aria-label={t(($) => $.preview.stale.badgeLabel)}
          className="flex h-7 items-center justify-center gap-1.5 rounded-full border border-neutral-300 bg-neutral-100 px-2.5 text-[0.6875rem] font-semibold text-neutral-700 shadow-sm transition-colors hover:bg-neutral-200 dark:border-neutral-700 dark:bg-[#181818] dark:text-neutral-300 dark:hover:bg-[#222222]"
        >
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-amber-500 dark:bg-amber-400"
          />
          {t(($) => $.preview.stale.badge)}
        </button>
      </Tooltip>
      </div>
    )
  );

  const renderPdfScrollArea = (viewer: NonNullable<typeof viewerDocument>) => (
    <section
      ref={scrollBoxRef}
      data-pdf-scroll-root
      data-select-all-scope
      aria-label={t(($) => $.preview.viewer.scrollArea)}
      className="isolate h-full overflow-auto bg-sidebar focus-visible:bg-sidebar-accent/40"
    >
      <ErrorBoundary
        resetKey={`${viewer.identity}:${pdfReloadGeneration}`}
        fallback={
          <PdfStateMessage
            kind="error"
            title={t(($) => $.preview.viewer.crashedTitle)}
            detail={t(($) => $.preview.viewer.crashedDetail)}
            onRetry={retryPdfLoad}
          />
        }
      >
        <PdfViewer
          key={pdfReloadGeneration}
          ref={pdfRef}
          data={reviewDocument?.bytes ?? displayedBytes}
          documentIdentity={reviewDocument?.identity ?? viewer.identity}
          password={pdfPassword || undefined}
          rotation={rotation}
          scale={scale}
          layout={layout}
          expectText={!isImage}
          screenReaderMode={screenReaderMode && !isImage}
          pageColors={pdfPageColors}
          reportWarning={logWarning}
          searchQuery={searchOpen ? deferredSearch : ""}
          onLoadStateChange={reviewDocument ? setReviewLoad : handlePdfLoadState}
          onSearchStateChange={setSearchState}
          onOutlineStateChange={setOutlineState}
          {...annotations?.viewerProps}
          annotationLayer={annotations?.viewerProps.annotationLayer ?? review?.annotationLayer ?? undefined}
          marks={viewerMarks}
          onInverse={
            syncTexAvailable && !reviewDocument
              ? (pageNumber, clickX, clickY, word, wordContext) =>
                  void inverseFromClick(
                    pageNumber,
                    clickX,
                    clickY,
                    word,
                    displayedCheckpoint,
                    wordContext,
                  )
              : undefined
          }
          onPageChange={(current, total) => {
            markPage(current, total);
            usePdfViewStore.getState().setPage(current);
          }}
        />
      </ErrorBoundary>
    </section>
  );

  const renderPdfLoadOverlay = (viewer: NonNullable<typeof viewerDocument>) => (
    pdfLoadState.documentIdentity ===
      viewer.identity &&
      pdfLoadState.status !== "ready" &&
      pdfLoadState.status !== "idle" &&
      (!hasRendered || pdfLoadState.status !== "loading") && (
        <PdfViewerOverlay
          loadState={pdfLoadState}
          passwordDraft={passwordDraft}
          onPasswordDraftChange={setPasswordDraft}
          onSubmitPassword={submitPdfPassword}
        >
          {pdfLoadState.status === "loading" ? (
            startupProgress
          ) : (
            <PdfStateMessage
              kind="error"
              title={pdfLoadFailureTitle()}
              detail={
                pdfLoadState.message ??
                t(($) => $.preview.viewer.loadFailedDetail)
              }
              onRetry={retryPdfLoad}
            />
          )}
        </PdfViewerOverlay>
      )
  );

  const renderUnbuiltTarget = () => (
    <div className="space-y-3 text-center text-muted-foreground" data-testid="preview-target-unbuilt">
      <FileText className="mx-auto size-10 opacity-30" />
      <p className="max-w-xs text-sm">
        {t(($) => $.preview.empty.notCompiled, { name: basename(compileTarget) })}
      </p>
      <Button size="sm" onClick={() => void recompile()}>
        {t(($) => $.preview.startup.compileNow)}
      </Button>
    </div>
  );

  const renderFailedPreview = () => (
    <div className="space-y-3 text-center text-muted-foreground">
      <FileText className="mx-auto size-10 opacity-30" />
      <p className="max-w-xs text-sm" role={noMainDocument ? undefined : "alert"}>
        {emptyPreviewMessage()}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {noMainDocument ? null : (
          <Button size="sm" onClick={() => void recompile()}>
            {t(($) => $.preview.actions.retryCompile)}
          </Button>
        )}
        <CompileOfferButton placement="preview" />
      </div>
    </div>
  );

  const emptyPreviewBody = () => {
    if (targetUnbuilt) return renderUnbuiltTarget();
    if (noMainDocument || status === "error" || status === "unavailable") return renderFailedPreview();
    return startupProgress;
  };

  const renderEmptyPreview = () => (
    <div className="flex h-full flex-col items-center justify-center bg-sidebar px-6">{emptyPreviewBody()}</div>
  );


  const renderHtmlOutput = () => (
    <div className="h-full bg-sidebar">
      {projectId && (
        <Suspense fallback={null}>
          <HtmlOutputPanel
            projectId={projectId}
            mainDocument={shownHtml?.mainDocument}
            builtAt={htmlBuiltAt}
            compiling={status === "compiling"}
            onCompile={() => void recompile()}
            inverted={htmlDark.shown}
          />
        </Suspense>
      )}
    </div>
  );

  const renderFallbackPreview = () => (showHtmlOutput ? renderHtmlOutput() : renderEmptyPreview());

  const renderPreviewBody = () => (
    tab !== "logs" && (displayedBytes && viewerDocument && !showHtmlOutput ? (
      <div className="flex h-full min-h-0 flex-col bg-sidebar">
        <div ref={annotationLayerRef} className="relative min-h-0 flex-1 overflow-hidden">
          {renderStaleMarker()}
          <PdfOutlinePanel
            id="pdf-outline-panel"
            open={outlineOpen}
            state={outlineState}
            pdfRef={pdfRef}
            onClose={() => setOutlineOpen(false)}
          />
          <div ref={setAnnotationSlot} className="contents" />

          {searchOpen && (
            <PdfSearchBar
              id="pdf-search-panel"
              besidePanel={annotations?.toolbar?.panelOpen ?? false}
              inputRef={searchInputRef}
              query={searchInput}
              onQueryChange={setSearchInput}
              state={searchState}
              pdfRef={pdfRef}
              onClose={() => {
                setSearchOpen(false);
                setSearchInput("");
              }}
            />
          )}

          {renderPdfScrollArea(viewerDocument)}

          {renderPdfLoadOverlay(viewerDocument)}
        </div>
      </div>
    ) : (
      renderFallbackPreview()
    ))
  );

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-tour="project-preview"
      data-testid="preview-pane"
      data-preview-layout={layout}
      data-preview-inverted={inverted ? "true" : "false"}
      className="relative flex h-full flex-col bg-background"
    >
      {isFs && fsToolbarHidden && <PdfShowToolbarButton onShow={() => setFsToolbarHidden(false)} />}
      {(pdfReview || commentable) && !isImage && projectId ? (
        <Suspense fallback={null}>
          <PdfAnnotationsHost
            projectId={projectId}
            annotate={pdfReview}
            comment={commentable}
            build={viewerDocument?.identity ?? null}
            documentReady={
              pdfLoadState.status === "ready" && pdfLoadState.documentIdentity === (viewerDocument?.identity ?? null)
            }
            checkpoint={displayedCheckpoint}
            syncAvailable={syncTexAvailable}
            pdfRef={pdfRef}
            containerRef={annotationLayerRef}
            slot={annotationSlot}
            onView={setAnnotations}
          />
        </Suspense>
      ) : null}
      {pdfReview && !isImage && projectId ? (
        <Suspense fallback={null}>
          <PdfReviewHost
            projectId={projectId}
            build={reviewDocument?.identity ?? viewerDocument?.identity ?? null}
            documentReady={
              reviewDocument
                ? reviewLoad?.status === "ready" && reviewLoad.documentIdentity === reviewDocument.identity
                : pdfLoadState.status === "ready" &&
                  pdfLoadState.documentIdentity === (viewerDocument?.identity ?? null)
            }
            containerRef={annotationLayerRef}
            rootRef={rootRef}
            scrollerRef={scrollBoxRef}
            slot={annotationSlot}
            onView={setReview}
          />
        </Suspense>
      ) : null}
      {!zen && renderPreviewToolbar()}

      <div
        data-tour="project-preview-content"
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        {tab === "logs" ? <LogPane /> : null}
        {renderPreviewBody()}
        <div className="sr-only" aria-live="polite">
          {pdfIsStale
            ? t(($) => $.preview.a11y.stale, {
                explanation: staleAnnouncement,
              })
            : pageAnnouncement()}
          {searchState.status === "success" && searchInput.trim()
            ? ` ${t(($) => $.preview.a11y.searchResult, {
                current: searchState.current,
                total: searchState.total,
              })}`
            : ""}
        </div>
      </div>

      <SavePreviewDialog saveOpen={saveOpen} closeSave={closeSave} isImage={isImage} webPage={showHtmlOutput} pdfIsStale={pdfIsStale}
        saveName={saveName} setSaveName={setSaveName} saving={saving} hasDocument={!!displayedBytes || pageShown} submitSavePdf={submitSavePdf} />
    </div>
  );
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

function StartupStageIcon({
  status,
  compact,
}: Readonly<{
  status: StartupStageStatus;
  compact: boolean;
}>) {
  const size = compact ? "size-3.5" : "size-4";
  if (status === "complete") {
    return <CheckCircle2 className={cn(size, "text-emerald-500")} />;
  }
  if (status === "running") {
    return (
      <Spinner
        size={compact ? "sm" : "md"}
        className="text-blue-500 dark:text-blue-400"
      />
    );
  }
  if (status === "error") {
    return <XCircle className={cn(size, "text-destructive")} />;
  }
  if (status === "skipped") {
    return <Minus className={cn(size, "text-muted-foreground/60")} />;
  }
  return (
    <span
      className={cn(
        "block rounded-full bg-muted-foreground/40",
        compact ? "size-1" : "size-1.5",
      )}
    />
  );
}

function StartupStageRow({
  stage,
  compact,
}: Readonly<{ stage: DocumentStartupStage; compact: boolean }>) {
  return (
    <li
      className={cn(
        "flex min-w-0 items-center gap-3",
        compact ? "py-1.5" : "py-2.5",
      )}
      aria-current={stage.status === "running" ? "step" : undefined}
    >
      <span
        className={cn(
          "flex shrink-0 items-center justify-center",
          compact ? "size-4" : "size-5",
        )}
      >
        <StartupStageIcon status={stage.status} compact={compact} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate font-medium",
            compact ? "text-[0.6875rem]" : "text-xs",
            (stage.status === "pending" || stage.status === "skipped") &&
              "text-muted-foreground",
            stage.status === "error" && "text-destructive",
          )}
        >
          {stage.label}
        </span>
        {!compact && (
          <span className="mt-0.5 block truncate text-[0.625rem] text-muted-foreground">
            {stage.detail}
          </span>
        )}
      </span>
      <span
        className={cn(
          "shrink-0 font-mono uppercase tracking-wide",
          compact ? "text-[0.5625rem]" : "text-[0.625rem]",
          STARTUP_STATUS_TEXT[stage.status],
        )}
      >
        {startupStatusLabel(stage.status)}
      </span>
    </li>
  );
}

function countStagesWithStatus(
  stages: readonly DocumentStartupStage[],
  status: DocumentStartupStage["status"],
): number {
  return stages.filter((stage) => stage.status === status).length;
}

function countSettledStages(stages: readonly DocumentStartupStage[]): number {
  return stages.filter(
    (stage) => stage.status === "complete" || stage.status === "skipped",
  ).length;
}

export function DocumentStartupProgress({
  stages,
  compact = false,
  onCompile,
}: Readonly<{
  stages: DocumentStartupStage[];
  compact?: boolean;
  onCompile?: () => void;
}>) {
  const { t } = useTranslation(["common", "preview"]);
  const recompileKey = useShortcutKey("recompile");
  const activeStage = [...stages]
    .reverse()
    .find((stage) => stage.status === "running");
  const failedStage = stages.find((stage) => stage.status === "error");
  const waitingStage = stages.find((stage) => stage.status === "pending");
  const currentStage = activeStage ?? failedStage ?? waitingStage;
  const completedCount = countSettledStages(stages);
  const runningCount = countStagesWithStatus(stages, "running");
  const queuedCount = countStagesWithStatus(stages, "pending");
  const failedCount = countStagesWithStatus(stages, "error");
  const meta = [
    runningCount > 0
      ? t(($) => $.preview.startup.metaRunning, { stages: runningCount })
      : null,
    queuedCount > 0
      ? t(($) => $.preview.startup.metaQueued, { stages: queuedCount })
      : null,
    failedCount > 0
      ? t(($) => $.preview.startup.metaFailed, { stages: failedCount })
      : null,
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
      className={cn(
        "block w-full text-left text-foreground",
        compact
          ? "max-w-[22rem] rounded-lg bg-background/75 px-3 py-2.5 shadow-sm border border-border/40 backdrop-blur-sm"
          : "max-w-lg",
      )}
      aria-live="polite"
      aria-label={t(($) => $.preview.startup.progressLabel, {
        completed: completedCount,
        total: stages.length,
      })}
    >
      <div className="flex items-center gap-2.5">
        <FileText
          className={cn(
            "shrink-0 text-muted-foreground",
            compact ? "size-3.5" : "size-4",
          )}
        />
        <h2
          className={cn(
            "min-w-0 truncate font-semibold",
            compact ? "text-xs" : "text-sm",
            activeStage && "ai-shimmer",
          )}
        >
          {activeStage ? activeStage.label : inactiveHeading()}
        </h2>
        {activeStage && (
          <span
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-blue-500 motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
        <span
          className={cn(
            "ml-auto shrink-0 font-mono tabular-nums text-muted-foreground",
            compact ? "text-[0.5625rem]" : "text-[0.625rem]",
          )}
        >
          {t(($) => $.preview.startup.doneCount, {
            completed: completedCount,
            total: stages.length,
          })}
        </span>
      </div>

      <div className={cn("flex gap-1", compact ? "mt-2" : "mt-2.5")} aria-hidden="true">
        {stages.map((stage) => (
          <span
            key={stage.id}
            className={cn(
              "h-1 flex-1 rounded-full transition-colors duration-500",
              STARTUP_STATUS_FILL[stage.status],
              stage.status === "running" &&
                "animate-pulse motion-reduce:animate-none",
            )}
          />
        ))}
      </div>

      {meta && (
        <p
          className={cn(
            "mt-1.5 font-mono text-muted-foreground",
            compact ? "text-[0.5625rem]" : "text-[0.625rem]",
          )}
        >
          {meta}
        </p>
      )}

      <ol className={cn("divide-y divide-border/50", compact ? "mt-2" : "mt-3")}>
        {stages.map((stage) => (
          <StartupStageRow key={stage.id} stage={stage} compact={compact} />
        ))}
      </ol>

      {currentStage && compact && (
        <p className="mt-1 truncate text-[0.625rem] text-muted-foreground" title={currentStage.detail}>
          {currentStage.detail}
        </p>
      )}

      {onCompile && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
          <Button size="sm" onClick={onCompile}>
            <Play className="size-3.5" />
            {t(($) => $.preview.startup.compileNow)}
          </Button>
          <span className="text-[0.625rem] text-muted-foreground">
            <Trans
              ns="preview"
              i18nKey={($) => $.preview.startup.orPress}
              values={{ keys: keyText(recompileKey) }}
              components={{
                shortcutKey: (
                  <kbd className="rounded bg-muted px-1.5 py-0.5 font-medium" />
                ),
              }}
            />
          </span>
        </div>
      )}
    </output>
  );
}
