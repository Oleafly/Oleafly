// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useProjectAnalysisStore } from "@/store/project-analysis";
import { projectFilesystemEpoch } from "@/store/project-index";
import { usePreviewWorkspace } from "@/store/preview-workspace";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";
import enPreview from "@/i18n/locales/en/preview.json" with { type: "json" };
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  tauri: { enabled: true },
  toast: {
    success: vi.fn(),
    successUnique: vi.fn(),
    error: vi.fn(),
    errorUnique: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
  notifyError: vi.fn(),
  logError: vi.fn(),
  pickSavePath: vi.fn(),
  writeBytesFile: vi.fn(),
  saveFileBase64: vi.fn(),
  revealInDir: vi.fn(),
  pdfPageToPng: vi.fn(async () => "data:image/png;base64,aGk="),
  downloadBytes: vi.fn(),
  present: vi.fn(async () => {}),
  askAi: vi.fn(),
  inverseFromClick: vi.fn(async () => true),
  acceptCompileOffer: vi.fn(),
  exportCurrentDocument: vi.fn(async () => {}),
  compiledHtmlPreviewUrl: vi.fn(async () => "http://127.0.0.1:4321/0123abcd/report.html"),
  syncTex: { available: false },
  gotoPage: vi.fn(),
  activateOutlineItem: vi.fn(),
  findNext: vi.fn(),
  findPrevious: vi.fn(),
  outlineItems: [] as unknown[],
  setFocus: vi.fn(async () => {}),
  closeWindow: vi.fn(async () => {}),
  viewer: null as null | {
    documentIdentity: string;
    password?: string;
    rotation?: number;
    scale?: number;
    onLoadStateChange?: (state: Record<string, unknown>) => void;
    onSearchStateChange?: (state: Record<string, unknown>) => void;
    onInverse?: (page: number, x: number, y: number, word: string, context?: { before: string; after: string }) => void;
  },
  firstLoad: "ready" as string,
  pages: 3,
  viewerRenders: 0,
  shown: [] as string[],
  bus: new Map<string, Set<(event: { event: string; payload: unknown }) => void>>(),
}));

vi.mock("@tauri-apps/api/event", () => {
  const deliver = async (event: string, payload: unknown) => {
    for (const listener of [...(mocks.bus.get(event) ?? [])]) {
      setTimeout(() => listener({ event, payload: structuredClone(payload) }), 0);
    }
  };
  return {
    listen: vi.fn(async (event: string, listener: (event: { event: string; payload: unknown }) => void) => {
      const listeners = mocks.bus.get(event) ?? new Set();
      listeners.add(listener);
      mocks.bus.set(event, listeners);
      return () => listeners.delete(listener);
    }),
    emit: vi.fn((event: string, payload: unknown) => deliver(event, payload)),
    emitTo: vi.fn((_target: unknown, event: string, payload: unknown) => deliver(event, payload)),
  };
});
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    setFocus: mocks.setFocus,
    setTitle: vi.fn(async () => {}),
    close: mocks.closeWindow,
    title: async () => "",
  }),
}));
vi.mock("@/lib/preview-geometry", () => ({ usePreviewGeometry: vi.fn(), readPreviewGeometry: () => null }));
vi.mock("@/components/pdf/PdfViewer", async () => {
  const react = await import("react");
  interface StubProps {
    documentIdentity: string;
    password?: string;
    onPageChange?: (page: number, total: number) => void;
    onLoadStateChange?: (state: Record<string, unknown>) => void;
    onOutlineStateChange?: (state: Record<string, unknown>) => void;
  }
  const PdfViewer = react.forwardRef<unknown, StubProps>((props, ref) => {
    mocks.viewer = props as typeof mocks.viewer;
    mocks.viewerRenders++;
    if (mocks.shown.at(-1) !== props.documentIdentity) mocks.shown.push(props.documentIdentity);
    react.useImperativeHandle(
      ref,
      () => ({
        getFitScale: () => 1.5,
        activateOutlineItem: mocks.activateOutlineItem,
        gotoPage: mocks.gotoPage,
        scrollToPage: vi.fn(),
        findNext: mocks.findNext,
        findPrevious: mocks.findPrevious,
      }),
      [],
    );
    const announce = react.useRef(props);
    announce.current = props;
    react.useEffect(() => {
      announce.current.onPageChange?.(1, mocks.pages);
      announce.current.onLoadStateChange?.({ status: mocks.firstLoad, documentIdentity: props.documentIdentity });
      announce.current.onOutlineStateChange?.({ status: "ready", items: mocks.outlineItems });
    }, [props.documentIdentity]);
    return <div data-testid="mock-pdf-viewer" />;
  });
  return { PdfViewer };
});
vi.mock("./LivePagesSurface", async () => {
  const react = await vi.importActual<typeof import("react")>("react");
  return {
    LivePagesSurface: ({ reader }: { reader: { markPage: (page: number, total: number) => void; pdfRef: { current: unknown } } }) => {
      const mark = react.useRef(reader.markPage);
      react.useImperativeHandle(reader.pdfRef as never, () => ({ gotoPage: mocks.gotoPage, getFitScale: () => 1.5 }), []);
      react.useEffect(() => mark.current(7, 20), []);
      return <div data-testid="mock-live-pages" />;
    },
  };
});
vi.mock("@/components/editor/LogPane", () => ({ LogPane: () => <div data-testid="mock-log-pane" /> }));
vi.mock("@/features/synctex", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  canUseSyncTexForCheckpoint: () => mocks.syncTex.available,
  inverseFromClick: mocks.inverseFromClick,
}));
vi.mock("@/features/ask-ai-compile-errors", () => ({ askAiAboutCompileErrors: mocks.askAi }));
vi.mock("@/features/presentation/launch", () => ({ present: mocks.present }));
vi.mock("@/features/export", () => ({ exportCurrentDocument: mocks.exportCurrentDocument }));
vi.mock("@/lib/preview-window", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openPreviewWindow: vi.fn(async () => {}),
}));
vi.mock("@/lib/pdf-image", () => ({ pdfPageToPng: mocks.pdfPageToPng }));
vi.mock("@/lib/download-blob", () => ({ downloadBytes: mocks.downloadBytes }));
vi.mock("@/lib/notebook-commands", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  compiledHtmlPreviewUrl: mocks.compiledHtmlPreviewUrl,
}));
vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAvailableWidth: () => ({ containerRef: () => {}, availableWidth: Number.POSITIVE_INFINITY }),
}));
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => mocks.tauri.enabled,
  invoke: vi.fn(async () => null),
}));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  revealInDir: mocks.revealInDir,
  saveFileBase64: mocks.saveFileBase64,
  writeBytesFile: mocks.writeBytesFile,
  readCompiledPdf: vi.fn(async () => {
    const { partialOutput, pdfBytes } = useCompileStore.getState();
    return (partialOutput?.bytes ?? pdfBytes)?.slice().buffer;
  }),
  pdfSyncStatus: vi.fn(async () => ({ enabled: false, path: null, failed: null, localOnly: false })),
  pdfSyncNoteSaved: vi.fn(async () => {}),
}));
vi.mock("@/store/compile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/store/compile")>()),
  acceptCompileOffer: mocks.acceptCompileOffer,
}));
vi.mock("@/lib/native-file-dialog", () => ({ pickSavePath: mocks.pickSavePath }));
vi.mock("@/lib/toast", () => ({ toast: mocks.toast, notifyError: mocks.notifyError }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError, logWarning: vi.fn() }));

import { COMPILE_CHECKPOINT_VERSION, fingerprintCompileOutput } from "@/lib/compile-checkpoint";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { startPreviewWorkspaceBridge } from "@/lib/preview-workspace";
import { PreviewPane } from "./PreviewPane";
import { PreviewWindow } from "./PreviewWindow";
import { writePreviewZoom } from "./preview-zoom";
import { choosePreviewControl, closePreviewMenus, findPreviewControl, openPreviewMenu } from "./test-preview-controls";

const PROJECT = "preview-body-fixture";

function checkpoint(revision: number, outputRevision = 1, bytes = useCompileStore.getState().pdfBytes ?? new Uint8Array([1, 2, 3])) {
  return {
    version: COMPILE_CHECKPOINT_VERSION,
    projectId: PROJECT,
    mainDocument: "main.tex",
    projectRevision: revision,
    requestGeneration: outputRevision,
    outputKind: "standard",
    producerId: "test",
    outputRevision,
    outputId: fingerprintCompileOutput(bytes),
    completedAt: outputRevision,
  };
}

function compiled(bytes: Uint8Array, revision: number, outputRevision: number) {
  useCompileStore.setState({
    status: "success",
    pdfBytes: bytes,
    lastCompileCheckpoint: checkpoint(revision, outputRevision, bytes),
  } as never);
}

function activate(revision: number) {
  useProjectAnalysisStore.getState().activateProject({
    projectId: PROJECT,
    projectRevision: revision,
    languageServiceGeneration: 0,
  });
}

function openProject(overrides: Record<string, unknown> = {}, compile: Record<string, unknown> = {}) {
  activate(2);
  useFilesStore.setState({
    projectId: PROJECT,
    projectName: "Actions fixture",
    projectKind: "",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    loading: false,
    activePath: null,
    tree: [],
    files: {},
    refreshTree: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as ReturnType<typeof useFilesStore.getState>);
  const bytes = new Uint8Array([1, 2, 3]);
  useCompileStore.setState({
    status: "success",
    phase: "idle",
    log: "",
    errors: [],
    offer: null,
    htmlOutput: null,
    failureReason: null,
    compileTimeMs: 120,
    lastAttemptIdentity: null,
    compiledSources: null,
    pdfBytes: bytes,
    partialOutput: null,
    lastCompileCheckpoint: checkpoint(2, 1, bytes),
    recompile: vi.fn().mockResolvedValue(undefined),
    ...compile,
  } as unknown as ReturnType<typeof useCompileStore.getState>);
}

let stopBridge: (() => void) | null = null;

interface Host {
  name: string;
  root: string;
  window: boolean;
  mount: (overrides?: Record<string, unknown>, compile?: Record<string, unknown>) => Promise<ReturnType<typeof render>>;
}

const HOSTS: Host[] = [
  {
    name: "main window's pane",
    root: "preview-pane",
    window: false,
    mount: async (overrides = {}, compile) => {
      openProject(overrides, compile);
      const view = render(<PreviewPane />);
      if (!compile) await screen.findByTestId("mock-pdf-viewer");
      return view;
    },
  },
  {
    name: "detached window",
    root: "detached-preview-window",
    window: true,
    mount: async (overrides = {}, compile) => {
      openProject(overrides, compile);
      usePreviewDetachedStore.setState({ projectId: PROJECT });
      stopBridge = await startPreviewWorkspaceBridge();
      window.history.replaceState({}, "", `/?view=preview&project=${PROJECT}`);
      const view = render(<PreviewWindow />);
      if (compile) await waitFor(() => expect(usePreviewWorkspace.getState().snapshot).not.toBeNull());
      else await screen.findByTestId("mock-pdf-viewer", {}, { timeout: 3000 });
      return view;
    },
  },
];

function loadState(status: string, extra: Record<string, unknown> = {}) {
  act(() => mocks.viewer?.onLoadStateChange?.({ status, documentIdentity: mocks.viewer.documentIdentity, ...extra }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tauri.enabled = true;
  mocks.syncTex.available = false;
  mocks.firstLoad = "ready";
  mocks.pages = 3;
  mocks.viewer = null;
  mocks.shown = [];
  mocks.pdfPageToPng.mockResolvedValue("data:image/png;base64,aGk=");
  mocks.pickSavePath.mockResolvedValue("/Users/me/Downloads/figure.png");
  mocks.writeBytesFile.mockResolvedValue(undefined);
  mocks.saveFileBase64.mockResolvedValue(undefined);
  mocks.inverseFromClick.mockResolvedValue(true);
  mocks.outlineItems = [];
  localStorage.clear();
  usePreviewDetachedStore.setState({ projectId: null });
  usePreviewWorkspace.setState({ snapshot: null });
  useTourStore.setState({ activeTourId: null });
  useSettingsStore.setState({ viewMode: "split", pdfReview: false, pdfDarkMode: "off" });
  mocks.revealInDir.mockResolvedValue(undefined);
});

afterEach(() => {
  stopBridge?.();
  stopBridge = null;
});

describe.each(HOSTS)("image projects in the $name", (host) => {
  it("saves the figure into the project as a PNG", async () => {
    await host.mount({ projectKind: "image", projectName: "My figure!" });
    const user = userEvent.setup();

    choosePreviewControl(enPreview.actions.saveImage);
    expect(screen.getByLabelText(enPreview.save.nameLabel)).toHaveValue("My-figure.png");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mocks.saveFileBase64).toHaveBeenCalledWith(PROJECT, "My-figure.png", "aGk="));
    expect(mocks.toast.success).toHaveBeenCalledWith(enPreview.save.imageSaved);
  });

  it("downloads the figure as a PNG where the user picks", async () => {
    await host.mount({ projectKind: "diagram", projectName: "Flow chart" });

    choosePreviewControl(enPreview.actions.downloadImage);

    await waitFor(() => expect(mocks.writeBytesFile).toHaveBeenCalledWith("/Users/me/Downloads/figure.png", expect.any(String)));
    expect(mocks.pickSavePath).toHaveBeenCalledWith({
      defaultPath: "Flow_chart.png",
      filters: [{ name: enPreview.download.pngFilter, extensions: ["png"] }],
    });
    expect(mocks.toast.successUnique.mock.calls[0][1]).toBe(
      enPreview.download.imageSaved.replace("{{name}}", "figure.png"),
    );
  });

  it("explains a failed figure download with and without detail", async () => {
    await host.mount({ projectKind: "image", projectName: "" });

    mocks.writeBytesFile.mockRejectedValueOnce(new Error("disk full"));
    choosePreviewControl(enPreview.actions.downloadImage);
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "download preview",
        expect.any(Error),
        enPreview.download.imageFailedDetail.replace("{{detail}}", "disk full"),
      ),
    );

    mocks.writeBytesFile.mockRejectedValueOnce({ code: 5 });
    const item = findPreviewControl(enPreview.actions.downloadImage) as HTMLElement;
    await waitFor(() => expect(item).not.toHaveAttribute("data-disabled"));
    fireEvent.click(item);
    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenLastCalledWith("download preview", { code: 5 }, enPreview.download.imageFailed),
    );
  });
});

describe.each(HOSTS)("downloads in the $name", (host) => {

  it("explains a PDF download that failed with a plain message", async () => {
    mocks.pickSavePath.mockRejectedValueOnce("picker crashed");
    await host.mount();

    choosePreviewControl(enPreview.actions.downloadPdf);

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith(
        "download preview",
        "picker crashed",
        enPreview.download.pdfFailedDetail.replace("{{detail}}", "picker crashed"),
      ),
    );
  });
});

describe.each(HOSTS)("viewer states in the $name", (host) => {
  it("keeps the last good PDF when a newer one fails to load and offers a recompile", async () => {
    await host.mount();
    const firstIdentity = mocks.viewer?.documentIdentity;

    mocks.firstLoad = "loading";
    act(() => {
      compiled(new Uint8Array([4, 5]), 2, 2);
    });
    await waitFor(() => expect(mocks.viewer?.documentIdentity).not.toBe(firstIdentity));
    loadState("invalid", { message: "Missing %%EOF" });

    await waitFor(() => expect(mocks.viewer?.documentIdentity).toBe(firstIdentity));
    const badge = screen.getByTestId("preview-stale-badge");
    fireEvent.click(badge);
    await waitFor(() => expect(useCompileStore.getState().recompile).toHaveBeenCalled());
  });

  it("lets a PDF that is still loading finish before showing the newest one, and waits no longer than a moment", async () => {
    await host.mount();
    mocks.firstLoad = "loading";
    act(() => compiled(new Uint8Array([4, 5]), 2, 2));
    await waitFor(() => expect(mocks.shown).toHaveLength(2));
    const loading = mocks.viewer?.documentIdentity;

    act(() => compiled(new Uint8Array([6, 7]), 2, 3));
    act(() => compiled(new Uint8Array([8, 9]), 2, 4));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mocks.viewer?.documentIdentity).toBe(loading);

    loadState("ready");
    await waitFor(() => expect(mocks.shown).toHaveLength(3));
    expect(mocks.shown.at(-1)).not.toBe(loading);

    act(() => compiled(new Uint8Array([10, 11]), 2, 5));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mocks.shown).toHaveLength(3);
    await waitFor(() => expect(mocks.shown).toHaveLength(4), { timeout: 3_000 });
  });

  it("offers the partial PDF of a failed compile as what it is", async () => {
    await host.mount();
    const bytes = new Uint8Array([7, 8]);
    const partial = { ...checkpoint(2, 2, bytes), outputKind: "partial" as const, outputRevision: 0 };
    act(() =>
      useCompileStore.setState({
        status: "error",
        lastAttemptIdentity: partial,
        partialOutput: { bytes, sources: null, checkpoint: partial },
      } as never),
    );
    expect(await screen.findByTestId("preview-partial-badge")).toBeInTheDocument();
    expect(findPreviewControl(enPreview.actions.downloadPartialPdf)).toBeInTheDocument();
  });

  it("marks an outdated PDF stale and announces it", async () => {
    mocks.syncTex.available = true;
    await host.mount();

    act(() => activate(3));

    const badge = await screen.findByTestId("preview-stale-badge");
    const announcement = `Stale, non-current PDF. ${enPreview.stale.explanation}`;
    expect(screen.getByText(announcement)).toBeInTheDocument();
    expect(findPreviewControl(enPreview.actions.downloadStalePdf)).toBeInTheDocument();
    closePreviewMenus();

    fireEvent.mouseEnter(badge.parentElement as HTMLElement);
    expect(
      await screen.findByText((text) =>
        text.includes("Showing project revision 2. The active project is revision 3."),
      ),
    ).toBeInTheDocument();

    act(() => useProjectAnalysisStore.getState().setProjectRevision(4));
    expect(
      await screen.findByText((text) =>
        text.includes("Showing project revision 2. The active project is revision 4."),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(announcement)).toBeInTheDocument();
  });

  it("keeps the preview still while edits advance a project whose PDF is already stale", async () => {
    await host.mount();
    act(() => activate(3));
    await screen.findByTestId("preview-stale-badge");
    const renders = mocks.viewerRenders;

    for (let revision = 4; revision < 14; revision++) {
      act(() => {
        useProjectAnalysisStore.getState().setProjectRevision(revision);
      });
    }

    expect(mocks.viewerRenders).toBe(renders);
    expect(screen.getByTestId("preview-stale-badge")).toBeInTheDocument();
  });

  it("clears the stale badge when an edit is reverted to the compiled source", async () => {
    await host.mount({
      activePath: "main.tex",
      loading: false,
      tree: [{ path: "main.tex", is_dir: false }],
      files: { "main.tex": { content: "Compiled.", dirty: false, edits: 0 } },
    });
    act(() =>
      useCompileStore.setState({
        compiledSources: { fsEpoch: projectFilesystemEpoch(), texts: { "main.tex": "Compiled." } },
      } as never),
    );

    act(() => {
      useFilesStore.setState({ files: { "main.tex": { content: "Compiled. Edited.", dirty: true, edits: 1 } } } as never);
      useProjectAnalysisStore.getState().setProjectRevision(3);
    });
    expect(await screen.findByTestId("preview-stale-badge")).toBeInTheDocument();

    act(() => {
      useFilesStore.setState({ files: { "main.tex": { content: "Compiled.", dirty: true, edits: 2 } } } as never);
      useProjectAnalysisStore.getState().setProjectRevision(4);
    });
    await waitFor(() => expect(screen.queryByTestId("preview-stale-badge")).toBeNull());
  });

  it("explains every way a first load can fail and retries", async () => {
    mocks.firstLoad = "loading";
    await host.mount();

    loadState("empty");
    expect(screen.getByText(enPreview.viewer.emptyTitle)).toBeInTheDocument();
    loadState("unavailable");
    expect(screen.getByText(enPreview.viewer.unavailableTitle)).toBeInTheDocument();
    loadState("error");
    expect(screen.getByText(enPreview.viewer.loadFailedTitle)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    await waitFor(() => expect(screen.queryByText(enPreview.viewer.loadFailedTitle)).toBeNull());
  });

  it("opens a locked PDF with the typed password", async () => {
    mocks.firstLoad = "password_required";
    await host.mount();

    const field = await screen.findByLabelText(enPreview.password.label);
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(mocks.viewer?.password).toBeUndefined();
    fireEvent.change(field, { target: { value: "hunter2" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);

    await waitFor(() => expect(mocks.viewer?.password).toBe("hunter2"));
  });

  it("jumps from a source click in the PDF when SyncTeX can map it", async () => {
    mocks.syncTex.available = true;
    await host.mount();

    const context = { before: "By the ", after: " above" };
    act(() => mocks.viewer?.onInverse?.(2, 10, 20, "theorem", context));

    await waitFor(() => expect(mocks.inverseFromClick).toHaveBeenCalled());
    expect(mocks.inverseFromClick).toHaveBeenCalledWith(
      2,
      10,
      20,
      "theorem",
      expect.objectContaining({ projectId: PROJECT }),
      context,
    );
  });

  it("announces the current search result to screen readers", async () => {
    await host.mount();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.search.open));
    await user.type(screen.getByLabelText(enPreview.search.input), "lemma");

    act(() =>
      mocks.viewer?.onSearchStateChange?.({ status: "success", query: "lemma", current: 2, total: 5, scannedPages: 3, totalPages: 3 }),
    );

    expect(
      screen.getByText((text) => text.includes(enPreview.a11y.searchResult.replace("{{current}}", "2").replace("{{total}}", "5"))),
    ).toBeInTheDocument();
  });
});

describe.each(HOSTS)("toolbar actions in the $name", (host) => {
  it("jumps to a typed page and ignores an impossible one", async () => {
    await host.mount();
    const field = screen.getByLabelText(enPreview.pages.number);
    mocks.gotoPage.mockClear();

    await userEvent.click(field);
    fireEvent.change(field, { target: { value: "2" } });
    await userEvent.keyboard("{Enter}");
    expect(mocks.gotoPage).toHaveBeenCalledWith(2);
    expect(mocks.gotoPage).toHaveBeenCalledTimes(1);

    await userEvent.click(field);
    fireEvent.change(field, { target: { value: "0" } });
    await userEvent.keyboard("{Enter}");
    expect(field).toHaveValue("1");
    expect(mocks.gotoPage).toHaveBeenCalledTimes(1);
  });

  it("goes fullscreen, hides and shows its toolbar, and comes back", async () => {
    await host.mount();
    const root = screen.getByTestId(host.root);
    let fullscreenElement: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreenElement });
    root.requestFullscreen = vi.fn(async () => {
      fullscreenElement = root;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    document.exitFullscreen = vi.fn(async () => {
      fullscreenElement = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });

    choosePreviewControl(enPreview.actions.fullscreen);
    choosePreviewControl(enPreview.actions.hideToolbar);
    fireEvent.click(screen.getByRole("button", { name: enPreview.actions.showToolbar }));
    choosePreviewControl(enPreview.actions.exitFullscreen);

    expect(document.exitFullscreen).toHaveBeenCalled();
    expect(findPreviewControl(enPreview.actions.fullscreen)).toBeInTheDocument();
    closePreviewMenus();
  });

  it("opens the PDF settings and starts a presentation from the current page", async () => {
    await host.mount();
    const user = userEvent.setup();
    const openSettingsAt = vi.spyOn(useSettingsStore.getState(), "openSettingsAt");

    await user.click(screen.getByRole("button", { name: enPreview.actions.settings }));
    await waitFor(() => expect(openSettingsAt).toHaveBeenCalledWith("appearance", "pdf"));

    const modes = openPreviewMenu(enPreview.presentation.present);
    fireEvent.click(within(modes).getByRole("menuitem", { name: enPreview.presentation.presentFromStart }));
    expect(mocks.present).toHaveBeenCalledWith(expect.objectContaining({ projectId: PROJECT, mainDoc: "main.tex", typst: false }));
  });

  it("asks the assistant about compile errors from the log view", async () => {
    await host.mount();
    act(() => {
      useCompileStore.setState({
        status: "error",
        errors: [{ kind: "error", message: "Undefined control sequence", file: "main.tex", line: 1 } as never],
      });
    });

    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    fireEvent.click(await screen.findByRole("button", { name: enPreview.toolbar.askAi }));

    await waitFor(() => expect(mocks.askAi).toHaveBeenCalledTimes(1));
  });

  it("keeps the PDF settings button in the log view, where the PDF tools are gone", async () => {
    await host.mount();
    const openSettingsAt = vi.spyOn(useSettingsStore.getState(), "openSettingsAt");

    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    expect(await screen.findByTestId("mock-log-pane")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enPreview.search.open })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: enPreview.actions.settings }));
    await waitFor(() => expect(openSettingsAt).toHaveBeenCalledWith("appearance", "pdf"));
  });
});

describe("downloads outside the desktop app", () => {
  it("hands the PDF to the browser outside the desktop app", async () => {
    mocks.tauri.enabled = false;
    await HOSTS[0].mount({ projectName: "" });

    choosePreviewControl(enPreview.actions.downloadPdf);

    await waitFor(() =>
      expect(mocks.downloadBytes).toHaveBeenCalledWith(expect.any(Uint8Array), "application/pdf", "document.pdf"),
    );
    expect(mocks.pickSavePath).not.toHaveBeenCalled();
  });
});

describe.each(HOSTS)("toolbar controls in the $name", (host) => {
  it("labels every control it offers", async () => {
    await host.mount();
    for (const label of [
      enPreview.outline.open,
      enPreview.search.open,
      enPreview.pages.previous,
      enPreview.pages.next,
      enPreview.pages.number,
      enPreview.actions.invert,
      enPreview.actions.fullscreen,
      enPreview.actions.readerView,
      enPreview.actions.rotate,
      enPreview.presentation.present,
      enPreview.zoom.in,
      enPreview.zoom.out,
      enPreview.toolbar.export,
      enPreview.actions.settings,
      enPreview.viewer.scrollArea,
    ]) {
      expect(screen.getByLabelText(label), label).toBeInTheDocument();
    }
    expect(screen.getByText(enPreview.pages.ofTotal.replace("{{total}}", "3"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: enPreview.pageLayout.single })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: enPreview.pageLayout.double })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: enPreview.toolbar.more })).toBeNull();

    const exported = openPreviewMenu(enPreview.toolbar.export);
    for (const label of [enPreview.actions.downloadPdf, enPreview.actions.savePdf]) {
      expect(within(exported).getByRole("menuitem", { name: label }), label).toBeInTheDocument();
    }
    closePreviewMenus();
  });

  it("zooms and rotates the document", async () => {
    writePreviewZoom(PROJECT, { scale: 1, fitMode: null });
    await host.mount();
    const user = userEvent.setup();
    await waitFor(() => expect(mocks.viewer?.scale).toBe(1));
    const initial = mocks.viewer?.scale as number;
    await user.click(screen.getByLabelText(enPreview.zoom.in));
    await waitFor(() => expect(mocks.viewer?.scale as number).toBeGreaterThan(initial));
    await user.click(screen.getByLabelText(enPreview.zoom.out));
    await waitFor(() => expect(mocks.viewer?.scale as number).toBe(initial));
    choosePreviewControl(enPreview.actions.rotate);
    await waitFor(() => expect(mocks.viewer?.rotation).toBe(90));
  });

  it("presses the invert and reader toggles", async () => {
    await host.mount();
    const invert = () => screen.getByRole("button", { name: enPreview.actions.invert });
    fireEvent.click(invert());
    await waitFor(() => expect(invert()).toHaveAttribute("aria-pressed", "true"));
    const reader = () => screen.getByRole("button", { name: enPreview.actions.readerView });
    expect(reader()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(reader());
    await waitFor(() => expect(reader()).toHaveAttribute("aria-pressed", "true"));
  });

  it("opens the outline panel and activates an entry", async () => {
    mocks.outlineItems = [
      { id: "top", title: "Results", external: false, children: [{ id: "child", title: "Ablation", external: true, children: [] }] },
    ];
    await host.mount();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.outline.open));
    expect(await screen.findByLabelText(enPreview.outline.panel, {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByLabelText(enPreview.outline.open)).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: /Ablation/ }));
    expect(mocks.activateOutlineItem).toHaveBeenCalledWith("child");
  });

  it("searches the document", async () => {
    await host.mount();
    const user = userEvent.setup();
    await user.click(screen.getByLabelText(enPreview.search.open));
    const input = await screen.findByLabelText(enPreview.search.input);
    await user.type(input, "theorem");
    expect(input).toHaveValue("theorem");
    await user.click(screen.getByLabelText(enPreview.search.close));
    await waitFor(() => expect(screen.queryByLabelText(enPreview.search.input)).not.toBeInTheDocument());
  });

  it("steps from the first page to the next spread in the two-page view", async () => {
    await host.mount();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: enPreview.pageLayout.double }));
    await waitFor(() => expect(screen.getByRole("button", { name: enPreview.pageLayout.double })).toHaveAttribute("aria-pressed", "true"));
    await user.click(screen.getByLabelText(enPreview.pages.next));
    expect(mocks.gotoPage).toHaveBeenLastCalledWith(2);
  });

  it("tells the main window which page is shown", async () => {
    const { usePdfViewStore } = await import("@/store/pdf-view");
    usePdfViewStore.getState().setPage(9);
    await host.mount();
    await waitFor(() => expect(usePdfViewStore.getState().page).toBe(1));
  });

  it("saves the PDF into the project, confirms it and refreshes the files", async () => {
    await host.mount();
    const user = userEvent.setup();
    choosePreviewControl(enPreview.actions.savePdf);
    expect(await screen.findByLabelText(enPreview.save.nameLabel)).toHaveValue("Actions_fixture.pdf");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.saveFileBase64).toHaveBeenCalledWith(PROJECT, "Actions_fixture.pdf", expect.any(String)));
    expect(mocks.toast.success).toHaveBeenCalledWith(enPreview.save.pdfSaved);
    await waitFor(() => expect(useFilesStore.getState().refreshTree).toHaveBeenCalled());
  });

  it("downloads the PDF where the user picks and shows it in its folder", async () => {
    mocks.pickSavePath.mockResolvedValue("/Users/me/Downloads/paper.pdf");
    await host.mount();
    choosePreviewControl(enPreview.actions.downloadPdf);
    await waitFor(() => expect(mocks.writeBytesFile).toHaveBeenCalledWith("/Users/me/Downloads/paper.pdf", expect.any(String)));
    const [, message, action] = mocks.toast.successUnique.mock.calls[0];
    expect(message).toBe(enPreview.download.pdfSaved.replace("{{name}}", "paper.pdf"));
    expect(action.label).toBe(enPreview.download.showInFolder);
    action.onClick();
    expect(mocks.revealInDir).toHaveBeenCalledWith("/Users/me/Downloads/paper.pdf");
  });

  it("names its window button for the window it is in", async () => {
    await host.mount();
    const label = host.window ? enAi.shell.dockBack : enPreview.actions.openWindow;
    const tools = document.querySelector<HTMLElement>('[data-tour="project-preview-zoom"]') as HTMLElement;
    expect(within(tools).getByRole("button", { name: label })).toBeInTheDocument();
  });
});

describe.each(HOSTS)("empty and failed states in the $name", (host) => {
  it("shows the staged startup progress while the first compile runs", async () => {
    await host.mount({}, { status: "compiling", pdfBytes: null, lastCompileCheckpoint: null });
    expect(await screen.findByRole("status", { name: /Document startup/ })).toBeInTheDocument();
    expect(screen.queryByTestId("mock-pdf-viewer")).toBeNull();
  });

  it("explains a failed compile, retries it and offers the engine the log found", async () => {
    await host.mount({}, {
      status: "error",
      failureReason: "The build stopped.",
      pdfBytes: null,
      lastCompileCheckpoint: null,
      offer: { kind: "engine-gap", projectId: PROJECT, findings: [] },
    });
    expect(await screen.findByTestId("mock-log-pane")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("preview-mode-pdf"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The build stopped.");
    fireEvent.click(screen.getByRole("button", { name: enPreview.actions.retryCompile }));
    await waitFor(() => expect(useCompileStore.getState().recompile).toHaveBeenCalled());
    fireEvent.click(await screen.findByTestId("preview-compile-offer"));
    await waitFor(() => expect(mocks.acceptCompileOffer).toHaveBeenCalled());
  });

  it("goes from the logs to a partial PDF, unless the reader opened the logs", async () => {
    const offer = { kind: "despite-errors", projectId: PROJECT } as const;
    await host.mount({}, { status: "error", pdfBytes: null, lastCompileCheckpoint: null, offer });
    const failWith = (partial: number | null) => {
      const made = partial === null ? null : { ...checkpoint(2, partial, new Uint8Array([7, partial])), outputKind: "partial" as const, outputRevision: 0 };
      act(() => useCompileStore.setState({ status: "compiling" }));
      act(() =>
        useCompileStore.setState({
          status: "error",
          lastAttemptIdentity: made,
          partialOutput: made && { bytes: new Uint8Array([7, partial ?? 0]), sources: null, checkpoint: made },
        } as never),
      );
    };
    expect(await screen.findByTestId("mock-log-pane")).toBeInTheDocument();
    failWith(2);
    expect(await screen.findByTestId("preview-partial-badge")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("mock-log-pane")).toBeNull());

    fireEvent.click(screen.getByTestId("preview-mode-logs"));
    failWith(3);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByTestId("mock-log-pane")).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId("log-compile-offer"));
    await waitFor(() => expect(mocks.acceptCompileOffer).toHaveBeenCalled());
    failWith(4);
    await waitFor(() => expect(screen.queryByTestId("mock-log-pane")).toBeNull());
  });

  it("offers to compile a file that became the target", async () => {
    await host.mount({}, {
      pdfBytes: null,
      lastCompileCheckpoint: null,
      lastAttemptIdentity: { projectId: PROJECT, mainDocument: "chapter.tex", projectRevision: 2, requestGeneration: 1 },
    });
    const unbuilt = await screen.findByTestId("preview-target-unbuilt");
    expect(unbuilt).toHaveTextContent("main.tex");
    fireEvent.click(within(unbuilt).getByRole("button", { name: enPreview.startup.compileNow }));
    await waitFor(() => expect(useCompileStore.getState().recompile).toHaveBeenCalled());
  });

  it("shows a document built as a web page", async () => {
    await host.mount(
      { mainDoc: "report.qmd", engine: { ...LATEX_ENGINE, id: "quarto", notebook_output: "html", allow_shell_escape: false } },
      {
        pdfBytes: null,
        lastCompileCheckpoint: null,
        htmlOutput: { projectId: PROJECT, mainDocument: "report.qmd", path: "report.html", builtAt: 5 },
      },
    );
    expect(await screen.findByTitle("report.html", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(mocks.compiledHtmlPreviewUrl).toHaveBeenCalledWith(PROJECT, "report.qmd");
    expect(findPreviewControl(enPreview.actions.saveHtml)).toBeInTheDocument();
    closePreviewMenus();
  });

  it("asks for a compile before a web page's first build and shows the build as it runs", async () => {
    await host.mount(
      { mainDoc: "report.qmd", engine: { ...LATEX_ENGINE, id: "quarto", notebook_output: "html", allow_shell_escape: false } },
      { status: "idle", pdfBytes: null, lastCompileCheckpoint: null, htmlOutput: null },
    );
    const panel = await screen.findByTestId("html-output-panel", {}, { timeout: 10_000 });
    expect(panel).toHaveTextContent(enPreview.html.pendingTitle);
    fireEvent.click(within(panel).getByRole("button", { name: enPreview.html.compile }));
    await waitFor(() => expect(useCompileStore.getState().recompile).toHaveBeenCalled());
    act(() => useCompileStore.setState({ status: "compiling" }));
    expect(await screen.findByText(enPreview.html.building)).toBeInTheDocument();
    expect(within(screen.getByTestId("html-output-panel")).queryByRole("button", { name: enPreview.html.compile })).not.toBeInTheDocument();
  });
});

describe("the same toolbar in both windows", () => {
  it("offers the main window's controls in the detached window, with Dock back for Open in new window", async () => {
    const labels = () =>
      [...document.querySelectorAll("button[aria-label], input[aria-label]")]
        .map((element) => (element.getAttribute("aria-label") ?? "").replace(/\d+/g, "#"))
        .filter((label) => label !== enPreview.actions.openWindow && label !== enAi.shell.dockBack)
        .filter((label) => label !== enPreview.actions.scrollSync);
    const pane = await HOSTS[0].mount();
    const paneLabels = labels();
    pane.unmount();
    await HOSTS[1].mount();
    const windowLabels = labels();
    for (const label of paneLabels) expect(windowLabels, label).toContain(label);
  });
});

describe.each(HOSTS)("save failures in the $name", (host) => {
  async function save() {
    const user = userEvent.setup();
    choosePreviewControl(enPreview.actions.savePdf);
    await screen.findByLabelText(enPreview.save.nameLabel);
    await user.click(screen.getByRole("button", { name: "Save" }));
  }

  it("lets a read-only folder refusal explain itself instead of the generic failure", async () => {
    const refused = `@oleafly/error:${JSON.stringify({ code: "project.folder_read_only", params: { name: "document.pdf" }, detail: null })}`;
    mocks.saveFileBase64.mockRejectedValue(refused);
    await host.mount();
    await save();
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce());
    expect(mocks.notifyError).toHaveBeenCalledWith("save to project", refused, undefined);
    expect(screen.getByLabelText(enPreview.save.nameLabel)).toBeInTheDocument();
  });

  it("keeps the generic failure for other save errors", async () => {
    const failure = new Error("disk full");
    mocks.saveFileBase64.mockRejectedValue(failure);
    await host.mount();
    await save();
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce());
    expect(mocks.notifyError).toHaveBeenCalledWith("save to project", failure, enPreview.save.failed);
  });
});

describe.each(HOSTS)("an opened folder without a main document in the $name", (host) => {
  async function show(tree: { path: string; is_dir: boolean }[], status = "unavailable", failureReason: string | null = status === "unavailable" ? enShell.openedFolder.noMain : null) {
    await host.mount(
      { projectId: PROJECT, manifestHome: "device", tree },
      { status, failureReason, pdfBytes: null, lastCompileCheckpoint: null, lastAttemptIdentity: null },
    );
    if (status === "error") fireEvent.click(await screen.findByTestId("preview-mode-pdf"));
  }
  const noMainText = () => enShell.openedFolder.noMain;

  it("says how to pick a main document and offers no retry", async () => {
    await show([{ path: "notes/draft.md", is_dir: false }]);
    expect(await screen.findByText(noMainText())).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enPreview.actions.retryCompile })).not.toBeInTheDocument();
  });

  it("says the same before any compile was attempted, such as for an empty folder", async () => {
    await show([], "idle");
    expect(await screen.findByText(noMainText())).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enPreview.actions.retryCompile })).not.toBeInTheDocument();
  });

  it("keeps the retry for other reasons compiling is unavailable", async () => {
    await show([{ path: "main.tex", is_dir: false }]);
    expect(await screen.findByRole("button", { name: enPreview.actions.retryCompile })).toBeInTheDocument();
  });

  it("gives the reason compiling failed when it has one", async () => {
    await show([{ path: "main.tex", is_dir: false }], "error", "The file main.tex is empty.");
    expect(await screen.findByRole("alert")).toHaveTextContent("The file main.tex is empty.");
    expect(screen.getByRole("button", { name: enPreview.actions.retryCompile })).toBeInTheDocument();
  });

  it("says compiling failed when no reason came back", async () => {
    await show([{ path: "main.tex", is_dir: false }], "error", null);
    expect(await screen.findByRole("alert")).toHaveTextContent(enPreview.empty.compileFailed);
  });

  it("says compiling is unavailable when no reason came back", async () => {
    await show([{ path: "main.tex", is_dir: false }], "unavailable", null);
    expect(await screen.findByRole("alert")).toHaveTextContent(enPreview.empty.compileUnavailable);
  });

  it("shows no alert while the first compile is still to come", async () => {
    await show([{ path: "main.tex", is_dir: false }], "idle", null);
    expect(await screen.findByRole("status", { name: /Document startup/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: enPreview.actions.retryCompile })).not.toBeInTheDocument();
  });
});

describe("live pages beside the PDF", () => {
  const live = (opensOn: "pdf" | "live") => {
    useSettingsStore.setState({ livePages: true, previewOpensOn: opensOn });
    useCompileStore.setState({ live: true, autoCompile: true, liveTabRequested: false });
  };
  afterEach(() => {
    useSettingsStore.setState({ livePages: false, previewOpensOn: "pdf" });
    useCompileStore.setState({ live: false, autoCompile: false, liveTabRequested: false });
  });

  it("keep their page count when a PDF finishes behind them", async () => {
    live("live");
    openProject({}, { pdfBytes: null, lastCompileCheckpoint: null, status: "idle" });
    render(<PreviewPane />);
    await screen.findByTestId("mock-live-pages");
    expect(screen.getByText("of 20")).toBeInTheDocument();
    act(() => compiled(new Uint8Array([4, 5, 6]), 2, 2));
    await act(async () => {});
    expect(screen.getByText("of 20")).toBeInTheDocument();
    expect(screen.getByLabelText(enPreview.pages.number)).toHaveValue("7");
  });

  it("step one page at a time after the PDF was read two pages side by side", async () => {
    live("pdf");
    openProject({}, { status: "idle" });
    render(<PreviewPane />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: enPreview.pageLayout.double }));
    await user.click(screen.getByTestId("preview-mode-live"));
    await screen.findByTestId("mock-live-pages");
    await user.click(screen.getByLabelText(enPreview.pages.previous));
    expect(mocks.gotoPage).toHaveBeenLastCalledWith(6);
    await user.click(screen.getByLabelText(enPreview.pages.next));
    expect(mocks.gotoPage).toHaveBeenLastCalledWith(8);
  });

  it("have a tab only while Live is chosen, and a project opens on the PDF unless told otherwise", async () => {
    live("pdf");
    openProject({}, { status: "idle" });
    render(<PreviewPane />);
    expect(screen.getByTestId("preview-mode-pdf")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("preview-mode-live")).toBeInTheDocument();
    act(() => useCompileStore.getState().setCompileTiming("auto"));
    expect(screen.queryByTestId("preview-mode-live")).toBeNull();
  });

  it("come up when Live is chosen, and give way to the PDF when it no longer is", async () => {
    live("pdf");
    useCompileStore.setState({ live: false });
    openProject({}, { status: "idle" });
    render(<PreviewPane />);
    act(() => useCompileStore.getState().setCompileTiming("live"));
    expect(screen.getByTestId("preview-mode-live")).toHaveAttribute("aria-checked", "true");
    act(() => useCompileStore.getState().setCompileTiming("manual"));
    expect(screen.getByTestId("preview-mode-pdf")).toHaveAttribute("aria-checked", "true");
    expect(useCompileStore.getState()).toMatchObject({ live: false, autoCompile: false });
  });
});
