import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCompileSuccessCheckpoint, type CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";

const mocks = vi.hoisted(() => ({
  detachedProject: "current" as string | null,
  checkpoint: null as CompileSuccessCheckpoint | null,
  htmlOutput: null as { projectId: string; mainDocument?: string; path: string; builtAt: number } | null,
  exportCurrentDocument: vi.fn(async (_format: string, _mainDoc?: string) => {}),
  detachedChanged: (() => {}) as () => void,
  unsubscribeDetached: vi.fn(),
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  emitTo: vi.fn(async () => {}),
  recompile: vi.fn(async () => {}),
  stopCompile: vi.fn(async () => {}),
  clearLog: vi.fn(),
  logCleared: false,
  unsubscribe: vi.fn(),
  unsubscribeFiles: vi.fn(),
  setAutoCompile: vi.fn(), setCompileMode: vi.fn(), setCheckSyntaxBeforeCompile: vi.fn(),
  setEngine: vi.fn(async () => {}), refreshTree: vi.fn(async () => {}),
  setTypstVersion: vi.fn(async (_version: string | null) => {}),
  applyTypstCompileOptions: vi.fn(async (_update: unknown) => {}),
  chooseTypstVariant: vi.fn(),
  applyShellEscape: vi.fn(async (_allow: boolean, _options?: unknown) => true),
  offerTexSetupAfterSwitch: vi.fn(async () => {}),
  setFocus: vi.fn(async () => {}),
  off: vi.fn(),
  files: {} as Record<string, unknown>,
  filesChanged: ((_next: unknown, _previous: unknown) => {}) as (next: unknown, previous: unknown) => void,
  logError: vi.fn(async () => {}),
  errorUnique: vi.fn(),
  notifyError: vi.fn(),
  openFileAndGotoLine: vi.fn(async (_file: string | null, _line: number, _column?: number) => {}),
  inverseFromClick: vi.fn(async (..._args: unknown[]) => true),
  forwardFromCursor: vi.fn(async () => {}),
  askAiAboutCompileErrors: vi.fn(async () => {}),
  openSettingsAt: vi.fn(),
  setSettingsScrollTarget: vi.fn(),
  setSettingsOpen: vi.fn(),
  activeTourId: null as string | null,
  tauri: true,
  label: "main",
  listen: vi.fn(),
  answerAnnotations: vi.fn(async () => {}),
}));
vi.mock("@/features/pdf-annotations/bridge", () => ({ answerAnnotations: mocks.answerAnnotations }));
vi.mock("@/features/synctex", () => ({
  canUseSyncTexForCheckpoint: () => false,
  openFileAndGotoLine: mocks.openFileAndGotoLine,
  inverseFromClick: mocks.inverseFromClick,
  forwardFromCursor: mocks.forwardFromCursor,
}));
vi.mock("@/features/export", () => ({ exportCurrentDocument: mocks.exportCurrentDocument }));
vi.mock("@/features/ask-ai-compile-errors", () => ({ askAiAboutCompileErrors: mocks.askAiAboutCompileErrors }));
vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => ({ openSettingsAt: mocks.openSettingsAt, setSettingsScrollTarget: mocks.setSettingsScrollTarget, setSettingsOpen: mocks.setSettingsOpen }) } }));
vi.mock("@/store/tours", () => ({ useTourStore: { getState: () => ({ activeTourId: mocks.activeTourId }) } }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/lib/toast", () => ({ toast: { errorUnique: mocks.errorUnique }, notifyError: mocks.notifyError }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => mocks.tauri }));
vi.mock("@/lib/preview-cover", () => ({ followModalLayers: () => () => {} }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: mocks.label, setFocus: mocks.setFocus }) }));
vi.mock("@/lib/typst-compile-actions", () => ({
  applyTypstCompileOptions: mocks.applyTypstCompileOptions,
  chooseTypstVariant: mocks.chooseTypstVariant,
}));
vi.mock("@/lib/latex-compile-actions", () => ({
  applyShellEscape: mocks.applyShellEscape,
  offerTexSetupAfterSwitch: mocks.offerTexSetupAfterSwitch,
}));
vi.mock("@tauri-apps/api/event", () => ({
  emitTo: mocks.emitTo,
  listen: mocks.listen,
}));
vi.mock("@/store/files", () => ({ engineSwitchToastKey: (projectId: string) => `engine-switch:${projectId}`, useFilesStore: {
  getState: () => ({ projectId: "current", engine: { id: "latex", label: "LaTeX" }, engineLoaded: true, mainDoc: "main.tex", setEngine: mocks.setEngine, setTypstVersion: mocks.setTypstVersion, refreshTree: mocks.refreshTree, ...mocks.files }),
  subscribe: (listener: (next: unknown, previous: unknown) => void) => { mocks.filesChanged = listener; return mocks.unsubscribeFiles; },
} }));
vi.mock("@/store/preview-detached", () => ({ usePreviewDetachedStore: { getState: () => ({ projectId: mocks.detachedProject }), subscribe: (listener: () => void) => { mocks.detachedChanged = listener; return mocks.unsubscribeDetached; } } }));
vi.mock("@/store/compile", () => ({ compileLogCleared: () => mocks.logCleared, isCompileCheckpointCurrent: () => true, useCompileStore: {
  getState: () => ({ recompile: mocks.recompile, stopCompile: mocks.stopCompile, clearLog: mocks.clearLog, status: "success", log: "Build output", errors: [], diagnostics: [], compileTimeMs: 120,
    lastAttemptIdentity: null, lastCompileCheckpoint: mocks.checkpoint, failureReason: null, htmlOutput: mocks.htmlOutput,
    autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
    livePreview: { projectId: "current", enabled: false, status: "off", message: null },
    setAutoCompile: mocks.setAutoCompile, setCompileMode: mocks.setCompileMode,
    setCheckSyntaxBeforeCompile: mocks.setCheckSyntaxBeforeCompile }),
  subscribe: () => mocks.unsubscribe,
} }));
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useCommentsRail } from "@/components/collab/comments-rail";
import { useAiReviewRun } from "@/features/pdf-review/ai-review-run";
import { useFolderAccessStore } from "@/store/folder-access";
import { usePdfViewStore } from "@/store/pdf-view";
import { useStopOnErrorStore } from "@/store/stop-on-error";
import { PREVIEW_PROTOCOL } from "./preview-protocol";
import { startPreviewWorkspaceBridge } from "./preview-workspace";

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const untrusted = { trusted: false, source: null, parent: null, repository: null };
const trusted = { trusted: true, source: "folder", parent: null, repository: null };

beforeEach(() => {
  vi.clearAllMocks(); mocks.handlers.clear(); mocks.detachedProject = "current"; mocks.checkpoint = null; mocks.htmlOutput = null; mocks.detachedChanged = () => {};
  mocks.files = {}; mocks.filesChanged = () => {}; mocks.tauri = true; mocks.activeTourId = null; mocks.logCleared = false; mocks.label = "main";
  mocks.listen.mockImplementation(async (name: string, handler: (event: { payload: unknown }) => void) => {
    const versioned = (event: { payload: unknown }) => handler({ payload: { v: PREVIEW_PROTOCOL, ...(event.payload as object) } });
    mocks.handlers.set(name, name === "preview:command" ? versioned : handler);
    return mocks.off;
  });
  useFolderAccessStore.getState().reset(null);
  usePdfViewStore.setState({ page: 1 });
});

describe("detached compile commands", () => {
  it("uses the main compile action and ignores commands for a previous project", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = mocks.handlers.get("preview:command");
    command?.({ payload: { projectId: "old", action: "compile" } });
    expect(mocks.recompile).not.toHaveBeenCalled();
    command?.({ payload: { projectId: "current", action: "compile" } });
    await vi.waitFor(() => expect(mocks.recompile).toHaveBeenCalledOnce());
    command?.({ payload: { projectId: "current", action: "stop" } });
    await vi.waitFor(() => expect(mocks.stopCompile).toHaveBeenCalledOnce());
    cleanup();
    expect(mocks.off).toHaveBeenCalledOnce();
    expect(mocks.unsubscribe).toHaveBeenCalledOnce();
    expect(mocks.unsubscribeFiles).toHaveBeenCalledOnce();
  });

  it("runs nothing a window of another version asks, answers its request and shows it the version to reload for", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.emitTo.mockClear();
    const command = mocks.handlers.get("preview:command");
    command?.({ payload: { v: PREVIEW_PROTOCOL - 1, projectId: "current", action: "compile", id: "r1" } });
    command?.({ payload: { projectId: "current", action: "compile", v: undefined } });
    await settle();
    expect(mocks.recompile).not.toHaveBeenCalled();
    expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:reply", expect.objectContaining({ id: "r1", ok: false }));
    expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({ v: PREVIEW_PROTOCOL }));
    cleanup();
  });

  it("clears the log for the detached window and tells it so", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = mocks.handlers.get("preview:command");
    command?.({ payload: { projectId: "old", action: "clear-log" } });
    expect(mocks.clearLog).not.toHaveBeenCalled();
    command?.({ payload: { projectId: "current", action: "clear-log" } });
    await vi.waitFor(() => expect(mocks.clearLog).toHaveBeenCalledOnce());

    mocks.logCleared = true;
    command?.({ payload: { projectId: "current", action: "ready" } });
    await vi.waitFor(() => expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({ logCleared: true })));
    cleanup();
  });

  it("jumps from the editor's cursor when the forward shortcut is pressed in the detached window", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "other", action: "shortcut", id: "forwardSync" } });
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "shortcut", id: "forwardSync" } });
    await vi.waitFor(() => expect(mocks.forwardFromCursor).toHaveBeenCalledOnce());
    expect(mocks.setFocus).not.toHaveBeenCalled();
    cleanup();
  });

  it("remembers the page the detached preview shows", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = mocks.handlers.get("preview:command");
    command?.({ payload: { projectId: "current", action: "preview-page", page: 7 } });
    await vi.waitFor(() => expect(usePdfViewStore.getState().page).toBe(7));
    command?.({ payload: { projectId: "current", action: "preview-page", page: 0 } });
    command?.({ payload: { projectId: "current", action: "preview-page", page: "3" } });
    await Promise.resolve();
    expect(usePdfViewStore.getState().page).toBe(7);
    cleanup();
  });

  it("answers only its own window's preview", async () => {
    mocks.label = "project-3";
    const cleanup = await startPreviewWorkspaceBridge();
    expect(mocks.listen).toHaveBeenCalledWith("preview:command", expect.any(Function), { target: { kind: "WebviewWindow", label: "project-3" } });
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
    expect(mocks.emitTo).toHaveBeenCalledWith("preview-project-3", "preview:workspace", expect.objectContaining({ projectId: "current" }));
    expect(mocks.emitTo).not.toHaveBeenCalledWith("preview", expect.anything(), expect.anything());
    cleanup();
  });

  it("sends the current log when the detached window is ready", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
    expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({
      v: PREVIEW_PROTOCOL, epoch: expect.any(String), seq: expect.any(Number),
      projectId: "current", status: "success", log: "Build output", errors: [], diagnostics: [], compileTimeMs: 120,
      compileRevision: 0, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true,
      stopOnFirstError: null, stopOnErrorByDefault: false,
      engine: { id: "latex", label: "LaTeX" }, engineLoaded: true, mainDoc: "main.tex",
      noMainDocument: false, systemTexLocked: false,
      typstVariant: null, livePreview: { projectId: "current", enabled: false, status: "off", message: null },
      canCompose: false, aiReview: null, aiReviewDone: null, offer: null, fontPacks: null,
    }));
    cleanup();
  });

  it("tells the detached window that the folder has no main document and is not trusted yet", async () => {
    mocks.files = { manifestHome: "folder", tree: [{ path: "notes/draft.md", is_dir: false }] };
    useFolderAccessStore.getState().reset("current");
    useFolderAccessStore.setState({ loaded: true, trust: untrusted as never });
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
    expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({
      noMainDocument: true, systemTexLocked: true,
    }));
    cleanup();
  });

  it("republishes when trust or the main document changes, and trusts the folder for the detached window", async () => {
    vi.useFakeTimers();
    useFolderAccessStore.getState().reset("current");
    useFolderAccessStore.setState({ loaded: true, trust: untrusted as never });
    const cleanup = await startPreviewWorkspaceBridge();
    try {
      useFolderAccessStore.setState({ trust: trusted as never });
      await vi.runAllTimersAsync();
      expect(mocks.emitTo).toHaveBeenLastCalledWith("preview", "preview:workspace", expect.objectContaining({ systemTexLocked: false }));

      mocks.emitTo.mockClear();
      const before = { projectId: "current", manifestHome: "folder", mainDoc: "main.tex", tree: [] };
      mocks.files = { manifestHome: "folder", tree: [] };
      mocks.filesChanged(before, before);
      await vi.runAllTimersAsync();
      expect(mocks.emitTo).toHaveBeenLastCalledWith("preview", "preview:workspace", expect.objectContaining({ noMainDocument: true }));
      mocks.files = { manifestHome: "folder", tree: [{ path: "main.tex", is_dir: false }] };
      mocks.filesChanged({ ...before, tree: [{ path: "main.tex", is_dir: false }] }, before);
      await vi.runAllTimersAsync();
      expect(mocks.emitTo).toHaveBeenLastCalledWith("preview", "preview:workspace", expect.objectContaining({ noMainDocument: false }));

      const grant = vi.fn(async () => true);
      useFolderAccessStore.setState({ grant });
      mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "trust-folder" } });
      await vi.waitFor(() => expect(grant).toHaveBeenCalledWith("folder"));
    } finally {
      cleanup();
      vi.useRealTimers();
    }
    mocks.emitTo.mockClear();
    useFolderAccessStore.setState({ trust: untrusted as never });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(mocks.emitTo).not.toHaveBeenCalled();
  });
  it("tells the detached window about the AI review and whether coauthors can comment, and hands it annotation requests", async () => {
    vi.useFakeTimers();
    const cleanup = await startPreviewWorkspaceBridge();
    const running = { running: true, model: "GLM-5.3", failure: null, files: 2, findings: 1 };
    const done = { seq: 3, added: 2, dropped: 0, files: 2, total: 2, model: "GLM-5.3" };
    try {
      useAiReviewRun.setState({ projectId: "current", status: running, done });
      useCommentsRail.setState({ canCompose: true });
      await vi.runAllTimersAsync();
      expect(mocks.emitTo).toHaveBeenLastCalledWith("preview", "preview:workspace", expect.objectContaining({
        canCompose: true, aiReview: running, aiReviewDone: done,
      }));
      useAiReviewRun.setState({ projectId: "other" });
      await vi.runAllTimersAsync();
      expect(mocks.emitTo).toHaveBeenLastCalledWith("preview", "preview:workspace", expect.objectContaining({ aiReview: null, aiReviewDone: null }));

      const request = { projectId: "current", action: "annotations:locate", id: "r1" };
      mocks.handlers.get("preview:command")?.({ payload: request });
      mocks.handlers.get("preview:command")?.({ payload: { ...request, projectId: "previous" } });
      await vi.waitFor(() => expect(mocks.answerAnnotations).toHaveBeenCalledWith("current", { ...request, v: PREVIEW_PROTOCOL }));
      expect(mocks.answerAnnotations).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
      vi.useRealTimers();
      useAiReviewRun.setState({ projectId: null, status: null, done: null });
      useCommentsRail.setState({ canCompose: false });
    }
  });

  it("publishes controls if the preview asks before the window-created event", async () => {
    vi.useFakeTimers();
    mocks.detachedProject = null;
    const cleanup = await startPreviewWorkspaceBridge();
    try {
      mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
      expect(mocks.emitTo).not.toHaveBeenCalled();
      mocks.detachedProject = "current";
      mocks.detachedChanged();
      await vi.runAllTimersAsync();
      expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({ engineLoaded: true, log: "Build output" }));
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  it("replays a completed PDF when a restored window missed the compile event", async () => {
    const checkpoint = createCompileSuccessCheckpoint({
      projectId: "current", mainDocument: "main.tex", projectRevision: 3, requestGeneration: 4,
      outputKind: "standard", producerId: "main", outputRevision: 7, outputId: "pdf-v1:test", previousCompletedAt: null,
    });
    mocks.checkpoint = checkpoint;
    const cleanup = await startPreviewWorkspaceBridge();
    try {
      mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
      expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({
        previewState: {
          projectStateRevision: 0, status: "success", checkpoint,
          identity: { projectId: "current", mainDocument: "main.tex", projectRevision: 3, requestGeneration: 4 },
        },
      }));
      mocks.checkpoint = { ...checkpoint, projectId: "old" };
      mocks.emitTo.mockClear();
      mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
      expect(mocks.emitTo).toHaveBeenCalledWith("preview", "preview:workspace", expect.objectContaining({ previewState: undefined }));
    } finally {
      cleanup();
    }
  });

  it("routes compile options to the main window and rejects invalid values", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "old", action: "auto-compile", value: true });
    command({ projectId: "current", action: "auto-compile", value: "true" });
    expect(mocks.setAutoCompile).not.toHaveBeenCalled();
    command({ projectId: "current", action: "auto-compile", value: true });
    command({ projectId: "current", action: "compile-mode", value: "fast" });
    command({ projectId: "current", action: "syntax-check", value: false });
    command({ projectId: "current", action: "stop-on-error", value: true });
    command({ projectId: "current", action: "compile", fromScratch: true });
    await vi.waitFor(() => expect(mocks.recompile).toHaveBeenCalledWith({ fromScratch: true }));
    expect(mocks.setAutoCompile).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.setCompileMode).toHaveBeenCalledWith("fast");
    expect(mocks.setCheckSyntaxBeforeCompile).toHaveBeenCalledWith(false);
    expect(useStopOnErrorStore.getState().selections).toEqual({ current: true });
    command({ projectId: "current", action: "stop-on-error", value: "yes" });
    command({ projectId: "current", action: "stop-on-error", value: null });
    await vi.waitFor(() => expect(useStopOnErrorStore.getState().selections).toEqual({}));
    command({ projectId: "current", action: "engine", engine: "latexmk", flavor: "xelatex" });
    await vi.waitFor(() => expect(mocks.setEngine).toHaveBeenCalledWith("latexmk", "xelatex"));
    command({ projectId: "current", action: "engine", engine: "latexmk", flavor: "invalid" });
    await settle();
    expect(mocks.setEngine).toHaveBeenCalledOnce();
    cleanup();
  });

  it("offers TeX setup after a detached switch to latexmk, not to Tectonic", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "engine", engine: "xetex" });
    await vi.waitFor(() => expect(mocks.setEngine).toHaveBeenCalledWith("xetex", undefined));
    expect(mocks.offerTexSetupAfterSwitch).not.toHaveBeenCalled();
    command({ projectId: "current", action: "engine", engine: "latexmk", flavor: "pdflatex" });
    await vi.waitFor(() => expect(mocks.offerTexSetupAfterSwitch).toHaveBeenCalledOnce());
    cleanup();
  });

  it("switches a Typst document between Typst and Calepin and nothing else", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "engine", engine: "calepin" });
    await settle();
    expect(mocks.setEngine).not.toHaveBeenCalled();
    mocks.files = { engine: { id: "typst", label: "Typst" } };
    command({ projectId: "current", action: "engine", engine: "calepin" });
    await vi.waitFor(() => expect(mocks.setEngine).toHaveBeenCalledExactlyOnceWith("calepin"));
    mocks.files = { engine: { id: "calepin", label: "Calepin" } };
    command({ projectId: "current", action: "engine", engine: "quarto" });
    command({ projectId: "current", action: "engine", engine: "typst" });
    await vi.waitFor(() => expect(mocks.setEngine).toHaveBeenLastCalledWith("typst"));
    expect(mocks.setEngine).toHaveBeenCalledTimes(2);
    cleanup();
  });

  it("tells the detached window about the web page this project built, and not another's", async () => {
    const page = { projectId: "current", mainDocument: "main.tex", path: "/current/.oleafly/build/report.html", builtAt: 1 };
    mocks.htmlOutput = page;
    mocks.files = { engine: { id: "quarto", label: "Quarto", notebook_output: "html" }, tree: [] };
    let cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
    expect(mocks.emitTo).toHaveBeenLastCalledWith(
      "preview",
      "preview:workspace",
      expect.objectContaining({ htmlOutput: page, pageSavable: true }),
    );
    cleanup();
    mocks.files = { ...mocks.files, tree: [{ path: "_quarto.yml", is_dir: false }] };
    cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
    expect(mocks.emitTo).toHaveBeenLastCalledWith(
      "preview",
      "preview:workspace",
      expect.objectContaining({ htmlOutput: page, pageSavable: false }),
    );
    cleanup();
    mocks.htmlOutput = { ...page, projectId: "other" };
    cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ready" } });
    expect(mocks.emitTo).toHaveBeenLastCalledWith("preview", "preview:workspace", expect.not.objectContaining({ htmlOutput: expect.anything() }));
    cleanup();
  });

  it("allows or stops code in a notebook project from the detached menu", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "code-execution", value: true });
    await settle();
    expect(mocks.applyShellEscape).not.toHaveBeenCalled();
    mocks.files = { engine: { id: "quarto", label: "Quarto" } };
    command({ projectId: "current", action: "code-execution", value: "yes" });
    command({ projectId: "current", action: "code-execution", value: false });
    await vi.waitFor(() => expect(mocks.applyShellEscape).toHaveBeenCalledExactlyOnceWith(false, { recompile: true }));
    cleanup();
  });

  it("reports a failed engine switch once, in the slot the toolbar shares", async () => {
    const failure = new Error("latexmk is not installed");
    mocks.setEngine.mockRejectedValueOnce(failure);
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "engine", engine: "xetex" } });

    await vi.waitFor(() => expect(mocks.errorUnique).toHaveBeenCalledOnce());
    expect(mocks.errorUnique).toHaveBeenCalledWith("engine-switch:current", enShell.enginePicker.switchFailed);
    expect(mocks.logError).toHaveBeenCalledWith("preview command engine", failure);
    expect(mocks.notifyError).not.toHaveBeenCalled();
    cleanup();
  });

  it("says why when a read-only folder refuses the engine switch", async () => {
    mocks.setEngine.mockRejectedValueOnce(`@oleafly/error:${JSON.stringify({
      code: "project.folder_read_only",
      params: { name: "project.json" },
      detail: null,
    })}`);
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "engine", engine: "xetex" } });

    await vi.waitFor(() => expect(mocks.errorUnique).toHaveBeenCalledOnce());
    expect(mocks.errorUnique).toHaveBeenCalledWith(
      "engine-switch:current",
      "Oleafly can't make this change because project.json or its folder is read-only. Copy the folder you opened into your library and edit it there.",
    );
    cleanup();
  });

  it("pins the Typst version the detached menu chose", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "typst-version", version: 7 });
    command({ projectId: "current", action: "typst-version", version: "0.13.1" });
    command({ projectId: "current", action: "typst-version", version: null });
    await vi.waitFor(() => expect(mocks.setTypstVersion).toHaveBeenCalledTimes(2));
    expect(mocks.setTypstVersion).toHaveBeenNthCalledWith(1, "0.13.1");
    expect(mocks.setTypstVersion).toHaveBeenNthCalledWith(2, null);
    cleanup();
  });

  it("reports a failed Typst version switch once, in the slot the toolbar shares", async () => {
    mocks.setTypstVersion.mockRejectedValueOnce(new Error("not a Typst project"));
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "typst-version", version: "0.13.1" } });
    await vi.waitFor(() => expect(mocks.errorUnique).toHaveBeenCalledOnce());
    expect(mocks.errorUnique).toHaveBeenCalledWith("engine-switch:current", enShell.compile.typstVersion.switchFailed);
    cleanup();
  });

  it("saves the Typst font and build choices from the detached menu and rejects anything else", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "typst-options", systemFonts: "no" });
    command({ projectId: "current", action: "typst-options" });
    command({ projectId: "old", action: "typst-options", systemFonts: false });
    command({ projectId: "current", action: "typst-options", systemFonts: false });
    command({ projectId: "current", action: "typst-options", reproducible: true, fontPaths: ["/etc"] });
    await vi.waitFor(() => expect(mocks.applyTypstCompileOptions).toHaveBeenCalledTimes(2));
    expect(mocks.applyTypstCompileOptions).toHaveBeenNthCalledWith(1, { systemFonts: false });
    expect(mocks.applyTypstCompileOptions).toHaveBeenNthCalledWith(2, { reproducible: true });
    cleanup();
  });

  it("picks only a variant the project defines", async () => {
    mocks.files = { engine: { id: "typst", label: "Typst", source_format: "typst", typst_options: { variants: ["draft"] } } };
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "typst-variant", variant: 3 });
    command({ projectId: "current", action: "typst-variant", variant: "missing" });
    command({ projectId: "current", action: "typst-variant", variant: "draft" });
    command({ projectId: "current", action: "typst-variant", variant: null });
    await vi.waitFor(() => expect(mocks.chooseTypstVariant).toHaveBeenCalledTimes(2));
    expect(mocks.chooseTypstVariant).toHaveBeenNthCalledWith(1, "draft");
    expect(mocks.chooseTypstVariant).toHaveBeenNthCalledWith(2, null);
    cleanup();
  });

  it("only logs failures of the other preview commands", async () => {
    mocks.recompile.mockRejectedValueOnce(new Error("compile queue closed"));
    mocks.refreshTree.mockRejectedValueOnce(new Error("tree unavailable"));
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "compile" });
    command({ projectId: "current", action: "refresh-files" });

    await vi.waitFor(() => expect(mocks.logError).toHaveBeenCalledTimes(2));
    expect(mocks.logError).toHaveBeenCalledWith("preview command compile", expect.any(Error));
    expect(mocks.logError).toHaveBeenCalledWith("preview command refresh-files", expect.any(Error));
    expect(mocks.errorUnique).not.toHaveBeenCalled();
    expect(mocks.notifyError).not.toHaveBeenCalled();
    cleanup();
  });

  it("exports the web page the detached window shows, and nothing else", async () => {
    mocks.htmlOutput = { projectId: "current", mainDocument: "notes/page.qmd", path: "/build/page.html", builtAt: 1 };
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "export-page-pdf", mainDocument: "other.qmd" });
    command({ projectId: "current", action: "export-page-pdf" });
    command({ projectId: "current", action: "export-page-pdf", mainDocument: "notes/page.qmd" });
    await vi.waitFor(() => expect(mocks.exportCurrentDocument).toHaveBeenCalledOnce());
    expect(mocks.exportCurrentDocument).toHaveBeenCalledWith("pdf", "notes/page.qmd");
    expect(mocks.setFocus).toHaveBeenCalledOnce();
    cleanup();
  });

  it("opens the PDF settings and focuses the main window", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "pdf-settings" } });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledOnce());
    expect(mocks.openSettingsAt).toHaveBeenCalledWith("appearance", "pdf");
    cleanup();
  });

  it("opens the compiler options and focuses the main window", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "compiler-options" } });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledOnce());
    expect(mocks.openSettingsAt).toHaveBeenCalledWith("engine");
    expect(mocks.setSettingsScrollTarget).toHaveBeenCalledWith("latex-compiler-options");
    cleanup();
  });

  it("opens Settings in the main window when the detached preview asks, but not during a tour", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "shortcut", id: "zoomIn" } });
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "shortcut", id: "notAShortcut" } });
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "shortcut", id: "openSettings" } });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledOnce());
    expect(mocks.setSettingsOpen).toHaveBeenCalledExactlyOnceWith(true);

    mocks.activeTourId = "welcome";
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "shortcut", id: "openSettings" } });
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.setSettingsOpen).toHaveBeenCalledOnce();
    expect(mocks.setFocus).toHaveBeenCalledOnce();
    cleanup();
  });

  it("jumps to a source location from the detached preview and ignores invalid locations", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "source-location", file: 5, line: 3 });
    command({ projectId: "current", action: "source-location", file: "a.tex", line: 0 });
    command({ projectId: "current", action: "source-location", file: "a.tex", line: 2.5 });
    command({ projectId: "current", action: "source-location", file: "chapters/a.tex", line: 12, column: 4 });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledOnce());
    command({ projectId: "current", action: "source-location", file: null, line: 3, column: 0 });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledTimes(2));
    expect(mocks.openFileAndGotoLine.mock.calls).toEqual([
      ["chapters/a.tex", 12, 4],
      [null, 3],
    ]);
    cleanup();
  });

  it("runs a click on the detached PDF through the editor's inverse search", async () => {
    const checkpoint = createCompileSuccessCheckpoint({
      projectId: "current", mainDocument: "main.tex", projectRevision: 3, requestGeneration: 4,
      outputKind: "standard", producerId: "main", outputRevision: 7, outputId: "pdf-v1:7:0123456789abcdef", previousCompletedAt: null,
    });
    const cleanup = await startPreviewWorkspaceBridge();
    const command = (payload: unknown) => mocks.handlers.get("preview:command")?.({ payload });
    command({ projectId: "current", action: "inverse", page: 0, x: 1, y: 2, checkpoint });
    command({ projectId: "current", action: "inverse", page: 1, x: Number.NaN, y: 2, checkpoint });
    command({ projectId: "current", action: "inverse", page: 1, x: 1, y: 2, checkpoint: { outputId: "pdf-v1:7:0123456789abcdef" } });
    command({
      projectId: "current", action: "inverse", page: 2, x: 30, y: 40,
      word: "model", wordContext: { before: "the ", after: " of" }, checkpoint,
    });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledOnce());
    expect(mocks.inverseFromClick.mock.calls).toEqual([[2, 30, 40, "model", checkpoint, { before: "the ", after: " of" }]]);

    mocks.inverseFromClick.mockResolvedValueOnce(false);
    command({ projectId: "current", action: "inverse", page: 1, x: 1, y: 2, word: 7, wordContext: "near", checkpoint });
    await vi.waitFor(() => expect(mocks.inverseFromClick).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.inverseFromClick.mock.calls[1]).toEqual([1, 1, 2, undefined, checkpoint, undefined]);
    expect(mocks.setFocus).toHaveBeenCalledOnce();
    cleanup();
  });

  it("asks the assistant about compile errors and focuses the main window", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { projectId: "current", action: "ask-ai" } });
    await vi.waitFor(() => expect(mocks.setFocus).toHaveBeenCalledOnce());
    expect(mocks.askAiAboutCompileErrors).toHaveBeenCalledOnce();
    cleanup();
  });

  it("ignores commands without a project and starts no bridge outside the desktop shell", async () => {
    const cleanup = await startPreviewWorkspaceBridge();
    mocks.handlers.get("preview:command")?.({ payload: { action: "compile" } });
    mocks.handlers.get("preview:command")?.({ payload: null });
    expect(mocks.recompile).not.toHaveBeenCalled();
    cleanup();

    mocks.handlers.clear();
    mocks.tauri = false;
    const noop = await startPreviewWorkspaceBridge();
    expect(mocks.handlers.size).toBe(0);
    noop();
  });

  it("publishes once for a burst of changes and skips file changes that do not affect the preview", async () => {
    vi.useFakeTimers();
    try {
      const cleanup = await startPreviewWorkspaceBridge();
      expect(mocks.emitTo).toHaveBeenCalledOnce();
      mocks.emitTo.mockClear();
      const files = { engine: { id: "latex" }, engineLoaded: true, mainDoc: "main.tex", tree: [] };
      mocks.filesChanged({ ...files, activePath: "b.tex" }, { ...files, activePath: "a.tex" });
      vi.advanceTimersByTime(200);
      expect(mocks.emitTo).not.toHaveBeenCalled();
      mocks.detachedChanged();
      mocks.detachedChanged();
      mocks.files = { mainDoc: "other.tex" };
      mocks.filesChanged({ ...files, mainDoc: "other.tex" }, files);
      vi.advanceTimersByTime(100);
      expect(mocks.emitTo).toHaveBeenCalledOnce();
      cleanup();
    } finally {
      vi.useRealTimers();
    }
  });
});
