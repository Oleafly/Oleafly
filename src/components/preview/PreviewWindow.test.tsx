// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  native: false,
  viewerLoads: false,
  readCompiledPdf: vi.fn(),
  listeners: new Map<string, (event: { payload?: unknown }) => void>(),
  gotoPage: vi.fn(),
  getFitScale: vi.fn(() => 1),
  pickSavePath: vi.fn(),
  writeBytesFile: vi.fn(),
  logError: vi.fn(),
  openCompiledHtml: vi.fn(async (_projectId: string) => {}),
  compiledHtmlPreviewUrl: vi.fn(async (_projectId: string) => "http://127.0.0.1:4321/0123abcd/report.html"),
  copyOutputPath: vi.fn(async (_projectId: string, _mainDocument: string, _page: boolean) => {}),
  saveWebPage: vi.fn(async (_projectId: string, _mainDocument: string, _name: string) => {}),
  onInverse: undefined as undefined | ((page: number, x: number, y: number, word?: string, context?: { before: string; after: string }) => void),
  showForwardTarget: vi.fn(async (..._args: unknown[]) => {}),
}));

vi.mock("./web-page-output", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  copyOutputPath: mocks.copyOutputPath,
  saveWebPage: mocks.saveWebPage,
}));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => mocks.native }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({
  label: "preview-project-2", title: async () => "Preview: Paper", setTitle: vi.fn(async () => {}),
}) }));
vi.mock("@/lib/preview-geometry", () => ({ usePreviewGeometry: vi.fn(), readPreviewGeometry: () => null }));

vi.mock("@/lib/tauri", () => ({
  readCompiledPdf: mocks.readCompiledPdf,
  appendAppLog: vi.fn(async () => {}),
  writeBytesFile: mocks.writeBytesFile,
  uint8ToBase64: () => "AQ==",
  pdfSyncStatus: async () => ({ enabled: false, path: null, failed: null, localOnly: false }),
  pdfSyncNoteSaved: async () => {},
}));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/features/synctex-forward", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  showForwardTarget: mocks.showForwardTarget,
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError, logWarning: vi.fn() }));
vi.mock("@/lib/notebook-commands", () => ({
  openCompiledHtml: mocks.openCompiledHtml,
  compiledHtmlPreviewUrl: mocks.compiledHtmlPreviewUrl,
}));

vi.mock("@tauri-apps/api/event", () => ({
  emitTo: vi.fn(async () => {}),
  listen: vi.fn(async (name: string, listener: (event: { payload?: unknown }) => void) => {
    const heard = ENVELOPED.has(name) ? (event: { payload?: unknown }) => listener({ payload: wire(event.payload) }) : listener;
    mocks.listeners.set(name, heard);
    return () => {
      if (mocks.listeners.get(name) === heard) mocks.listeners.delete(name);
    };
  }),
}));

vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailableWidth: () => ({ containerRef: () => {}, availableWidth: Number.POSITIVE_INFINITY }),
}));

vi.mock("@/components/pdf/PdfViewer", async () => {
  const React = await import("react");
  return {
    PdfViewer: React.forwardRef(function MockPdfViewer(
      {
        data,
        documentIdentity,
        onInverse,
        onLoadStateChange,
        onPageChange,
        screenReaderMode,
      }: {
        data: Uint8Array;
        documentIdentity: string;
        onInverse?: typeof mocks.onInverse;
        onLoadStateChange?: (state: { status: "ready"; documentIdentity: string }) => void;
        onPageChange?: (current: number, total: number) => void;
        screenReaderMode?: boolean;
      },
      ref: React.ForwardedRef<{
        gotoPage: (page: number) => void;
        getFitScale: (mode: "width" | "height") => number;
      }>,
    ) {
      React.useImperativeHandle(ref, () => ({
        gotoPage: mocks.gotoPage,
        getFitScale: mocks.getFitScale,
      }));
      React.useEffect(() => onPageChange?.(1, 3), [onPageChange]);
      const loaded = React.useRef(onLoadStateChange);
      loaded.current = onLoadStateChange;
      React.useEffect(() => {
        if (mocks.viewerLoads) loaded.current?.({ status: "ready", documentIdentity });
      }, [documentIdentity]);
      mocks.onInverse = onInverse;
      return (
        <div
          data-testid="detached-pdf-bytes"
          data-screen-reader-mode={screenReaderMode ? "true" : "false"}
        >
          {Array.from(data).join(",")}
        </div>
      );
    }),
  };
});

import {
  COMPILE_CHECKPOINT_VERSION,
  fingerprintCompileOutput,
} from "@/lib/compile-checkpoint";
import {
  isPreviewWindowState,
  type PreviewWindowState,
} from "@/lib/preview-window";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import enErrors from "@/i18n/locales/en/errors.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { emitTo, listen } from "@tauri-apps/api/event";
import userEvent from "@testing-library/user-event";
import { PreviewWindow } from "./PreviewWindow";
import { choosePreviewControl, findPreviewControl } from "./test-preview-controls";
import { PREVIEW_PROTOCOL } from "@/lib/preview-protocol";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { FORWARD_HOLD_MS } from "@/lib/preview-forward";
import type { PreviewWorkspace } from "@/store/preview-workspace";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import { useTypstToolchainStore } from "@/store/typst-toolchain";


const ENVELOPED = new Set(["preview:workspace", "preview:forward"]);
let wireSeq = 0;

function wire(payload: unknown): unknown {
  if (!payload || typeof payload !== "object") return payload;
  wireSeq += 1;
  return { v: PREVIEW_PROTOCOL, epoch: "main-load", seq: wireSeq, ...payload };
}

function successState(
  projectId: string,
  value: number,
  outputRevision: number,
  projectRevision = outputRevision,
  projectStateRevision = outputRevision,
): PreviewWindowState {
  const identity = {
    projectId,
    mainDocument: "main.tex",
    projectRevision,
    requestGeneration: projectRevision,
  };
  return {
    projectStateRevision,
    identity,
    status: "success",
    checkpoint: {
      ...identity,
      version: COMPILE_CHECKPOINT_VERSION,
      outputKind: "standard",
      producerId: "test-producer",
      outputRevision,
      outputId: fingerprintCompileOutput(new Uint8Array([value])),
      completedAt: outputRevision,
    },
  };
}

function emitRefresh(state: PreviewWindowState) {
  act(() => {
    mocks.listeners.get("preview:refresh")?.({ payload: state });
  });
}

function emitProject(projectId: string) {
  act(() => {
    mocks.listeners.get("preview:project")?.({ payload: { projectId } });
  });
}

function emitProjectState(projectId: string, revision: number) {
  act(() => {
    mocks.listeners.get("project-state-changed")?.({
      payload: { projectId, revision },
    });
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function buffer(value: number): ArrayBuffer {
  return new Uint8Array([value]).buffer;
}

beforeEach(() => {
  mocks.native = false;
  mocks.viewerLoads = false;
  window.history.replaceState({}, "", "/?view=preview&project=alpha");
  mocks.readCompiledPdf.mockReset();
  mocks.listeners.clear();
  mocks.gotoPage.mockReset();
  mocks.getFitScale.mockClear();
  mocks.pickSavePath.mockReset();
  mocks.writeBytesFile.mockReset();
  mocks.logError.mockReset();
  mocks.onInverse = undefined;
  mocks.showForwardTarget.mockClear();
});

describe("source and PDF navigation in the PDF window", () => {
  const workspace: Partial<PreviewWorkspace> = {
    projectId: "alpha", engine: LATEX_ENGINE, engineLoaded: true, mainDoc: "main.tex",
    status: "success", log: "", errors: [], diagnostics: null, compileTimeMs: null,
    compileRevision: 1, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
    noMainDocument: false, systemTexLocked: false,
  };

  async function showBuild() {
    mocks.native = true;
    mocks.readCompiledPdf.mockResolvedValue(buffer(1));
    render(<PreviewWindow />);
    const state = successState("alpha", 1, 1);
    emitRefresh(state);
    await screen.findByTestId("detached-pdf-bytes");
    return state;
  }

  it("sends a click on the PDF to the editor window with the build it shows", async () => {
    const state = await showBuild();
    expect(mocks.onInverse).toBeUndefined();

    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() =>
      mocks.listeners.get("preview:workspace")?.({
        payload: { ...workspace, syncTex: true, checkpointCurrent: true, checkpoint: state.checkpoint },
      }),
    );
    mocks.onInverse?.(2, 30, 40, "model", { before: "the ", after: " of" });

    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", {
      v: PREVIEW_PROTOCOL,
      projectId: "alpha", action: "inverse", page: 2, x: 30, y: 40,
      word: "model", wordContext: { before: "the ", after: " of" }, checkpoint: state.checkpoint,
    });
  });

  it("asks for the review again when the main window reloads", async () => {
    const asked = () =>
      vi.mocked(emitTo).mock.calls.filter(([, , command]) => (command as { action?: string }).action === "review:sync").length;
    vi.mocked(emitTo).mockClear();
    await showBuild();
    await vi.waitFor(() => expect(asked()).toBe(1));
    vi.mocked(emitTo).mockClear();
    const published = (epoch: string, seq: number) =>
      act(() => mocks.listeners.get("preview:workspace")?.({ payload: { ...workspace, epoch, seq } }));
    published("first-load", 1);
    published("first-load", 2);
    await act(async () => {});
    expect(asked()).toBe(0);
    published("second-load", 1);
    await vi.waitFor(() => expect(asked()).toBe(1));
  });

  it("talks only to the project window that opened it", async () => {
    vi.mocked(emitTo).mockClear();
    window.history.replaceState({}, "", "/?view=preview&project=alpha&owner=project-2");
    const state = await showBuild();
    await vi.waitFor(() => expect(emitTo).toHaveBeenCalledWith("project-2", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "ready" }));
    act(() =>
      mocks.listeners.get("preview:workspace")?.({
        payload: { ...workspace, syncTex: true, checkpointCurrent: true, checkpoint: state.checkpoint },
      }),
    );
    mocks.onInverse?.(1, 5, 6);
    expect(emitTo).toHaveBeenCalledWith("project-2", "preview:command", expect.objectContaining({
      projectId: "alpha", action: "inverse", checkpoint: state.checkpoint,
    }));
    expect(vi.mocked(emitTo).mock.calls.every(([target]) => target === "project-2")).toBe(true);
    const scoped = new Map(vi.mocked(listen).mock.calls.map(([event, , options]) => [event, options?.target]));
    for (const event of ["preview:workspace", "preview:refresh", "preview:project", "preview:forward"]) {
      expect(scoped.get(event), event).toEqual({ kind: "WebviewWindow", label: "preview-project-2" });
    }
    expect(scoped.get("project-state-changed")).toBeUndefined();
  });

  it("draws a jump from the editor only on the build it was found in", async () => {
    mocks.viewerLoads = true;
    const state = await showBuild();
    await vi.waitFor(() => expect(mocks.listeners.has("preview:forward")).toBe(true), { timeout: 10_000 });
    const hit = { page: 1, x: 10, y: 20, width: 30, height: 12 };
    const spot = { word: "model", before: "", after: "" };
    const other = { ...state.checkpoint, outputId: fingerprintCompileOutput(new Uint8Array([2])) };

    mocks.listeners.get("preview:forward")?.({ payload: { projectId: "beta", checkpoint: state.checkpoint, hit, spot, typst: false } });
    mocks.listeners.get("preview:forward")?.({ payload: { projectId: "alpha", checkpoint: other, hit, spot, typst: false } });
    mocks.listeners.get("preview:forward")?.({ payload: { projectId: "alpha", checkpoint: state.checkpoint, hit, spot, typst: false } });

    await vi.waitFor(() => expect(mocks.showForwardTarget).toHaveBeenCalledTimes(1), { timeout: 10_000 });
    expect(mocks.showForwardTarget).toHaveBeenCalledWith({ hit, spot, typst: false });
  }, 20_000);

  it("holds a jump made right after a recompile until the window shows that build, and forgets it after ten seconds", async () => {
    mocks.viewerLoads = true;
    await showBuild();
    await vi.waitFor(() => expect(mocks.listeners.has("preview:forward")).toBe(true), { timeout: 10_000 });
    const hit = { page: 1, x: 10, y: 20, width: 30, height: 12 };
    const next = successState("alpha", 2, 2);
    mocks.readCompiledPdf.mockResolvedValue(buffer(2));
    mocks.listeners.get("preview:forward")?.({ payload: { projectId: "alpha", checkpoint: next.checkpoint, hit, spot: null, typst: false } });
    await act(async () => {});
    expect(mocks.showForwardTarget).not.toHaveBeenCalled();
    emitRefresh(next);
    await vi.waitFor(() => expect(mocks.showForwardTarget).toHaveBeenCalledWith({ hit, spot: null, typst: false }), { timeout: 10_000 });

    mocks.showForwardTarget.mockClear();
    const later = successState("alpha", 3, 3);
    const realNow = Date.now.bind(Date);
    mocks.listeners.get("preview:forward")?.({ payload: { projectId: "alpha", checkpoint: later.checkpoint, hit, spot: null, typst: false } });
    const clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + FORWARD_HOLD_MS + 1);
    mocks.readCompiledPdf.mockResolvedValue(buffer(3));
    emitRefresh(later);
    await screen.findByText("3", undefined, { timeout: 10_000 });
    await act(async () => {});
    expect(mocks.showForwardTarget).not.toHaveBeenCalled();
    clock.mockRestore();
  }, 20_000);

  it("goes back to the PDF from the compile log when the main window shows a review here", async () => {
    await showBuild();
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: workspace }));
    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    expect(await screen.findByTestId("compile-log-scroll")).toBeInTheDocument();
    act(() => mocks.listeners.get("preview:show")?.({ payload: { v: PREVIEW_PROTOCOL, projectId: "beta", epoch: "e", seq: 1, tab: "pdf" } }));
    expect(screen.getByTestId("compile-log-scroll")).toBeInTheDocument();
    act(() => mocks.listeners.get("preview:show")?.({ payload: { v: PREVIEW_PROTOCOL, projectId: "alpha", epoch: "e", seq: 2, tab: "pdf" } }));
    expect(screen.queryByTestId("compile-log-scroll")).toBeNull();
  });

  it("answers the assistant's page reveal from the window, back on the PDF from the log", async () => {
    await showBuild();
    await vi.waitFor(() => expect(mocks.listeners.has("preview:reveal")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: workspace }));
    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    expect(await screen.findByTestId("compile-log-scroll")).toBeInTheDocument();
    vi.mocked(emitTo).mockClear();
    act(() => mocks.listeners.get("preview:reveal")?.({ payload: { v: PREVIEW_PROTOCOL, projectId: "beta", epoch: "e", seq: 1, reveal: "r0", page: 2, waitMs: 0 } }));
    act(() => mocks.listeners.get("preview:reveal")?.({ payload: { v: PREVIEW_PROTOCOL, projectId: "alpha", epoch: "e", seq: 2, reveal: "r1", page: 2, waitMs: 0 } }));
    expect(screen.queryByTestId("compile-log-scroll")).toBeNull();
    await vi.waitFor(() =>
      expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "revealed", reveal: "r1", ok: false }),
    );
    expect(emitTo).not.toHaveBeenCalledWith("main", "preview:command", expect.objectContaining({ reveal: "r0" }));
  });

  it("asks the editor window for a jump when the forward shortcut is pressed in the PDF window", async () => {
    await showBuild();
    vi.mocked(emitTo).mockClear();
    fireEvent.keyDown(window, { key: "j", code: "KeyJ", metaKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "j", code: "KeyJ", ctrlKey: true, shiftKey: true });
    await vi.waitFor(() => expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "shortcut", id: "forwardSync" }));
  });
});

describe("detached compile controls in an opened folder", () => {
  const workspace: Partial<PreviewWorkspace> = {
    projectId: "alpha", engine: LATEX_ENGINE, engineLoaded: true, mainDoc: "main.tex",
    status: "idle", log: "", errors: [], diagnostics: null, compileTimeMs: null,
    compileRevision: 0, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
    noMainDocument: true, systemTexLocked: true,
  };

  it("holds Compile without a main document and keeps system TeX behind trust", async () => {
    mocks.native = true;
    render(<PreviewWindow />);
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: workspace }));
    const button = screen.getByTestId("compile-button");
    expect(button).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(button);
    expect(emitTo).not.toHaveBeenCalledWith("main", "preview:command", expect.objectContaining({ action: "compile" }));

    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enShell.compile.options));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByTestId("compiler-lualatex")).toHaveAttribute("aria-disabled", "true");
    await user.click(within(menu).getByText(enErrors.trust.system_tex));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "trust-folder" });

    act(() => mocks.listeners.get("preview:workspace")?.({ payload: { ...workspace, noMainDocument: false, systemTexLocked: false } }));
    expect(screen.getByTestId("compile-button")).not.toHaveAttribute("aria-disabled");
  });
});

describe("detached Typst version menu", () => {
  const typstWorkspace: Partial<PreviewWorkspace> = {
    projectId: "alpha",
    engine: {
      ...LATEX_ENGINE,
      id: "typst",
      label: "Typst",
      source_format: "typst",
      main_document: "main.typ",
      source_extensions: ["typ"],
      typst_version: "0.15.1",
      typst_resolved: { version: "0.15.1", source: "bundled" },
      typst_missing: null,
    },
    engineLoaded: true, mainDoc: "main.typ",
    status: "idle", log: "", errors: [], diagnostics: null, compileTimeMs: null,
    compileRevision: 0, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
    noMainDocument: false, systemTexLocked: false,
  };

  it("pins a version through the main window", async () => {
    mocks.native = true;
    const refresh = vi.fn(async () => null);
    useTypstToolchainStore.setState({
      refresh,
      status: {
        bundledVersion: "0.15.1",
        defaultVersion: "0.15.1",
        defaultChoice: null,
        system: null,
        installing: null,
        versions: [
          { version: "0.15.1", releasedAt: "2026-08-01", inCatalog: true, sources: ["bundled"], downloadBytes: 1 },
          { version: "0.13.1", releasedAt: "2025-03-07", inCatalog: true, sources: ["downloaded"], downloadBytes: 1 },
        ],
      },
    });
    render(<PreviewWindow />);
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: typstWorkspace }));
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());

    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enShell.compile.options));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByTestId("typst-version-0.15.1")).toHaveAttribute("aria-checked", "true");
    expect(within(menu).queryByText("Manage Typst versions")).not.toBeInTheDocument();
    await user.click(within(menu).getByTestId("typst-version-0.13.1"));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", {
      v: PREVIEW_PROTOCOL,
      projectId: "alpha",
      action: "typst-version",
      version: "0.13.1",
    });
  });

  it("shows the same fonts, build and variant choices as the main window and sends them there", async () => {
    mocks.native = true;
    render(<PreviewWindow />);
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({
      payload: {
        ...typstWorkspace,
        engine: {
          ...typstWorkspace.engine,
          typst_options: {
            system_fonts: true,
            reproducible: false,
            variants: ["draft"],
            font_dirs: [],
            flags: ["--creation-timestamp", "--ignore-system-fonts", "--input", "--font-path"],
            output_formats: ["pdf"],
            pdf_standards: [],
          },
        },
        autoCompile: true,
        typstVariant: null,
        livePreview: { projectId: "alpha", enabled: true, status: "compiling", message: null },
      },
    }));

    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enShell.compile.options));
    let menu = await screen.findByRole("menu");
    expect(within(menu).queryAllByRole("menuitemcheckbox")).toHaveLength(0);
    await user.click(within(menu).getByTestId("typst-project-fonts"));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "typst-options", systemFonts: false });

    await user.click(screen.getByLabelText(enShell.compile.options));
    menu = await screen.findByRole("menu");
    await user.click(within(menu).getByTestId("typst-reproducible"));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "typst-options", reproducible: true });

    await user.click(screen.getByLabelText(enShell.compile.options));
    menu = await screen.findByRole("menu");
    await user.click(within(menu).getByTestId("typst-variant-draft"));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "typst-variant", variant: "draft" });

    await user.click(screen.getByLabelText(enShell.compile.options));
    menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: enShell.compile.stop }));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", { v: PREVIEW_PROTOCOL, projectId: "alpha", action: "stop" });
  });
});

describe("detached preview request identity", () => {
  it("loads a restored PDF from the ready snapshot without a live compile event", async () => {
    mocks.native = true;
    mocks.readCompiledPdf.mockResolvedValue(buffer(1));
    render(<PreviewWindow />);
    const snapshot: Partial<PreviewWorkspace> = {
      projectId: "alpha", engine: LATEX_ENGINE, engineLoaded: true, mainDoc: "main.tex",
      status: "success", log: "Saved compile output", errors: [], diagnostics: null, compileTimeMs: 120,
      compileRevision: 1, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
      noMainDocument: false, systemTexLocked: false,
      previewState: successState("beta", 1, 1),
    };
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: snapshot }));
    expect(mocks.readCompiledPdf).not.toHaveBeenCalled();
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: { ...snapshot, previewState: successState("alpha", 1, 1) } }));
    await screen.findByTestId("detached-pdf-bytes");
    expect(mocks.readCompiledPdf).toHaveBeenCalledWith("alpha", expect.any(String));
    expect(screen.getByTestId("detached-pdf-bytes")).toHaveTextContent("1");
  });

  it("loads the partial PDF of a failed compile and stays on it instead of the log", async () => {
    mocks.native = true;
    mocks.readCompiledPdf.mockResolvedValue(buffer(1));
    render(<PreviewWindow />);
    const success = successState("alpha", 1, 1);
    const partial = { ...success.checkpoint, outputKind: "partial" as const, outputRevision: 0 };
    act(() =>
      mocks.listeners.get("preview:workspace")?.({
        payload: {
          projectId: "alpha", engine: LATEX_ENGINE, engineLoaded: true, mainDoc: "main.tex", status: "error", log: "",
          errors: [], diagnostics: null, checkpoint: partial, checkpointCurrent: true,
          previewState: { ...success, status: "error", checkpoint: partial },
        } as Partial<PreviewWorkspace>,
      }),
    );
    expect(await screen.findByTestId("detached-pdf-bytes")).toHaveTextContent("1");
    expect(await screen.findByTestId("preview-partial-badge")).toBeInTheDocument();
  });

  it("requires checkpoints to match the advertised request identity", () => {
    const accepted = successState("alpha", 1, 10, 10);
    expect(isPreviewWindowState(accepted)).toBe(true);
    expect(
      isPreviewWindowState({
        ...accepted,
        status: "compiling",
        checkpoint: null,
      }),
    ).toBe(true);
    expect(
      isPreviewWindowState({
        ...accepted,
        status: "compiling",
        identity: {
          ...accepted.identity,
          projectRevision: 11,
          requestGeneration: 11,
        },
      }),
    ).toBe(false);
    expect(
      isPreviewWindowState({
        ...accepted,
        checkpoint: null,
      }),
    ).toBe(false);
  });

  it("clears the previous document immediately when the project is retargeted", async () => {
    const alpha = deferred<ArrayBuffer>();
    const beta = deferred<ArrayBuffer>();
    mocks.readCompiledPdf.mockImplementation((projectId: string) =>
      projectId === "alpha" ? alpha.promise : beta.promise,
    );
    render(<PreviewWindow />);
    emitRefresh(successState("alpha", 1, 1));
    await vi.waitFor(() =>
      expect(mocks.readCompiledPdf).toHaveBeenCalledWith("alpha", expect.any(String)),
    );
    alpha.resolve(buffer(1));
    await screen.findByText("1");

    emitProject("beta");
    expect(screen.queryByTestId("detached-pdf-bytes")).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: /Document startup/ })).toBeInTheDocument();

    emitRefresh(successState("beta", 2, 2));
    await vi.waitFor(() =>
      expect(mocks.readCompiledPdf).toHaveBeenCalledWith("beta", expect.any(String)),
    );
    beta.resolve(buffer(2));
    await screen.findByText("2");
  });

  it("resets screen reader mode when the window changes projects", async () => {
    mocks.readCompiledPdf.mockResolvedValue(buffer(1));
    render(<PreviewWindow />);
    emitRefresh(successState("alpha", 1, 1));
    await screen.findByText("1");

    const readerView = () => screen.getByRole("button", { name: enPreview.actions.readerView });
    fireEvent.click(readerView());
    expect(screen.getByTestId("detached-pdf-bytes")).toHaveAttribute(
      "data-screen-reader-mode",
      "true",
    );
    expect(readerView()).toHaveAttribute("aria-pressed", "true");

    emitProject("beta");
    expect(readerView()).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps project B when its load finishes before the older project A request", async () => {
    const alpha = deferred<ArrayBuffer>();
    const beta = deferred<ArrayBuffer>();
    mocks.readCompiledPdf.mockImplementation((projectId: string) =>
      projectId === "alpha" ? alpha.promise : beta.promise,
    );
    render(<PreviewWindow />);
    emitRefresh(successState("alpha", 1, 1));
    await vi.waitFor(() =>
      expect(mocks.readCompiledPdf).toHaveBeenCalledWith("alpha", expect.any(String)),
    );
    emitProject("beta");
    emitRefresh(successState("beta", 2, 2));
    await vi.waitFor(() =>
      expect(mocks.readCompiledPdf).toHaveBeenCalledWith("beta", expect.any(String)),
    );
    beta.resolve(buffer(2));
    await screen.findByText("2");

    alpha.resolve(buffer(1));
    await act(async () => {
      await alpha.promise;
      await Promise.resolve();
    });
    expect(screen.getByTestId("detached-pdf-bytes")).toHaveTextContent("2");
  });

  it("fails closed when the replacement project has no compiled PDF", async () => {
    mocks.readCompiledPdf
      .mockResolvedValueOnce(buffer(1))
      .mockRejectedValueOnce(new Error("missing"));
    render(<PreviewWindow />);
    emitRefresh(successState("alpha", 1, 1));
    await screen.findByText("1");

    emitProject("beta");
    expect(screen.queryByTestId("detached-pdf-bytes")).not.toBeInTheDocument();

    emitRefresh(successState("beta", 2, 2));
    await screen.findByText(enPreview.window.artifactFailure);
    expect(screen.queryByTestId("detached-pdf-bytes")).not.toBeInTheDocument();
  });

  it("clears output on a project-state mutation but ignores a delayed older event", async () => {
    mocks.readCompiledPdf
      .mockResolvedValueOnce(buffer(1))
      .mockResolvedValueOnce(buffer(2));
    render(<PreviewWindow />);
    emitRefresh(successState("alpha", 1, 1));
    await screen.findByText("1");

    emitProjectState("alpha", 10);
    expect(screen.queryByTestId("detached-pdf-bytes")).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: /Document startup/ })).toBeInTheDocument();

    emitRefresh(successState("alpha", 2, 2));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mocks.readCompiledPdf).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status", { name: /Document startup/ })).toBeInTheDocument();

    emitRefresh(successState("alpha", 2, 2, 2, 10));
    await screen.findByText("2");
    emitProjectState("alpha", 9);
    expect(screen.getByTestId("detached-pdf-bytes")).toHaveTextContent("2");
  });

  it("rejects a delayed success after a newer project revision is announced", async () => {
    mocks.readCompiledPdf.mockResolvedValue(buffer(1));
    render(<PreviewWindow />);
    const accepted = successState("alpha", 1, 10, 10);
    emitRefresh(accepted);
    await screen.findByText("1");

    emitRefresh({
      projectStateRevision: 10,
      identity: {
        projectId: "alpha",
        mainDocument: "main.tex",
        projectRevision: 12,
        requestGeneration: 12,
      },
      status: "compiling",
      checkpoint: null,
    });

    emitRefresh(successState("alpha", 2, 20, 11));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.readCompiledPdf).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("detached-pdf-bytes")).toHaveTextContent("1");
  });
});

it("navigates by a full spread after layout changes", async () => {
  render(
    <PreviewWindow
      disableNativeBridge
      harnessBytes={new Uint8Array([7])}
    />,
  );
  await vi.waitFor(() => expect(screen.getByLabelText(enPreview.pages.next)).toBeEnabled());
  choosePreviewControl(enPreview.pageLayout.double);
  fireEvent.click(screen.getByLabelText(enPreview.pages.next));
  expect(mocks.gotoPage).toHaveBeenCalledWith(2);
});

describe("detached preview scroll area", () => {
  it("draws its own scrollbars over the PDF and scopes select-all to it", async () => {
    mocks.native = true;
    mocks.readCompiledPdf.mockResolvedValue(buffer(1));
    render(<PreviewWindow />);
    const snapshot: Partial<PreviewWorkspace> = {
      projectId: "alpha", engine: LATEX_ENGINE, engineLoaded: true, mainDoc: "main.tex",
      status: "success", log: "Saved compile output", errors: [], diagnostics: null, compileTimeMs: 120,
      compileRevision: 1, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
      noMainDocument: false, systemTexLocked: false,
      previewState: successState("alpha", 1, 1),
    };
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: snapshot }));
    await screen.findByTestId("detached-pdf-bytes");
    const area = screen.getByTestId("detached-preview-scroll");
    expect(area).toHaveClass("ofl-native-scrollbar-hidden");
    const host = area.parentElement as HTMLElement;
    expect(host.querySelector(":scope > [data-overlay-scrollbar='y']")).not.toBeNull();
    expect(host.querySelector(":scope > [data-overlay-scrollbar='x']")).not.toBeNull();
    expect(area).toHaveAttribute("data-select-all-scope");
  });
});

describe("detached preview of a notebook", () => {
  const quartoWorkspace: Partial<PreviewWorkspace> = {
    projectId: "alpha",
    engine: {
      ...LATEX_ENGINE,
      id: "quarto",
      label: "Quarto",
      source_format: "markdown",
      main_document: "report.qmd",
      source_extensions: ["qmd", "rmd"],
      allow_shell_escape: false,
    } as unknown as DocumentEngineDescriptor,
    engineLoaded: true, mainDoc: "report.qmd",
    status: "success", log: "", errors: [], diagnostics: null, compileTimeMs: 12,
    compileRevision: 0, autoCompile: false, compileMode: "normal", checkSyntaxBeforeCompile: true, stopOnFirstError: false,
    noMainDocument: false, systemTexLocked: false,
    htmlOutput: { projectId: "alpha", mainDocument: "report.qmd", path: "/alpha/.oleafly/build/report.html", builtAt: Date.UTC(2026, 9, 24, 9) },
  };

  it("exports, copies and saves the page it shows from its own toolbar", async () => {
    mocks.native = true;
    render(<PreviewWindow />);
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: { ...quartoWorkspace, pageSavable: true } }));
    await screen.findByTitle("report.html");
    const user = userEvent.setup();
    expect(screen.queryByRole("button", { name: enPreview.zoom.in })).not.toBeInTheDocument();

    choosePreviewControl(enPreview.actions.downloadPageAsPdf);
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", {
      v: PREVIEW_PROTOCOL,
      projectId: "alpha",
      action: "export-page-pdf",
      mainDocument: "report.qmd",
    });
    choosePreviewControl(enPreview.actions.copyPath);
    expect(mocks.copyOutputPath).toHaveBeenCalledExactlyOnceWith("alpha", "report.qmd", true);

    choosePreviewControl(enPreview.actions.saveHtml);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("textbox")).toHaveValue("document.html");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(mocks.saveWebPage).toHaveBeenCalledExactlyOnceWith("alpha", "report.qmd", "document.html"),
    );
  });

  it("hides the single-file save for a page of a Quarto website", async () => {
    mocks.native = true;
    render(<PreviewWindow />);
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: { ...quartoWorkspace, pageSavable: false } }));
    await screen.findByTitle("report.html");
    expect(findPreviewControl(enPreview.actions.saveHtml)).toBeNull();
  });

  it("shows the built page, opens it in the browser and sends the code choice to the main window", async () => {
    mocks.native = true;
    render(<PreviewWindow />);
    await vi.waitFor(() => expect(mocks.listeners.has("preview:workspace")).toBe(true));
    act(() => mocks.listeners.get("preview:workspace")?.({ payload: quartoWorkspace }));
    const user = userEvent.setup();
    expect(await screen.findByTitle("report.html")).toHaveAttribute(
      "src",
      `http://127.0.0.1:4321/0123abcd/report.html?v=${Date.UTC(2026, 9, 24, 9)}`,
    );
    choosePreviewControl(enPreview.html.open);
    expect(mocks.openCompiledHtml).toHaveBeenCalledExactlyOnceWith("alpha", "report.qmd");

    await user.click(screen.getByLabelText(enShell.compile.options));
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByTestId("code-execution-run"));
    expect(emitTo).toHaveBeenCalledWith("main", "preview:command", {
      v: PREVIEW_PROTOCOL,
      projectId: "alpha",
      action: "code-execution",
      value: true,
    });
  });
});
