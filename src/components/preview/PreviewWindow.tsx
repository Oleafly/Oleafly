import { cn, isMac } from "@/lib/utils";
import { useFullscreen } from "@/lib/use-fullscreen";
import { SquareArrowDownLeftEnter } from "@/components/ui/extra-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CompileControlsView } from "@/components/layout/CompileControls";
import { Button } from "@/components/ui/button";
import { mirrorReviewPort, startReviewMirror } from "@/features/pdf-review/mirror";
import { i18n, loadNamespace, onLocaleApplied } from "@/i18n";
import {
  isCompileSuccessCheckpoint,
  previewIdentity,
  sameCompileOutput,
} from "@/lib/compile-checkpoint";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { type HistoryCommand, inPlainField, runFieldHistory } from "@/lib/field-history";
import { usesNativeDockMenu } from "@/lib/native-dock-shortcuts";
import { PREVIEW_FORWARD_EVENT, type PreviewForwardJump } from "@/lib/preview-forward";
import { usePreviewGeometry } from "@/lib/preview-geometry";
import { type PreviewEnvelope, sendToMain } from "@/lib/preview-protocol";
import {
  envelopeGate,
  PREVIEW_REVEAL_EVENT,
  PREVIEW_SHOW_EVENT,
  type PreviewReveal,
  type PreviewShow,
  previewRequest,
  showPageHere,
} from "@/lib/preview-requests";
import { isPreviewWindowState, type PreviewWindowState } from "@/lib/preview-window";
import { lazy } from "@/lib/preloadable";
import { compiledBytesReplaced, readCompiledOutput } from "@/lib/compiled-pdf";
import { listenHere } from "@/lib/window-events";
import { type PreviewLogWire, receivedWorkspace, type SentLog } from "@/lib/preview-workspace-payload";
import { acceptPreviewState, previewStateKey } from "@/lib/preview-state";
import { shortcutForMain } from "@/lib/preview-shortcuts";
import { type PreviewWorkspace, type PreviewWorkspaceCommand, usePreviewWorkspace } from "@/store/preview-workspace";
import { useSettingsStore } from "@/store/settings";
import { useShortcutStore } from "@/store/shortcuts";
import { useTypstToolchainFor, useTypstToolchainStore } from "@/store/typst-toolchain";
import type { SurfaceDocument } from "./PdfDocumentSurface";
import { PreviewBody, type PreviewTab } from "./PreviewBody";
import { type PreviewHost, PreviewHostContext, useWorkspace } from "./preview-host";
import { useKeepAbove } from "./use-keep-above";

const MirrorReviewHost = lazy(
  () =>
    Promise.all([import("./use-pdf-review"), loadNamespace("annotations")]).then(([host]) => ({
      default: host.reviewHostFor(mirrorReviewPort),
    })),
  { warm: () => useSettingsStore.getState().pdfReview },
);
const WindowAnnotationsHost = lazy(
  () =>
    Promise.all([import("./use-pdf-annotations"), import("@/features/pdf-annotations/window-port")]).then(([host, port]) => ({
      default: host.annotationsHostFor(port.windowAnnotationPort),
    })),
  { warm: () => useSettingsStore.getState().pdfReview },
);

interface InitialPreviewContext {
  projectId: string;
  state: PreviewWindowState | null;
}

function readInitialPreviewContext(): InitialPreviewContext {
  const params = new URLSearchParams(window.location.search);
  const projectId = params.get("project")?.trim() ?? "";
  const serialized = params.get("state");
  if (!serialized || serialized.length > 32_768) {
    return { projectId, state: null };
  }
  try {
    const candidate: unknown = JSON.parse(serialized);
    if (isPreviewWindowState(candidate) && (!projectId || candidate.identity.projectId === projectId)) {
      return { projectId: candidate.identity.projectId, state: candidate };
    }
  } catch {
    // A malformed query payload is ignored and never used to select a file.
  }
  return { projectId, state: null };
}

function windowPreviewHost(projectId: string): PreviewHost {
  return {
    window: true,
    send: (command) => {
      sendToMain(projectId, command).catch(() => {});
    },
    ask: async (command, timeoutMs) => (await previewRequest(projectId, command, timeoutMs)).value,
  };
}

export interface PreviewWindowProps {
  harnessBytes?: Uint8Array;
  disableNativeBridge?: boolean;
}

function WindowCompileControls({ projectId, onDockBack }: Readonly<{ projectId: string; onDockBack: () => void }>) {
  const { t } = useTranslation(["shell", "ai"]);
  const workspace = useWorkspace((current) => current);
  const command = (request: PreviewWorkspaceCommand) => sendToMain(projectId, request);
  const typstToolchain = useTypstToolchainFor(workspace?.engine);
  const refreshTypstToolchain = useTypstToolchainStore((s) => s.refresh);
  const fullscreen = useFullscreen();
  return (
    <div
      data-tauri-drag-region
      className={cn("flex min-h-12 shrink-0 items-center gap-2 border-b px-2 py-1", isMac && !fullscreen && "pl-[78px]")}
    >
      <CompileControlsView
        engine={workspace?.engine ?? LATEX_ENGINE}
        engineLoaded={workspace?.engineLoaded ?? false}
        setEngine={(engine, flavor) => command({ action: "engine", engine, flavor })}
        status={workspace?.status ?? "idle"}
        compileRevision={workspace?.compileRevision ?? 0}
        recompile={(options) => command({ action: "compile", fromScratch: options?.fromScratch })}
        stopCompile={() => command({ action: "stop" })}
        timing={workspace?.autoCompile ? "auto" : "manual"}
        setTiming={(timing) => void command({ action: "auto-compile", value: timing !== "manual" })}
        compileMode={workspace?.compileMode ?? "normal"}
        setCompileMode={(value) => void command({ action: "compile-mode", value })}
        checkSyntaxBeforeCompile={workspace?.checkSyntaxBeforeCompile ?? true}
        setCheckSyntaxBeforeCompile={(value) => void command({ action: "syntax-check", value })}
        stopOnFirstError={workspace?.stopOnFirstError ?? null}
        stopOnErrorByDefault={workspace?.stopOnErrorByDefault ?? false}
        setStopOnFirstError={(value) => void command({ action: "stop-on-error", value })}
        blockedReason={workspace?.noMainDocument ? t(($) => $.shell.openedFolder.noMain) : null}
        systemTexLocked={workspace?.systemTexLocked ?? false}
        onTrustForSystemTex={() => void command({ action: "trust-folder" })}
        typstToolchain={typstToolchain}
        setTypstVersion={(version) => command({ action: "typst-version", version })}
        setTypstOptions={(update) => command({ action: "typst-options", ...update })}
        typstVariant={workspace?.typstVariant ?? null}
        setTypstVariant={(variant) => void command({ action: "typst-variant", variant })}
        livePreview={workspace?.livePreview}
        setCodeExecution={(allow) => command({ action: "code-execution", value: allow })}
        onCompilerOptions={() => void command({ action: "compiler-options" })}
        onOptionsOpen={() => {
          if (workspace?.engine.id === "typst") void refreshTypstToolchain();
        }}
      />
      <Button size="sm" variant="ghost" className="ml-auto" data-testid="preview-reattach" onClick={onDockBack}>
        <SquareArrowDownLeftEnter aria-hidden />
        {t(($) => $.ai.shell.dockBack)}
      </Button>
    </div>
  );
}

export function PreviewWindow({ harnessBytes, disableNativeBridge = false }: Readonly<PreviewWindowProps> = {}) {
  const keepAbove = useKeepAbove();
  const native = !disableNativeBridge && isTauri();
  const [initialContext] = useState(readInitialPreviewContext);
  const [projectId, setProjectId] = useState(initialContext.projectId);
  const [compileState, setCompileState] = useState<PreviewWindowState | null>(initialContext.state);
  const [harnessDocument] = useState<SurfaceDocument | null>(() =>
    harnessBytes ? { bytes: harnessBytes, checkpoint: null, identity: previewIdentity(null, harnessBytes) } : null,
  );
  const [document, setDocument] = useState<SurfaceDocument | null>(harnessDocument);
  const [artifactFailure, setArtifactFailure] = useState<string | null>(null);
  const [artifactRetry, setArtifactRetry] = useState(0);
  const [resets, setResets] = useState(0);
  const [mainReloads, setMainReloads] = useState(0);
  const [tab, setTab] = useState<PreviewTab>("pdf");
  const host = useMemo(() => windowPreviewHost(projectId), [projectId]);
  usePreviewGeometry(projectId, native);
  const projectIdRef = useRef(projectId);
  const compileStateRef = useRef(compileState);
  const documentRef = useRef(document);
  const artifactLoadGenerationRef = useRef(0);
  const projectStateRevisionRef = useRef(initialContext.state?.projectStateRevision ?? 0);
  const holdRef = useRef<((jump: PreviewForwardJump) => void) | null>(null);
  projectIdRef.current = projectId;
  compileStateRef.current = compileState;
  documentRef.current = document;
  const compileBlocked = usePreviewWorkspace(
    (state) => Boolean(state.snapshot?.noMainDocument) || !(state.snapshot?.engineLoaded ?? false),
  );
  const compileBlockedRef = useRef(compileBlocked);
  compileBlockedRef.current = compileBlocked;

  useEffect(() => {
    if (!native) return;
    const fieldHistory = (command: HistoryCommand) => () => {
      if (inPlainField(window.document.activeElement)) runFieldHistory(window.document, command);
    };
    const offs = [listenHere("menu://undo", fieldHistory("undo")), listenHere("menu://redo", fieldHistory("redo"))];
    return () => {
      for (const off of offs) void off.then((unlisten) => unlisten());
    };
  }, [native]);

  useEffect(() => {
    if (!native) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const id = shortcutForMain(event, useShortcutStore.getState().bindings, usesNativeDockMenu());
      if (!id) return;
      event.preventDefault();
      if (id === "recompile" && compileBlockedRef.current) return;
      void sendToMain(projectIdRef.current, { action: "shortcut", id }).catch(() => {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [native]);

  const clearDocument = useCallback(() => {
    ++artifactLoadGenerationRef.current;
    compileStateRef.current = null;
    documentRef.current = null;
    setCompileState(null);
    setDocument(null);
    setArtifactFailure(null);
    setResets((count) => count + 1);
  }, []);

  const retargetProject = useCallback(
    (nextProjectId: string) => {
      const normalized = nextProjectId.trim();
      if (!normalized || normalized.length > 4_096) return;
      ++artifactLoadGenerationRef.current;
      compileStateRef.current = null;
      setCompileState(null);
      setArtifactFailure(null);
      if (projectIdRef.current !== normalized) {
        projectIdRef.current = normalized;
        setProjectId(normalized);
        setTab("pdf");
        clearDocument();
      }
    },
    [clearDocument],
  );

  const acceptCompileState = useCallback(
    (candidate: unknown) => {
      const shown = {
        projectId: projectIdRef.current,
        state: compileStateRef.current,
        displayed: documentRef.current?.checkpoint ?? null,
        projectStateRevision: projectStateRevisionRef.current,
      };
      const accepted = acceptPreviewState(candidate, shown);
      if (isPreviewWindowState(candidate) && candidate.projectStateRevision >= shown.projectStateRevision) {
        projectStateRevisionRef.current = candidate.projectStateRevision;
      }
      if (!accepted) return;
      if (accepted.identity.projectId !== projectIdRef.current) retargetProject(accepted.identity.projectId);
      compileStateRef.current = accepted;
      setCompileState(accepted);
      setArtifactFailure(null);
    },
    [retargetProject],
  );

  useEffect(() => {
    const setWorkspace = (snapshot: PreviewWorkspace | null) => usePreviewWorkspace.setState({ snapshot });
    setWorkspace(null);
    if (!native || !projectId) return;
    let disposed = false;
    let held: SentLog | null = null;
    let resyncing = false;
    let followed = false;
    const gate = envelopeGate();
    const off = listenHere<Partial<PreviewWorkspace & PreviewLogWire>>("preview:workspace", ({ payload }) => {
      if (disposed || !payload) return;
      const verdict = gate(payload);
      if (verdict === "version" || verdict === "stale") return;
      if (verdict === "reset" && followed) setMainReloads((count) => count + 1);
      followed = true;
      const received = receivedWorkspace(payload, projectId, verdict === "reset" ? null : held);
      held = received.held;
      if (received.gap && !resyncing) void sendToMain(projectId, { action: "ready" }).catch(() => {});
      resyncing = received.gap;
      const { workspace } = received;
      if (!workspace) return;
      setWorkspace(workspace);
      if (workspace.previewState?.identity?.projectId === projectId) acceptCompileState(workspace.previewState);
    });
    void off.then(() => {
      if (!disposed) void sendToMain(projectId, { action: "ready" }).catch(() => {});
    });
    return () => {
      disposed = true;
      setWorkspace(null);
      void off.then((unlisten) => unlisten());
    };
  }, [projectId, native, acceptCompileState]);

  useEffect(() => {
    void mainReloads;
    if (!native || !projectId) return;
    return startReviewMirror(projectId);
  }, [projectId, native, mainReloads]);

  useEffect(() => {
    if (disableNativeBridge) return;
    const showGate = envelopeGate();
    const forwardGate = envelopeGate();
    const offShow = listenHere<PreviewShow>(PREVIEW_SHOW_EVENT, ({ payload }) => {
      if (payload?.projectId !== projectIdRef.current) return;
      const verdict = showGate(payload);
      if (verdict === "version" || verdict === "stale") return;
      setTab(payload.tab === "logs" ? "logs" : "pdf");
    });
    const revealGate = envelopeGate();
    const offReveal = listenHere<PreviewReveal>(PREVIEW_REVEAL_EVENT, ({ payload }) => {
      if (payload?.projectId !== projectIdRef.current || typeof payload.reveal !== "string") return;
      const verdict = revealGate(payload);
      if (verdict === "version" || verdict === "stale") return;
      setTab("pdf");
      void showPageHere(payload.page, payload.waitMs).then((ok) =>
        sendToMain(payload.projectId, { action: "revealed", reveal: payload.reveal, ok }).catch(() => {}),
      );
    });
    const offForward = listenHere<Partial<PreviewForwardJump & PreviewEnvelope> | null>(PREVIEW_FORWARD_EVENT, ({ payload }) => {
      if (
        !payload?.hit ||
        !Number.isInteger(payload.hit.page) ||
        payload.projectId !== projectIdRef.current ||
        !isCompileSuccessCheckpoint(payload.checkpoint)
      ) {
        return;
      }
      const verdict = forwardGate(payload);
      if (verdict === "version" || verdict === "stale") return;
      holdRef.current?.({
        projectId: payload.projectId,
        checkpoint: payload.checkpoint,
        hit: payload.hit,
        spot: payload.spot ?? null,
        typst: payload.typst === true,
      });
    });
    const offRefresh = listenHere<unknown>("preview:refresh", (event) => acceptCompileState(event.payload));
    const offProject = listenHere<unknown>("preview:project", ({ payload }) => {
      if (payload && typeof payload === "object" && "projectId" in payload && typeof payload.projectId === "string") {
        retargetProject(payload.projectId);
      }
    });
    const offProjectState = listen<{ projectId?: string; revision?: number }>("project-state-changed", (event) => {
      const revision = event.payload?.revision;
      if (
        event.payload?.projectId !== projectIdRef.current ||
        typeof revision !== "number" ||
        !Number.isSafeInteger(revision) ||
        revision <= projectStateRevisionRef.current
      ) {
        return;
      }
      projectStateRevisionRef.current = revision;
      clearDocument();
    });
    return () => {
      ++artifactLoadGenerationRef.current;
      for (const off of [offShow, offReveal, offForward, offRefresh, offProject, offProjectState]) void off.then((unlisten) => unlisten());
    };
  }, [acceptCompileState, clearDocument, disableNativeBridge, retargetProject]);

  useEffect(() => {
    if (disableNativeBridge) return;
    void artifactRetry;
    const checkpoint = compileState?.checkpoint ?? null;
    if (!compileState || !checkpoint || checkpoint.projectId !== projectId) return;
    if (sameCompileOutput(documentRef.current?.checkpoint ?? null, checkpoint)) return;
    const generation = ++artifactLoadGenerationRef.current;
    const expectedStateKey = previewStateKey(compileState);
    const stillWanted = () =>
      generation === artifactLoadGenerationRef.current &&
      projectIdRef.current === checkpoint.projectId &&
      compileStateRef.current !== null &&
      previewStateKey(compileStateRef.current) === expectedStateKey;
    setArtifactFailure(null);
    void (async () => {
      try {
        const bytes = await readCompiledOutput(checkpoint.projectId, checkpoint.outputId);
        if (!stillWanted()) return;
        if (!bytes) {
          throw new Error("The compiled artifact changed before this window could verify it.");
        }
        const next = { bytes, checkpoint, identity: previewIdentity(checkpoint, bytes) };
        compiledBytesReplaced(documentRef.current?.bytes ?? null, bytes);
        documentRef.current = next;
        setDocument(next);
      } catch {
        if (stillWanted()) setArtifactFailure(i18n.t(($) => $.preview.window.artifactFailure));
      }
    })();
    return () => {
      if (generation === artifactLoadGenerationRef.current) ++artifactLoadGenerationRef.current;
    };
  }, [artifactRetry, compileState, disableNativeBridge, projectId]);

  const projectName = usePreviewWorkspace((state) => (state.snapshot?.projectId === projectId ? state.snapshot.projectName : ""));
  useEffect(() => {
    if (!isTauri() || !projectName) return;
    const apply = () => {
      getCurrentWindow()
        .setTitle(i18n.t(($) => $.shell.windows.preview, { title: projectName }))
        .catch(() => {});
    };
    apply();
    return onLocaleApplied(apply);
  }, [projectName]);

  const onForwardHold = useCallback((hold: ((jump: PreviewForwardJump) => void) | null) => {
    holdRef.current = hold;
  }, []);
  const dockBack = () => void getCurrentWindow().close();
  const source = useMemo(
    () => ({ failure: artifactFailure, retry: () => setArtifactRetry((value) => value + 1) }),
    [artifactFailure],
  );

  return (
    <PreviewHostContext.Provider value={host}>
      <PreviewBody
        projectId={projectId || null}
        candidate={document}
        resetKey={`${projectId}:${resets}`}
        tab={tab}
        setTab={setTab}
        header={disableNativeBridge ? null : <WindowCompileControls projectId={projectId} onDockBack={dockBack} />}
        rootProps={{
          "data-testid": "detached-preview-window",
          className: "flex h-screen flex-col bg-background text-foreground",
        }}
        detached
        onWindow={dockBack}
        keepAbove={keepAbove}
        reviewHost={disableNativeBridge ? null : MirrorReviewHost}
        annotationsHost={disableNativeBridge ? null : WindowAnnotationsHost}
        source={source}
        scrollTestId="detached-preview-scroll"
        onForwardHold={onForwardHold}
      />
    </PreviewHostContext.Provider>
  );
}
