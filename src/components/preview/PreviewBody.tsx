import { type ComponentType, type HTMLAttributes, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { FileText } from "lucide-react";
import type { PdfLoadState } from "@/components/pdf/PdfViewer";
import { Button } from "@/components/ui/button";
import { OpeningIndicator } from "@/components/ui/opening-indicator";
import { toolbarUnits, useAvailableWidth } from "@/components/ui/toolbar-overflow";
import { Tooltip } from "@/components/ui/tooltip";
import { present } from "@/features/presentation/launch";
import { i18n } from "@/i18n";
import { decodeAppError, describeError } from "@/lib/app-error";
import { sameCompileOutput } from "@/lib/compile-checkpoint";
import { holdCompiledBytes } from "@/lib/compiled-pdf";
import { downloadBytes } from "@/lib/download-blob";
import { logError } from "@/lib/log";
import { pickSavePath } from "@/lib/native-file-dialog";
import { notebookOutput } from "@/lib/notebook-engines";
import { opensWithoutRunningCode } from "@/lib/open-compile";
import { basename, exportFileStem, UNSAFE_FILE_NAME_CHARACTERS } from "@/lib/path-utils";
import { revealInDir, saveFileBase64, uint8ToBase64, writeBytesFile } from "@/lib/tauri";
import { notifyError, toast } from "@/lib/toast";
import { cn, FROSTED } from "@/lib/utils";
import { lazy, preloadIntent } from "@/lib/preloadable";
import { useSettingsStore } from "@/store/settings";
import { CompileOfferButton } from "./CompileOfferButton";
import { openHtmlInBrowser } from "./open-compiled-html";
import { PdfZoomBar } from "./PdfZoomBar";
import { PdfDocumentSurface, type SurfaceDocument } from "./PdfDocumentSurface";
import { PdfStateMessage } from "./PdfStateMessage";
import { PdfSettingsButton, PdfShowToolbarButton, PdfToolbarControls, type PdfWindowToggle } from "./PdfToolbarControls";
import { usePreviewHost, useWorkspace } from "./preview-host";
import { PreviewLogActions } from "./PreviewLogActions";
import { COMPILE_LOG_INTENT, type PreviewMode, PreviewModes } from "./PreviewModes";
import { PreviewStartupProgress, StaleTooltipLabel } from "./preview-startup";
import { readPreviewZoom, writePreviewZoom } from "./preview-zoom";
import { SavePreviewDialog } from "./SavePreviewDialog";
import type { PdfAnnotationsHostProps, PdfAnnotationsView } from "./use-pdf-annotations";
import { useForwardJumps } from "./use-forward-jump";
import {
  INITIAL_PDF_LOAD_STATE,
  INITIAL_PDF_OUTLINE_STATE,
  INITIAL_PDF_SEARCH_STATE,
  useHtmlDarkMode,
  type PdfReader,
  usePdfReader,
} from "./use-pdf-reader";
import type { PdfReviewHostProps, PdfReviewView } from "./use-pdf-review";
import { currentOutputId, usePdfSync } from "./use-pdf-sync";
import { copyOutputPath, savePdfToProject, saveWebPage, webPageName } from "./web-page-output";
import type { PreviewForwardJump } from "@/lib/preview-forward";

const HtmlOutputPanel = lazy(() =>
  import("./HtmlOutputPanel").then((module) => ({ default: module.HtmlOutputPanel })),
);
const LogPane = lazy(() => import("@/components/editor/LogPane").then((module) => ({ default: module.LogPane })), {
  intent: COMPILE_LOG_INTENT,
});

const PREVIEW_DOWNLOAD_TOAST_KEY = "preview-download";
const LOAD_IN_FLIGHT_WAIT_MS = 700;

export type PreviewTab = PreviewMode;

export interface PreviewSource {
  failure: string | null;
  retry: () => void;
}

export interface PreviewBodyProps {
  projectId: string | null;
  candidate: SurfaceDocument | null;
  resetKey: string;
  active?: boolean;
  tab: PreviewTab;
  setTab: (tab: PreviewTab) => void;
  holdTab?: boolean;
  header?: ReactNode;
  toolbarStart?: ReactNode;
  toolbarEnd?: ReactNode;
  toolbarProps?: HTMLAttributes<HTMLDivElement>;
  rootProps: HTMLAttributes<HTMLDivElement> & { "data-testid": string; "data-tour"?: string };
  contentProps?: HTMLAttributes<HTMLDivElement> & { "data-tour"?: string };
  detached?: boolean;
  onWindow: () => void;
  keepAbove?: PdfWindowToggle | null;
  scrollSync?: PdfWindowToggle | null;
  reviewHost: ComponentType<PdfReviewHostProps> | null;
  annotationsHost: ComponentType<PdfAnnotationsHostProps> | null;
  source?: PreviewSource;
  scrollTestId?: string;
  onForwardHold?: (hold: ((jump: PreviewForwardJump) => void) | null) => void;
  /** Draws the live pages, where the document has them. */
  live?: { readonly engine: string; readonly render: (reader: PdfReader) => ReactNode } | null;
}

export function trimEdgeCharacter(value: string, character: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === character) start += 1;
  while (end > start && value[end - 1] === character) end -= 1;
  return value.slice(start, end);
}

function useBodyWorkspace() {
  return {
    status: useWorkspace((workspace) => workspace?.status ?? "idle"),
    errors: useWorkspace((workspace) => workspace?.errors ?? null),
    logCleared: useWorkspace((workspace) => workspace?.logCleared === true),
    compileTimeMs: useWorkspace((workspace) => workspace?.compileTimeMs ?? null),
    offered: useWorkspace((workspace) => workspace?.offer != null),
    failureReason: useWorkspace((workspace) => workspace?.failureReason ?? null),
    lastAttemptIdentity: useWorkspace((workspace) => workspace?.lastAttemptIdentity ?? null),
    htmlOutput: useWorkspace((workspace) => workspace?.htmlOutput ?? null),
    autoCompile: useWorkspace((workspace) => workspace?.autoCompile ?? false),
    engine: useWorkspace((workspace) => workspace?.engine ?? null),
    compileTarget: useWorkspace((workspace) => workspace?.compileTarget ?? null),
    projectName: useWorkspace((workspace) => workspace?.projectName ?? ""),
    mainDoc: useWorkspace((workspace) => workspace?.mainDoc ?? ""),
    noMainDocument: useWorkspace((workspace) => workspace?.noMainDocument === true),
    projectKind: useWorkspace((workspace) => workspace?.projectKind ?? ""),
    pageSavable: useWorkspace((workspace) => workspace?.pageSavable === true),
    canCompose: useWorkspace((workspace) => workspace?.canCompose === true),
    fastCompile: useWorkspace((workspace) => workspace?.compileMode === "fast"),
    checkpoint: useWorkspace((workspace) => workspace?.checkpoint ?? null),
    checkpointCurrent: useWorkspace((workspace) => workspace?.checkpointCurrent === true),
    syncTex: useWorkspace((workspace) => workspace?.syncTex === true),
    hasPdf: useWorkspace((workspace) => workspace?.hasPdf === true),
    known: useWorkspace((workspace) => workspace !== null),
  };
}

const NO_ERRORS: never[] = [];
const MODE_LABELS_FROM = 912;

export function PreviewBody(props: Readonly<PreviewBodyProps>) {
  const { projectId, candidate, resetKey, active = true, tab, setTab, holdTab = false, source } = props;
  const { t } = useTranslation(["common", "preview", "shell"]);
  const host = usePreviewHost();
  const model = useBodyWorkspace();
  const { live = null } = props;
  const liveShown = tab === "live" && live !== null;
  const status = model.status;
  const errors = model.errors ?? NO_ERRORS;
  const isImage = model.projectKind === "image" || model.projectKind === "diagram";
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pdfReloadGeneration, setPdfReloadGeneration] = useState(0);
  const [hasRendered, setHasRendered] = useState(false);
  const [viewerDocument, setViewerDocument] = useState<SurfaceDocument | null>(null);
  const [retainedLoadFailure, setRetainedLoadFailure] = useState<string | null>(null);
  const pendingZoomProjectRef = useRef<string | null>(null);
  const [review, setReview] = useState<PdfReviewView | null>(null);
  const [annotations, setAnnotations] = useState<PdfAnnotationsView | null>(null);
  const bar = useAvailableWidth();
  const pageHidden = review?.dock?.fill;
  const reader = usePdfReader({
    positionKey: projectId,
    hasDocument: viewerDocument !== null || liveShown,
    surfaceKey: liveShown ? "live" : tab === "pdf" ? (viewerDocument?.bytes ?? null) : null,
    active,
    keyboard: tab !== "logs",
    pageHidden,
    showPage: review?.toolbar?.showPage,
    onUserZoom: () => {
      pendingZoomProjectRef.current = projectId;
    },
  });
  const {
    rootRef,
    pdfRef,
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
    shownPages,
    chooseLayout,
    setRotation,
    rotationPending,
    setRotationPending,
    rotateClockwise,
    inverted,
    setInverted,
    screenReaderMode,
    setScreenReaderMode,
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
    searchState,
    setSearchState,
    outlineOpen,
    setOutlineOpen,
    setOutlineState,
    pdfLoadState,
    setPdfLoadState,
    setPdfPassword,
    passwordDraft,
    setPasswordDraft,
    markLoadState,
    markPage,
    isFs,
    fsToolbarHidden,
    setFsToolbarHidden,
    toggleFullscreen,
  } = reader;
  const lastReadyDocumentRef = useRef<SurfaceDocument | null>(null);
  const releaseLastReadyRef = useRef<(() => void) | null>(null);
  const keepLastReady = useCallback((ready: SurfaceDocument | null) => {
    if (lastReadyDocumentRef.current === ready) return;
    releaseLastReadyRef.current?.();
    releaseLastReadyRef.current = ready ? holdCompiledBytes(ready.bytes) : null;
    lastReadyDocumentRef.current = ready;
  }, []);
  useEffect(() => () => keepLastReady(null), [keepLastReady]);
  useEffect(() => (viewerDocument ? holdCompiledBytes(viewerDocument.bytes) : undefined), [viewerDocument]);
  const rejectedDocumentIdentitiesRef = useRef(new Set<string>());
  const logsUntilPdf = useRef(false);
  const adoptedRef = useRef<{ candidate: SurfaceDocument | null } | null>(null);
  const waitingSinceRef = useRef<number | null>(null);
  const [overdue, setOverdue] = useState<SurfaceDocument | null>(null);

  useEffect(() => {
    void resetKey;
    preloadIntent(COMPILE_LOG_INTENT);
    keepLastReady(null);
    adoptedRef.current = null;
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
    setSaveOpen(false);
  }, [resetKey, keepLastReady, setPasswordDraft, setPdfPassword, setOutlineState, setRotationPending, setRotation, setSearchState, setPdfLoadState, setSearchInput, setScreenReaderMode]);

  const loadInFlight =
    viewerDocument !== null &&
    pdfLoadState.status === "loading" &&
    pdfLoadState.documentIdentity === viewerDocument.identity;

  useEffect(() => {
    if (!active) return;
    if (adoptedRef.current?.candidate === candidate) return;
    if (candidate && loadInFlight && overdue !== candidate) {
      const now = performance.now();
      waitingSinceRef.current ??= now;
      const left = LOAD_IN_FLIGHT_WAIT_MS - (now - waitingSinceRef.current);
      if (left > 0) {
        const timer = setTimeout(() => setOverdue(candidate), left);
        return () => clearTimeout(timer);
      }
    }
    waitingSinceRef.current = null;
    adoptedRef.current = { candidate };
    if (!candidate) {
      if (!lastReadyDocumentRef.current) setViewerDocument(null);
      return;
    }
    if (rejectedDocumentIdentitiesRef.current.has(candidate.identity)) return;
    setViewerDocument((current) =>
      current?.identity === candidate.identity && current.bytes === candidate.bytes ? current : candidate,
    );
    setPdfLoadState({
      status: "loading",
      documentIdentity: candidate.identity,
      message: i18n.t(($) => $.preview.viewer.loadingLatest),
    });
    // The live pages keep their own count, search and outline while a new PDF loads behind them.
    if (!liveShown) {
      setSearchState(INITIAL_PDF_SEARCH_STATE);
      setOutlineState({ status: "loading", items: [] });
      if (!lastReadyDocumentRef.current) {
        setPage(1);
        setNumPages(0);
      }
    }
    setPdfPassword("");
    setPasswordDraft("");
    setRetainedLoadFailure(null);
  }, [active, candidate, liveShown, loadInFlight, overdue, setPasswordDraft, setPage, setOutlineState, setPdfLoadState, setSearchState, setPdfPassword, setNumPages]);

  const holdForward = useForwardJumps(viewerDocument, pdfLoadState);
  const { onForwardHold } = props;
  useEffect(() => {
    if (!onForwardHold || !active) return;
    onForwardHold(holdForward);
    return () => onForwardHold(null);
  }, [active, holdForward, onForwardHold]);

  const displayedCheckpoint = viewerDocument?.checkpoint ?? null;
  const pdfIsCurrent =
    viewerDocument !== null &&
    displayedCheckpoint !== null &&
    model.checkpointCurrent &&
    sameCompileOutput(displayedCheckpoint, model.checkpoint);
  const pdfIsStale = viewerDocument !== null && !pdfIsCurrent && model.known;
  const pdfIsPartial = displayedCheckpoint?.outputKind === "partial";
  const displayedBytes = viewerDocument?.bytes ?? null;
  const shownHtml = model.htmlOutput;
  const htmlBuiltAt = shownHtml?.builtAt ?? null;
  const htmlEngine = notebookOutput(model.engine) === "html";
  const opensUnbuilt =
    htmlBuiltAt === null &&
    model.lastAttemptIdentity === null &&
    model.engine !== null &&
    opensWithoutRunningCode(model.engine, model.autoCompile);
  const showHtmlOutput =
    projectId !== null &&
    !model.noMainDocument &&
    (htmlBuiltAt !== null ||
      (htmlEngine &&
        !opensUnbuilt &&
        model.compileTarget === model.mainDoc &&
        !displayedBytes &&
        status !== "error" &&
        status !== "unavailable"));
  const pageShown = showHtmlOutput && shownHtml !== null;
  const savablePage = pageShown && model.pageSavable;
  const htmlDark = useHtmlDarkMode();
  const pdfSync = usePdfSync({
    projectId,
    available: isTauri() && !isImage && (!showHtmlOutput || (savablePage && shownHtml?.mainDocument === model.mainDoc)),
    outputId: currentOutputId(displayedCheckpoint, pdfIsCurrent && !pdfIsPartial),
    fastCompile: model.fastCompile,
    page: showHtmlOutput,
  });
  const syncTexAvailable = displayedCheckpoint !== null && model.syncTex && sameCompileOutput(displayedCheckpoint, model.checkpoint);
  const staleSyncTexAvailable = pdfIsStale && syncTexAvailable;
  const pdfReview = useSettingsStore((state) => state.pdfReview);
  const shownBytes = showHtmlOutput ? null : displayedBytes;
  const targetUnbuilt =
    model.known &&
    projectId !== null &&
    !model.noMainDocument &&
    !showHtmlOutput &&
    status !== "compiling" &&
    displayedCheckpoint?.mainDocument !== model.compileTarget &&
    (model.lastAttemptIdentity === null
      ? model.engine !== null && opensWithoutRunningCode(model.engine, model.autoCompile)
      : model.lastAttemptIdentity.mainDocument !== model.compileTarget);
  const staleAnnouncement = displayedCheckpoint
    ? t(($) => $.preview.stale.explanation)
    : t(($) => $.preview.stale.noIdentity);
  const sourceFailure = source?.failure ?? null;
  const partialMade = model.checkpoint?.outputKind === "partial" && !sourceFailure;
  const pdfArriving = candidate !== null || partialMade;
  const shownFailure = retainedLoadFailure ?? sourceFailure;
  const recompile = () => host.send({ action: "compile" });
  const startupProgress = (
    <PreviewStartupProgress
      inputs={{
        projectActive: projectId !== null,
        hasPdfCandidate: candidate !== null || model.hasPdf,
        viewerIdentity: viewerDocument?.identity ?? null,
        pdfCurrent: pdfIsCurrent,
        pdfLoadState,
        retainedLoadFailure,
      }}
    />
  );
  useEffect(() => {
    if (!displayedBytes && !liveShown) {
      setNumPages(0);
      setPage(1);
    }
  }, [displayedBytes, liveShown, setPage, setNumPages]);

  const autoFitProjectRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (autoFitProjectRef.current === projectId) return;
    const remembered = readPreviewZoom(projectId);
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
    const remembered = readPreviewZoom(projectId);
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
    writePreviewZoom(target, { scale, fitMode });
  }, [fitMode, projectId, scale]);

  const exportBaseName = () => exportFileStem(model.projectName, isImage ? "figure" : "document");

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
        host.send({ action: "refresh-files" });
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
        filters: [{ name: isImage ? t(($) => $.preview.download.pngFilter) : "PDF", extensions: [extension] }],
      });
      if (!destination) return;
      await writeBytesFile(destination, uint8ToBase64(exportBytes));
      showDownloadSaved(destination, basename(destination) || (isImage ? "image.png" : "document.pdf"));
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
      keepLastReady(current);
      rejectedDocumentIdentitiesRef.current.delete(current.identity);
      if (current === candidate) setRetainedLoadFailure(null);
      return;
    }
    if (next.status !== "invalid" && next.status !== "unavailable" && next.status !== "error" && next.status !== "empty") {
      return;
    }
    const lastReady = lastReadyDocumentRef.current;
    if (!lastReady || lastReady.identity === current.identity) return;
    rejectedDocumentIdentitiesRef.current.add(current.identity);
    setRetainedLoadFailure(
      t(($) => $.preview.viewer.retainedFailure, {
        detail: next.message ?? t(($) => $.preview.viewer.retainedFailureDetail),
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
    if (holdTab || liveShown) return;
    if (targetUnbuilt) setTab("pdf");
    else if (status === "error" && !displayedBytes && !pdfArriving) {
      logsUntilPdf.current = true;
      setTab("logs");
    } else if (status === "success" || (status === "error" && partialMade && logsUntilPdf.current)) {
      logsUntilPdf.current = false;
      setTab("pdf");
    }
  }, [holdTab, liveShown, displayedBytes, partialMade, pdfArriving, status, targetUnbuilt, setTab]);

  const pickTab = (next: PreviewTab) => {
    logsUntilPdf.current = false;
    setTab(next);
  };

  const hasError = status === "error" || status === "unavailable" || errors.some((error) => error.kind === "error");
  const pageAnnouncement = (): string =>
    numPages > 0 ? t(($) => $.preview.a11y.page, { page, total: numPages }) : "";
  const shownAnnouncement = (): string => {
    if (pdfIsPartial) return `${t(($) => $.preview.partial.badge)}. ${partialExplanation}`;
    if (pdfIsStale) return t(($) => $.preview.a11y.stale, { explanation: staleAnnouncement });
    return pageAnnouncement();
  };
  const pdfLoadFailureTitle = (): string => {
    if (pdfLoadState.status === "invalid") return t(($) => $.preview.viewer.invalidTitle);
    if (pdfLoadState.status === "empty") return t(($) => $.preview.viewer.emptyTitle);
    if (pdfLoadState.status === "unavailable") return t(($) => $.preview.viewer.unavailableTitle);
    return t(($) => $.preview.viewer.loadFailedTitle);
  };
  const emptyPreviewMessage = (): string => {
    if (model.noMainDocument) return t(($) => $.shell.openedFolder.noMain);
    if (status === "unavailable") return model.failureReason ?? t(($) => $.preview.empty.compileUnavailable);
    return model.failureReason ?? t(($) => $.preview.empty.compileFailed);
  };
  const downloadActionLabel = (): string => {
    if (isImage) return t(($) => $.preview.actions.downloadImage);
    if (pdfIsPartial) return t(($) => $.preview.actions.downloadPartialPdf);
    if (pdfIsStale) return t(($) => $.preview.actions.downloadStalePdf);
    return t(($) => $.preview.actions.downloadPdf);
  };

  const exportShownPage = () => {
    if (!pageShown || model.engine?.id !== "quarto") return undefined;
    return () => host.send({ action: "export-page-pdf", mainDocument: shownHtml.mainDocument });
  };

  const copyPathFor = () => {
    if (!projectId || !isTauri()) return undefined;
    if (pageShown) return () => void copyOutputPath(projectId, shownHtml.mainDocument, true);
    const shownDocument = displayedCheckpoint?.mainDocument;
    if (!shownBytes || !shownDocument) return undefined;
    return () => void copyOutputPath(projectId, shownDocument, false);
  };

  const startSave = () => {
    const base = isImage
      ? trimEdgeCharacter((model.projectName || "figure").replace(UNSAFE_FILE_NAME_CHARACTERS, "-"), "-") || "figure"
      : exportBaseName();
    let extension = "pdf";
    if (isImage) extension = "png";
    if (showHtmlOutput) extension = "html";
    setSaveName(`${base}.${extension}`);
    setSaveOpen(true);
  };

  const logActions = tab === "logs" && (hasError || model.offered);
  const chromeHidden = isFs && fsToolbarHidden;
  const roomy = toolbarUnits(bar.availableWidth) >= MODE_LABELS_FROM;
  const renderPreviewToolbar = () => (
    <div
      {...props.toolbarProps}
      ref={bar.containerRef}
      className={cn(
        "flex min-h-9 shrink-0 items-center gap-1 border-b px-2 [&_button]:shrink-0",
        FROSTED,
        props.toolbarProps?.className,
        chromeHidden && "hidden",
      )}
    >
      {props.toolbarStart}
      <PreviewModes
        mode={tab}
        onModeChange={pickTab}
        compact={!roomy}
        live={live?.engine ?? null}
        status={status}
        errors={model.logCleared ? NO_ERRORS : errors}
        compileTimeMs={model.compileTimeMs}
      />
      {logActions && (
        <PreviewLogActions
          onAskAi={hasError ? () => host.send({ action: "ask-ai" }) : null}
          onOffer={() => {
            logsUntilPdf.current = true;
          }}
        />
      )}
      {tab !== "logs" && (
        <PdfToolbarControls
          live={liveShown}
          reviewView={liveShown ? null : (review?.toolbar?.view ?? null)}
          isImage={isImage}
          hasDocument={liveShown ? numPages > 0 : !!shownBytes || pageShown}
          numPages={numPages}
          webPage={showHtmlOutput}
          page={page}
          pageInput={pageInput}
          setPageInput={setPageInput}
          jumpToPage={jumpToPage}
          pdfRef={pdfRef}
          layout={layout}
          shownPages={liveShown ? [page] : shownPages}
          setLayout={chooseLayout}
          outlineOpen={outlineOpen}
          setOutlineOpen={setOutlineOpen}
          searchOpen={searchOpen}
          setSearchOpen={setSearchOpen}
          searchInputRef={searchInputRef}
          setSearchInput={setSearchInput}
          exporting={exporting}
          exportDisplayedPreview={liveShown ? undefined : showHtmlOutput ? exportShownPage() : () => void exportDisplayedPreview()}
          downloadActionLabel={showHtmlOutput ? undefined : downloadActionLabel}
          pdfSync={pdfSync}
          annotations={liveShown ? null : (annotations?.toolbar ?? null)}
          pageHidden={liveShown ? false : pageHidden}
          onSave={liveShown || (showHtmlOutput && !savablePage) ? undefined : startSave}
          onCopyPath={liveShown ? undefined : copyPathFor()}
          inverted={showHtmlOutput ? htmlDark.shown : inverted}
          setInverted={showHtmlOutput ? htmlDark.setShown : setInverted}
          screenReaderMode={screenReaderMode}
          setScreenReaderMode={setScreenReaderMode}
          rotationPending={rotationPending}
          onRotate={rotateClockwise}
          isFs={isFs}
          setFsToolbarHidden={setFsToolbarHidden}
          toggleFullscreen={toggleFullscreen}
          detached={props.detached}
          onWindow={props.onWindow}
          keepAbove={props.keepAbove}
          scrollSync={props.scrollSync}
          onOpenInBrowser={
            showHtmlOutput && htmlBuiltAt !== null && projectId
              ? () => void openHtmlInBrowser(projectId, shownHtml?.mainDocument)
              : undefined
          }
          onPresent={liveShown ? undefined : (mode) =>
            void present({
              projectId,
              mode,
              page,
              mainDoc: model.mainDoc || displayedCheckpoint?.mainDocument || null,
              typst: model.engine?.source_format === "typst",
            })
          }
        />
      )}
      <PdfSettingsButton onClick={() => host.send({ action: "pdf-settings" })}>{props.toolbarEnd}</PdfSettingsButton>
    </div>
  );

  const partialExplanation = [
    t(($) => $.preview.partial.explanation),
    pdfIsStale ? t(($) => $.preview.partial.edited) : "",
  ]
    .filter(Boolean)
    .join(" ");
  const outputMarker = () => {
    if (pdfIsPartial && !shownFailure) {
      return {
        testId: "preview-partial-badge",
        text: t(($) => $.preview.partial.badge),
        label: t(($) => $.preview.partial.badgeLabel),
        tooltip: `${partialExplanation} ${t(($) => $.preview.partial.openLog)}`,
        dot: "bg-destructive",
        onClick: () => pickTab("logs"),
      };
    }
    if (!pdfIsStale && !shownFailure) return null;
    return {
      testId: "preview-stale-badge",
      text: t(($) => $.preview.stale.badge),
      label: t(($) => $.preview.stale.badgeLabel),
      tooltip: (
        <StaleTooltipLabel
          checkpoint={displayedCheckpoint}
          pdfIsStale={pdfIsStale}
          retainedLoadFailure={shownFailure}
          syncTexAvailable={staleSyncTexAvailable}
        />
      ),
      dot: "bg-amber-500 dark:bg-amber-400",
      onClick: sourceFailure && source ? source.retry : recompile,
    };
  };
  const renderOutputMarker = () => {
    const marker = outputMarker();
    if (!marker) return null;
    return (
      <div className={cn("absolute bottom-3 z-30", annotations?.toolbar?.panelOpen ? "right-[21rem]" : "right-3")}>
        <Tooltip label={marker.tooltip} side="left">
          <button
            type="button"
            onClick={marker.onClick}
            data-testid={marker.testId}
            aria-label={marker.label}
            className="flex h-7 items-center justify-center gap-1.5 rounded-full border border-neutral-300 bg-neutral-100 px-2.5 text-[0.6875rem] font-semibold text-neutral-700 shadow-sm transition-colors hover:bg-neutral-200 dark:border-neutral-700 dark:bg-[#181818] dark:text-neutral-300 dark:hover:bg-[#222222]"
          >
            <span aria-hidden="true" className={cn("size-1.5 rounded-full", marker.dot)} />
            {marker.text}
          </button>
        </Tooltip>
      </div>
    );
  };

  const pdfLoadMessage =
    pdfLoadState.status === "loading" ? (
      startupProgress
    ) : (
      <PdfStateMessage
        kind="error"
        title={pdfLoadFailureTitle()}
        detail={pdfLoadState.message ?? t(($) => $.preview.viewer.loadFailedDetail)}
        onRetry={retryPdfLoad}
      />
    );

  const renderUnbuiltTarget = () => (
    <div className="space-y-3 text-center text-muted-foreground" data-testid="preview-target-unbuilt">
      <FileText className="mx-auto size-10 opacity-30" />
      <p className="max-w-xs text-sm">
        {t(($) => $.preview.empty.notCompiled, { name: basename(model.compileTarget ?? "") })}
      </p>
      <Button size="sm" onClick={recompile}>
        {t(($) => $.preview.startup.compileNow)}
      </Button>
    </div>
  );

  const renderFailedPreview = () => (
    <div className="space-y-3 text-center text-muted-foreground">
      <FileText className="mx-auto size-10 opacity-30" />
      <p className="max-w-xs text-sm" role={model.noMainDocument ? undefined : "alert"}>
        {emptyPreviewMessage()}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {model.noMainDocument ? null : (
          <Button size="sm" onClick={recompile}>
            {t(($) => $.preview.actions.retryCompile)}
          </Button>
        )}
        <CompileOfferButton placement="preview" />
      </div>
    </div>
  );

  const emptyPreviewBody = () => {
    if (targetUnbuilt) return renderUnbuiltTarget();
    if (model.noMainDocument || status === "error" || status === "unavailable") return renderFailedPreview();
    if (sourceFailure && source) {
      return (
        <PdfStateMessage
          kind="error"
          title={t(($) => $.preview.viewer.loadFailedTitle)}
          detail={sourceFailure}
          onRetry={source.retry}
        />
      );
    }
    return startupProgress;
  };

  const renderHtmlOutput = () => (
    <div className="h-full bg-sidebar">
      {projectId && (
        <Suspense fallback={<OpeningIndicator />}>
          <HtmlOutputPanel
            projectId={projectId}
            mainDocument={shownHtml?.mainDocument}
            builtAt={htmlBuiltAt}
            compiling={status === "compiling"}
            onCompile={recompile}
            inverted={htmlDark.shown}
          />
        </Suspense>
      )}
    </div>
  );

  const renderFallbackPreview = () =>
    showHtmlOutput ? (
      renderHtmlOutput()
    ) : (
      <div className="flex h-full flex-col items-center justify-center bg-sidebar px-6">{emptyPreviewBody()}</div>
    );

  const pageShownHere = tab === "pdf" && Boolean(displayedBytes) && viewerDocument !== null && !showHtmlOutput;

  return (
    <div
      {...props.rootProps}
      ref={rootRef}
      tabIndex={-1}
      data-preview-layout={layout}
      data-preview-inverted={inverted ? "true" : "false"}
      data-preview-page={page}
      data-preview-review={review?.toolbar?.view.choice}
    >
      {chromeHidden && <PdfShowToolbarButton onShow={() => setFsToolbarHidden(false)} />}
      {props.header ? <div className={cn(chromeHidden && "hidden")}>{props.header}</div> : null}
      {renderPreviewToolbar()}

      <div {...props.contentProps} className="relative min-h-0 flex-1 overflow-hidden">
        {tab === "logs" ? (
          <Suspense fallback={<OpeningIndicator />}>
            <LogPane />
          </Suspense>
        ) : null}
        <PdfDocumentSurface
          review={review}
          annotationsView={annotations}
          onReview={setReview}
          onAnnotations={setAnnotations}
          reader={reader}
          projectId={projectId}
          document={viewerDocument}
          shown={pageShownHere}
          reloadKey={pdfReloadGeneration}
          isImage={isImage}
          reviewHost={pdfReview ? props.reviewHost : null}
          annotations={props.annotationsHost ? { annotate: pdfReview, comment: model.canCompose, host: props.annotationsHost } : null}
          hasRendered={hasRendered}
          onLoadStateChange={handlePdfLoadState}
          onInverse={
            syncTexAvailable && displayedCheckpoint
              ? (pageNumber, x, y, word, wordContext) =>
                  host.send({ action: "inverse", page: pageNumber, x, y, word, wordContext, checkpoint: displayedCheckpoint })
              : undefined
          }
          onPageChange={(current, total) => {
            markPage(current, total);
            host.send({ action: "preview-page", page: current });
          }}
          onPickView={() => setTab("pdf")}
          onSubmitPassword={submitPdfPassword}
          loadMessage={pdfLoadMessage}
          crashFallback={
            <PdfStateMessage
              kind="error"
              title={t(($) => $.preview.viewer.crashedTitle)}
              detail={t(($) => $.preview.viewer.crashedDetail)}
              onRetry={retryPdfLoad}
            />
          }
          scrollTestId={props.scrollTestId}
        >
          {renderOutputMarker()}
          {showHtmlOutput || pageHidden ? null : (
            <PdfZoomBar
              scale={scale}
              setScale={setScale}
              setClampedScale={setClampedScale}
              userZoom={userZoom}
              fitPreview={fitPreview}
              disabled={!pageShownHere}
              detached={props.detached}
            />
          )}
        </PdfDocumentSurface>
        {tab === "pdf" && !pageShownHere ? renderFallbackPreview() : null}
        {liveShown ? (
          <Suspense fallback={<OpeningIndicator />}>
            {live.render(reader)}
            <PdfZoomBar
              scale={scale}
              setScale={setScale}
              setClampedScale={setClampedScale}
              userZoom={userZoom}
              fitPreview={fitPreview}
              disabled={numPages === 0}
              detached={props.detached}
            />
          </Suspense>
        ) : null}
        <div className="sr-only" aria-live="polite">
          {liveShown ? pageAnnouncement() : shownAnnouncement()}
          {searchState.status === "success" && searchInput.trim()
            ? ` ${t(($) => $.preview.a11y.searchResult, { current: searchState.current, total: searchState.total })}`
            : ""}
        </div>
      </div>

      <SavePreviewDialog
        saveOpen={saveOpen}
        closeSave={() => setSaveOpen(false)}
        isImage={isImage}
        webPage={showHtmlOutput}
        pdfIsStale={pdfIsStale}
        pdfIsPartial={pdfIsPartial}
        saveName={saveName}
        setSaveName={setSaveName}
        saving={saving}
        hasDocument={!!displayedBytes || pageShown}
        submitSavePdf={submitSavePdf}
      />
    </div>
  );
}
