vi.mock("@/lib/preview-workspace", () => ({ startPreviewWorkspaceBridge: vi.fn(async () => () => {}) }));
vi.mock("@/lib/preview-window", () => ({ restorePreviewWindow: vi.fn(async () => {}) }));
import { JSDOM } from "jsdom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const appState = vi.hoisted(() => {
  const files = {
    projectId: "project-1" as string | null,
    projectName: "Paper",
    engine: { label: "Tectonic" },
    engineLoaded: false,
    loading: false,
    mainDoc: "main.tex",
    mainDecision: "auto" as "auto" | "ask" | "no_main",
    activePath: "main.tex" as string | null,
    files: { "main.tex": { content: "", dirty: false } } as Record<
      string,
      { content: string; dirty: boolean }
    >,
    tree: [] as unknown[],
    refreshProjects: vi.fn(async () => {}),
    refreshTree: vi.fn(async () => {}),
    applyExternalWrite: vi.fn(() => true),
    applyExternalDelete: vi.fn(() => true),
    applyExternalRename: vi.fn(() => true),
    applyProjectStateChanged: vi.fn(async () => true),
  };
  const compile = {
    errors: [],
    recompile: vi.fn(async () => {}),
    status: "idle",
    autoCompile: false,
    lastCompileCheckpoint: null,
    lastAttemptIdentity: null,
    reset: vi.fn(),
    restoreFromDisk: vi.fn(async () => false),
  };
  const analysis = {
    snapshot: {
      identity: {
        projectId: null,
        projectRevision: 0,
        filesystemEpoch: 0,
      },
    },
  };
  const home = { page: "library" };
  const menuListeners = new Map<string, () => void>();
  return { analysis, compile, files, home, menuListeners, tauri: false };
});

const editorControllerMocks = vi.hoisted(() => ({
  editorRedo: vi.fn(),
  editorUndo: vi.fn(),
  editorVimRedo: vi.fn(() => true),
  editorVimUndo: vi.fn(() => true),
  getEditorView: vi.fn<() => { contentDOM: HTMLElement } | null>(() => null),
}));

const codeMirrorMocks = vi.hoisted(() => ({
  findFromDOM: vi.fn<(dom: HTMLElement) => unknown>(() => null),
  redo: vi.fn(() => true),
  undo: vi.fn(() => true),
}));

const openCompileMocks = vi.hoisted(() => ({
  automaticCompileAllowed: vi.fn((decision: string) => decision === "auto"),
  opensWithoutRunningCode: vi.fn(() => false),
  openCompileHydrated: vi.fn(() => false),
  resetOpenCompileMarker: vi.fn<(projectId: string | null, marker: unknown) => unknown>(
    () => null,
  ),
  settleOpenCompile: vi.fn<
    (
      request: unknown,
      observed: unknown,
      retries: unknown,
    ) => { compiled: boolean; retries: { projectId: string; used: number } | null }
  >(() => ({ compiled: true, retries: null })),
  shouldCompileOnOpen: vi.fn(() => false),
}));
vi.mock("@codemirror/view", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codemirror/view")>();
  class PatchedEditorView extends actual.EditorView {}
  Object.defineProperty(PatchedEditorView, "findFromDOM", {
    value: codeMirrorMocks.findFromDOM,
  });
  return { ...actual, EditorView: PatchedEditorView };
});
vi.mock("@codemirror/commands", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@codemirror/commands")>()),
  redo: codeMirrorMocks.redo,
  undo: codeMirrorMocks.undo,
}));

vi.mock("@/lib/ai-tools", () => ({
  initAiPdfCaptureFlag: vi.fn(),
}));
vi.mock("@/lib/mcp-bridge", () => ({
  startMcpBridge: vi.fn(async () => () => {}),
}));

const assistantLayoutMocks = vi.hoisted(() => ({
  fileSidebarWidth: vi.fn(() => 266),
  sidebarMinimumPercent: vi.fn(() => 48),
  sidebarPanelGroupWidth: vi.fn(() => 825),
  assistantMinimumWidth: vi.fn(() => 480),
  editorMinimumWidth: vi.fn(() => 336),
  previewMinimumWidth: vi.fn(() => 256),
  panelAreaWidth: vi.fn((width: number) => width),
}));

const panelHandleMocks = vi.hoisted(() => ({
  resize: vi.fn(),
  callbacks: new Map<string, { collapse?: () => void; expand?: () => void }>(),
}));

function selectorStore<T extends object>(state: T) {
  const store = (selector: (value: T) => unknown) => selector(state);
  store.getState = () => state;
  return store;
}

vi.mock("react-resizable-panels", async () => {
  const React = await import("react");
  type Layout = Record<string, number>;
  type GroupState = { initialized: boolean; layout: Layout; emit: () => void };
  const GroupContext = React.createContext<GroupState | null>(null);
  const toPercent = (size: number | string | undefined) =>
    typeof size === "string" ? Number.parseFloat(size) : (size ?? 30);
  function Group({
    children,
    defaultLayout,
    onLayoutChange,
  }: {
    children?: React.ReactNode;
    defaultLayout?: Layout;
    onLayoutChange?: (layout: Layout) => void;
  }) {
    const state = React.useRef<GroupState>({
      initialized: false,
      layout: {},
      emit: () => {},
    }).current;
    if (!state.initialized) {
      state.initialized = true;
      Object.assign(state.layout, defaultLayout);
    }
    state.emit = () => onLayoutChange?.({ ...state.layout });
    React.useEffect(() => {
      const timer = setTimeout(() => state.emit(), 0);
      return () => clearTimeout(timer);
    }, [state]);
    return <GroupContext.Provider value={state}>{children}</GroupContext.Provider>;
  }
  function Panel({
    children,
    defaultSize,
    id,
    panelRef,
  }: {
    children?: React.ReactNode;
    defaultSize?: number | string;
    id: string;
    panelRef?: React.Ref<{
      collapse: () => void;
      expand: () => void;
      getSize: () => { asPercentage: number; inPixels: number };
      isCollapsed: () => boolean;
      resize: (size: number | string) => void;
    }>;
  }) {
    const group = React.useContext(GroupContext);
    if (!group) throw new Error("Panel rendered outside a Group");
    if (group.layout[id] === undefined) group.layout[id] = toPercent(defaultSize);
    const lastExpanded = React.useRef(group.layout[id] || 30);
    const setSize = (size: number) => {
      if (size > 0) lastExpanded.current = size;
      group.layout[id] = size;
      group.emit();
    };
    React.useImperativeHandle(panelRef, () => ({
      collapse: () => setSize(0),
      expand: () => setSize(lastExpanded.current),
      getSize: () => ({ asPercentage: group.layout[id] ?? 0, inPixels: 0 }),
      isCollapsed: () => (group.layout[id] ?? 0) === 0,
      resize: (size) => {
        panelHandleMocks.resize(id, size);
        setSize(toPercent(size));
      },
    }));
    panelHandleMocks.callbacks.set(id, {
      collapse: () => setSize(0),
      expand: () => setSize(lastExpanded.current),
    });
    React.useEffect(
      () => () => {
        delete group.layout[id];
      },
      [group, id],
    );
    return children;
  }
  return {
    Group,
    Panel,
    Separator: ({
      children,
      className,
      id,
    }: {
      children?: React.ReactNode;
      className?: string;
      id?: string;
    }) => (
      <div id={id} className={className}>
        {children}
      </div>
    ),
    useDefaultLayout: () => ({ defaultLayout: undefined, onLayoutChanged: () => {} }),
  };
});

vi.mock("@/lib/theme", () => ({
  ThemeProvider: ({ children }: { children?: unknown }) => children,
  useAppTheme: () => "dark",
  currentTheme: () => "dark",
  applyAccentColor: vi.fn(),
  subscribeTheme: () => () => {},
}));
vi.mock("@/components/ErrorBoundary", () => ({
  ErrorBoundary: ({ children }: { children?: unknown }) => children,
}));
vi.mock("@/components/layout/TopToolbar", () => ({ TopToolbar: () => null }));
vi.mock("@/components/layout/BackendProtocolBanner", () => ({
  BackendProtocolBanner: () => null,
}));
vi.mock("@/components/dock/TerminalPane", () => ({ TerminalPane: () => null }));
vi.mock("@/components/editor/Editor", () => ({ Editor: () => null }));
vi.mock("@/components/editor/cm/controller", () => editorControllerMocks);
vi.mock("@/components/preview/PreviewPane", () => ({ PreviewPane: () => null }));
vi.mock("@/components/import/PdfImportView", () => ({ PdfImportView: () => null }));
vi.mock("@/components/layout/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/layout/CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("@/components/layout/SearchOmnibar", () => ({ SearchOmnibar: () => null }));
vi.mock("@/components/library/GlobalNewProject", () => ({ GlobalNewProject: () => null }));
vi.mock("@/components/tools/BibtexToolView", () => ({ BibtexToolView: () => null }));
vi.mock("@/components/tools/TableToolView", () => ({ TableToolView: () => null }));
vi.mock("@/components/deadlines/DeadlinesView", () => ({ DeadlinesView: () => null }));
vi.mock("@/components/tools/LatexToolsView", () => ({ LatexToolsView: () => null }));
vi.mock("@/components/tools/LabSearchToolView", () => ({ LabSearchToolView: () => null }));
vi.mock("@/components/editor/LanguageServiceRuntimeBoundary", () => ({
  LanguageServiceRuntimeBoundary: () => null,
  LanguageServiceRuntimeUnavailable: () => null,
}));
vi.mock("@/components/library/Library", () => ({ Library: () => null }));
vi.mock("@/components/ai/ExternalToolApprovals", () => ({
  ExternalToolApprovals: () => null,
}));
vi.mock("@/components/layout/AboutModal", () => ({ AboutModal: () => null }));
vi.mock("@/components/layout/EnginePickerModal", () => ({ EnginePickerModal: () => null }));
vi.mock("@/components/open-folder/MainDocumentPicker", () => ({ MainDocumentPicker: () => null }));
vi.mock("@/components/open-folder/OpenedFolderBanners", () => ({ OpenedFolderBanners: () => null }));
vi.mock("@/components/layout/ShellCommandsBanner", () => ({ ShellCommandsBanner: () => null }));
vi.mock("@/components/layout/CodeExecutionBanner", () => ({ CodeExecutionBanner: () => null }));
vi.mock("@/components/layout/TypstCjkFontBanner", () => ({ TypstCjkFontBanner: () => null }));
vi.mock("@/components/open-folder/OpenFolderKeeper", () => ({ OpenFolderKeeper: () => null }));
vi.mock("@/components/layout/TinytexGuards", () => ({ TinytexGuards: () => null }));
vi.mock("@/components/layout/QuitGuard", () => ({ QuitGuard: () => null }));
vi.mock("@/components/layout/OpenFolderGuards", () => ({
  OpenFolderStopDialog: () => null,
  useOpenFolderIntake: () => {},
}));
vi.mock("@/components/layout/SettingsModal", () => ({ SettingsModal: () => null }));
vi.mock("@/components/diagram/DiagramComposer", () => ({ DiagramComposer: () => null }));
vi.mock("@/components/notes/NotesHost", () => ({ NotesHost: () => null }));
vi.mock("@/components/ai/CopilotOverlay", () => ({ CopilotOverlay: () => null }));
vi.mock("@/components/editor/WordCountModal", () => ({ WordCountModal: () => null }));
vi.mock("@/components/editor/VersioningModal", () => ({
  VersioningModal: () => <div data-testid="versioning-modal" />,
}));
vi.mock("@/components/editor/HotkeysModal", () => ({ HotkeysModal: () => null }));
vi.mock("@/components/tour/TourGuide", () => ({ TourGuide: () => null }));
vi.mock("@/components/tools/EquationToolView", () => ({ EquationToolView: () => null }));
vi.mock("@/components/tools/GeneratorsToolView", () => ({
  GeneratorsToolView: () => <div data-testid="generators-tool-view" />,
}));
vi.mock("@/components/tools/SymbolsToolView", () => ({
  SymbolsToolView: () => <div data-testid="symbols-tool-view" />,
}));
vi.mock("@/components/tools/LiteratureSearchToolView", () => ({
  LiteratureSearchToolView: () => null,
}));
vi.mock("@/lib/boot-telemetry", () => ({
  bootSplashHeld: () => false,
  dismissBootSplash: vi.fn(),
  markBootStage: vi.fn(),
}));
vi.mock("@/store/files", () => ({
  useFilesStore: selectorStore(appState.files),
  useActiveContent: () => "",
}));
vi.mock("@/store/compile", () => ({
  isCompileCheckpointCurrent: () => false,
  showHeldPdfOf: vi.fn(),
  useCompileStore: selectorStore(appState.compile),
}));
vi.mock("@/store/project-analysis", () => ({
  useProjectAnalysisStore: selectorStore(appState.analysis),
}));
vi.mock("@/store/preflight", () => ({
  usePreflightStore: { getState: () => ({ reset: vi.fn() }) },
}));
vi.mock("@/store/home-view", () => {
  return { useHomeViewStore: selectorStore(appState.home) };
});
vi.mock("@/store/tours", () => ({
  useTourStore: selectorStore({ activeTourId: null, enabled: false }),
}));
vi.mock("@/store/git-status", () => ({
  useGitStatusStore: selectorStore({ refresh: vi.fn() }),
}));
vi.mock("@/lib/open-compile", () => openCompileMocks);
vi.mock("@/lib/opened-text", () => ({ startOpenedTexts: () => () => {} }));
vi.mock("@/features/synctex", () => ({ forwardFromCursor: vi.fn() }));
vi.mock("@/lib/updater", () => ({
  checkForUpdatesOnStartup: vi.fn(async () => {}),
  openUpdateWindow: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => appState.tauri,
  invoke: vi.fn(async (command: string) => (command === "term_list" ? [] : {})),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async (event: string, handler: (message: { payload: unknown }) => void) => {
    appState.menuListeners.set(event, () => handler({ payload: null }));
    return () => appState.menuListeners.delete(event);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: "main" }),
}));
vi.mock("@/lib/compile-checkpoint", () => ({ COMPILE_SUCCEEDED_EVENT: "compile" }));
vi.mock("@/lib/compile-sync", () => ({ applyRemoteCompileSuccess: vi.fn() }));
vi.mock("@/lib/assistant-layout", () => assistantLayoutMocks);

describe("project dock layout", { timeout: 60_000 }, () => {
  let dom: JSDOM;
  let root: import("react-dom/client").Root | null = null;

  beforeAll(async () => {
    dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
      url: "https://oleafly.test",
    });
    vi.stubGlobal("window", dom.window);
    vi.stubGlobal("document", dom.window.document);
    vi.stubGlobal("navigator", dom.window.navigator);
    vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
    vi.stubGlobal("Element", dom.window.Element);
    vi.stubGlobal("Node", dom.window.Node);
    vi.stubGlobal("CustomEvent", dom.window.CustomEvent);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    window.requestAnimationFrame = (callback) => {
      callback(0);
      return 1;
    };
    window.cancelAnimationFrame = vi.fn();
    await import("./App");
  }, 60_000);

  beforeEach(async () => {
    document.body.innerHTML = "<div id='root'></div>";
    appState.menuListeners.clear();
    appState.tauri = false;
    appState.files.mainDecision = "auto";
    appState.compile.recompile.mockClear();
    openCompileMocks.shouldCompileOnOpen.mockReset().mockReturnValue(false);
    openCompileMocks.resetOpenCompileMarker.mockReset().mockReturnValue(null);
    openCompileMocks.settleOpenCompile
      .mockReset()
      .mockReturnValue({ compiled: true, retries: null });
    editorControllerMocks.editorRedo.mockClear();
    editorControllerMocks.editorUndo.mockClear();
    editorControllerMocks.editorVimRedo.mockClear();
    editorControllerMocks.editorVimUndo.mockClear();
    editorControllerMocks.getEditorView.mockReset().mockReturnValue(null);
    codeMirrorMocks.findFromDOM.mockReset().mockReturnValue(null);
    codeMirrorMocks.redo.mockClear();
    codeMirrorMocks.undo.mockClear();
    assistantLayoutMocks.sidebarMinimumPercent.mockClear();
    assistantLayoutMocks.sidebarPanelGroupWidth.mockClear();
    panelHandleMocks.resize.mockClear();
    panelHandleMocks.callbacks.clear();
    localStorage.clear();
    appState.home.page = "library";
    const { useSettingsStore } = await import("@/store/settings");
    useSettingsStore.setState({
      terminalOpen: false,
      showTree: false,
      chatFloating: false,
      railTab: "files",
      appFontSize: 16,
      viewMode: "split",
      defaultView: "editor-preview",
      openInTree: false,
      vim: false,
      versioningOpen: false,
    });
  });

  afterAll(() => {
    dom.window.close();
    vi.unstubAllGlobals();
  });

  afterEach(async () => {
    const { act } = await import("react");
    await act(async () => root?.unmount());
    root = null;
  });

  it("keeps the terminal dock closed when expanded panels autofire on project mount", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    await act(async () => {
      await vi.dynamicImportSettled();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(useSettingsStore.getState()).toMatchObject({
      terminalOpen: false,
    });
  });

  it("mounts the versioning window as one modal surface", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    useSettingsStore.setState({ versioningOpen: true });
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(document.querySelector('[data-testid="versioning-modal"]')).not.toBeNull();
  });

  it.each(["generators", "symbols"])("keeps the project open under the %s tool", async (page) => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    appState.home.page = page;
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });

    expect(document.querySelector(`[data-testid="${page}-tool-view"]`)).not.toBeNull();
    expect(document.querySelector('[data-sidebar-open] > .contents')?.hasAttribute("inert")).toBe(true);
  });

  it("passes the app font size into the sidebar width floor", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    useSettingsStore.setState({ appFontSize: 20, showTree: true, openInTree: true });
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });

    expect(assistantLayoutMocks.sidebarPanelGroupWidth).toHaveBeenCalledWith(0);
    expect(assistantLayoutMocks.sidebarMinimumPercent).toHaveBeenCalledWith(825, false, 20);
  });

  it("leaves a sidebar shown again at the width the user gave it", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    useSettingsStore.setState({
      showTree: true,
      viewMode: "pdf",
      openInTree: true,
    });
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    expect(useSettingsStore.getState()).toMatchObject({ showTree: true });
    panelHandleMocks.resize.mockClear();

    await act(async () => {
      useSettingsStore.getState().toggleTree();
    });
    expect(useSettingsStore.getState()).toMatchObject({ showTree: false });
    await act(async () => {
      useSettingsStore.getState().toggleTree();
    });

    expect(useSettingsStore.getState()).toMatchObject({ showTree: true });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(panelHandleMocks.resize).not.toHaveBeenCalledWith("sidebar", `${(266 / 825) * 100}%`);
  });

  it("closes the terminal and removes its panel when the panel is dragged shut", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    useSettingsStore.setState({ terminalOpen: true });
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const terminal = panelHandleMocks.callbacks.get("terminal");
    expect(terminal?.collapse).toBeTypeOf("function");

    await act(async () => {
      terminal?.collapse?.();
    });
    expect(useSettingsStore.getState().terminalOpen).toBe(false);
    expect(document.getElementById("v-terminal")).toBeNull();
  });

  it("draws the terminal divider as a 1px rule that only tints with opaque colour", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    await act(async () => {
      useSettingsStore.setState({ terminalOpen: true });
    });

    const handle = document.getElementById("v-terminal");
    if (!handle) throw new Error("terminal divider is missing");
    const classes = Array.from(handle.classList);
    expect(classes).toEqual(expect.arrayContaining(["h-[calc(0.625rem+1px)]", "resize-reach-row", "bg-background"]));
    expect(classes.filter((name) => /(^|:)bg-[^[]*\/\d+$/.test(name))).toEqual([]);
    expect(classes.filter((name) => /(^|:)(outline|ring)(-|$)/.test(name))).toEqual([]);

    const tint = handle.querySelector("span");
    expect(Array.from(tint?.classList ?? [])).toEqual(
      expect.arrayContaining([
        "opacity-0",
        "bg-primary",
        "group-hover:opacity-100",
        "group-data-[separator=active]:opacity-100",
      ]),
    );

    await act(async () => {
      useSettingsStore.setState({ terminalOpen: false });
    });
    expect(document.getElementById("v-terminal")).toBeNull();
  });

  it("toggles the terminal dock from its registered keyboard shortcut", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });

    await act(async () => {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "`",
          ctrlKey: true,
          bubbles: true,
        }),
      );
    });
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
  });

  it("lets Ctrl+B, Ctrl+Z and Ctrl+Alt+P through to a focused terminal", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
    });

    const xterm = document.createElement("div");
    xterm.className = "xterm";
    const textarea = document.createElement("textarea");
    xterm.append(textarea);
    document.body.append(xterm);
    textarea.focus();
    const before = useSettingsStore.getState();
    const events = [
      { key: "b", ctrlKey: true },
      { key: "z", ctrlKey: true },
      { key: "p", ctrlKey: true, altKey: true },
    ].map((init) => new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    await act(async () => {
      for (const event of events) textarea.dispatchEvent(event);
    });

    expect(useSettingsStore.getState().showTree).toBe(before.showTree);
    expect(useSettingsStore.getState().viewMode).toBe(before.viewMode);
    expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorVimUndo).not.toHaveBeenCalled();
    expect(events.map((event) => event.defaultPrevented)).toEqual([false, false, false]);
    xterm.remove();
  });

  it.each(["notes", "diagram-composer"])(
    "leaves the hidden project alone while %s covers it",
    async (page) => {
      const { act } = await import("react");
      const { createRoot } = await import("react-dom/client");
      const { default: App } = await import("./App");
      const { useSettingsStore } = await import("@/store/settings");
      const { forwardFromCursor } = await import("@/features/synctex");
      const host = document.getElementById("root");
      if (!host) throw new Error("test root is unavailable");
      appState.tauri = true;
      appState.home.page = page;
      root = createRoot(host);
      await act(async () => {
        root?.render(<App />);
      });
      await act(async () => {
        await Promise.resolve();
      });
      const card = document.createElement("button");
      const title = document.createElement("input");
      document.body.append(card, title);
      card.focus();
      const before = useSettingsStore.getState();
      const keys = [
        { key: "z", ctrlKey: true },
        { key: "y", ctrlKey: true },
        { key: "Enter", ctrlKey: true },
        { key: "J", ctrlKey: true, shiftKey: true },
        { key: "b", ctrlKey: true },
        { key: "p", ctrlKey: true, altKey: true },
        { key: "`", ctrlKey: true },
        { key: "~", ctrlKey: true, shiftKey: true },
      ].map((init) => new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      await act(async () => {
        for (const event of keys) card.dispatchEvent(event);
        appState.menuListeners.get("menu://undo")?.();
        appState.menuListeners.get("menu://redo")?.();
      });

      expect(keys.map((event) => event.defaultPrevented)).toEqual(keys.map(() => false));
      expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();
      expect(editorControllerMocks.editorRedo).not.toHaveBeenCalled();
      expect(editorControllerMocks.editorVimUndo).not.toHaveBeenCalled();
      expect(appState.compile.recompile).not.toHaveBeenCalled();
      expect(forwardFromCursor).not.toHaveBeenCalled();
      expect(useSettingsStore.getState().showTree).toBe(before.showTree);
      expect(useSettingsStore.getState().viewMode).toBe(before.viewMode);
      expect(useSettingsStore.getState().terminalOpen).toBe(false);

      const execCommand = vi.fn(() => true);
      Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
      title.focus();
      await act(async () => {
        appState.menuListeners.get("menu://undo")?.();
        appState.menuListeners.get("menu://redo")?.();
      });
      expect(execCommand.mock.calls).toEqual([["undo"], ["redo"]]);
      expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();

      appState.home.page = "library";
      card.focus();
      await act(async () => {
        card.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "z", ctrlKey: true }));
      });
      expect(editorControllerMocks.editorUndo).toHaveBeenCalledOnce();
      card.remove();
      title.remove();
      delete (document as unknown as Record<string, unknown>).execCommand;
    },
  );

  it("still opens the terminal tab shortcuts on macOS", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const { useTerminalsStore } = await import("@/store/terminals");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    appState.tauri = true;
    Object.defineProperty(window.navigator, "platform", { configurable: true, value: "MacIntel" });
    try {
      root = createRoot(host);
      await act(async () => {
        root?.render(<App />);
      });
      expect(useTerminalsStore.getState()).toMatchObject({ projectId: "project-1", adopting: true, tabs: [] });

      await act(async () => {
        window.dispatchEvent(
          new window.KeyboardEvent("keydown", {
            key: "~",
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });

      expect(useSettingsStore.getState().terminalOpen).toBe(true);
      await vi.waitFor(
        () => expect(useTerminalsStore.getState().tabs.map((tab) => tab.title)).toEqual(["Terminal 1", "Terminal 2"]),
        { timeout: 5000 },
      );
      expect(useTerminalsStore.getState().activeId).toBe(useTerminalsStore.getState().tabs[1].id);
    } finally {
      delete (window.navigator as unknown as Record<string, unknown>).platform;
    }
  });

  it("opens the shortcut reference unless the editor consumed the chord", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });

    const editor = document.createElement("div");
    editor.className = "cm-editor";
    const content = document.createElement("div");
    content.className = "cm-content";
    content.tabIndex = 0;
    editor.append(content);
    document.body.append(editor);
    const consume = (event: KeyboardEvent) => event.preventDefault();
    content.addEventListener("keydown", consume);

    await act(async () => {
      content.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "/", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(useSettingsStore.getState().hotkeysOpen).toBe(false);

    content.removeEventListener("keydown", consume);
    await act(async () => {
      content.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "/", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(useSettingsStore.getState().hotkeysOpen).toBe(true);
    await act(async () => {
      useSettingsStore.setState({ hotkeysOpen: false });
    });

    await act(async () => {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "/", ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(useSettingsStore.getState().hotkeysOpen).toBe(true);
    await act(async () => {
      useSettingsStore.setState({ hotkeysOpen: false });
    });

    await act(async () => {
      const handled = new window.KeyboardEvent("keydown", {
        key: "/",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      handled.preventDefault();
      window.dispatchEvent(handled);
    });
    expect(useSettingsStore.getState().hotkeysOpen).toBe(false);

    editor.remove();
  });

  it("routes native menu history through Vim when the source editor is focused", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    appState.tauri = true;
    useSettingsStore.setState({ vim: true });
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    const editor = document.createElement("div");
    editor.className = "cm-content";
    editor.tabIndex = 0;
    document.body.append(editor);
    editorControllerMocks.getEditorView.mockReturnValue({ contentDOM: editor });
    editor.focus();

    await act(async () => {
      await Promise.resolve();
    });
    const undo = appState.menuListeners.get("menu://undo");
    const redo = appState.menuListeners.get("menu://redo");
    expect(undo).toBeDefined();
    expect(redo).toBeDefined();

    await act(async () => {
      undo?.();
      redo?.();
    });

    expect(editorControllerMocks.editorVimUndo).toHaveBeenCalledOnce();
    expect(editorControllerMocks.editorVimRedo).toHaveBeenCalledOnce();
    expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorRedo).not.toHaveBeenCalled();
  });

  it("routes toolbar history shortcuts through Vim", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    useSettingsStore.setState({ vim: true });
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    const source = document.createElement("div");
    source.className = "cm-content";
    const toolbarButton = document.createElement("button");
    document.body.append(source, toolbarButton);
    editorControllerMocks.getEditorView.mockReturnValue({ contentDOM: source });
    toolbarButton.focus();

    await act(async () => {
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          key: "z",
        }),
      );
      window.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          key: "y",
        }),
      );
    });

    expect(editorControllerMocks.editorVimUndo).toHaveBeenCalledOnce();
    expect(editorControllerMocks.editorVimRedo).toHaveBeenCalledOnce();
    expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorRedo).not.toHaveBeenCalled();
  });

  it("runs native menu history on the focused CodeMirror surface's own view", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    appState.tauri = true;
    useSettingsStore.setState({ vim: true });
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    const source = document.createElement("div");
    source.className = "cm-content";
    const secondaryWrapper = document.createElement("div");
    secondaryWrapper.className = "cm-editor";
    const secondary = document.createElement("div");
    secondary.className = "cm-content";
    secondary.contentEditable = "true";
    secondary.tabIndex = 0;
    secondaryWrapper.append(secondary);
    document.body.append(source, secondaryWrapper);
    editorControllerMocks.getEditorView.mockReturnValue({ contentDOM: source });
    const secondaryView = { id: "secondary-view" };
    codeMirrorMocks.findFromDOM.mockReturnValue(secondaryView);
    secondary.focus();

    const undo = appState.menuListeners.get("menu://undo");
    const redo = appState.menuListeners.get("menu://redo");
    expect(undo).toBeDefined();
    expect(redo).toBeDefined();
    await act(async () => {
      undo?.();
      redo?.();
    });

    expect(codeMirrorMocks.findFromDOM).toHaveBeenCalledWith(secondaryWrapper);
    expect(codeMirrorMocks.undo).toHaveBeenCalledWith(secondaryView);
    expect(codeMirrorMocks.redo).toHaveBeenCalledWith(secondaryView);
    expect(editorControllerMocks.editorVimUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorVimRedo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorRedo).not.toHaveBeenCalled();
  });

  it("leaves the source buffer alone when a secondary CodeMirror view cannot be resolved", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    appState.tauri = true;
    useSettingsStore.setState({ vim: true });
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    const source = document.createElement("div");
    source.className = "cm-content";
    const secondary = document.createElement("div");
    secondary.className = "cm-content";
    secondary.contentEditable = "true";
    secondary.tabIndex = 0;
    document.body.append(source, secondary);
    editorControllerMocks.getEditorView.mockReturnValue({ contentDOM: source });
    codeMirrorMocks.findFromDOM.mockReturnValue(null);
    secondary.focus();

    const undo = appState.menuListeners.get("menu://undo");
    const redo = appState.menuListeners.get("menu://redo");
    await act(async () => {
      undo?.();
      redo?.();
    });

    expect(codeMirrorMocks.findFromDOM).toHaveBeenCalledWith(secondary);
    expect(codeMirrorMocks.undo).not.toHaveBeenCalled();
    expect(codeMirrorMocks.redo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorVimUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorVimRedo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorRedo).not.toHaveBeenCalled();
  });

  it("routes native menu history from the visual editor through the app controller", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const { useSettingsStore } = await import("@/store/settings");
    const { setWysiwygEditor } = await import("@/components/editor/wysiwyg/controller");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");
    appState.tauri = true;
    useSettingsStore.setState({ vim: true });
    root = createRoot(host);

    await act(async () => {
      root?.render(<App />);
    });
    const source = document.createElement("div");
    source.className = "cm-content";
    const visual = document.createElement("div");
    visual.className = "ProseMirror";
    visual.contentEditable = "true";
    visual.tabIndex = 0;
    document.body.append(source, visual);
    editorControllerMocks.getEditorView.mockReturnValue({ contentDOM: source });
    setWysiwygEditor({ isDestroyed: false, view: { dom: visual } } as unknown as Parameters<typeof setWysiwygEditor>[0]);
    visual.focus();

    const undo = appState.menuListeners.get("menu://undo");
    const redo = appState.menuListeners.get("menu://redo");
    expect(undo).toBeDefined();
    expect(redo).toBeDefined();
    await act(async () => {
      undo?.();
      redo?.();
    });
    setWysiwygEditor(null);

    expect(editorControllerMocks.editorVimUndo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorVimRedo).not.toHaveBeenCalled();
    expect(editorControllerMocks.editorUndo).toHaveBeenCalledOnce();
    expect(editorControllerMocks.editorRedo).toHaveBeenCalledOnce();
  });

  it("holds the on-open compile until the folder's main document is decided", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");

    appState.files.mainDecision = "ask";
    openCompileMocks.shouldCompileOnOpen.mockReset().mockReturnValueOnce(true).mockReturnValue(false);
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
    });
    expect(appState.compile.recompile).not.toHaveBeenCalled();
    await act(async () => root?.unmount());

    appState.files.mainDecision = "auto";
    openCompileMocks.shouldCompileOnOpen.mockReset().mockReturnValueOnce(true).mockReturnValue(false);
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
    });
    expect(appState.compile.recompile).toHaveBeenCalledExactlyOnceWith({ origin: "automatic" });
  });

  it("clears the previous project's compile state before the on-open compile starts", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");

    const order: string[] = [];
    appState.compile.reset.mockImplementation(() => {
      order.push("reset");
    });
    appState.compile.recompile.mockImplementation(async () => {
      order.push("compile");
    });
    openCompileMocks.shouldCompileOnOpen.mockReset().mockReturnValueOnce(true).mockReturnValue(false);
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
    });

    expect(order).toEqual(["reset", "compile"]);
  });

  it("carries the on-open retry count into the next settle and stops after it", async () => {
    const React = await import("react");
    const { act } = React;
    const { createRoot } = await import("react-dom/client");
    const { default: App } = await import("./App");
    const host = document.getElementById("root");
    if (!host) throw new Error("test root is unavailable");

    const retry = { projectId: "project-1", used: 1 };
    openCompileMocks.resetOpenCompileMarker.mockImplementation((projectId, marker) =>
      projectId === null ? null : marker,
    );
    openCompileMocks.shouldCompileOnOpen
      .mockReset()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    openCompileMocks.settleOpenCompile
      .mockReset()
      .mockReturnValueOnce({ compiled: false, retries: retry })
      .mockReturnValue({ compiled: true, retries: null });
    root = createRoot(host);
    await act(async () => {
      root?.render(<App />);
    });
    expect(appState.compile.recompile).toHaveBeenCalledTimes(2);
    expect(openCompileMocks.settleOpenCompile).toHaveBeenCalledTimes(2);
    expect(openCompileMocks.settleOpenCompile.mock.calls[0]?.[2]).toBeNull();
    expect(openCompileMocks.settleOpenCompile.mock.calls[1]?.[2]).toBe(retry);
  });
});
