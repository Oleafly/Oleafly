import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import type { CompileError, CompileResult, LogDiagnostic } from "@oleafly/backend-port";

const mocks = vi.hoisted(() => ({
  latexEngineInfo: vi.fn(),
  tlmgrInstall: vi.fn(),
  tlmgrInstallMissing: vi.fn(),
  toastInfo: vi.fn(),
  toastError: vi.fn(),
  infoUnique: vi.fn((_key: string, _message: string, _action?: unknown, _sticky?: boolean) => 0),
  errorUnique: vi.fn((_key: string, _message: string, _action?: unknown, _sticky?: boolean) => 0),
  dismiss: vi.fn(),
  notifyError: vi.fn(),
  logError: vi.fn(),
  reportFileSaveFailure: vi.fn(),
  projectCompatibilityFindings: vi.fn((_projectId: string): unknown[] => []),
  texDistributionGapNotice: vi.fn((_projectId: string): string | null => null),
  fileListeners: new Set<(state: unknown) => void>(),
  refreshPackages: vi.fn(),
  engineInstalling: false,
  engineInfo: null as { latexmk_blocker?: { code: string; params: Record<string, string> } | null } | null,
  engineRefresh: vi.fn(async () => {}),
  engineInstall: vi.fn(async () => {}),
  queueCompileAfterInstall: vi.fn(),
  events: new Map<string, (event: { payload: string }) => void>(),
  listen: vi.fn(
    async (name: string, handler: (event: { payload: string }) => void) => {
      mocks.events.set(name, handler);
      return () => mocks.events.delete(name);
    },
  ),
  listenHere: vi.fn((name: string, handler: (event: { payload: string }) => void) => mocks.listen(name, handler)),
  compileProject: vi.fn(),
  readCompiledPdf: vi.fn(),
  validateCompileFingerprint: vi.fn(),
  readFileContent: vi.fn(),
  cancelCompile: vi.fn(),
  clearBuildDir: vi.fn(),
  notifyCompileSucceeded: vi.fn(),
  refreshPreviewWindow: vi.fn(),
  gitPreparePublish: vi.fn(),
  ensurePandoc: vi.fn(),
  installTypstVersion: vi.fn(),
  setTypstVersion: vi.fn(),
  refreshEngine: vi.fn(),
  saveAllDirty: vi.fn(),
  readProjectSources: vi.fn(),
  settings: {
    offline: false,
  },
  index: {
    texts: {
      "main.tex": "\\documentclass{article}\n",
    } as Record<string, string>,
    filesystemEpoch: 0,
    loaded: true,
  },
  files: {
    projectId: "project" as string | null,
    activePath: "main.tex" as string | null,
    mainDoc: "main.tex",
    mainDecision: "auto" as "auto" | "ask" | "no_main",
    engine: null as unknown,
    engineLoaded: true,
    engineError: null as string | null,
    loading: false,
    manifestHome: "library",
    tree: [{ path: "main.tex", is_dir: false }],
    files: {
      "main.tex": {
        content: "\\documentclass{article}\n",
        dirty: false,
      },
    } as Record<string, { content: string; dirty: boolean }>,
    saveAllDirty: vi.fn(),
    setTypstVersion: vi.fn(),
    setEngine: vi.fn(),
    refreshEngine: vi.fn(),
  },
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  withEventListener: (await importOriginal<typeof import("@/lib/tauri")>()).withEventListener,
  latexEngineInfo: mocks.latexEngineInfo,
  tlmgrInstall: mocks.tlmgrInstall,
  tlmgrInstallMissing: mocks.tlmgrInstallMissing,
  compileProject: mocks.compileProject,
  readCompiledPdf: mocks.readCompiledPdf,
  validateCompileFingerprint: mocks.validateCompileFingerprint,
  readFileContent: mocks.readFileContent,
  cancelCompile: mocks.cancelCompile,
  clearBuildDir: mocks.clearBuildDir,
  gitPreparePublish: mocks.gitPreparePublish,
}));
vi.mock("@/features/pandoc", () => ({ ensurePandoc: mocks.ensurePandoc }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@/lib/window-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/window-events")>()),
  listenHere: mocks.listenHere,
}));
vi.mock("@/store/files", () => ({
  engineErrorMessage: (reason: string) => `engine error: ${reason}`,
  engineSwitchToastKey: (projectId: string) => `engine-switch:${projectId}`,
  projectCompatibilityFindings: mocks.projectCompatibilityFindings,
  reportFileSaveFailure: mocks.reportFileSaveFailure,
  texDistributionGapNotice: mocks.texDistributionGapNotice,
  useFilesStore: {
    getState: () => mocks.files,
    subscribe: (listener: (state: unknown) => void) => {
      mocks.fileListeners.add(listener);
      return () => mocks.fileListeners.delete(listener);
    },
  },
}));
vi.mock("@/store/project-index", () => {
  const candidateSourcePaths = () =>
    [
      ...new Set([
        ...mocks.files.tree
          .filter((entry) => !entry.is_dir)
          .map((entry) => entry.path),
        mocks.files.mainDoc,
      ]),
    ].sort();
  return {
    candidateSourcePaths,
    currentProjectSourcePaths: () =>
      candidateSourcePaths().filter((path) => !path.endsWith(".yml") || path in mocks.index.texts),
    projectFilesystemEpoch: () => mocks.index.filesystemEpoch,
    projectSourcesIndexed: () => mocks.index.loaded,
    readIndexSources: mocks.readProjectSources,
    useIndexStore: { getState: () => mocks.index },
  };
});
vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => mocks.settings } }));
vi.mock("@/lib/toast", () => ({
  notifyError: mocks.notifyError,
  toast: {
    error: mocks.toastError,
    info: mocks.toastInfo,
    infoUnique: mocks.infoUnique,
    errorUnique: mocks.errorUnique,
    dismiss: mocks.dismiss,
  },
}));
vi.mock("@/store/typst-toolchain", () => ({
  useTypstToolchainStore: { getState: () => ({ installVersion: mocks.installTypstVersion }) },
}));
vi.mock("@/store/engine", () => ({
  duringPackageOperation: (run: () => Promise<unknown>) => run(),
  useEngineStore: {
    getState: () => ({
      refreshPackages: mocks.refreshPackages,
      installing: mocks.engineInstalling,
      info: mocks.engineInfo,
      refresh: mocks.engineRefresh,
      install: mocks.engineInstall,
      queueCompileAfterInstall: mocks.queueCompileAfterInstall,
    }),
  },
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/lib/preview-window", () => ({
  refreshPreviewWindow: mocks.refreshPreviewWindow,
}));
vi.mock("@/lib/cross-window", () => ({
  currentCompileProducerId: () => "test-window",
  notifyCompileSucceeded: mocks.notifyCompileSucceeded,
}));
const formatting = vi.hoisted(() => ({ formatActiveBeforeSave: vi.fn() }));
vi.mock("@/components/editor/cm/language-service-format", () => formatting);

import { importCompatFinding } from "@oleafly/latex";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import enErrors from "@/i18n/locales/en/errors.json" with { type: "json" };
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { APP_ERROR_PREFIX } from "@/lib/app-error";
import { useProjectAvailabilityStore } from "@/store/project-availability";
import { SaveFlushError } from "@/store/save-flush-error";
import { installCollabEditorPort, useCollabEditorGate } from "@/lib/collab-live-bridge";
import {
  acceptCompileOffer,
  beginCompileRequestIdentity,
  clearFolderPause,
  compileLogCleared,
  compileIsBusy,
  compileSaveFailureReason,
  downloadMissingTypst,
  endTinytexWait,
  failureOutsideSource,
  installMissingTex,
  switchToDefaultTypst,
  switchToTectonic,
  installerNotices,
  isCompileCheckpointCurrent,
  offerPackagesForTaggedCompile,
  reportCompileSaveFailure,
  saveAllForCompile,
  stopOutdatedAutomaticCompile,
  stopRunningCompileQuietly,
  useCompileStore,
  type CompileOffer,
} from "./compile";
import {
  dismissEngineHint,
  expectEngineChoiceOnOpen,
  useEnginePickerStore,
} from "@/store/engine-picker";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import {
  createCompileSuccessCheckpoint,
  fingerprintCompileOutput,
  shownCheckpoint,
  shownPdfBytes,
  shownSources,
} from "@/lib/compile-checkpoint";
import { useStopOnErrorStore } from "@/store/stop-on-error";
import { CHANGED_COMPILED_PDF } from "@/lib/compiled-pdf";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function checkpoint(bytes: Uint8Array, outputRevision: number) {
  return createCompileSuccessCheckpoint({
    projectId: "project",
    mainDocument: "main.tex",
    outputKind: "standard",
    producerId: "remote-window",
    outputRevision,
    outputId: fingerprintCompileOutput(bytes),
    previousCompletedAt: 100,
    now: 100 + outputRevision,
  });
}

let toastId = 0;

function notifyFiles(): void {
  for (const listener of [...mocks.fileListeners]) listener(mocks.files);
}

beforeEach(() => {
  mocks.infoUnique.mockReset().mockImplementation(() => ++toastId);
  mocks.errorUnique.mockReset().mockImplementation(() => ++toastId);
  mocks.dismiss.mockReset();
  mocks.toastInfo.mockReset();
  mocks.toastError.mockReset();
  mocks.notifyError.mockReset();
  mocks.logError.mockReset();
  mocks.reportFileSaveFailure.mockReset();
  mocks.projectCompatibilityFindings.mockReset().mockReturnValue([]);
  mocks.texDistributionGapNotice.mockReset().mockReturnValue(null);
  mocks.fileListeners.clear();
  mocks.events.clear();
  mocks.listen.mockClear();
  mocks.listenHere.mockClear();
  mocks.compileProject.mockReset();
  mocks.readCompiledPdf.mockReset();
  mocks.validateCompileFingerprint.mockReset().mockResolvedValue(null);
  mocks.readFileContent.mockReset().mockResolvedValue("\\documentclass{article}\n");
  mocks.cancelCompile.mockReset().mockResolvedValue(true);
  mocks.clearBuildDir.mockReset().mockResolvedValue(undefined);
  mocks.notifyCompileSucceeded.mockReset();
  mocks.refreshPreviewWindow.mockReset();
  mocks.gitPreparePublish.mockReset().mockResolvedValue(undefined);
  mocks.ensurePandoc.mockReset().mockResolvedValue(true);
  mocks.saveAllDirty.mockReset().mockResolvedValue(undefined);
  mocks.installTypstVersion.mockReset().mockResolvedValue(true);
  mocks.setTypstVersion.mockReset().mockResolvedValue(undefined);
  mocks.refreshEngine.mockReset().mockResolvedValue(undefined);
  mocks.files.setTypstVersion = mocks.setTypstVersion;
  mocks.files.refreshEngine = mocks.refreshEngine;
  mocks.readProjectSources.mockReset().mockImplementation(
    async (_projectId: string, paths: readonly string[]) => ({
      texts: Object.fromEntries(
        paths.map((path) => [
          path,
          mocks.files.files[path]?.content ??
            mocks.index.texts[path] ??
            "",
        ]),
      ),
      unreadable: new Set<string>(),
    }),
  );
  mocks.files.saveAllDirty = mocks.saveAllDirty;
  mocks.files.projectId = "project";
  mocks.files.activePath = "main.tex";
  mocks.files.mainDoc = "main.tex";
  mocks.files.mainDecision = "auto";
  mocks.files.engine = LATEX_ENGINE;
  mocks.files.engineLoaded = true;
  mocks.files.engineError = null;
  mocks.files.loading = false;
  mocks.files.tree = [{ path: "main.tex", is_dir: false }];
  mocks.files.manifestHome = "library";
  mocks.files.files = {
    "main.tex": {
      content: "\\documentclass{article}\n",
      dirty: false,
    },
  };
  mocks.index.texts = {
    "main.tex": "\\documentclass{article}\n",
  };
  mocks.index.filesystemEpoch = 0;
  mocks.index.loaded = true;
  mocks.settings.offline = false;
  useProjectAnalysisStore.getState().reset();
  useProjectAnalysisStore.getState().activateProject({
    projectId: "project",
    projectRevision: 0,
    languageServiceGeneration: 0,
  });
  useCompileStore.getState().reset();
  useCompileStore.setState({
    compileMode: "normal",
    checkSyntaxBeforeCompile: true,
    stopOnFirstError: false,
  });
  useStopOnErrorStore.setState({ selections: {} });
});

describe("compile output lifecycle", () => {
  it("coalesces bursty compiler output so WebKit gets a paint frame", async () => {
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
    const compile = deferred<{
      ok: boolean;
      has_pdf: boolean;
      output_id: null;
      output_revision: null;
      log: string;
      errors: never[];
      synctex_path: null;
      out_dir: null;
      compile_time_ms: number;
    }>();
    mocks.compileProject.mockReturnValue(compile.promise);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    try {
      const compiling = useCompileStore.getState().recompile();
      await vi.waitFor(() => expect(mocks.events.has("compile:log")).toBe(true));
      expect(mocks.listenHere).toHaveBeenCalledWith("compile:log", expect.any(Function));

      mocks.events.get("compile:log")?.({ payload: "first\n" });
      mocks.events.get("compile:log")?.({ payload: "second\n" });
      mocks.events.get("compile:log")?.({ payload: "third\n" });

      expect(frames).toHaveLength(1);
      expect(useCompileStore.getState().log).toBe("");
      frames[0](16);
      expect(useCompileStore.getState().log).toBe("first\nsecond\nthird\n");

      compile.resolve({
        ok: false,
        has_pdf: false,
        output_id: null,
        output_revision: null,
        log: "first\nsecond\nthird\n",
        errors: [],
        synctex_path: null,
        out_dir: null,
        compile_time_ms: 12,
      });
      await compiling;
      expect(mocks.events.has("compile:log")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("timestamps and broadcasts the exact verified successful output", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: 7,
      log: "ok",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 12,
    });
    mocks.readCompiledPdf.mockResolvedValue(bytes.buffer);
    useCompileStore.setState({ lastCompiledAt: 123 });

    await useCompileStore.getState().recompile();

    const state = useCompileStore.getState();
    expect(state.status).toBe("success");
    expect(state.pdfBytes).toEqual(bytes);
    expect(state.lastCompiledAt).toBeGreaterThan(123);
    expect(state.lastCompileCheckpoint).toEqual(
      expect.objectContaining({
        version: 1,
        projectId: "project",
        mainDocument: "main.tex",
        outputKind: "standard",
        producerId: "test-window",
        outputRevision: 7,
        outputId: fingerprintCompileOutput(bytes),
        completedAt: state.lastCompiledAt,
      }),
    );
    expect(mocks.notifyCompileSucceeded).toHaveBeenCalledTimes(1);
    expect(mocks.notifyCompileSucceeded).toHaveBeenCalledWith(
      state.lastCompileCheckpoint,
    );
  });

  it("does not create a Git commit after a successful compile", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: 7,
      log: "ok",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 12,
    });
    mocks.readCompiledPdf.mockResolvedValue(bytes.buffer);

    await useCompileStore.getState().recompile();

    expect(mocks.gitPreparePublish).not.toHaveBeenCalled();
  });

  it("restores preview and SyncTeX freshness after source text is exactly reverted", async () => {
    const original = "\\documentclass{article}\n";
    const bytes = new Uint8Array([1, 2, 3]);
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: 7,
      log: "ok",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 12,
    });
    mocks.readCompiledPdf.mockResolvedValue(bytes.buffer);

    await useCompileStore.getState().recompile();
    const checkpoint =
      useCompileStore.getState().lastCompileCheckpoint;
    expect(isCompileCheckpointCurrent(checkpoint)).toBe(true);

    mocks.files.files["main.tex"].content = `${original}abc`;
    mocks.files.files["main.tex"].dirty = true;
    mocks.index.texts["main.tex"] = `${original}abc`;
    useProjectAnalysisStore.getState().setProjectRevision(1);
    expect(isCompileCheckpointCurrent(checkpoint)).toBe(false);

    mocks.files.files["main.tex"].content = original;
    mocks.index.texts["main.tex"] = original;
    useProjectAnalysisStore.getState().setProjectRevision(2);
    expect(isCompileCheckpointCurrent(checkpoint)).toBe(true);
  });

  it("restores freshness across a project filesystem invalidation only when a recompile finds nothing to build", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: 7,
      log: "ok",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 12,
    });
    mocks.readCompiledPdf.mockResolvedValue(bytes.buffer);

    await useCompileStore.getState().recompile();
    const checkpoint =
      useCompileStore.getState().lastCompileCheckpoint;
    mocks.index.filesystemEpoch++;
    useProjectAnalysisStore.getState().setProjectRevision(1);

    expect(isCompileCheckpointCurrent(checkpoint)).toBe(false);

    mocks.readCompiledPdf.mockClear();
    await useCompileStore.getState().recompile();
    expect(mocks.readCompiledPdf).not.toHaveBeenCalled();
    expect(isCompileCheckpointCurrent(useCompileStore.getState().lastCompileCheckpoint)).toBe(true);
  });

  it("releases intent when the engine is unloaded so a loaded retry can compile", async () => {
    mocks.files.engineLoaded = false;
    await useCompileStore.getState().recompile();
    mocks.files.engineLoaded = true;
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledOnce();
  });

  it("waits for a loading engine and compiles once it is ready, without a toast", async () => {
    mocks.files.engineLoaded = false;
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });
    await useCompileStore.getState().recompile();
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("unavailable");
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.fileListeners.size).toBe(1);
    notifyFiles();
    expect(mocks.compileProject).not.toHaveBeenCalled();
    mocks.files.engineLoaded = true;
    notifyFiles();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    expect(mocks.fileListeners.size).toBe(0);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
  });

  it("drops the queued compile when another project opens before the engine loads", async () => {
    mocks.files.engineLoaded = false;
    await useCompileStore.getState().recompile();
    mocks.files.projectId = "another-project";
    notifyFiles();
    expect(mocks.fileListeners.size).toBe(0);
    mocks.files.engineLoaded = true;
    notifyFiles();
    await vi.dynamicImportSettled();
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("keeps an engine that failed to load in the status and the log", async () => {
    mocks.files.engineLoaded = false;
    mocks.files.engineError = "loadFailed";
    for (let attempt = 0; attempt < 3; attempt++) {
      await useCompileStore.getState().recompile();
    }
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: "engine error: loadFailed",
    });
    expect(mocks.logError).toHaveBeenCalledWith("compile", "engine error: loadFailed");
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.fileListeners.size).toBe(0);
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });
  it("keeps the last good PDF visible while a new compile runs", async () => {
    let rejectCompile: ((reason: Error) => void) | undefined;
    mocks.compileProject.mockReturnValue(new Promise((_resolve, reject) => { rejectCompile = reject; }));
    useCompileStore.setState({ pdfBytes: new Uint8Array([1]), lastCompiledAt: 123 });
    const running = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalled());
    expect(useCompileStore.getState().pdfBytes).toEqual(new Uint8Array([1]));
    expect(useCompileStore.getState().lastCompiledAt).toBe(123);
    rejectCompile?.(new Error("stop"));
    await running;
  });

  it("keeps the last good PDF when compilation throws", async () => {
    mocks.compileProject.mockRejectedValue(new Error("compiler unavailable"));
    useCompileStore.setState({ pdfBytes: new Uint8Array([1]), lastCompiledAt: 123 });
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("error");
    expect(useCompileStore.getState().pdfBytes).toEqual(new Uint8Array([1]));
    expect(useCompileStore.getState().lastCompiledAt).toBe(123);
  });

  it("normalizes unsupported Typst offline mode before IPC", async () => {
    mocks.files.mainDoc = "main.typ";
    mocks.files.engine = {
      ...LATEX_ENGINE,
      id: "typst",
      label: "Typst",
      source_format: "typst",
      main_document: "main.typ",
      source_extensions: ["typ"],
      capabilities: { ...LATEX_ENGINE.capabilities, supports_offline: false },
    };
    mocks.settings.offline = true;
    mocks.compileProject.mockResolvedValue({
      ok: false, has_pdf: false, log: "", errors: [], synctex_path: null,
      out_dir: null, compile_time_ms: 1,
    });
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledWith(
      "project",
      "main.typ",
      false,
      false,
      false,
      null,
    );
    expect(useCompileStore.getState().log).toContain("Typst does not expose an offline compiler mode");
  });

  it("explains a Typst package that is not cached when compiling offline", async () => {
    mocks.files.mainDoc = "main.typ";
    mocks.files.engine = {
      ...LATEX_ENGINE,
      id: "typst",
      label: "Typst",
      source_format: "typst",
      main_document: "main.typ",
      source_extensions: ["typ"],
      capabilities: { ...LATEX_ENGINE.capabilities, supports_offline: true },
    };
    mocks.settings.offline = true;
    const message =
      "failed to download package (https://packages.typst.org/preview/cetz-0.4.2.tar.gz: Connection refused)";
    mocks.compileProject.mockResolvedValue({
      ok: false, has_pdf: false, log: "", synctex_path: null, out_dir: null, compile_time_ms: 1,
      errors: [{ line: 1, file: "main.typ", message, kind: "error", explanation: null }],
    });
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledWith("project", "main.typ", true, false, false, null);
    const [explained] = useCompileStore.getState().errors;
    expect(explained.message).toBe(message);
    expect(explained.explanation).toBe(
      enCore.compile.typstPackage.offlineNotCached.replace("{{spec}}", "@preview/cetz:0.4.2"),
    );
  });

  it.each(["typst", "calepin"])(
    "replaces the compiler's English package message on %s projects",
    async (engineId) => {
      mocks.files.mainDoc = "main.typ";
      mocks.files.engine = {
        ...LATEX_ENGINE,
        id: engineId,
        label: "Typst",
        source_format: "typst",
        main_document: "main.typ",
        source_extensions: ["typ"],
      };
      const message =
        "failed to download package (https://packages.typst.org/preview/cetz-0.4.2.tar.gz: Connection refused)";
      mocks.compileProject.mockResolvedValue({
        ok: false, has_pdf: false, log: "", synctex_path: null, out_dir: null, compile_time_ms: 1,
        errors: [{
          line: 1,
          file: "main.typ",
          message,
          kind: "error",
          explanation: "English explanation from the compiler",
          code: "typst.package",
        }],
      });
      await useCompileStore.getState().recompile();
      const [explained] = useCompileStore.getState().errors;
      expect(explained.explanation).toBe(
        enCore.compile.typstPackage.downloadFailed.replace("{{spec}}", "@preview/cetz:0.4.2"),
      );
    },
  );

  it("names the real switch when system TeX refuses a shell command", async () => {
    mocks.files.engine = { ...LATEX_ENGINE, id: "latexmk" };
    const message =
      "minted syntax highlighting needs to run an outside program, which this project does not allow.";
    mocks.compileProject.mockResolvedValue({
      ok: false, has_pdf: false, log: "", synctex_path: null, out_dir: null, compile_time_ms: 1,
      errors: [{
        line: null,
        file: null,
        message,
        kind: "error",
        explanation: "English explanation from the compiler",
        code: "tex.shell_escape_denied_minted",
      }],
    });
    await useCompileStore.getState().recompile();
    const [explained] = useCompileStore.getState().errors;
    expect(explained.message).toBe(message);
    expect(explained.explanation).toBe(
      enErrors.tex.shell_escape_denied_minted.replace("{{setting}}", enShell.shellCommands.allow),
    );
  });

  it("names the font a crashed Tectonic was looking for", async () => {
    const message = "the compiler crashed (SIGSEGV) before it finished, so this log ends early";
    mocks.compileProject.mockResolvedValue({
      ok: false, has_pdf: false, log: "", synctex_path: null, out_dir: null, compile_time_ms: 1,
      errors: [
        {
          line: 5,
          file: "main.tex",
          message,
          kind: "error",
          explanation: "English explanation from the compiler",
          code: "tex.compiler_crashed_font",
          params: { font: "Fira Sans Light" },
        },
        {
          line: null,
          file: null,
          message,
          kind: "error",
          explanation: "English explanation from the compiler",
          code: "tex.compiler_crashed",
        },
      ],
    });
    await useCompileStore.getState().recompile();
    const [font, generic] = useCompileStore.getState().errors;
    expect(font.explanation).toBe(
      enErrors.tex.compiler_crashed_font.replace("{{font}}", "Fira Sans Light"),
    );
    expect(font.line).toBe(5);
    expect(generic.explanation).toBe(enErrors.tex.compiler_crashed);
  });

  it("keeps the compiler's explanation for an error code the app does not know", async () => {
    mocks.files.engine = { ...LATEX_ENGINE, id: "latexmk" };
    mocks.compileProject.mockResolvedValue({
      ok: false, has_pdf: false, log: "", synctex_path: null, out_dir: null, compile_time_ms: 1,
      errors: [{
        line: null,
        file: null,
        message: "something new went wrong",
        kind: "error",
        explanation: "English explanation from the compiler",
        code: "tex.not_a_known_code",
      }],
    });
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().errors[0].explanation).toBe(
      "English explanation from the compiler",
    );
  });

  it("stops safely when the Markdown Pandoc install flow is unavailable", async () => {
    mocks.files.mainDoc = "main.md";
    mocks.files.engine = {
      ...LATEX_ENGINE,
      id: "markdown",
      label: "Markdown (Pandoc)",
      source_format: "markdown",
      main_document: "main.md",
      source_extensions: ["md", "markdown"],
      capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "pandoc", supports_offline: false, supports_synctex: false, supports_isolated_compile: false },
    };
    mocks.ensurePandoc.mockResolvedValue(false);
    await useCompileStore.getState().recompile();
    expect(mocks.ensurePandoc).toHaveBeenCalledExactlyOnceWith({ notify: true });
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState().status).toBe("unavailable");
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(mocks.ensurePandoc).toHaveBeenLastCalledWith({ notify: false });
  });

  it("revalidates the captured project after awaiting Markdown installation", async () => {
    mocks.files.mainDoc = "main.md";
    mocks.files.engine = { ...LATEX_ENGINE, id: "markdown", label: "Markdown (Pandoc)", source_format: "markdown", main_document: "main.md", source_extensions: ["md"], capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "pandoc" } };
    let finish: ((value: boolean) => void) | undefined;
    mocks.ensurePandoc.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const compiling = useCompileStore.getState().recompile();
    mocks.files.projectId = "another-project";
    finish?.(true);
    await compiling;
    expect(mocks.saveAllDirty).not.toHaveBeenCalled();
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("drops a missing-Pandoc answer that arrives after another project opened", async () => {
    mocks.files.mainDoc = "main.md";
    mocks.files.engine = { ...LATEX_ENGINE, id: "markdown", label: "Markdown (Pandoc)", source_format: "markdown", main_document: "main.md", source_extensions: ["md"], capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "pandoc" } };
    let finish: ((value: boolean) => void) | undefined;
    mocks.ensurePandoc.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const compiling = useCompileStore.getState().recompile();
    mocks.files.projectId = "another-project";
    finish?.(false);
    await compiling;
    expect(useCompileStore.getState().status).not.toBe("unavailable");
    expect(useCompileStore.getState().failureReason).toBeNull();
  });

  it("reports a nonzero compile as an error but still shows the best-effort PDF", async () => {
    const bestEffort = new Uint8Array([1]);
    mocks.compileProject.mockResolvedValue({
      ok: false,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bestEffort),
      output_revision: null,
      log: "failed",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    mocks.readCompiledPdf.mockResolvedValue(bestEffort.buffer);
    useCompileStore.setState({ pdfBytes: new Uint8Array([9]), lastCompiledAt: 123 });
    await useCompileStore.getState().recompile();
    const failed = useCompileStore.getState();
    expect(failed.status).toBe("error");
    expect(shownPdfBytes(failed)).toEqual(bestEffort);
    expect(shownCheckpoint(failed)).toMatchObject({
      projectId: "project",
      mainDocument: "main.tex",
      outputKind: "partial",
      outputRevision: 0,
      outputId: fingerprintCompileOutput(bestEffort),
    });
    expect(failed.pdfBytes).toEqual(new Uint8Array([9]));
    expect(failed.lastCompiledAt).toBe(123);
    expect(failed.lastCompileCheckpoint).toBeNull();
    expect(mocks.notifyCompileSucceeded).not.toHaveBeenCalled();
    expect(mocks.readCompiledPdf).toHaveBeenCalledOnce();
  });

  it("keeps a partial PDF through a failure without one and drops it on the next success", async () => {
    const result = (bytes: Uint8Array | null, revision: number | null) => ({
      ok: revision !== null,
      has_pdf: bytes !== null,
      output_id: bytes && fingerprintCompileOutput(bytes),
      output_revision: revision,
      log: "",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    const partial = new Uint8Array([1]);
    const finished = new Uint8Array([2]);
    const compile = async (bytes: Uint8Array | null, revision: number | null) => {
      mocks.compileProject.mockResolvedValue(result(bytes, revision));
      if (bytes) mocks.readCompiledPdf.mockResolvedValue(bytes.buffer);
      await useCompileStore.getState().recompile();
      return useCompileStore.getState();
    };

    expect(shownPdfBytes(await compile(partial, null))).toEqual(partial);
    expect(shownSources(useCompileStore.getState())).not.toBeNull();
    const without = await compile(null, null);
    expect(without.status).toBe("error");
    expect(shownPdfBytes(without)).toEqual(partial);
    const succeeded = await compile(finished, 3);
    expect(succeeded.partialOutput).toBeNull();
    expect(shownPdfBytes(succeeded)).toEqual(finished);
    expect(shownCheckpoint(succeeded)).toBe(succeeded.lastCompileCheckpoint);

    await compile(partial, null);
    useCompileStore.getState().reset();
    expect(shownPdfBytes(useCompileStore.getState())).toBeNull();
  });

  it("knows whether a partial PDF still matches the sources it was built from", async () => {
    const bytes = new Uint8Array([1]);
    mocks.compileProject.mockResolvedValue({
      ok: false,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: null,
      log: "",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    mocks.readCompiledPdf.mockResolvedValue(bytes.buffer);
    await useCompileStore.getState().recompile();
    const shown = shownCheckpoint(useCompileStore.getState());
    expect(isCompileCheckpointCurrent(shown)).toBe(true);
    useProjectAnalysisStore.getState().setProjectRevision(1);
    expect(isCompileCheckpointCurrent(shown)).toBe(true);
    mocks.files.files["main.tex"].content = "edited";
    mocks.index.texts["main.tex"] = "edited";
    expect(isCompileCheckpointCurrent(shown)).toBe(false);
  });

  it("rejects a successful result when the readable PDF belongs to another output", async () => {
    const compiled = new Uint8Array([1, 2, 3]);
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(compiled),
      output_revision: 8,
      log: "ok",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    mocks.readCompiledPdf.mockRejectedValue(`${CHANGED_COMPILED_PDF}: a newer build replaced it`);
    useCompileStore.setState({
      pdfBytes: new Uint8Array([7]),
      lastCompiledAt: 123,
    });

    await useCompileStore.getState().recompile();

    const state = useCompileStore.getState();
    expect(state.status).toBe("error");
    expect(state.pdfBytes).toEqual(new Uint8Array([7]));
    expect(state.lastCompiledAt).toBe(123);
    expect(state.lastCompileCheckpoint).toBeNull();
    expect(state.log).toContain("changed before it could be verified");
    expect(mocks.notifyCompileSucceeded).not.toHaveBeenCalled();
  });

  it("does not let an older successful PDF read overwrite a newer remote checkpoint", async () => {
    const olderBytes = new Uint8Array([1, 2, 3]);
    const newerBytes = new Uint8Array([8, 8, 8]);
    const pendingRead = deferred<ArrayBuffer>();
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(olderBytes),
      output_revision: 7,
      log: "older local success",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    mocks.readCompiledPdf.mockReturnValue(pendingRead.promise);

    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.readCompiledPdf).toHaveBeenCalledOnce());

    const newer = checkpoint(newerBytes, 8);
    useCompileStore.setState({
      status: "success",
      phase: "idle",
      pdfBytes: newerBytes,
      log: "newer remote success",
      lastCompiledAt: newer.completedAt,
      lastCompileCheckpoint: newer,
    });
    pendingRead.resolve(olderBytes.buffer);
    await compiling;

    expect(useCompileStore.getState()).toEqual(
      expect.objectContaining({
        status: "success",
        pdfBytes: newerBytes,
        log: "newer remote success",
        lastCompiledAt: newer.completedAt,
        lastCompileCheckpoint: newer,
      }),
    );
    expect(mocks.notifyCompileSucceeded).not.toHaveBeenCalled();
  });

  it("does not let a failed best-effort PDF read downgrade a newer remote success", async () => {
    const bestEffort = new Uint8Array([4, 5, 6]);
    const newerBytes = new Uint8Array([9, 9, 9]);
    const pendingRead = deferred<ArrayBuffer>();
    mocks.compileProject.mockResolvedValue({
      ok: false,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bestEffort),
      output_revision: null,
      log: "older local failure",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    mocks.readCompiledPdf.mockReturnValue(pendingRead.promise);

    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.readCompiledPdf).toHaveBeenCalledOnce());

    const newer = checkpoint(newerBytes, 9);
    useCompileStore.setState({
      status: "success",
      phase: "idle",
      pdfBytes: newerBytes,
      log: "newer remote success",
      lastCompiledAt: newer.completedAt,
      lastCompileCheckpoint: newer,
    });
    pendingRead.resolve(bestEffort.buffer);
    await compiling;

    expect(useCompileStore.getState()).toEqual(
      expect.objectContaining({
        status: "success",
        pdfBytes: newerBytes,
        log: "newer remote success",
        lastCompiledAt: newer.completedAt,
        lastCompileCheckpoint: newer,
      }),
    );
    expect(mocks.notifyCompileSucceeded).not.toHaveBeenCalled();
  });

  it("rejects a PDF read for a main document that is no longer active", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const priorBytes = new Uint8Array([7, 7, 7]);
    const pendingRead = deferred<ArrayBuffer>();
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: 10,
      log: "success for old main",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
    });
    mocks.readCompiledPdf.mockReturnValue(pendingRead.promise);
    useCompileStore.setState({ pdfBytes: priorBytes });

    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.readCompiledPdf).toHaveBeenCalledOnce());
    mocks.files.mainDoc = "replacement.tex";
    pendingRead.resolve(bytes.buffer);
    await compiling;

    expect(useCompileStore.getState()).toEqual(
      expect.objectContaining({
        status: "idle",
        phase: "idle",
        pdfBytes: priorBytes,
        lastCompileCheckpoint: null,
      }),
    );
    expect(mocks.notifyCompileSucceeded).not.toHaveBeenCalled();
  });

  it("preserves the prior PDF when the failed compile produced none at all", async () => {
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "failed", errors: [], synctex_path: null, out_dir: "/build", compile_time_ms: 1 });
    useCompileStore.setState({ pdfBytes: new Uint8Array([9]), lastCompiledAt: 123 });
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("error");
    expect(useCompileStore.getState().pdfBytes).toEqual(new Uint8Array([9]));
    expect(useCompileStore.getState().lastCompiledAt).toBe(123);
    expect(mocks.readCompiledPdf).not.toHaveBeenCalled();
  });

  it("guards compile intent while Markdown installation is still pending", async () => {
    mocks.files.mainDoc = "main.md";
    mocks.files.engine = { ...LATEX_ENGINE, id: "markdown", label: "Markdown (Pandoc)", source_format: "markdown", main_document: "main.md", source_extensions: ["md"], capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "pandoc" } };
    let finish: ((value: boolean) => void) | undefined;
    mocks.ensurePandoc.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const first = useCompileStore.getState().recompile();
    const second = await useCompileStore.getState().recompile();
    expect(second).toBeUndefined();
    expect(mocks.ensurePandoc).toHaveBeenCalledOnce();
    finish?.(false);
    await first;
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("releases compile intent when Pandoc setup throws", async () => {
    mocks.files.mainDoc = "main.md";
    mocks.files.engine = { ...LATEX_ENGINE, id: "markdown", source_extensions: ["md"], capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "pandoc" } };
    mocks.ensurePandoc.mockRejectedValue(new Error("setup failed"));
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("unavailable");
    expect(mocks.logError).toHaveBeenCalledWith("Pandoc setup", expect.any(Error));
    expect(mocks.notifyError).not.toHaveBeenCalled();
    mocks.ensurePandoc.mockResolvedValue(true);
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledOnce();
  });

  it("coalesces a second intent while save is pending", async () => {
    let finishSave: (() => void) | undefined;
    mocks.saveAllDirty.mockReturnValue(new Promise<void>((resolve) => { finishSave = resolve; }));
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });
    const first = useCompileStore.getState().recompile();
    await Promise.resolve();
    await useCompileStore.getState().recompile();
    expect(mocks.saveAllDirty).toHaveBeenCalledOnce();
    finishSave?.();
    await first;
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
  });

  it("keeps what a waiting request asked for", async () => {
    useCompileStore.setState({ stopOnFirstError: true });
    const pendingSave = deferred<void>();
    mocks.saveAllDirty.mockReturnValueOnce(pendingSave.promise);
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });
    const first = useCompileStore.getState().recompile();
    await Promise.resolve();
    await useCompileStore.getState().recompile({ despiteErrors: true });
    await useCompileStore.getState().recompile({ origin: "automatic" });
    pendingSave.resolve();
    await first;
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
    expect(mocks.compileProject.mock.calls.map((call) => call[4])).toEqual([true, false]);
    useCompileStore.setState({ stopOnFirstError: false });
  });

  it("still compiles a request that waited behind a compile an edit made out of date", async () => {
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
    const pendingSave = deferred<void>();
    mocks.saveAllDirty.mockReturnValueOnce(pendingSave.promise);
    const readSources = mocks.readProjectSources.getMockImplementation();
    mocks.readProjectSources.mockImplementationOnce(async (...args: unknown[]) => {
      useProjectAnalysisStore.getState().setProjectRevision(1);
      return readSources?.(...args);
    });
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });

    const onOpen = useCompileStore.getState().recompile({ origin: "automatic" });
    await Promise.resolve();
    await useCompileStore.getState().recompile();
    pendingSave.resolve();
    await onOpen;

    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
  });

  it("still compiles a request that waited behind a compile whose main document changed", async () => {
    const pendingSave = deferred<void>();
    mocks.saveAllDirty.mockReturnValueOnce(pendingSave.promise);
    mocks.compileProject.mockResolvedValue({ ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 });

    const first = useCompileStore.getState().recompile({ origin: "automatic" });
    await Promise.resolve();
    await useCompileStore.getState().recompile();
    mocks.files.mainDoc = "chapter.tex";
    mocks.files.tree = [...mocks.files.tree, { path: "chapter.tex", is_dir: false }];
    mocks.index.texts["chapter.tex"] = "\\documentclass{article}\n";
    pendingSave.resolve();
    await first;

    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    expect(mocks.compileProject.mock.calls[0][1]).toBe("chapter.tex");
  });

  it("runs a compile asked for while a different document was building", async () => {
    const building = deferred<unknown>();
    const failed = { ok: false, has_pdf: false, log: "", errors: [], synctex_path: null, out_dir: null, compile_time_ms: 1 };
    mocks.compileProject.mockReturnValueOnce(building.promise).mockResolvedValue(failed);

    const first = useCompileStore.getState().recompile({ origin: "automatic" });
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    mocks.files.mainDoc = "chapter.tex";
    mocks.files.tree = [...mocks.files.tree, { path: "chapter.tex", is_dir: false }];
    mocks.index.texts["chapter.tex"] = "\\documentclass{article}\n";
    await useCompileStore.getState().recompile();
    building.resolve(failed);
    await first;

    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
    expect(mocks.compileProject.mock.calls[1][1]).toBe("chapter.tex");
  });

  it("drops a request that waited behind a compile when another project opened", async () => {
    const pendingSave = deferred<void>();
    mocks.saveAllDirty.mockReturnValueOnce(pendingSave.promise);
    const first = useCompileStore.getState().recompile({ origin: "automatic" });
    await Promise.resolve();
    await useCompileStore.getState().recompile();
    mocks.files.projectId = "another-project";
    pendingSave.resolve();
    await first;
    await new Promise((done) => setTimeout(done, 0));

    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("does not invoke IPC when the project changes while save is pending", async () => {
    let finishSave: (() => void) | undefined;
    mocks.saveAllDirty.mockReturnValue(new Promise<void>((resolve) => { finishSave = resolve; }));
    const compiling = useCompileStore.getState().recompile();
    mocks.files.projectId = "replacement";
    finishSave?.();
    await compiling;
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("does not invoke IPC when the main document changes while save is pending", async () => {
    const pendingSave = deferred<void>();
    mocks.saveAllDirty.mockReturnValue(pendingSave.promise);
    const compiling = useCompileStore.getState().recompile();
    mocks.files.mainDoc = "replacement.tex";
    pendingSave.resolve();
    await compiling;
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });
});

describe("saving before a compile", () => {
  const failedResult = {
    ok: false,
    has_pdf: false,
    log: "",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };

  it("retries a write that lost a race with an outside edit once, silently", async () => {
    mocks.saveAllDirty
      .mockRejectedValueOnce("mutation conflict at generation 42: the target changed after expectedGeneration")
      .mockResolvedValueOnce(undefined);
    mocks.compileProject.mockResolvedValue(failedResult);
    await useCompileStore.getState().recompile();
    expect(mocks.saveAllDirty).toHaveBeenCalledTimes(2);
    expect(mocks.compileProject).toHaveBeenCalledOnce();
    expect(mocks.reportFileSaveFailure).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("reports a save that keeps failing through the shared autosave notice", async () => {
    const error = new Error("disk full");
    mocks.saveAllDirty.mockRejectedValue(error);
    await useCompileStore.getState().recompile();
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(mocks.saveAllDirty).toHaveBeenCalledTimes(2);
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState().status).toBe("error");
    expect(useCompileStore.getState().failureReason).toContain("disk full");
    expect(mocks.reportFileSaveFailure).toHaveBeenNthCalledWith(
      1,
      "save before compile",
      "project",
      "main.tex",
      error,
      true,
    );
    expect(mocks.reportFileSaveFailure).toHaveBeenNthCalledWith(
      2,
      "save before compile",
      "project",
      "main.tex",
      error,
      false,
    );
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("has live collaboration write a shared project to disk after saving and before compiling", async () => {
    const order: string[] = [];
    mocks.saveAllDirty.mockImplementationOnce(async () => {
      order.push("save");
    });
    const flushLive = vi.fn(async (projectId: string) => {
      order.push(`flush ${projectId}`);
    });
    const uninstall = installCollabEditorPort({ documentSession: () => null, flush: flushLive });
    try {
      await saveAllForCompile();
    } finally {
      uninstall();
    }
    expect(order).toEqual(["save", "flush project"]);
  });

  it("stops the compile when live collaboration cannot write the project", async () => {
    mocks.saveAllDirty.mockResolvedValueOnce(undefined);
    const uninstall = installCollabEditorPort({
      documentSession: () => null,
      flush: async () => {
        throw new Error("live flush failed");
      },
    });
    try {
      await expect(saveAllForCompile()).rejects.toThrow("live flush failed");
    } finally {
      uninstall();
    }
  });

  it("retries only a mutation conflict and passes other failures on", async () => {
    mocks.saveAllDirty.mockRejectedValueOnce(new Error("read-only folder"));
    await expect(saveAllForCompile()).rejects.toThrow("read-only folder");
    expect(mocks.saveAllDirty).toHaveBeenCalledOnce();
    mocks.saveAllDirty
      .mockRejectedValueOnce("mutation conflict at generation 3")
      .mockRejectedValueOnce("mutation conflict at generation 4");
    await expect(saveAllForCompile()).rejects.toBe("mutation conflict at generation 4");
    expect(mocks.saveAllDirty).toHaveBeenCalledTimes(3);
  });

  it("logs a save failure when no file is active", async () => {
    const error = new Error("closed");
    mocks.files.activePath = null;
    mocks.saveAllDirty.mockRejectedValue(error);
    await useCompileStore.getState().recompile();
    expect(mocks.reportFileSaveFailure).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith("save before compile", error);
  });

  it("saves every open file before compiling", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);
    await useCompileStore.getState().recompile();
    expect(mocks.saveAllDirty).toHaveBeenCalledOnce();
    expect(mocks.saveAllDirty.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.compileProject.mock.invocationCallOrder[0],
    );
  });

  it("points a failed save at the file that failed, not the open tab", async () => {
    const error = new SaveFlushError([{ path: "chapter.tex", reason: "disk full" }]);
    mocks.saveAllDirty.mockRejectedValue(error);
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState().failureReason).toBe(
      enCore.compile.saveFailed.replace("{{path}}", "chapter.tex"),
    );
    expect(useCompileStore.getState().failureReason).not.toContain("SaveFlushError");
    expect(mocks.reportFileSaveFailure).toHaveBeenCalledExactlyOnceWith(
      "save before compile",
      "project",
      "chapter.tex",
      "disk full",
      true,
    );
  });

  describe("with the project graph", () => {
    const index = mocks.index as typeof mocks.index & { intelligenceState?: unknown };
    const edge = (kind: string, fromFile: string, targetFile: string | null, candidateFiles: string[] = []) => ({
      kind,
      fromFile,
      targetFile,
      candidateFiles,
    });
    const graph = (edges: ReturnType<typeof edge>[], projectId = "project") => {
      index.intelligenceState = { data: { identity: { projectId }, hierarchy: { edges } } };
    };

    beforeEach(() => {
      graph([
        edge("include", "main.tex", "chapters/one.tex"),
        edge("include", "chapters/one.tex", null, ["chapters/two.tex"]),
        edge("bibliography", "chapters/one.tex", "refs.bib"),
        edge("asset", "main.tex", "figure.pdf"),
        edge("include", "notes.md", "main.tex"),
      ]);
      mocks.compileProject.mockResolvedValue(failedResult);
    });

    afterEach(() => {
      index.intelligenceState = undefined;
    });

    it("compiles when only a file the build doesn't read can't be saved, and reports that file", async () => {
      mocks.saveAllDirty.mockRejectedValue(
        new SaveFlushError([{ path: "notes.md", reason: "file changed on disk: notes.md" }]),
      );
      await useCompileStore.getState().recompile();
      expect(mocks.compileProject).toHaveBeenCalledOnce();
      expect(mocks.reportFileSaveFailure).toHaveBeenCalledExactlyOnceWith(
        "save before compile",
        "project",
        "notes.md",
        "file changed on disk: notes.md",
        true,
      );
    });

    it("stops when a file the main document reads can't be saved", async () => {
      for (const path of ["main.tex", "chapters/one.tex", "chapters/two.tex", "refs.bib", "figure.pdf"]) {
        mocks.compileProject.mockClear();
        mocks.saveAllDirty.mockRejectedValue(new SaveFlushError([{ path, reason: "disk full" }]));
        await useCompileStore.getState().recompile();
        expect(mocks.compileProject, path).not.toHaveBeenCalled();
        expect(useCompileStore.getState().failureReason).toBe(enCore.compile.saveFailed.replace("{{path}}", path));
      }
    });

    it("reports each failed file under its own path with its own reason", async () => {
      const locked = "The process cannot access the file because it is being used by another process. (os error 32)";
      mocks.saveAllDirty.mockRejectedValue(
        new SaveFlushError([
          { path: "main.tex", reason: locked },
          { path: "refs.bib", reason: "file changed on disk: refs.bib" },
        ]),
      );
      await useCompileStore.getState().recompile();
      expect(mocks.compileProject).not.toHaveBeenCalled();
      expect(mocks.reportFileSaveFailure.mock.calls).toEqual([
        ["save before compile", "project", "main.tex", locked, true],
        ["save before compile", "project", "refs.bib", "file changed on disk: refs.bib", true],
      ]);
      expect(useCompileStore.getState().failureReason).toBe(
        enCore.compile.saveFailedSeveral.replace("{{path}}", "main.tex"),
      );
    });

    it("stops when a package, class or style the main document loads by name can't be saved", async () => {
      // \usepackage{macros}, \documentclass{localclass} and \bibliographystyle
      // have no edge in the graph, but LaTeX reads them during the build.
      for (const path of [
        "macros.sty",
        "styles/localclass.cls",
        "plain.bst",
        ".latexmkrc",
        "scripts/helpers.lua",
        "book.ist",
      ]) {
        mocks.compileProject.mockClear();
        mocks.saveAllDirty.mockRejectedValue(new SaveFlushError([{ path, reason: "disk full" }]));
        await useCompileStore.getState().recompile();
        expect(mocks.compileProject, path).not.toHaveBeenCalled();
        expect(useCompileStore.getState().failureReason).toBe(enCore.compile.saveFailed.replace("{{path}}", path));
      }
    });

    it("stops for a Markdown file only when the LaTeX project loads the markdown package", async () => {
      mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path: "notes.md", reason: "disk full" }]));
      await expect(saveAllForCompile()).resolves.toBeUndefined();
      // \usepackage{markdown} lets \markdownInput read any .md file by name.
      (index.intelligenceState as { data: { detectedPackages?: string[] } }).data.detectedPackages = ["markdown"];
      mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path: "notes.md", reason: "disk full" }]));
      await expect(saveAllForCompile()).rejects.toBeInstanceOf(SaveFlushError);
    });

    it("stops for templates and styles a Markdown build reads, and not for data it doesn't", async () => {
      mocks.files.mainDoc = "paper.md";
      mocks.files.engine = {
        ...LATEX_ENGINE,
        id: "markdown",
        source_extensions: ["md"],
        capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "markdown" },
      };
      graph([edge("include", "paper.md", "chapter.md")]);
      for (const path of ["template.sty", "report.cls", "styles/print.css", "header.html"]) {
        mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path, reason: "disk full" }]));
        await expect(saveAllForCompile(), path).rejects.toBeInstanceOf(SaveFlushError);
      }
      mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path: "results.csv", reason: "disk full" }]));
      await expect(saveAllForCompile()).resolves.toBeUndefined();
    });

    it("stops when the project folder is gone, even for a file the build doesn't read", async () => {
      mocks.saveAllDirty.mockRejectedValue(
        new SaveFlushError([{ path: "notes.md", reason: '@oleafly/error:{"code":"project.linked_missing"}' }]),
      );
      await useCompileStore.getState().recompile();
      expect(mocks.compileProject).not.toHaveBeenCalled();
    });

    it("compiles past an error with a code in a file the build doesn't read", async () => {
      const readOnly = '@oleafly/error:{"code":"files.read_only"}';
      mocks.saveAllDirty.mockRejectedValue(new SaveFlushError([{ path: "notes.md", reason: readOnly }]));
      await useCompileStore.getState().recompile();
      expect(mocks.compileProject).toHaveBeenCalledOnce();
      expect(mocks.reportFileSaveFailure).toHaveBeenCalledExactlyOnceWith(
        "save before compile",
        "project",
        "notes.md",
        readOnly,
        true,
      );
    });

    it("stops for a Typst data file the graph doesn't list, and not for notes", async () => {
      mocks.files.mainDoc = "main.typ";
      mocks.files.engine = {
        ...LATEX_ENGINE,
        id: "typst",
        source_extensions: ["typ"],
        capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst" },
      };
      graph([edge("include", "main.typ", "chapter.typ")]);
      // #let d = json("data.json") reads the file from code, without an edge.
      for (const path of ["data.json", "results.toml", "table.cbor", "plugin.wasm", "styles/ieee.csl"]) {
        mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path, reason: "disk full" }]));
        await expect(saveAllForCompile(), path).rejects.toBeInstanceOf(SaveFlushError);
      }
      mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path: "notes.md", reason: "disk full" }]));
      await expect(saveAllForCompile()).resolves.toBeUndefined();
    });

    it("stops for any failed save while the engine isn't known", async () => {
      mocks.files.engine = {
        ...LATEX_ENGINE,
        capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "none" },
      };
      mocks.saveAllDirty.mockRejectedValueOnce(new SaveFlushError([{ path: "notes.md", reason: "disk full" }]));
      await expect(saveAllForCompile()).rejects.toBeInstanceOf(SaveFlushError);
    });

    it("stops when the graph belongs to another project", async () => {
      graph([], "other-project");
      mocks.saveAllDirty.mockRejectedValue(new SaveFlushError([{ path: "notes.md", reason: "disk full" }]));
      await useCompileStore.getState().recompile();
      expect(mocks.compileProject).not.toHaveBeenCalled();
    });

    it("still writes a shared project to disk when an unread file can't be saved", async () => {
      const order: string[] = [];
      mocks.saveAllDirty.mockImplementationOnce(async () => {
        order.push("save");
        throw new SaveFlushError([{ path: "notes.md", reason: "disk full" }]);
      });
      const uninstall = installCollabEditorPort({
        documentSession: () => null,
        flush: async (projectId: string) => {
          order.push(`flush ${projectId}`);
        },
      });
      try {
        await saveAllForCompile();
      } finally {
        uninstall();
      }
      expect(order).toEqual(["save", "flush project"]);
      expect(mocks.reportFileSaveFailure).toHaveBeenCalledExactlyOnceWith(
        "save before compile",
        "project",
        "notes.md",
        "disk full",
        false,
      );
    });
  });
});

describe("a compile waiting for a TinyTeX install", () => {
  afterEach(() => {
    useCompileStore.setState({ status: "idle", failureReason: null });
  });

  it("shows why the install ended instead of promising it will start", () => {
    useCompileStore.setState({ status: "unavailable", failureReason: enCore.compile.tinytexDownloading });
    endTinytexWait("Could not install TinyTeX.");
    expect(useCompileStore.getState().failureReason).toBe("Could not install TinyTeX.");
  });

  it("leaves any other message alone", () => {
    useCompileStore.setState({ status: "unavailable", failureReason: "No latexmk." });
    endTinytexWait("Could not install TinyTeX.");
    expect(useCompileStore.getState().failureReason).toBe("No latexmk.");
    useCompileStore.setState({ status: "error", failureReason: enCore.compile.tinytexDownloading });
    endTinytexWait("Could not install TinyTeX.");
    expect(useCompileStore.getState().failureReason).toBe(enCore.compile.tinytexDownloading);
  });
});

describe("the reason a compile shows when a save fails", () => {
  it("names the file that couldn't be saved, or the first of several", () => {
    expect(compileSaveFailureReason(new SaveFlushError([{ path: "notes.md", reason: "disk full" }]))).toBe(
      enCore.compile.saveFailed.replace("{{path}}", "notes.md"),
    );
    expect(
      compileSaveFailureReason(
        new SaveFlushError([
          { path: "chapters/one.tex", reason: "disk full" },
          { path: "refs.bib", reason: "disk full" },
        ]),
      ),
    ).toBe(enCore.compile.saveFailedSeveral.replace("{{path}}", "chapters/one.tex"));
    expect(compileSaveFailureReason(new Error("disk full"))).toContain("disk full");
  });
});

describe("formatting a Typst file before a compile saves it", () => {
  const failedResult = {
    ok: false,
    has_pdf: false,
    log: "",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };
  const settings = mocks.settings as typeof mocks.settings & { typstFormatOnSave?: boolean };

  beforeEach(() => {
    formatting.formatActiveBeforeSave.mockReset().mockResolvedValue(undefined);
    settings.typstFormatOnSave = true;
    mocks.files.activePath = "main.typ";
    mocks.files.files = {
      ...mocks.files.files,
      "main.typ": { content: "#let a = 1\n", dirty: true },
    };
    mocks.compileProject.mockResolvedValue(failedResult);
  });

  afterEach(() => {
    delete settings.typstFormatOnSave;
  });

  it("formats the active Typst file before an explicit compile saves it", async () => {
    await useCompileStore.getState().recompile();
    expect(formatting.formatActiveBeforeSave).toHaveBeenCalledOnce();
    expect(mocks.saveAllDirty).toHaveBeenCalledOnce();
    expect(formatting.formatActiveBeforeSave.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.saveAllDirty.mock.invocationCallOrder[0],
    );
    expect(mocks.compileProject).toHaveBeenCalledOnce();
  });

  it("leaves automatic and agent compiles alone", async () => {
    await useCompileStore.getState().recompile({ origin: "automatic" });
    await useCompileStore.getState().recompile({ origin: "agent" });
    expect(formatting.formatActiveBeforeSave).not.toHaveBeenCalled();
    expect(mocks.saveAllDirty).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the setting is off or the file is not Typst", async () => {
    settings.typstFormatOnSave = false;
    await useCompileStore.getState().recompile();
    settings.typstFormatOnSave = true;
    mocks.files.activePath = "main.tex";
    await useCompileStore.getState().recompile();
    expect(formatting.formatActiveBeforeSave).not.toHaveBeenCalled();
    expect(mocks.saveAllDirty).toHaveBeenCalledTimes(2);
  });

  it("still saves and compiles when formatting fails", async () => {
    formatting.formatActiveBeforeSave.mockRejectedValue(new Error("formatter crashed"));
    await useCompileStore.getState().recompile();
    expect(mocks.saveAllDirty).toHaveBeenCalledOnce();
    expect(mocks.compileProject).toHaveBeenCalledOnce();
    expect(mocks.reportFileSaveFailure).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith("format before save", expect.any(Error));
  });
});

describe("restore from the on-disk compile fingerprint", () => {
  const pdfBytes = new TextEncoder().encode("%PDF-1.7 restored");
  const pdfBuffer = () => pdfBytes.buffer.slice(0) as ArrayBuffer;
  const validRecord = () => ({
    main_document: "main.tex",
    engine_id: "latex",
    output_id: fingerprintCompileOutput(pdfBytes),
    output_revision: 57,
    compiled_at_ms: 1_000,
    log: "Output written on main.pdf (2 pages).",
  });

  it("seeds the preview and checkpoint without compiling", async () => {
    mocks.validateCompileFingerprint.mockResolvedValue(validRecord());
    mocks.readCompiledPdf.mockResolvedValue(pdfBuffer());

    const restored = await useCompileStore.getState().restoreFromDisk("project", "main.tex");

    expect(restored).toBe(true);
    const state = useCompileStore.getState();
    expect(state.status).toBe("success");
    expect(state.pdfBytes).toEqual(pdfBytes);
    expect(state.lastCompileCheckpoint?.outputRevision).toBe(57);
    expect(state.lastCompileCheckpoint?.outputId).toBe(fingerprintCompileOutput(pdfBytes));
    expect(state.log).toBe("Output written on main.pdf (2 pages).");
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("keeps the restored PDF current and linked to its sources once the other files are read", async () => {
    mocks.files.tree = [...mocks.files.tree, { path: "notes.tex", is_dir: false }];
    const notes = "% scratch notes\n";
    mocks.readProjectSources.mockImplementation(async (_projectId: string, paths: readonly string[]) => ({
      texts: Object.fromEntries(paths.map((path) => [path, path === "notes.tex" ? notes : mocks.index.texts[path]])),
      unreadable: new Set<string>(),
    }));
    mocks.validateCompileFingerprint.mockResolvedValue(validRecord());
    mocks.readCompiledPdf.mockResolvedValue(pdfBuffer());

    await useCompileStore.getState().restoreFromDisk("project", "main.tex");
    mocks.index.texts["notes.tex"] = notes;
    useProjectAnalysisStore.getState().setProjectRevision(1);

    const { compiledSources, lastCompileCheckpoint } = useCompileStore.getState();
    expect(Object.keys(compiledSources?.texts ?? {})).toEqual(["main.tex", "notes.tex"]);
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(true);

    mocks.index.texts["notes.tex"] = `${notes}edited`;
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(false);
  });

  it("keeps a restored Typst PDF current once the index reads its YAML bibliography", async () => {
    const refs = "smith2020:\n  type: article\n  title: A Paper\n";
    mocks.index.loaded = false;
    mocks.files.tree = [...mocks.files.tree, { path: "refs.yml", is_dir: false }];
    mocks.readProjectSources.mockImplementation(async (_projectId: string, paths: readonly string[]) => ({
      texts: Object.fromEntries(paths.map((path) => [path, path === "refs.yml" ? refs : mocks.index.texts[path]])),
      unreadable: new Set<string>(),
    }));
    mocks.validateCompileFingerprint.mockResolvedValue(validRecord());
    mocks.readCompiledPdf.mockResolvedValue(pdfBuffer());

    await useCompileStore.getState().restoreFromDisk("project", "main.tex");
    useProjectAnalysisStore.getState().setProjectRevision(1);
    const { lastCompileCheckpoint } = useCompileStore.getState();
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(true);

    mocks.index.texts["refs.yml"] = refs;
    mocks.index.loaded = true;
    useProjectAnalysisStore.getState().setProjectRevision(2);
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(true);

    mocks.index.texts["refs.yml"] = `${refs}edited`;
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(false);
    delete mocks.index.texts["refs.yml"];
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(false);
  });

  it.each([
    ["typed but not saved", true],
    ["typed and already saved", false],
  ])("counts the restored PDF as old when text was %s while it loaded", async (_when, dirty) => {
    mocks.validateCompileFingerprint.mockResolvedValue(validRecord());
    const reading = deferred<ArrayBuffer>();
    mocks.readCompiledPdf.mockReturnValue(reading.promise);

    const restoring = useCompileStore.getState().restoreFromDisk("project", "main.tex");
    await vi.waitFor(() => expect(mocks.readCompiledPdf).toHaveBeenCalledOnce());
    mocks.files.files["main.tex"] = { content: "\\documentclass{book}\n", dirty };
    useProjectAnalysisStore.getState().setProjectRevision(5);
    reading.resolve(pdfBuffer());

    expect(await restoring).toBe(true);
    const { lastCompileCheckpoint, pdfBytes: shown } = useCompileStore.getState();
    expect(shown).toEqual(pdfBytes);
    expect(isCompileCheckpointCurrent(lastCompileCheckpoint)).toBe(false);
  });

  it("reads the sources before it checks that they built the PDF", async () => {
    mocks.validateCompileFingerprint.mockResolvedValue(validRecord());
    mocks.readCompiledPdf.mockResolvedValue(pdfBuffer());

    await useCompileStore.getState().restoreFromDisk("project", "main.tex");

    expect(mocks.readProjectSources).toHaveBeenCalledOnce();
    expect(mocks.readProjectSources.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.validateCompileFingerprint.mock.invocationCallOrder[0],
    );
  });

  it("stays idle and reads no PDF when the fingerprint is invalid", async () => {
    mocks.validateCompileFingerprint.mockResolvedValue(null);

    const restored = await useCompileStore.getState().restoreFromDisk("project", "main.tex");

    expect(restored).toBe(false);
    expect(useCompileStore.getState().status).toBe("idle");
    expect(useCompileStore.getState().pdfBytes).toBeNull();
    expect(mocks.readCompiledPdf).not.toHaveBeenCalled();
  });

  it("rejects a PDF on disk that is not the fingerprinted output", async () => {
    mocks.validateCompileFingerprint.mockResolvedValue({
      ...validRecord(),
      output_id: "pdf-v1:9:deadbeefdeadbeef",
    });
    mocks.readCompiledPdf.mockRejectedValue(`${CHANGED_COMPILED_PDF}: a newer build replaced it`);

    const restored = await useCompileStore.getState().restoreFromDisk("project", "main.tex");

    expect(restored).toBe(false);
    expect(mocks.readCompiledPdf).toHaveBeenCalledWith("project", "pdf-v1:9:deadbeefdeadbeef");
    expect(useCompileStore.getState().status).toBe("idle");
    expect(useCompileStore.getState().pdfBytes).toBeNull();
  });

  it("gives way to a compile that starts while the fingerprint is checked", async () => {
    const validation = deferred<ReturnType<typeof validRecord>>();
    mocks.validateCompileFingerprint.mockReturnValue(validation.promise);
    mocks.readCompiledPdf.mockResolvedValue(pdfBuffer());
    const compile = deferred<CompileResult>();
    mocks.compileProject.mockReturnValue(compile.promise);

    const restoring = useCompileStore.getState().restoreFromDisk("project", "main.tex");
    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    validation.resolve(validRecord());

    expect(await restoring).toBe(false);
    expect(useCompileStore.getState().status).toBe("compiling");
    compile.resolve({
      ok: false,
      has_pdf: false,
      log: "! Undefined control sequence.",
      errors: [{ file: "main.tex", line: 3, message: "Undefined control sequence." }],
      synctex_path: null,
      out_dir: null,
      compile_time_ms: 1,
    } as CompileResult);
    await compiling;

    expect(useCompileStore.getState().status).toBe("error");
    expect(useCompileStore.getState().pdfBytes).toBeNull();
  });

  it("never overwrites an existing checkpoint", async () => {
    useCompileStore.setState({
      lastCompileCheckpoint: {
        version: 1,
        projectId: "project",
        mainDocument: "main.tex",
        projectRevision: 0,
        requestGeneration: 0,
        outputKind: "standard",
        producerId: "latex",
        outputRevision: 3,
        outputId: "pdf-v1:1:aa",
        completedAt: 10,
      },
    });

    const restored = await useCompileStore.getState().restoreFromDisk("project", "main.tex");

    expect(restored).toBe(false);
    expect(mocks.validateCompileFingerprint).not.toHaveBeenCalled();
    expect(useCompileStore.getState().lastCompileCheckpoint?.outputRevision).toBe(3);
  });
});

describe("compile options", () => {
  const failedResult = {
    ok: false,
    has_pdf: false,
    log: "",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };

  it("forwards fast mode and stop-on-first-error to the compiler", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);
    useCompileStore.setState({ compileMode: "fast", stopOnFirstError: true });

    await useCompileStore.getState().recompile();

    expect(mocks.compileProject).toHaveBeenCalledWith(
      "project",
      "main.tex",
      false,
      true,
      true,
      null,
    );
  });

  it("lets a project choose its own error handling over the default", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);
    const sent = () => mocks.compileProject.mock.lastCall?.[4];

    useCompileStore.setState({ stopOnFirstError: true });
    useStopOnErrorStore.getState().select("project", false);
    await useCompileStore.getState().recompile();
    expect(sent()).toBe(false);

    useCompileStore.setState({ stopOnFirstError: false });
    useStopOnErrorStore.getState().select("project", true);
    await useCompileStore.getState().recompile();
    expect(sent()).toBe(true);

    useStopOnErrorStore.getState().select("project", null);
    await useCompileStore.getState().recompile();
    expect(sent()).toBe(false);
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("offers to compile despite errors when the first error stopped it, then does so once", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);
    useCompileStore.setState({ stopOnFirstError: true });

    await useCompileStore.getState().recompile();
    const offer = useCompileStore.getState().offer;
    expect(offer).toEqual({ kind: "despite-errors", projectId: "project" });

    acceptCompileOffer(offer as NonNullable<typeof offer>);
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
    expect(mocks.compileProject.mock.lastCall?.[4]).toBe(false);
    await vi.waitFor(() => expect(useCompileStore.getState().status).toBe("error"));
    expect(useCompileStore.getState()).toMatchObject({ offer: null, stopOnFirstError: true });
  });

  it("sends the active file's % !TEX root target to the compiler", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);
    mocks.files.activePath = "chapters/ch1.tex";
    mocks.files.tree = [
      { path: "chapters/ch1.tex", is_dir: false },
      { path: "main.tex", is_dir: false },
      { path: "thesis.tex", is_dir: false },
    ];
    mocks.files.files = {
      ...mocks.files.files,
      "chapters/ch1.tex": {
        content: "% !TEX root = ../thesis.tex\n\\chapter{One}\n",
        dirty: false,
      },
    };

    await useCompileStore.getState().recompile();

    expect(mocks.compileProject).toHaveBeenCalledWith(
      "project",
      "thesis.tex",
      false,
      false,
      false,
      null,
    );
  });

  it("refuses to compile a main document the syntax check rejects", async () => {
    mocks.readFileContent.mockResolvedValue(
      "\\begin{document}\nunclosed\n",
    );
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(mocks.compileProject).not.toHaveBeenCalled();
    const state = useCompileStore.getState();
    expect(state.status).toBe("error");
    expect(state.errors.length).toBeGreaterThan(0);
    expect(state.errors[0].file).toBe("main.tex");
    expect(state.log).toContain("the compiler was not run");
    expect(state.offer).toEqual({ kind: "despite-errors", projectId: "project" });

    acceptCompileOffer(state.offer as NonNullable<typeof state.offer>);
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    expect(useCompileStore.getState().checkSyntaxBeforeCompile).toBe(true);
  });

  it("gives the place and the text of the line for an error the syntax check finds", async () => {
    mocks.readFileContent.mockResolvedValue(
      "\\begin{document}\r\nSee \\emph{this.\r\n\\end{document}\r\n",
    );

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState().errors).toEqual([
      {
        line: 2,
        column: 10,
        end_column: 11,
        source_line: "See \\emph{this.",
        file: "main.tex",
        message: expect.any(String),
        kind: "error",
        explanation: null,
      },
    ]);
  });

  it("compiles a Typst main document without running the LaTeX syntax check", async () => {
    mocks.files.mainDoc = "main.typ";
    mocks.files.activePath = "main.typ";
    mocks.files.tree = [{ path: "main.typ", is_dir: false }];
    mocks.files.engine = {
      ...LATEX_ENGINE,
      id: "typst",
      label: "Typst",
      source_format: "typst",
      main_document: "main.typ",
      source_extensions: ["typ"],
      capabilities: {
        ...LATEX_ENGINE.capabilities,
        supports_offline: false,
        supports_synctex: false,
        supports_isolated_compile: false,
        formatting_profile: "typst",
        source_preflight_profile: "none",
      },
    };
    mocks.readFileContent.mockResolvedValue(
      "#figure(table(columns: 2, [a], [b]), caption: [x])\n#let f = (x) => {(x)}\n})\n",
    );
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(mocks.compileProject).toHaveBeenCalledWith("project", "main.typ", false, false, false, null);
    expect(useCompileStore.getState().log).not.toContain("the compiler was not run");
  });

  it("compiles a Markdown main document without running the LaTeX syntax check", async () => {
    mocks.files.mainDoc = "main.md";
    mocks.files.activePath = "main.md";
    mocks.files.tree = [{ path: "main.md", is_dir: false }];
    mocks.files.engine = {
      ...LATEX_ENGINE,
      id: "markdown",
      label: "Markdown (Pandoc)",
      source_format: "markdown",
      main_document: "main.md",
      source_extensions: ["md", "markdown"],
      capabilities: {
        ...LATEX_ENGINE.capabilities,
        compiler_prerequisite: "pandoc",
        supports_offline: false,
        supports_synctex: false,
        supports_isolated_compile: false,
        formatting_profile: "markdown",
        source_preflight_profile: "none",
      },
    };
    mocks.readFileContent.mockResolvedValue("# Title\n\nA closing brace } on its own.\n");
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(mocks.compileProject).toHaveBeenCalledWith("project", "main.md", false, false, false, null);
  });

  it("still checks LaTeX source that has a stray closing brace", async () => {
    mocks.readFileContent.mockResolvedValue(
      "\\documentclass{article}\n\\begin{document}\nx})\n\\end{document}\n",
    );
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(mocks.readFileContent).toHaveBeenCalledWith("project", "main.tex");
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState().log).toContain("the compiler was not run");
  });

  it("compiles unchecked source when the syntax check is off", async () => {
    mocks.readFileContent.mockResolvedValue(
      "\\begin{document}\nunclosed\n",
    );
    mocks.compileProject.mockResolvedValue(failedResult);
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });

    await useCompileStore.getState().recompile();

    expect(mocks.readFileContent).not.toHaveBeenCalled();
    expect(mocks.compileProject).toHaveBeenCalled();
  });

  it("lets the compiler report the problem when the check cannot read the source", async () => {
    mocks.readFileContent.mockRejectedValue(new Error("unreadable"));
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(mocks.compileProject).toHaveBeenCalled();
  });

  it("clears the build directory before a from-scratch compile", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile({ fromScratch: true });

    expect(mocks.clearBuildDir).toHaveBeenCalledWith("project");
    expect(mocks.compileProject.mock.calls[0]?.[6]).toEqual({ wholeProject: false, fromScratch: true });
  });

  it("leaves the build directory alone for an ordinary compile", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(mocks.clearBuildDir).not.toHaveBeenCalled();
    expect(mocks.compileProject.mock.calls[0]).not.toContain(true);
  });

  it("keeps the last good preview when the user stops a compile", async () => {
    const bytes = new Uint8Array([4, 5]);
    const stopped = checkpoint(bytes, 3);
    useCompileStore.setState({
      pdfBytes: bytes,
      lastCompileCheckpoint: stopped,
      lastCompiledAt: stopped.completedAt,
    });
    mocks.compileProject.mockResolvedValue({ ...failedResult, stopped: true });

    await useCompileStore.getState().recompile();

    const state = useCompileStore.getState();
    expect(state.status).toBe("success");
    expect(state.failureReason).toBeNull();
    expect(state.pdfBytes).toEqual(bytes);
    expect(state.log).toContain("Compile stopped.");
  });

  it("asks the backend to end this project's compile", async () => {
    await useCompileStore.getState().stopCompile();
    expect(mocks.cancelCompile).toHaveBeenCalledTimes(1);
    expect(mocks.cancelCompile).toHaveBeenCalledWith("project");
  });

  it("stops the running compile when the project closes", async () => {
    const compile = deferred<typeof failedResult>();
    mocks.compileProject.mockReturnValue(compile.promise);
    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalled());
    expect(compileIsBusy()).toBe(true);
    mocks.files.projectId = "next";
    useCompileStore.getState().reset();
    expect(mocks.cancelCompile).toHaveBeenCalledOnce();
    expect(mocks.cancelCompile).toHaveBeenCalledWith("project");
    expect(compileIsBusy()).toBe(false);
    compile.resolve(failedResult);
    await compiling;
  });

  it("leaves the compiler alone when nothing is running at a reset", () => {
    useCompileStore.getState().reset();
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
    expect(compileIsBusy()).toBe(false);
  });

  it("reports a stop the user asked for when the backend refuses it", async () => {
    const error = new Error("no compiler");
    mocks.cancelCompile.mockRejectedValue(error);
    await useCompileStore.getState().stopCompile();
    expect(mocks.notifyError).toHaveBeenCalledWith("stop compile", error);
  });

  it("pauses a running compile for a TinyTeX install without a toast", async () => {
    const compile = deferred<typeof failedResult & { stopped: boolean }>();
    mocks.compileProject.mockReturnValue(compile.promise);
    const error = new Error("no compiler");
    mocks.cancelCompile.mockRejectedValue(error);
    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalled());
    expect(stopRunningCompileQuietly()).toBe(true);
    expect(mocks.cancelCompile).toHaveBeenCalledOnce();
    compile.resolve({ ...failedResult, stopped: true });
    await compiling;
    await vi.waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("stop compile", error));
    expect(mocks.notifyError).not.toHaveBeenCalled();
    expect(useCompileStore.getState().log).toContain("Compile stopped.");
  });

  it("leaves an idle compile alone when an install starts", () => {
    expect(stopRunningCompileQuietly()).toBe(false);
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
  });
});

describe("compile log diagnostics", () => {
  const diagnostic: LogDiagnostic = {
    severity: "warning",
    category: "undefined-reference",
    file: "./main.tex",
    line: 10,
    message: "Cannot find reference `fig:x`.",
  };
  const failedResult: CompileResult = {
    ok: false,
    has_pdf: false,
    output_id: null,
    output_revision: null,
    log: "failed",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };

  it("hides the log on Clear without touching what Preflight and the AI read", () => {
    useCompileStore.setState({ status: "error", log: "failed", errors: [{ kind: "error", message: "bad", line: 1, file: null, explanation: null }], diagnostics: [diagnostic] });

    useCompileStore.getState().clearLog();

    const state = useCompileStore.getState();
    expect(compileLogCleared(state)).toBe(true);
    expect(state.log).toBe("failed");
    expect(state.errors).toHaveLength(1);
    expect(state.diagnostics).toEqual([diagnostic]);
    expect(state.status).toBe("error");
  });

  it("does not clear a log that is still being written", () => {
    useCompileStore.setState({ status: "compiling", log: "running" });
    useCompileStore.getState().clearLog();
    expect(useCompileStore.getState().clearedLog).toBeNull();
    useCompileStore.setState({ status: "idle", log: "" });
    useCompileStore.getState().clearLog();
    expect(useCompileStore.getState().clearedLog).toBeNull();
  });

  it("shows the log again as soon as a new compile starts, even when the text repeats", async () => {
    useCompileStore.setState({ status: "error", log: "failed" });
    useCompileStore.getState().clearLog();
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState().log).toBe("failed");
    expect(compileLogCleared(useCompileStore.getState())).toBe(false);
  });

  it("forgets a cleared log when the project resets", () => {
    useCompileStore.setState({ status: "error", log: "failed" });
    useCompileStore.getState().clearLog();
    useCompileStore.getState().reset();
    expect(useCompileStore.getState().clearedLog).toBeNull();
  });

  it("points at the Logs tab when a compile ends with no PDF and no reason", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState().failureReason).toBe(enPreview.empty.compileFailed);
  });

  it("replaces the old log when saving stops the compile, so old errors do not reappear", async () => {
    useCompileStore.setState({ status: "success", log: "! Old error.\n" });
    mocks.saveAllDirty.mockRejectedValue(new Error("disk full"));

    await useCompileStore.getState().recompile();

    const { log, failureReason, status } = useCompileStore.getState();
    expect(status).toBe("error");
    expect(log).toBe(failureReason);
    expect(log).not.toContain("Old error");
  });

  it("resets diagnostics when a compile starts and stores the backend diagnostics from the result", async () => {
    useCompileStore.setState({ diagnostics: [diagnostic] });
    const compile = deferred<CompileResult>();
    mocks.compileProject.mockReturnValue(compile.promise);
    const compiling = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalled());
    expect(useCompileStore.getState().diagnostics).toBeNull();
    compile.resolve({ ...failedResult, diagnostics: [diagnostic] });
    await compiling;
    expect(useCompileStore.getState().status).toBe("error");
    expect(useCompileStore.getState().diagnostics).toEqual([diagnostic]);
  });

  it("leaves diagnostics unset when the backend result carries none", async () => {
    mocks.compileProject.mockResolvedValue(failedResult);
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("error");
    expect(useCompileStore.getState().diagnostics).toBeNull();
  });

  it("clears diagnostics on reset", () => {
    useCompileStore.setState({ diagnostics: [diagnostic] });
    useCompileStore.getState().reset();
    expect(useCompileStore.getState().diagnostics).toBeNull();
  });
});

type ToastActionMock = { label: string; onClick: () => void };

function failedCompile(log: string, errors: CompileError[] = []): CompileResult {
  return {
    ok: false,
    has_pdf: false,
    output_id: null,
    output_revision: null,
    log,
    errors,
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };
}

function succeedNextCompile(revision: number, errors: CompileError[] = []): void {
  const bytes = new Uint8Array([revision, 1, 2]);
  mocks.compileProject.mockResolvedValue({
    ok: true,
    has_pdf: true,
    output_id: fingerprintCompileOutput(bytes),
    output_revision: revision,
    log: "Output written on main.pdf.",
    errors,
    synctex_path: null,
    out_dir: "/build",
    compile_time_ms: 1,
  });
  mocks.readCompiledPdf.mockResolvedValue(bytes.buffer.slice(0));
}

describe("text lost from a successful compile", () => {
  let project = 0;
  let revision = 200;
  const lostText = (code: string): CompileError => ({
    line: null,
    file: null,
    message: "2 characters are missing from the PDF",
    kind: "warning",
    explanation: "Fallback explanation",
    code,
    params: { sample: "大 綱" },
  });
  const notices = () =>
    mocks.infoUnique.mock.calls.filter((call) => String(call[0]).startsWith("lost-text:"));
  const compile = (errors: CompileError[]) => {
    succeedNextCompile(++revision, errors);
    return useCompileStore.getState().recompile();
  };

  beforeEach(() => {
    mocks.files.projectId = `lost-text-${++project}`;
    mocks.files.engine = LATEX_ENGINE;
    useEnginePickerStore.setState({ open: false, source: "manual", findings: [] });
  });

  it("tells the user once, however many compiles keep losing text", async () => {
    await compile([lostText("tex.missing_characters_cjk")]);
    await compile([lostText("tex.missing_characters_cjk")]);
    expect(notices()).toHaveLength(1);
    const [key, message, action, sticky] = notices()[0];
    expect(key).toBe(`lost-text:${mocks.files.projectId}`);
    expect(message).toContain("大 綱");
    expect(message).not.toBe("Fallback explanation");
    expect(action).toBeUndefined();
    expect(sticky).toBe(true);
    expect(useCompileStore.getState().status).toBe("success");
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("keeps the lost-text notice out of automatic compiles and shows it on the next explicit one", async () => {
    succeedNextCompile(++revision, [lostText("tex.missing_characters")]);
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(notices()).toHaveLength(0);
    expect(useCompileStore.getState().errors).toEqual([expect.objectContaining({ code: "tex.missing_characters" })]);

    await compile([lostText("tex.missing_characters")]);
    expect(notices()).toHaveLength(1);
  });

  it("offers pdfLaTeX when CJKutf8 lost the text on the built-in engine", async () => {
    await compile([lostText("tex.missing_characters_cjk_package")]);
    const offer = useCompileStore.getState().offer;
    expect(offer).toMatchObject({ kind: "engine-gap", projectId: mocks.files.projectId });
    const action = notices()[0][2] as ToastActionMock;
    action.onClick();
    const picker = useEnginePickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.source).toBe("compile-failure");
    expect(picker.findings.map((finding) => finding.id)).toEqual(["cjk-pdftex-package"]);
  });

  it("offers no engine switch on system TeX, where the picker doesn't apply", async () => {
    mocks.files.engine = { ...LATEX_ENGINE, id: "latexmk" };
    await compile([lostText("tex.missing_characters_cjk_package")]);
    expect(notices()).toHaveLength(1);
    expect(notices()[0][2]).toBeUndefined();
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("clears the notice once a compile is clean, and warns again if text goes missing later", async () => {
    await compile([lostText("tex.missing_characters")]);
    const id = mocks.infoUnique.mock.results.at(-1)?.value;
    await compile([]);
    expect(mocks.dismiss).toHaveBeenCalledWith(id);
    await compile([lostText("tex.missing_characters")]);
    expect(notices()).toHaveLength(2);
  });

  it("takes the notice away when another project opens, and warns again on return", async () => {
    const first = mocks.files.projectId;
    await compile([lostText("tex.missing_characters")]);
    const id = mocks.infoUnique.mock.results.at(-1)?.value;
    mocks.dismiss.mockClear();
    useCompileStore.getState().reset();
    expect(mocks.dismiss).not.toHaveBeenCalled();

    mocks.files.projectId = `lost-text-${++project}`;
    useCompileStore.getState().reset();
    expect(mocks.dismiss).toHaveBeenCalledWith(id);

    mocks.files.projectId = first;
    await compile([lostText("tex.missing_characters")]);
    expect(notices()).toHaveLength(2);
  });
});

describe("missing TeX file installation", () => {
  let project = 0;
  const key = () => `missing-packages:${mocks.files.projectId}`;
  const offers = () => mocks.infoUnique.mock.calls.filter((call) => call[2] !== undefined);

  beforeEach(() => {
    mocks.files.projectId = `missing-packages-${++project}`;
    mocks.files.engine = { ...LATEX_ENGINE, id: "latexmk" };
    mocks.latexEngineInfo.mockReset().mockResolvedValue({ tlmgr: "/tex/tlmgr" });
    mocks.tlmgrInstallMissing.mockReset().mockResolvedValue("installed");
    mocks.refreshPackages.mockReset().mockResolvedValue(undefined);
    mocks.compileProject.mockResolvedValue(
      failedCompile("! LaTeX Error: File `tikz.sty' not found."),
    );
  });

  async function offer(): Promise<ToastActionMock> {
    await useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(offers()).toHaveLength(1));
    return offers()[0][2] as ToastActionMock;
  }

  it("sends a distro TeX to its own package manager and offers TinyTeX while it would take over", async () => {
    mocks.latexEngineInfo.mockResolvedValue({
      tlmgr: null,
      system_package_manager: "apt",
      tex_complete: false,
    });
    const action = await offer();
    expect(offers()[0][0]).toBe(key());
    expect(offers()[0][1]).toContain("came with your Linux distribution");
    expect(offers()[0][1]).toContain("apt-file search tikz.sty");
    expect(action.label).toBe(enSettings.engine.tinytex.download);
    expect(useCompileStore.getState().offer).toBeNull();
    expect(mocks.tlmgrInstallMissing).not.toHaveBeenCalled();
  });

  it("leaves TinyTeX out when a complete distro TeX would still win", async () => {
    mocks.latexEngineInfo.mockResolvedValue({
      tlmgr: null,
      system_package_manager: "dnf",
      tex_complete: true,
    });
    await useCompileStore.getState().recompile();
    await vi.waitFor(() =>
      expect(mocks.infoUnique).toHaveBeenCalledWith(
        key(),
        expect.stringContaining("sudo dnf install 'tex(tikz.sty)'"),
        undefined,
        true,
      ),
    );
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("stays quiet for a distribution that manages its own packages on the fly", async () => {
    mocks.latexEngineInfo.mockResolvedValue({ tlmgr: null });
    await useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.latexEngineInfo).toHaveBeenCalled());
    await Promise.resolve();
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("offers Japanese support by package name and recompiles after the install", async () => {
    mocks.tlmgrInstall.mockReset().mockResolvedValue("installed");
    mocks.compileProject.mockRejectedValue(
      `@oleafly/error:${JSON.stringify({
        code: "tex.japanese_compiler_installable",
        params: { compiler: "upLaTeX", packages: "collection-langjapanese,upmendex" },
      })}`,
    );
    await useCompileStore.getState().recompile();
    const offered = useCompileStore.getState().offer;
    expect(offered).toEqual({
      kind: "tex-packages",
      projectId: mocks.files.projectId,
      packages: ["collection-langjapanese", "upmendex"],
    });
    expect(useCompileStore.getState().failureReason).toContain("Install Japanese support");
    succeedNextCompile(7);
    acceptCompileOffer(offered as CompileOffer);
    await vi.waitFor(() =>
      expect(mocks.tlmgrInstall).toHaveBeenCalledExactlyOnceWith(["collection-langjapanese", "upmendex"]),
    );
    expect(mocks.tlmgrInstallMissing).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
  });

  it("offers a tagged compile's missing files in a Tectonic project and reruns the tagged compile", async () => {
    mocks.files.engine = { ...LATEX_ENGINE, id: "latex" };
    const rerun = vi.fn();
    offerPackagesForTaggedCompile(
      mocks.files.projectId as string,
      "! LaTeX Error: File `tagpdf-base.sty' not found.",
      rerun,
    );
    await vi.waitFor(() => expect(offers()).toHaveLength(1));
    expect(offers()[0][0]).toBe(key());
    expect(offers()[0][1]).toContain("tagpdf-base.sty");
    const action = offers()[0][2] as ToastActionMock;
    action.onClick();
    await vi.waitFor(() => expect(rerun).toHaveBeenCalledTimes(1));
    expect(mocks.tlmgrInstallMissing).toHaveBeenCalledExactlyOnceWith(["tagpdf-base.sty"]);
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("stays quiet when a tagged compile's log names no missing file", async () => {
    const rerun = vi.fn();
    offerPackagesForTaggedCompile(mocks.files.projectId as string, "! Undefined control sequence.", rerun);
    await Promise.resolve();
    expect(mocks.latexEngineInfo).not.toHaveBeenCalled();
    expect(offers()).toHaveLength(0);
  });

  it("sends filenames to the resolver and recompiles only after installation", async () => {
    const action = await offer();
    expect(offers()[0][0]).toBe(key());
    expect(offers()[0][3]).toBe(true);
    const install = deferred<string>();
    mocks.tlmgrInstallMissing.mockReturnValue(install.promise);
    action.onClick();
    action.onClick();
    await vi.waitFor(() =>
      expect(mocks.tlmgrInstallMissing).toHaveBeenCalledExactlyOnceWith(["tikz.sty"]),
    );
    expect(mocks.infoUnique).toHaveBeenCalledTimes(2);
    expect(mocks.infoUnique).toHaveBeenLastCalledWith(
      key(),
      expect.stringContaining("tikz.sty"),
      undefined,
      true,
    );
    const installingId = mocks.infoUnique.mock.results[1].value;
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
    install.resolve("installed");
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
    expect(mocks.dismiss).toHaveBeenCalledWith(installingId);
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("does not compile a different project after an installation finishes", async () => {
    const action = await offer();
    const install = deferred<string>();
    mocks.tlmgrInstallMissing.mockReturnValue(install.promise);
    action.onClick();
    mocks.files.projectId = "other-project";
    install.resolve("installed");
    await vi.waitFor(() => expect(mocks.refreshPackages).toHaveBeenCalled());
    await vi.dynamicImportSettled();
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
  });

  it("reports a failed install in the same notice and offers the set again on the next compile", async () => {
    const action = await offer();
    mocks.tlmgrInstallMissing.mockRejectedValueOnce(
      "TeX Live has no package that provides tikz.sty.",
    );
    action.onClick();
    await vi.waitFor(() => expect(mocks.errorUnique).toHaveBeenCalledOnce());
    const [errorKey, message] = mocks.errorUnique.mock.calls[0];
    expect(errorKey).toBe(key());
    expect(message).toContain("tikz.sty");
    expect(message).toContain("TeX Live has no package");
    expect(mocks.logError).toHaveBeenCalledWith(
      "install missing packages",
      "TeX Live has no package that provides tikz.sty.",
    );
    await useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(offers()).toHaveLength(2));
    expect(offers()[1][0]).toBe(key());
    await useCompileStore.getState().recompile();
    await vi.dynamicImportSettled();
    expect(offers()).toHaveLength(2);
    expect(mocks.tlmgrInstallMissing).toHaveBeenCalledTimes(1);
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("keeps an automatic compile quiet and leaves the install in the preview", async () => {
    await useCompileStore.getState().recompile({ origin: "automatic" });
    await vi.waitFor(() =>
      expect(useCompileStore.getState().offer).toEqual({
        kind: "missing-packages",
        projectId: mocks.files.projectId,
        packages: ["tikz.sty"],
      }),
    );
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();

    const offered = useCompileStore.getState().offer;
    if (!offered) throw new Error("expected a compile offer");
    acceptCompileOffer(offered);
    expect(useCompileStore.getState().offer).toBeNull();
    await vi.waitFor(() =>
      expect(mocks.tlmgrInstallMissing).toHaveBeenCalledExactlyOnceWith(["tikz.sty"]),
    );
  });

  it("points at the distribution gap instead of offering a one-by-one install", async () => {
    mocks.texDistributionGapNotice.mockReturnValue("Pinned with TeX Live, missing 900 packages.");
    await useCompileStore.getState().recompile();
    await vi.dynamicImportSettled();
    expect(mocks.infoUnique).toHaveBeenCalledExactlyOnceWith(
      key(),
      "Pinned with TeX Live, missing 900 packages.",
    );
    expect(offers()).toHaveLength(0);

    mocks.infoUnique.mockClear();
    await useCompileStore.getState().recompile({ origin: "automatic" });
    await vi.dynamicImportSettled();
    expect(mocks.infoUnique).not.toHaveBeenCalled();
  });

  it("ignores an install action once another project is open", async () => {
    const action = await offer();
    mocks.files.projectId = "another-project";
    action.onClick();
    expect(mocks.tlmgrInstallMissing).not.toHaveBeenCalled();
  });

  it("offers each set of missing files once, however often the compile repeats", async () => {
    await offer();
    for (let attempt = 0; attempt < 5; attempt++) {
      await useCompileStore.getState().recompile();
    }
    await vi.dynamicImportSettled();
    expect(offers()).toHaveLength(1);
    mocks.compileProject.mockResolvedValue(
      failedCompile("! LaTeX Error: File `pgfplots.sty' not found."),
    );
    await useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(offers()).toHaveLength(2));
    expect(offers()[1][0]).toBe(key());
    expect(offers()[1][1]).toContain("pgfplots.sty");
  });

  it("folds the personal tree notice into the same notice", async () => {
    const action = await offer();
    succeedNextCompile(11);
    mocks.tlmgrInstallMissing.mockResolvedValue(
      "[Oleafly] The system TeX tree is not writable, so the packages went into your personal tree at /home/u/texmf.\ntlmgr: installing pgf",
    );
    action.onClick();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
    expect(mocks.infoUnique).toHaveBeenCalledTimes(3);
    const final = mocks.infoUnique.mock.calls[2];
    expect(final[0]).toBe(key());
    expect(final[1]).toContain("/home/u/texmf");
    expect(final[2]).toBeUndefined();
    expect(final[3]).toBeUndefined();
    expect(mocks.dismiss).not.toHaveBeenCalled();
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(mocks.logError).not.toHaveBeenCalledWith(
      "install missing packages",
      expect.stringContaining("personal tree"),
    );
  });

  it("clears the offer after the next successful compile", async () => {
    await offer();
    const offerId = mocks.infoUnique.mock.results[0].value;
    succeedNextCompile(7);
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("success");
    expect(mocks.dismiss).toHaveBeenCalledWith(offerId);
  });

  it("reads only Oleafly notices out of the installer output", () => {
    expect(installerNotices("tlmgr: installing pgf\nrunning mktexlsr")).toEqual([]);
    expect(
      installerNotices("[Oleafly] Packages went to the user tree.\ntlmgr: done"),
    ).toEqual(["Packages went to the user tree."]);
    expect(installerNotices(`[Oleafly] ${"x".repeat(500)}`)).toEqual([]);
  });
});

describe("bundled-engine compile failures", () => {
  let project = 0;
  const bundleFailure = [
    "error: this bundle isn't cached, and we couldn't get it from the internet",
    "caused by: unexpected HTTP response code 503 for URL https://mirrors.oleafly.com/tex-bundles/tlextras-2022.0r0.tar",
    "! LaTeX Error: File `amsmath.sty' not found.",
  ].join("\n");

  beforeEach(() => {
    mocks.files.projectId = `bundled-engine-${++project}`;
    mocks.files.engine = LATEX_ENGINE;
    mocks.latexEngineInfo.mockReset().mockResolvedValue({ tlmgr: "/tex/tlmgr" });
    useEnginePickerStore.setState({ open: false, source: "manual", findings: [] });
  });

  function failWith(log: string, errors: CompileError[] = []) {
    mocks.compileProject.mockResolvedValue(failedCompile(log, errors));
  }

  it("opens the engine picker for a Tectonic template failure the user compiled", async () => {
    failWith(
      [
        "! Package hyperref Error: Wrong driver option `pdftex',",
        'error: pdf: image inclusion failed for "images/MDHlogga.eps"',
      ].join("\n"),
    );
    await useCompileStore.getState().recompile();
    const picker = useEnginePickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.source).toBe("compile-failure");
    expect(picker.findings.map((f) => f.id)).toEqual([
      "hyperref-pdftex-driver",
      "eps-image",
    ]);
    expect(useCompileStore.getState().offer).toMatchObject({ kind: "engine-gap" });
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
  });

  it("keeps an automatic compile quiet and leaves the engine choice in the preview", async () => {
    failWith(
      [
        "! Package hyperref Error: Wrong driver option `pdftex',",
        'error: pdf: image inclusion failed for "images/MDHlogga.eps"',
      ].join("\n"),
    );
    await useCompileStore.getState().recompile({ origin: "automatic" });
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    const offered = useCompileStore.getState().offer;
    expect(offered).toMatchObject({ kind: "engine-gap", projectId: mocks.files.projectId });
    if (!offered) throw new Error("expected a compile offer");

    acceptCompileOffer(offered);
    const picker = useEnginePickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.source).toBe("compile-failure");
    expect(picker.findings.map((f) => f.id)).toEqual([
      "hyperref-pdftex-driver",
      "eps-image",
    ]);
  });

  it("opens the engine picker once for the compile that runs when the project opens", async () => {
    failWith(
      [
        "! Package hyperref Error: Wrong driver option `pdftex',",
        'error: pdf: image inclusion failed for "images/MDHlogga.eps"',
      ].join("\n"),
    );
    const projectId = mocks.files.projectId;
    if (!projectId) throw new Error("expected an open project");
    expectEngineChoiceOnOpen(projectId);
    await useCompileStore.getState().recompile({ origin: "automatic" });
    const picker = useEnginePickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.source).toBe("compile-failure");

    useEnginePickerStore.setState({ open: false });
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(useEnginePickerStore.getState().open).toBe(false);
  });

  it("falls back to the findings of the open scan when the log names no known gap", async () => {
    const minted = importCompatFinding("minted");
    mocks.projectCompatibilityFindings.mockReturnValue([minted]);
    failWith("! Undefined control sequence.");
    await useCompileStore.getState().recompile();
    expect(mocks.projectCompatibilityFindings).toHaveBeenCalledWith(mocks.files.projectId);
    expect(useEnginePickerStore.getState().findings.map((f) => f.id)).toEqual(["minted"]);
  });

  const shellescNotice = [
    "(shellesc.sty",
    "Package: shellesc 2019/11/08 v1.0c unified shell escape interface for LaTeX",
    "",
    "",
    "Package shellesc Warning: Shell escape disabled on input line 73.",
    "",
    ")",
  ];

  const capacityError = (code: string, store: string, line: number): CompileError => ({
    line,
    file: "main.tex",
    message: `TeX capacity exceeded, sorry [${store}].`,
    kind: "error",
    explanation: null,
    code,
  });

  const memoryFailure = [
    ...shellescNotice,
    "Runaway definition?",
    String.raw`->\pgfsyssoftpath@movetotoken {0.0pt}{23.98615pt}\pgfsyssoftpath@linetotoken \E`,
    "TC.",
    "! TeX capacity exceeded, sorry [main memory size=5000000].",
    String.raw`\pgfsyssoftpath@thepath ...tpath@linetotoken \ETC.`,
    String.raw`l.9   \end{axis}`,
    "No pages of output.",
  ].join("\n");

  it.each(["explicit", "automatic"] as const)(
    "offers no engine for a command that calls itself in an %s compile",
    async (origin) => {
      mocks.projectCompatibilityFindings.mockReturnValue([importCompatFinding("fontspec")]);
      failWith(
        [
          ...shellescNotice,
          "! TeX capacity exceeded, sorry [input stack size=5000].",
          String.raw`\station ->\station `,
          String.raw`l.6 ... anemometer on the church tower at \station`,
          "No pages of output.",
        ].join("\n"),
        [capacityError("tex.explain.capacity_loop", "input stack size=5000", 6)],
      );
      await useCompileStore.getState().recompile({ origin });
      expect(useCompileStore.getState().status).toBe("error");
      expect(useEnginePickerStore.getState().open).toBe(false);
      expect(useCompileStore.getState().offer).toBeNull();
    },
  );

  it("names the memory limit alone when the document fills the built-in engine's memory", async () => {
    mocks.projectCompatibilityFindings.mockReturnValue([importCompatFinding("fontspec")]);
    failWith(memoryFailure, [capacityError("tex.explain.capacity_memory", "main memory size=5000000", 9)]);
    await useCompileStore.getState().recompile();
    const picker = useEnginePickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.source).toBe("compile-failure");
    expect(picker.findings.map((f) => f.id)).toEqual(["tex-capacity"]);
    expect(useCompileStore.getState().offer).toMatchObject({
      kind: "engine-gap",
      findings: [expect.objectContaining({ id: "tex-capacity" })],
    });
  });

  it("offers no LuaLaTeX to a document that runs out of memory with a package only XeTeX runs", async () => {
    const xeCJK = "(xeCJK.sty";
    failWith([xeCJK, memoryFailure].join("\n"), [
      capacityError("tex.explain.capacity_memory", "main memory size=5000000", 9),
    ]);
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(useCompileStore.getState().offer).toBeNull();

    failWith(["(ctex-engine-xetex.def", xeCJK, memoryFailure].join("\n"), [
      capacityError("tex.explain.capacity_memory", "main memory size=5000000", 9),
    ]);
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().findings.map((f) => f.id)).toEqual(["tex-capacity"]);
  });

  it("still says a package is not downloaded when an offline compile also runs out of memory", async () => {
    mocks.settings.offline = true;
    failWith("! LaTeX Error: File `pgfplots.sty' not found.", [
      capacityError("tex.explain.capacity_memory", "main memory size=5000000", 9),
    ]);
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(useCompileStore.getState().offer).toBeNull();
    expect(mocks.errorUnique).toHaveBeenCalledOnce();
    expect(mocks.errorUnique.mock.calls[0][1]).toContain("pgfplots.sty");
  });

  it("offers no engine for a typo in a document that loads shellesc", async () => {
    failWith(
      [
        "Document Class: standalone 2018/03/26 v1.3a Class to compile TeX sub-files stan",
        "dalone",
        ...shellescNotice,
        "! Undefined control sequence.",
        String.raw`l.3 \foo`,
        "No pages of output.",
      ].join("\n"),
    );
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("offers the engine choice for a known gap even when the package download failed", async () => {
    const minted = importCompatFinding("minted");
    mocks.projectCompatibilityFindings.mockReturnValue([minted]);
    failWith(bundleFailure);
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(useCompileStore.getState().offer).toMatchObject({
      kind: "engine-gap",
      projectId: mocks.files.projectId,
      findings: [expect.objectContaining({ id: "minted" })],
    });
    await useCompileStore.getState().recompile();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    const picker = useEnginePickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.findings.map((f) => f.id)).toEqual(["minted"]);
  });

  function succeedWith(fields: Partial<CompileResult>) {
    const bytes = new Uint8Array([7, 1, 2]);
    mocks.compileProject.mockResolvedValue({
      ok: true,
      has_pdf: true,
      output_id: fingerprintCompileOutput(bytes),
      output_revision: 7,
      log: "Output written on main.pdf.",
      errors: [],
      synctex_path: null,
      out_dir: "/build",
      compile_time_ms: 1,
      ...fields,
    });
    mocks.readCompiledPdf.mockResolvedValue(bytes.buffer.slice(0));
  }

  const lostText = (code: string): CompileResult["errors"] => [
    {
      kind: "warning",
      code,
      params: { sample: "한 글" },
      message: "5 characters are missing from the PDF",
      line: null,
      file: "main.tex",
      explanation: "Fallback explanation",
    },
  ];

  it("clears the lost text notice when the same PDF comes back clean", async () => {
    succeedWith({ errors: lostText("tex.missing_characters_cjk") });
    await useCompileStore.getState().recompile();
    const id = mocks.infoUnique.mock.results[0].value;
    succeedWith({});
    await useCompileStore.getState().recompile();
    expect(mocks.dismiss).toHaveBeenCalledWith(id);
  });

  it.each([
    "tex.index_needs_latexmk",
    "tex.glossary_resources_need_latexmk",
  ])("offers latexmk after a compile that left out %s, without opening the picker", async (code) => {
    succeedWith({
      errors: [
        {
          kind: "warning",
          code,
          message: "The index wasn't built",
          line: null,
          file: null,
          explanation: null,
        },
      ],
    });
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().status).toBe("success");
    expect(useEnginePickerStore.getState().open).toBe(false);
    const offered = useCompileStore.getState().offer;
    expect(offered).toMatchObject({
      kind: "engine-gap",
      projectId: mocks.files.projectId,
      findings: [{ id: "glossaries-index" }],
    });
    acceptCompileOffer(offered as CompileOffer);
    expect(useEnginePickerStore.getState().source).toBe("compile-failure");
    useEnginePickerStore.setState({ open: false, source: "manual", findings: [] });
  });

  it("makes no index offer for a compile with no gap", async () => {
    succeedWith({});
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("offers no switch after the user chose to keep the built-in engine", async () => {
    const projectId = mocks.files.projectId;
    if (!projectId) throw new Error("expected an open project");
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    try {
      dismissEngineHint(projectId, [importCompatFinding("cjk-pdftex-package")]);
      succeedWith({ errors: lostText("tex.missing_characters_cjk_package") });
      await useCompileStore.getState().recompile();
      expect(useEnginePickerStore.getState().open).toBe(false);
      expect(useCompileStore.getState().offer).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not send a bundled font named by family to the engine picker", async () => {
    failWith('! Package fontspec Error: The font "UnBatang" cannot be found.', [
      {
        line: 4,
        file: "main.tex",
        message: 'Package fontspec Error: The font "UnBatang" cannot be found.',
        kind: "error",
        explanation: null,
        code: "tex.font_in_bundle",
        params: { font: "UnBatang", file: "UnBatang.ttf" },
      },
    ]);
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(useCompileStore.getState().errors[0].explanation).toContain("UnBatang.ttf");
  });

  it("still offers the engine for a font that isn't in the bundle", async () => {
    failWith('! Package fontspec Error: The font "Comic Sans" cannot be found.', [
      {
        line: 4,
        file: "main.tex",
        message: 'Package fontspec Error: The font "Comic Sans" cannot be found.',
        kind: "error",
        explanation: null,
      },
    ]);
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().findings.map((f) => f.id)).toEqual(["fontspec"]);
  });

  it("drops the T1 warning when every source is plain ASCII", async () => {
    const warning = {
      line: null,
      file: null,
      message: "T1",
      kind: "warning",
      explanation: "English fallback",
      code: "tex.t1_fontenc_unicode_engine",
    };
    mocks.files.files = {
      [mocks.files.mainDoc]: { content: "\\documentclass{article}" },
    } as unknown as typeof mocks.files.files;
    succeedWith({ errors: [warning] });
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().errors).toEqual([]);
    mocks.files.files = {
      [mocks.files.mainDoc]: { content: "Straße" },
    } as unknown as typeof mocks.files.files;
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState().errors.map((error) => error.code)).toEqual([
      "tex.t1_fontenc_unicode_engine",
    ]);
  });

  it("shows the coded message when a recompile produces the output already on screen", async () => {
    succeedWith({});
    await useCompileStore.getState().recompile();
    mocks.readCompiledPdf.mockClear();
    succeedWith({
      errors: [
        {
          line: null,
          file: "main.tex",
          message: "LaTeX Warning: `h' float specifier changed to `ht'.",
          kind: "warning",
          explanation: "English fallback",
          code: "tex.explain.float_moved",
        },
      ],
    });
    await useCompileStore.getState().recompile();
    expect(mocks.readCompiledPdf).not.toHaveBeenCalled();
    expect(useCompileStore.getState().status).toBe("success");
    expect(useCompileStore.getState().errors.map((error) => error.explanation)).toEqual([
      enErrors.tex.explain.float_moved,
    ]);
  });

  it("keeps the T1 warning away when a recompile of plain ASCII produces the same output", async () => {
    const warning = {
      line: null,
      file: null,
      message: "T1",
      kind: "warning",
      explanation: "English fallback",
      code: "tex.t1_fontenc_unicode_engine",
    };
    mocks.files.files = {
      [mocks.files.mainDoc]: { content: "\\documentclass{article}" },
    } as unknown as typeof mocks.files.files;
    succeedWith({ errors: [warning] });
    await useCompileStore.getState().recompile();
    mocks.readCompiledPdf.mockClear();
    await useCompileStore.getState().recompile();
    expect(mocks.readCompiledPdf).not.toHaveBeenCalled();
    expect(useCompileStore.getState().errors).toEqual([]);
  });

  it("clears the offer when the next compile starts", async () => {
    failWith("! LaTeX Error: File `thesisMDU.cls' not found.");
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(useCompileStore.getState().offer).not.toBeNull();
    succeedNextCompile(12);
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(useCompileStore.getState().status).toBe("success");
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("says a package offline mode has not downloaded needs a download, and offers to turn offline mode off", async () => {
    const setOffline = vi.fn();
    const settings = mocks.settings as typeof mocks.settings & { setOffline?: typeof setOffline };
    settings.setOffline = setOffline;
    mocks.settings.offline = true;
    failWith("! LaTeX Error: File `tikz.sty' not found.");
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject.mock.calls[0][2]).toBe(true);
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(useCompileStore.getState().offer).toBeNull();
    expect(mocks.errorUnique).toHaveBeenCalledOnce();
    const [key, message, action] = mocks.errorUnique.mock.calls[0];
    expect(key).toBe(`compile-retry:${mocks.files.projectId}`);
    expect(message).toContain("Offline mode is on");
    expect(message).toContain("tikz.sty");
    expect(useCompileStore.getState().failureReason).toBe(message);
    expect((action as ToastActionMock).label).toBe("Turn off and compile");
    (action as ToastActionMock).onClick();
    expect(setOffline).toHaveBeenCalledWith(false);
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
    delete settings.setOffline;
  });

  it("keeps the engine picker for the same missing file when offline mode is off", async () => {
    failWith("! LaTeX Error: File `tikz.sty' not found.");
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(true);
    expect(mocks.errorUnique).not.toHaveBeenCalled();
  });

  it("keeps real gaps on the engine picker while offline", async () => {
    mocks.settings.offline = true;
    failWith("! Package minted Error: You must invoke LaTeX with -shell-escape");
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(true);
    expect(mocks.errorUnique).not.toHaveBeenCalled();
  });

  it("answers a failed bundle download the user compiled, and stays quiet for automatic compiles", async () => {
    failWith(bundleFailure);
    await useCompileStore.getState().recompile();
    expect(useEnginePickerStore.getState().open).toBe(false);
    expect(mocks.errorUnique).toHaveBeenCalledOnce();
    const [key, message, action, sticky] = mocks.errorUnique.mock.calls[0];
    expect(key).toBe(`compile-retry:${mocks.files.projectId}`);
    expect(sticky).toBe(true);
    expect(message).not.toContain("HTTP 503");
    expect(message).toContain("Check your connection");
    expect((action as ToastActionMock).label).toBe("Compile again");
    expect(useCompileStore.getState().failureReason).toBe(message);
    await useCompileStore.getState().recompile({ origin: "automatic" });
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(mocks.errorUnique).toHaveBeenCalledOnce();
    expect(useCompileStore.getState().failureReason).toBe(message);
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    (action as ToastActionMock).onClick();
    await vi.waitFor(() => expect(mocks.errorUnique).toHaveBeenCalledTimes(2));
    expect(mocks.compileProject).toHaveBeenCalledTimes(4);
    expect(mocks.errorUnique.mock.calls[1][0]).toBe(key);
  });

  it("retries once when the connection returns and clears the notice after a success", async () => {
    vi.stubGlobal("window", new EventTarget());
    try {
      failWith(bundleFailure);
      await useCompileStore.getState().recompile();
      const noticeId = mocks.errorUnique.mock.results[0].value;
      succeedNextCompile(9);
      globalThis.window.dispatchEvent(new Event("online"));
      await vi.waitFor(() => expect(useCompileStore.getState().status).toBe("success"));
      expect(mocks.compileProject).toHaveBeenCalledTimes(2);
      expect(mocks.dismiss).toHaveBeenCalledWith(noticeId);
      globalThis.window.dispatchEvent(new Event("online"));
      await vi.dynamicImportSettled();
      expect(mocks.compileProject).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("runs the missing-package offer on the first failure after the switch to latexmk", async () => {
    failWith("! LaTeX Error: File `thesisMDU.cls' not found.");
    await useCompileStore.getState().recompile();
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(useEnginePickerStore.getState().open).toBe(true);
    expect(useEnginePickerStore.getState().findings.map((f) => f.id)).toContain(
      "missing-sty-on-bundled-engine",
    );

    mocks.files.engine = { ...LATEX_ENGINE, id: "latexmk" };
    mocks.tlmgrInstallMissing.mockReset().mockResolvedValue("installed");
    await useCompileStore.getState().recompile();
    await vi.waitFor(() =>
      expect(
        mocks.infoUnique.mock.calls.some(
          (call) =>
            call[0] === `missing-packages:${mocks.files.projectId}` &&
            String(call[1]).includes("thesisMDU.cls"),
        ),
      ).toBe(true),
    );
  });
});

describe("an opened folder without a main document", () => {
  beforeEach(() => {
    mocks.files.manifestHome = "device";
    mocks.files.mainDoc = "main.tex";
    mocks.files.activePath = null;
    mocks.files.tree = [{ path: "notes/draft.md", is_dir: false }];
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
  });

  it("does not compile and says how to pick a main document", async () => {
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.saveAllDirty).not.toHaveBeenCalled();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enShell.openedFolder.noMain,
    });
    expect(useCompileStore.getState().lastAttemptIdentity?.projectId).toBe("project");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("compiles again once the folder has a main document", async () => {
    mocks.files.tree = [{ path: "main.tex", is_dir: false }];
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
  });

  it("compiles a folder whose saved main differs from the file on disk only in case", async () => {
    mocks.files.tree = [{ path: "Main.tex", is_dir: false }];
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
  });
});

describe("a project folder that is not available", () => {
  const missing = `@oleafly/error:${JSON.stringify({
    code: "project.linked_missing",
    params: { folder: "thesis" },
    detail: null,
  })}`;

  beforeEach(() => {
    useProjectAvailabilityStore.getState().reset("project");
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
  });

  afterEach(() => {
    useProjectAvailabilityStore.getState().reset(null);
  });

  it("pauses compiling without calling the compiler or raising a toast", async () => {
    useProjectAvailabilityStore.getState().report("project", "missing");
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.saveAllDirty).not.toHaveBeenCalled();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.folderUnavailable.compile,
    });
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("clears the paused notice once the folder is back and leaves other states alone", async () => {
    useProjectAvailabilityStore.getState().report("project", "missing");
    await useCompileStore.getState().recompile();
    clearFolderPause();
    expect(useCompileStore.getState()).toMatchObject({ status: "idle", failureReason: null });

    useCompileStore.setState({ status: "unavailable", failureReason: "Pandoc is missing." });
    clearFolderPause();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: "Pandoc is missing.",
    });
  });

  it("pauses instead of failing when the folder goes away during a compile, and clears once it is back", async () => {
    mocks.compileProject.mockRejectedValue(missing);
    await useCompileStore.getState().recompile();
    expect(useProjectAvailabilityStore.getState().availability).toBe("missing");
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.folderUnavailable.compile,
    });
    expect(useCompileStore.getState().log).not.toContain("@oleafly/error");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();

    useProjectAvailabilityStore.getState().report("project", "ok");
    clearFolderPause();
    expect(useCompileStore.getState()).toMatchObject({ status: "idle", failureReason: null });
  });

  it("still reports other compiler failures as errors with readable text", async () => {
    mocks.compileProject.mockRejectedValue(
      `@oleafly/error:${JSON.stringify({ code: "project.not_found", params: {}, detail: null })}`,
    );
    await useCompileStore.getState().recompile();
    expect(useProjectAvailabilityStore.getState().availability).toBe("ok");
    const state = useCompileStore.getState();
    expect(state.status).toBe("error");
    expect(state.failureReason ?? "").not.toContain("@oleafly/error");
  });

  it("pauses when saving another open file finds the folder gone", async () => {
    mocks.saveAllDirty.mockRejectedValue(new SaveFlushError([{ path: "chapter.tex", reason: missing }]));
    await useCompileStore.getState().recompile();
    expect(useProjectAvailabilityStore.getState().availability).toBe("missing");
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.folderUnavailable.compile,
    });
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.reportFileSaveFailure).not.toHaveBeenCalled();
  });

  it("pauses when the folder went away while the files were being saved", async () => {
    mocks.saveAllDirty.mockImplementation(async () => {
      useProjectAvailabilityStore.getState().report("project", "missing");
      throw new SaveFlushError([{ path: "chapter.tex", reason: enCore.folderUnavailable.saveReason }]);
    });
    await useCompileStore.getState().recompile();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.folderUnavailable.compile,
    });
    expect(mocks.reportFileSaveFailure).not.toHaveBeenCalled();
  });

  it("only logs a background save failure while the folder is unavailable", () => {
    useProjectAvailabilityStore.getState().report("project", "missing");
    const error = new Error("folder gone");
    reportCompileSaveFailure(
      "live preview save",
      mocks.files as unknown as Parameters<typeof reportCompileSaveFailure>[1],
      error,
    );
    expect(mocks.reportFileSaveFailure).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith("live preview save", error);
  });
});

describe("automatic compiles and main document detection", () => {
  const compileResult = {
    ok: false,
    has_pdf: false,
    log: "",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };

  beforeEach(() => {
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
  });

  it.each(["ask", "no_main"] as const)(
    "skips an automatic compile while detection says %s, without a toast",
    async (decision) => {
      mocks.files.mainDecision = decision;
      await useCompileStore.getState().recompile({ origin: "automatic" });
      expect(mocks.compileProject).not.toHaveBeenCalled();
      expect(mocks.saveAllDirty).not.toHaveBeenCalled();
      expect(useCompileStore.getState()).toMatchObject({
        status: "idle",
        failureReason: null,
        lastAttemptIdentity: null,
      });
      expect(mocks.toastError).not.toHaveBeenCalled();
      expect(mocks.errorUnique).not.toHaveBeenCalled();
      expect(mocks.infoUnique).not.toHaveBeenCalled();
      expect(mocks.notifyError).not.toHaveBeenCalled();
    },
  );

  it("still compiles on request, and automatically once a main is decided", async () => {
    mocks.compileProject.mockResolvedValue(compileResult);
    mocks.files.mainDecision = "ask";
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
    mocks.files.mainDecision = "auto";
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(mocks.compileProject).toHaveBeenCalledTimes(2);
  });

  it("compiles an agent's request while the main is undecided, without a toast", async () => {
    mocks.compileProject.mockResolvedValue(compileResult);
    mocks.files.mainDecision = "ask";
    await useCompileStore.getState().recompile({ origin: "agent" });
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("refuses an agent's compile when the folder has no main document", async () => {
    mocks.compileProject.mockResolvedValue(compileResult);
    mocks.files.mainDecision = "no_main";
    await useCompileStore.getState().recompile({ origin: "agent" });
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.saveAllDirty).not.toHaveBeenCalled();
    expect(useCompileStore.getState().status).toBe("idle");
  });

  it("runs an agent's request that waited behind a running compile while the main is undecided", async () => {
    mocks.files.mainDecision = "ask";
    const first = deferred<typeof compileResult>();
    mocks.compileProject.mockReturnValueOnce(first.promise).mockResolvedValue(compileResult);
    const running = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(1));
    await useCompileStore.getState().recompile({ origin: "agent" });
    first.resolve(compileResult);
    await running;
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(2));
  });

  it("still drops a background request that waited behind a running compile while the main is undecided", async () => {
    mocks.files.mainDecision = "ask";
    const first = deferred<typeof compileResult>();
    mocks.compileProject.mockReturnValueOnce(first.promise).mockResolvedValue(compileResult);
    const running = useCompileStore.getState().recompile();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(1));
    await useCompileStore.getState().recompile({ origin: "automatic" });
    first.resolve(compileResult);
    await running;
    await new Promise((done) => setTimeout(done, 0));
    expect(mocks.compileProject).toHaveBeenCalledTimes(1);
    expect(useCompileStore.getState().status).not.toBe("compiling");
  });

  it("keeps an automatic compile that folder trust refuses out of toasts", async () => {
    mocks.compileProject.mockRejectedValue(
      `@oleafly/error:${JSON.stringify({ code: "trust.system_tex", params: {}, detail: null })}`,
    );
    await useCompileStore.getState().recompile({ origin: "automatic" });
    const state = useCompileStore.getState();
    expect(state.status).toBe("error");
    expect(state.failureReason ?? "").not.toContain("@oleafly/error");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.infoUnique).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });
});

describe("stopping an outdated automatic compile", () => {
  const compileResult = {
    ok: false,
    has_pdf: false,
    log: "",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };
  const stoppedResult = { ...compileResult, stopped: true };
  const later = () => Date.now() + 1_000;

  beforeEach(() => {
    useCompileStore.setState({ checkSyntaxBeforeCompile: false, compileTimeMs: null });
  });

  async function startCompile(origin: "automatic" | "explicit" | "agent") {
    const compile = deferred<typeof stoppedResult>();
    mocks.compileProject.mockReturnValueOnce(compile.promise);
    const calls = mocks.compileProject.mock.calls.length;
    const running = useCompileStore.getState().recompile({ origin });
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledTimes(calls + 1));
    return { compile, running };
  }

  it("stops an automatic compile that began before the latest edit, once", async () => {
    const { compile, running } = await startCompile("automatic");

    expect(stopOutdatedAutomaticCompile(later())).toBe(true);
    expect(stopOutdatedAutomaticCompile(later())).toBe(false);
    expect(mocks.cancelCompile).toHaveBeenCalledOnce();

    compile.resolve(stoppedResult);
    await running;
    expect(useCompileStore.getState().status).not.toBe("compiling");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("never stops the compile that replaced a stopped one", async () => {
    const first = await startCompile("automatic");
    expect(stopOutdatedAutomaticCompile(later())).toBe(true);
    first.compile.resolve(stoppedResult);
    await first.running;

    const restart = await startCompile("automatic");
    expect(stopOutdatedAutomaticCompile(later())).toBe(false);
    expect(mocks.cancelCompile).toHaveBeenCalledOnce();
    restart.compile.resolve({ ...compileResult, stopped: false });
    await restart.running;

    const next = await startCompile("automatic");
    expect(stopOutdatedAutomaticCompile(later())).toBe(true);
    next.compile.resolve(stoppedResult);
    await next.running;
  });

  it.each(["explicit", "agent"] as const)("leaves a compile started by %s running", async (origin) => {
    const { compile, running } = await startCompile(origin);
    expect(stopOutdatedAutomaticCompile(later())).toBe(false);
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
    compile.resolve({ ...compileResult, stopped: false });
    await running;
  });

  it("leaves a compile that already includes the latest edit", async () => {
    const editedAt = Date.now() - 1_000;
    const { compile, running } = await startCompile("automatic");
    expect(stopOutdatedAutomaticCompile(editedAt)).toBe(false);
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
    compile.resolve({ ...compileResult, stopped: false });
    await running;
  });

  it("lets a compile that is three quarters done finish", async () => {
    useCompileStore.setState({ compileTimeMs: 10_000 });
    const { compile, running } = await startCompile("automatic");
    const now = Date.now();
    expect(stopOutdatedAutomaticCompile(now + 20_000, now + 7_600)).toBe(false);
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
    expect(stopOutdatedAutomaticCompile(now + 20_000, now + 7_000)).toBe(true);
    compile.resolve(stoppedResult);
    await running;
  });

  it("leaves a compile alone while it downloads packages", async () => {
    const { compile, running } = await startCompile("automatic");
    useCompileStore.setState({ phase: "downloading" });
    expect(stopOutdatedAutomaticCompile(later())).toBe(false);
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
    compile.resolve({ ...compileResult, stopped: false });
    await running;
  });

  it("does nothing when no compile is running", () => {
    expect(stopOutdatedAutomaticCompile(later())).toBe(false);
    expect(mocks.cancelCompile).not.toHaveBeenCalled();
  });
});

describe("a project pinned to a Typst version that is not installed", () => {
  const typst = (missing: string | null) => ({
    ...LATEX_ENGINE,
    id: "typst",
    label: "Typst",
    source_format: "typst",
    main_document: "main.typ",
    source_extensions: ["typ"],
    capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst", supports_offline: false },
    typst_version: "0.13.1",
    typst_resolved: missing ? null : { version: "0.13.1", source: "downloaded" },
    typst_missing: missing,
  });
  const missingOffer = { kind: "typst-version-missing", projectId: "project", version: "0.13.1" };
  const typstSuccess: CompileResult = {
    ok: true,
    has_pdf: false,
    output_id: null,
    output_revision: null,
    log: "",
    errors: [],
    synctex_path: null,
    out_dir: null,
    compile_time_ms: 1,
  };

  beforeEach(() => {
    mocks.files.mainDoc = "main.typ";
    mocks.files.activePath = "main.typ";
    mocks.files.tree = [{ path: "main.typ", is_dir: false }];
    mocks.files.files = { "main.typ": { content: "= Title\n", dirty: false } };
    mocks.index.texts = { "main.typ": "= Title\n" };
    mocks.files.engine = typst("0.13.1");
    mocks.compileProject.mockResolvedValue(typstSuccess);
  });

  it("blocks the compile and offers the download instead", async () => {
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.saveAllDirty).not.toHaveBeenCalled();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.compile.typstMissing.replace("{{version}}", "0.13.1"),
      offer: missingOffer,
    });
    expect(useCompileStore.getState().lastAttemptIdentity?.projectId).toBe("project");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.infoUnique).not.toHaveBeenCalled();
  });

  it("blocks an automatic compile the same way", async () => {
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState().offer).toEqual(missingOffer);
  });

  it("compiles once the pinned version is installed", async () => {
    mocks.files.engine = typst(null);
    await useCompileStore.getState().recompile();
    expect(mocks.compileProject).toHaveBeenCalledOnce();
  });

  it("downloads the pinned version and then compiles again", async () => {
    await useCompileStore.getState().recompile();
    const install = deferred<boolean>();
    mocks.installTypstVersion.mockReturnValue(install.promise);
    const downloading = downloadMissingTypst("project", "0.13.1");
    await vi.waitFor(() => expect(mocks.installTypstVersion).toHaveBeenCalledExactlyOnceWith("0.13.1"));
    expect(mocks.compileProject).not.toHaveBeenCalled();
    mocks.files.engine = typst(null);
    install.resolve(true);
    await downloading;
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("accepts the offer through the shared offer action", async () => {
    await useCompileStore.getState().recompile();
    mocks.installTypstVersion.mockImplementation(async () => {
      mocks.files.engine = typst(null);
      return true;
    });
    const offer = useCompileStore.getState().offer;
    expect(offer).not.toBeNull();
    if (offer) acceptCompileOffer(offer);
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
  });

  it("does not compile when the download fails", async () => {
    await useCompileStore.getState().recompile();
    mocks.installTypstVersion.mockResolvedValue(false);
    await downloadMissingTypst("project", "0.13.1");
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState().offer).toEqual(missingOffer);
  });

  it("ignores a download once another project is open", async () => {
    mocks.files.projectId = "other";
    await downloadMissingTypst("project", "0.13.1");
    expect(mocks.installTypstVersion).not.toHaveBeenCalled();
  });

  it("clears the pin for the default version and then compiles", async () => {
    await useCompileStore.getState().recompile();
    mocks.setTypstVersion.mockImplementation(async () => {
      mocks.files.engine = { ...typst(null), typst_version: null };
    });
    await switchToDefaultTypst("project");
    expect(mocks.setTypstVersion).toHaveBeenCalledExactlyOnceWith(null);
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalledOnce());
    expect(mocks.errorUnique).not.toHaveBeenCalled();
  });

  it("reports a refused switch to the default once and does not compile", async () => {
    await useCompileStore.getState().recompile();
    mocks.setTypstVersion.mockRejectedValue(new Error("project.json is read only"));
    await switchToDefaultTypst("project");
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(mocks.errorUnique).toHaveBeenCalledOnce();
    expect(mocks.errorUnique.mock.calls[0][0]).toBe("engine-switch:project");
  });

  it("offers the download when the compiler reports the pin missing", async () => {
    mocks.files.engine = typst(null);
    mocks.compileProject.mockRejectedValue(
      '@oleafly/error:{"code":"typst_version_missing","params":{"version":"0.13.1"}}',
    );
    await useCompileStore.getState().recompile({ origin: "automatic" });
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.compile.typstMissing.replace("{{version}}", "0.13.1"),
      offer: missingOffer,
    });
    expect(mocks.refreshEngine).toHaveBeenCalledOnce();
    expect(mocks.errorUnique).not.toHaveBeenCalled();
  });
});

describe("compile preferences", () => {
  function storage(setItem?: () => void) {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: setItem ?? ((key: string, value: string) => void values.set(key, value)),
      removeItem: (key: string) => void values.delete(key),
    });
    return values;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves the compile mode, the syntax check and stop-on-first-error", () => {
    const values = storage();
    const store = useCompileStore.getState();

    store.setCompileMode("fast");
    store.setCheckSyntaxBeforeCompile(false);
    store.setStopOnFirstError(true);

    expect(useCompileStore.getState()).toMatchObject({
      compileMode: "fast",
      checkSyntaxBeforeCompile: false,
      stopOnFirstError: true,
    });
    expect(values.get("oleafly:compile:mode")).toBe("fast");
    expect(values.get("oleafly:compile:syntax-check")).toBe("0");
    expect(values.get("oleafly:compile:stop-on-first-error")).toBe("1");
  });

  it("keeps the choices for the session when storage refuses them", () => {
    storage(() => {
      throw new Error("quota");
    });

    useCompileStore.getState().setCompileMode("fast");
    useCompileStore.getState().setStopOnFirstError(true);

    expect(useCompileStore.getState()).toMatchObject({ compileMode: "fast", stopOnFirstError: true });
  });

  it("dismisses an offer", () => {
    useCompileStore.setState({ offer: { kind: "engine-gap", projectId: "project", findings: [] } as never });

    useCompileStore.getState().dismissOffer();

    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("records a live preview status only for the project that has it on", () => {
    useCompileStore.setState({ livePreview: { projectId: "project", enabled: true, status: "off", message: null } });

    useCompileStore.getState().setLivePreviewStatus("other", "failed", "nope");
    expect(useCompileStore.getState().livePreview.status).toBe("off");

    useCompileStore.getState().setLivePreviewStatus("project", "failed", "server stopped");
    expect(useCompileStore.getState().livePreview).toMatchObject({ status: "failed", message: "server stopped" });
  });
});

describe("compile request identities", () => {
  it("starts a newer identity for the open project's revision each time", () => {
    const first = beginCompileRequestIdentity("project", "main.tex");
    const second = beginCompileRequestIdentity("other", "paper.tex");

    expect(first).toMatchObject({ projectId: "project", mainDocument: "main.tex", projectRevision: 0 });
    expect(second).toMatchObject({ projectId: "other", mainDocument: "paper.tex", projectRevision: 0 });
    expect(second.requestGeneration).toBeGreaterThan(first.requestGeneration);
  });
});

describe("compile progress phases", () => {
  it("shows package downloads and then the build from the compiler output", async () => {
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
    const compile = deferred<typeof compileFailure>();
    mocks.compileProject.mockReturnValue(compile.promise);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => frames.push(callback)));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    try {
      const compiling = useCompileStore.getState().recompile();
      await vi.waitFor(() => expect(mocks.events.has("compile:log")).toBe(true));
      const emit = (chunk: string) => mocks.events.get("compile:log")?.({ payload: chunk });

      emit("note: downloading index\n");
      frames.shift()?.(0);
      expect(useCompileStore.getState().phase).toBe("downloading");

      emit("note: still fetching bundle\n");
      frames.shift()?.(0);
      expect(useCompileStore.getState().phase).toBe("downloading");

      emit("Running xetex\n");
      frames.shift()?.(0);
      expect(useCompileStore.getState().phase).toBe("building");

      emit("plain output\n");
      frames.shift()?.(0);
      expect(useCompileStore.getState().phase).toBe("building");

      compile.resolve(compileFailure);
      await compiling;
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const compileFailure = {
  ok: false,
  has_pdf: false,
  output_id: null,
  output_revision: null,
  log: "",
  errors: [],
  synctex_path: null,
  out_dir: null,
  compile_time_ms: 1,
};

describe("missing TeX", () => {
  const systemTexEngine = {
    ...LATEX_ENGINE,
    id: "latexmk",
    capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "system_tex" as const },
  };
  const coded = (code: string, params: Record<string, string> = {}) =>
    `${APP_ERROR_PREFIX}${JSON.stringify({ code, params, detail: null })}`;

  beforeEach(() => {
    mocks.files.engine = systemTexEngine;
    mocks.engineInfo = null;
    mocks.engineRefresh.mockReset().mockResolvedValue(undefined);
    mocks.engineInstall.mockReset().mockResolvedValue(undefined);
    mocks.queueCompileAfterInstall.mockReset();
    mocks.compileProject.mockReset();
    useCompileStore.setState({ checkSyntaxBeforeCompile: false, offer: null });
  });

  afterEach(() => {
    mocks.engineInfo = null;
  });

  it("offers TinyTeX without saving or compiling when the engine info says latexmk can't run", async () => {
    mocks.engineInfo = { latexmk_blocker: { code: "tex.latexmk_missing", params: {} } };

    await useCompileStore.getState().recompile();

    expect(mocks.engineRefresh).toHaveBeenCalledOnce();
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enErrors.tex.latexmk_missing,
      offer: { kind: "tex-missing", projectId: mocks.files.projectId },
    });
  });

  it.each([
    [false, enCore.compile.sharedTexEditor],
    [true, enCore.compile.sharedTexViewer],
  ])("says what a shared project's missing TeX means here (viewer: %s)", async (viewer, note) => {
    mocks.engineInfo = { latexmk_blocker: { code: "tex.latexmk_missing", params: {} } };
    useCollabEditorGate.setState({ projectId: mocks.files.projectId, viewer, locked: false, connecting: false });

    await useCompileStore.getState().recompile();
    useCollabEditorGate.setState({ projectId: null, viewer: false, locked: false, connecting: false });

    expect(useCompileStore.getState().failureReason).toBe(`${enErrors.tex.latexmk_missing} ${note}`);
  });

  it("compiles when a refresh finds the TeX that was missing", async () => {
    mocks.engineInfo = { latexmk_blocker: { code: "tex.latexmk_missing", params: {} } };
    mocks.engineRefresh.mockImplementation(async () => {
      mocks.engineInfo = { latexmk_blocker: null };
    });
    mocks.compileProject.mockResolvedValue(compileFailure);

    await useCompileStore.getState().recompile();

    expect(mocks.compileProject).toHaveBeenCalled();
    expect(useCompileStore.getState().offer).toBeNull();
  });

  it.each([
    ["explicit", "full"],
    ["automatic", "login_probe"],
    ["agent", "login_probe"],
  ] as const)("rechecks a blocked %s compile with a %s rescan", async (origin, rescan) => {
    mocks.engineInfo = { latexmk_blocker: { code: "tex.latexmk_missing", params: {} } };

    await useCompileStore.getState().recompile({ origin });

    expect(mocks.engineRefresh).toHaveBeenCalledExactlyOnceWith({ rescan });
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("does not probe again when nothing says TeX is missing", async () => {
    mocks.engineInfo = { latexmk_blocker: null };
    mocks.compileProject.mockResolvedValue(compileFailure);

    await useCompileStore.getState().recompile();

    expect(mocks.engineRefresh).not.toHaveBeenCalled();
    expect(mocks.compileProject).toHaveBeenCalled();
  });

  it.each([
    ["tex.latexmk_missing", {}, enErrors.tex.latexmk_missing],
    ["tex.latexmk_needs_perl", {}, enErrors.tex.latexmk_needs_perl],
    [
      "tex.latexmk_not_in_distribution_command",
      { binDir: "/usr/bin", command: "sudo apt install latexmk" },
      enErrors.tex.latexmk_not_in_distribution_command
        .replace("{{binDir}}", "/usr/bin")
        .replace("{{command}}", "sudo apt install latexmk"),
    ],
    [
      "tex.compiler_missing_command",
      { compiler: "XeLaTeX", command: "sudo apt install texlive-xetex" },
      enErrors.tex.compiler_missing_command
        .replace("{{compiler}}", "XeLaTeX")
        .replace("{{command}}", "sudo apt install texlive-xetex"),
    ],
  ])("turns a %s refusal into the offer, with no English prefix", async (code, params, message) => {
    mocks.compileProject.mockRejectedValue(coded(code, params));

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: message,
      log: expect.stringContaining(message),
      offer: { kind: "tex-missing", projectId: mocks.files.projectId },
    });
    expect(mocks.engineRefresh).toHaveBeenCalled();
  });

  it("keeps the generic failure for other coded refusals", async () => {
    mocks.compileProject.mockRejectedValue(coded("tex.latexmk_network_folder"));

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState()).toMatchObject({ status: "error", offer: null });
  });

  it("puts the offer and the coded reason on a run that stopped on a missing tool", async () => {
    mocks.compileProject.mockResolvedValue({
      ...compileFailure,
      errors: [
        {
          line: null,
          file: null,
          message: "latexmk could not find biber",
          kind: "error",
          explanation: "fallback",
          code: "tex.biber_missing_command",
          params: { command: "sudo apt install biber" },
        },
      ],
    });

    await useCompileStore.getState().recompile();

    const state = useCompileStore.getState();
    expect(state.offer).toEqual({ kind: "tex-missing", projectId: mocks.files.projectId });
    expect(state.failureReason).toBe(
      enErrors.tex.biber_missing_command.replace("{{command}}", "sudo apt install biber"),
    );
  });

  it("leaves a run with ordinary errors alone", async () => {
    mocks.compileProject.mockResolvedValue({
      ...compileFailure,
      errors: [{ line: 3, file: "main.tex", message: "Oops", kind: "error", explanation: null }],
    });

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState().offer).toBeNull();
  });

  it("queues the compile before the install so it runs once, when TinyTeX is ready", async () => {
    const order: string[] = [];
    mocks.queueCompileAfterInstall.mockImplementation(() => order.push("queue"));
    mocks.engineInstall.mockImplementation(async () => {
      order.push("install");
    });

    acceptCompileOffer({ kind: "tex-missing", projectId: "project" });
    await vi.waitFor(() => expect(order).toEqual(["queue", "install"]));

    expect(mocks.queueCompileAfterInstall).toHaveBeenCalledExactlyOnceWith("explicit");
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("ignores an install offer left over from another project", async () => {
    await installMissingTex("another-project");
    expect(mocks.engineInstall).not.toHaveBeenCalled();
  });

  it("switches an Auto build to the compiler the document needs and compiles", async () => {
    mocks.files.setEngine.mockReset().mockResolvedValue(undefined);
    mocks.compileProject.mockResolvedValue(compileFailure);
    acceptCompileOffer({
      kind: "switch-compiler",
      projectId: "project",
      compiler: "xelatex",
      label: "XeLaTeX",
    });
    await vi.waitFor(() =>
      expect(mocks.files.setEngine).toHaveBeenCalledExactlyOnceWith("latexmk", "xelatex"),
    );
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalled());
  });

  it("goes back to Tectonic and compiles", async () => {
    mocks.files.setEngine.mockReset().mockResolvedValue(undefined);
    mocks.compileProject.mockResolvedValue(compileFailure);
    useCompileStore.setState({ offer: { kind: "tex-missing", projectId: "project" } });

    await switchToTectonic("project");

    expect(mocks.files.setEngine).toHaveBeenCalledExactlyOnceWith("xetex");
    expect(useCompileStore.getState().offer).toBeNull();
    await vi.waitFor(() => expect(mocks.compileProject).toHaveBeenCalled());
  });

  it("reports a failed switch back to Tectonic", async () => {
    mocks.files.setEngine.mockReset().mockRejectedValue(new Error("disk full"));

    await switchToTectonic("project");

    expect(mocks.errorUnique).toHaveBeenCalledWith(
      "engine-switch:project",
      enShell.enginePicker.switchFailed,
    );
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });
});

describe("compile gates", () => {
  afterEach(() => {
    mocks.engineInstalling = false;
    mocks.queueCompileAfterInstall.mockReset();
    useProjectAvailabilityStore.getState().reset(null);
  });

  it("waits for a TinyTeX install instead of compiling without TeX", async () => {
    mocks.engineInstalling = true;
    mocks.files.engine = {
      ...LATEX_ENGINE,
      capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "system_tex" },
    };

    await useCompileStore.getState().recompile();

    expect(mocks.queueCompileAfterInstall).toHaveBeenCalledWith("explicit");
    expect(mocks.compileProject).not.toHaveBeenCalled();
    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: "TinyTeX is still downloading. This compile starts automatically when it finishes.",
    });
  });

  it("compiles with system TeX once no install is running", async () => {
    mocks.files.engine = {
      ...LATEX_ENGINE,
      capabilities: { ...LATEX_ENGINE.capabilities, compiler_prerequisite: "system_tex" },
    };
    mocks.compileProject.mockResolvedValue(compileFailure);
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });

    await useCompileStore.getState().recompile();

    expect(mocks.queueCompileAfterInstall).not.toHaveBeenCalled();
    expect(mocks.compileProject).toHaveBeenCalled();
  });

  it("reports a build directory that cannot be cleared and does not compile", async () => {
    const failure = new Error("directory in use");
    mocks.clearBuildDir.mockRejectedValue(failure);
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });

    await useCompileStore.getState().recompile({ fromScratch: true });

    expect(mocks.notifyError).toHaveBeenCalledWith("clear build directory", failure);
    expect(mocks.compileProject).not.toHaveBeenCalled();
  });

  it("pauses when the folder disappears while saving before the compile", async () => {
    useProjectAvailabilityStore.getState().reset("project");
    mocks.files.files["main.tex"].dirty = true;
    mocks.saveAllDirty.mockRejectedValue(
      `@oleafly/error:${JSON.stringify({ code: "project.linked_missing", params: { folder: "x" }, detail: null })}`,
    );

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState()).toMatchObject({
      status: "unavailable",
      failureReason: enCore.folderUnavailable.compile,
    });
    expect(mocks.compileProject).not.toHaveBeenCalled();
    mocks.files.files["main.tex"].dirty = false;
  });

  it("counts every syntax error it found in the log", async () => {
    mocks.readFileContent.mockResolvedValue("\\begin{document}\n\\begin{itemize}\nunclosed\n");

    await useCompileStore.getState().recompile();

    const state = useCompileStore.getState();
    expect(state.errors.length).toBeGreaterThan(1);
    expect(state.log).toContain(`Syntax check found ${state.errors.length} errors in main.tex`);
  });
});

describe("telling source failures from the rest", () => {
  it("finds nothing outside the source after an error in the document", async () => {
    useCompileStore.setState({ checkSyntaxBeforeCompile: false });
    mocks.compileProject.mockResolvedValue({
      ok: false,
      has_pdf: false,
      log: "! Undefined control sequence.",
      errors: [{ line: 3, file: "main.tex", message: "Undefined control sequence", kind: "error", explanation: null }],
      synctex_path: null,
      out_dir: null,
      compile_time_ms: 1,
    });

    await useCompileStore.getState().recompile();

    expect(useCompileStore.getState().failureReason).toBe(enPreview.empty.compileFailed);
    expect(failureOutsideSource()).toBeNull();
  });

  it("finds nothing outside the source after a failed syntax check", async () => {
    mocks.readFileContent.mockResolvedValue("\\begin{document}\nunclosed\n");

    await useCompileStore.getState().recompile();

    const { status, failureReason } = useCompileStore.getState();
    expect(status).toBe("error");
    expect(failureReason).toBeTruthy();
    expect(failureOutsideSource()).toBeNull();
  });

  it("keeps a reason that editing the source cannot fix", () => {
    useCompileStore.setState({ failureReason: enCore.compile.tinytexDownloading });
    expect(failureOutsideSource()).toBe(enCore.compile.tinytexDownloading);
  });

  it("has nothing to say when nothing failed", () => {
    expect(failureOutsideSource()).toBeNull();
  });
});
