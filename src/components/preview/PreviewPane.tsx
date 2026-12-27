import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSidebarTogglePane } from "@/components/layout/sidebar-toggle-pane";
import { SidebarCollapseToggle } from "@/components/layout/WorkspaceControls";
import { ZenCompileButton } from "@/components/layout/ZenChrome";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { previewIdentity } from "@/lib/compile-checkpoint";
import { holdCompiledBytes } from "@/lib/compiled-pdf";
import { detachPreview, subscribeCompileLogRequests, takeCompileLogRequest } from "@/lib/compile-preview";
import { holdForwardJumps, type PreviewForwardJump } from "@/lib/preview-forward";
import { lazy } from "@/lib/preloadable";
import { loadNamespace } from "@/i18n";
import { isCompileCheckpointApplicable, useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import { useZenStore } from "@/store/zen";
import { LIVE_ENGINE_NAMES, useLivePagesOffered } from "@/features/live-pages/availability";
import { liveEngineOf } from "@/features/live-pages/store";
import type { SurfaceDocument } from "./PdfDocumentSurface";
import { PreviewBody, type PreviewTab } from "./PreviewBody";
import type { PdfReader } from "./use-pdf-reader";

const StoreReviewHost = lazy(
  () =>
    Promise.all([import("./use-pdf-review"), import("@/features/pdf-review/store-port"), loadNamespace("annotations")]).then(([host, port]) => ({
      default: host.reviewHostFor(port.storeReviewPort),
    })),
  { warm: () => useSettingsStore.getState().pdfReview },
);
const MainAnnotationsHost = lazy(
  () =>
    Promise.all([import("./use-pdf-annotations"), import("@/features/pdf-annotations/main-port")]).then(([host, port]) => ({
      default: host.annotationsHostFor(port.mainAnnotationPort),
    })),
  { warm: () => useSettingsStore.getState().pdfReview },
);

const LivePagesSurface = lazy(() => import("./LivePagesSurface").then((module) => ({ default: module.LivePagesSurface })), {
  warm: () => useSettingsStore.getState().livePages,
});

function useCompiledCandidate(): SurfaceDocument | null {
  const pdfBytes = useCompileStore((state) => state.pdfBytes);
  const checkpoint = useCompileStore((state) => state.lastCompileCheckpoint);
  const previous = useRef<SurfaceDocument | null>(null);
  const candidate = useMemo(() => {
    if (!pdfBytes) return null;
    if (!isCompileCheckpointApplicable(checkpoint)) return previous.current;
    return { bytes: pdfBytes, checkpoint, identity: previewIdentity(checkpoint, pdfBytes) };
  }, [checkpoint, pdfBytes]);
  previous.current = candidate;
  useEffect(() => (candidate ? holdCompiledBytes(candidate.bytes) : undefined), [candidate]);
  return candidate;
}

export function PreviewPane({ active = true }: { active?: boolean } = {}) {
  const paneBar = usePaneBar();
  const projectId = useFilesStore((state) => state.projectId);
  const togglePane = useSidebarTogglePane();
  const activeTourId = useTourStore((state) => state.activeTourId);
  const zen = useZenStore((state) => state.active);
  const zenLogsRequested = useZenStore((state) => state.active && state.logsOpen);
  const [tab, setTab] = useState<PreviewTab>("pdf");
  const zenLogsShown = useRef(false);
  const tourTabRef = useRef<PreviewTab | null>(null);
  const candidate = useCompiledCandidate();
  const liveOffered = useLivePagesOffered();
  const liveTabRequested = useCompileStore((state) => state.liveTabRequested);
  const openedRef = useRef<string | null>(null);
  const liveEngine = useFilesStore((state) => liveEngineOf(state.engine.id));
  const live = useMemo(
    () =>
      liveOffered && liveEngine && projectId
        ? {
            engine: LIVE_ENGINE_NAMES[liveEngine],
            render: (reader: PdfReader) => <LivePagesSurface reader={reader} projectId={projectId} active={active} />,
          }
        : null,
    [active, liveEngine, liveOffered, projectId],
  );

  useEffect(() => {
    if (!liveOffered) {
      setTab((current) => (current === "live" ? "pdf" : current));
      return;
    }
    const justOpened = openedRef.current !== projectId;
    openedRef.current = projectId;
    if (liveTabRequested) {
      useCompileStore.getState().liveTabShown();
      setTab("live");
    } else if (justOpened) {
      const opensOnLive = useSettingsStore.getState().previewOpensOn === "live";
      setTab((current) => (opensOnLive ? "live" : current === "live" ? "pdf" : current));
    }
  }, [liveOffered, liveTabRequested, projectId]);

  useEffect(() => {
    const showLog = () => {
      if (takeCompileLogRequest()) setTab("logs");
    };
    showLog();
    return subscribeCompileLogRequests(showLog);
  }, []);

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

  const scrollSync = useSettingsStore((state) => state.scrollSync);
  const setScrollSync = useSettingsStore((state) => state.setScrollSync);
  const scrollSyncFits = useFilesStore(
    (state) => state.engineLoaded && state.engine.capabilities.supports_synctex,
  );

  const releaseForward = useRef<(() => void) | null>(null);
  const onForwardHold = useCallback(
    (hold: ((jump: PreviewForwardJump) => void) | null) => {
      releaseForward.current?.();
      releaseForward.current = hold && projectId ? holdForwardJumps(projectId, hold) : null;
    },
    [projectId],
  );

  return (
    <PreviewBody
      projectId={projectId}
      candidate={candidate}
      resetKey={projectId ?? ""}
      active={active}
      tab={tab}
      setTab={setTab}
      holdTab={activeTourId === "workspace"}
      toolbarStart={!zen && togglePane === "pdf" ? <SidebarCollapseToggle /> : null}
      toolbarEnd={zen ? <ZenCompileButton placement="toolbar" /> : null}
      toolbarProps={{ ...paneBar, className: PANE_BAR_CLASS }}
      scrollSync={scrollSyncFits ? { enabled: scrollSync, setEnabled: setScrollSync } : null}
      rootProps={{
        "data-testid": "preview-pane",
        "data-tour": "project-preview",
        className: "relative flex h-full flex-col bg-background",
      }}
      contentProps={{ "data-tour": "project-preview-content" }}
      onWindow={() => void detachPreview()}
      reviewHost={StoreReviewHost}
      annotationsHost={MainAnnotationsHost}
      onForwardHold={onForwardHold}
      live={live}
    />
  );
}
