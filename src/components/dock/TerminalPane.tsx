import { useTranslation } from "react-i18next";
import { i18n } from "@/i18n";
import { type DragEvent, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { lazy } from "@/lib/preloadable";
import type { SearchAddon } from "@xterm/addon-search";
import { decodeAppError, describeError } from "@/lib/app-error";
import { cn } from "@/lib/utils";
import { Channel } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebglAddon } from "@xterm/addon-webgl";

import { E2E_HOOKS } from "@/lib/e2e-flags";
import { handoffToAssistant } from "@/features/assistant-handoff";
import { readClipboardText } from "@/lib/clipboard";
import { useAppTheme } from "@/lib/theme";
import { prefersReducedMotion, useReducedMotion } from "@/lib/reduced-motion";
import { createTerminalResizer } from "@/lib/terminal-resize";
import { takeDropPaths } from "@/lib/native-drop";
import { ownSelectAll } from "@/lib/select-all";
import { createAckBatcher } from "@/lib/terminal-flow";
import {
  termAck,
  termAttach,
  termDetach,
  termKill,
  termOpen,
  termResize,
  termWrite,
  type TerminalChannelMessage,
  type TerminalExit,
  type TerminalOpened,
  type TerminalOpenOptions,
} from "@/lib/terminal-ipc";
import { terminalPlatform } from "@/lib/terminal-keys";
import { parseOsc52 } from "@/lib/terminal-osc52";
import { windowsPtyOption } from "@/lib/terminal-platform";
import {
  shellCommandLine,
  withoutEscapes,
  type TerminalCommand,
  type TerminalShellKind,
} from "@/lib/terminal-quote";
import { toast } from "@/lib/toast";
import { registerTerminalSession } from "@/lib/terminal-sessions";
import { isAllowListedTerminalShortcut } from "@/lib/terminal-shortcut-guard";
import { treeDragPath } from "@/lib/tree-drag";
import { useSettingsStore, withTerminalGlyphFallbacks, type TerminalShellId } from "@/store/settings";
import type { TypedInput } from "@/store/terminals";
import { createTerminalLinkActions } from "./terminal-link-actions";
import {
  createTerminalLinkHandler,
  createTerminalLinkProvider,
  type TerminalLinkClicks,
} from "./terminal-link-provider";
import { TerminalLinkTooltip, type TerminalLinkTip } from "./TerminalLinkTooltip";
import { attachTerminalKeys } from "./terminal-input";
import { copyTerminalText } from "./terminal-clipboard";
import { canDropOnTerminal, refusedDropPaths, terminalDropText, type TerminalDrop } from "./terminal-drop";
import { TERMINAL_SCROLLBAR_WIDTH, markScrollable, withQuietScrollbar } from "./terminal-scrollbar";
import type { TerminalSearch } from "./TerminalFindBar";
import { terminalPaneId } from "./terminal-groups";
import { terminalExcerptItem } from "./terminal-excerpts";
import { resolveTerminalTheme, useAppSurfaceColors } from "./terminal-theme";
import { terminalExitMessage } from "./terminal-titles";
import { TerminalViewportMenu, type TerminalViewportActions } from "./TerminalViewportMenu";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Spinner } from "@/components/ui/spinner";
import "@xterm/xterm/css/xterm.css";

const TerminalFindBar = lazy(() => import("./TerminalFindBar"), { warm: true });

const BACKSPACE = "\x7f";

function textBeforeCursor(terminal: Terminal): string {
  const buffer = terminal.buffer.active;
  let row = buffer.baseY + buffer.cursorY;
  let text = buffer.getLine(row)?.translateToString(false, 0, buffer.cursorX) ?? "";
  while (row > 0 && buffer.getLine(row)?.isWrapped) {
    row -= 1;
    text = (buffer.getLine(row)?.translateToString(false) ?? "") + text;
  }
  return text;
}

function terminalBufferText(terminal: Terminal): string {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  for (let index = 0; index < buffer.length; index += 1) {
    const line = buffer.getLine(index);
    const text = line?.translateToString(true) ?? "";
    if (line?.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.join("\n");
}

function terminalOutputCallback(
  terminal: Terminal,
  target: HTMLElement | null,
): (() => void) | undefined {
  if (!E2E_HOOKS || !target) return undefined;
  return () => {
    target.dataset.terminalOutput = terminalBufferText(terminal);
  };
}

function recordTerminalEvent(entry: string) {
  if (!E2E_HOOKS) return;
  const w = window as typeof window & { __e2eTerminalEvents?: string[] };
  w.__e2eTerminalEvents = w.__e2eTerminalEvents ?? [];
  w.__e2eTerminalEvents.push(entry);
}

function writeTerminalError(
  terminal: Terminal,
  message: string,
  error: unknown,
  onWritten?: () => void,
) {
  terminal.writeln(`\r\n${message}: ${String(error)}`, onWritten);
}

export function terminalInputErrorText(code: string | undefined, message: string): string {
  switch (code ?? message) {
    case "paste_too_large":
      return i18n.t(($) => $.workspace.terminal.errors.pasteTooLarge);
    case "input_busy":
      return i18n.t(($) => $.workspace.terminal.errors.inputBusy);
    case "closed":
      return i18n.t(($) => $.workspace.terminal.errors.closed);
    default:
      return message;
  }
}

function writeTerminalErrorOnce(
  terminal: Terminal,
  surfacedErrors: Set<string>,
  message: string,
  error: unknown,
  onWritten?: () => void,
) {
  const key = `${message}\u0000${String(error)}`;
  if (surfacedErrors.has(key)) return;
  surfacedErrors.add(key);
  writeTerminalError(terminal, message, error, onWritten);
}

function killTerminalSession(id: string, projectId: string): void {
  void termKill(projectId, id).catch(() => {});
}

export interface TerminalPaneProps {
  projectId: string;
  tabId?: string;
  sessionId?: string;
  slot?: number;
  title?: string;
  programTitle?: string | null;
  visible?: boolean;
  active?: boolean;
  slotClassName?: string;
  autoStart?: boolean;
  cwd?: string;
  env?: Record<string, string>;
  launch?: TerminalCommand;
  typed?: TypedInput;
  onTyped?: (seq: number) => void;
  onExit?: (exit?: TerminalExit) => void;
  onRestart?: () => void;
  onActivate?: () => void;
  onStarted?: () => void;
  onBell?: () => void;
  onTitle?: (title: string) => void;
  onActivity?: (busy: boolean, program: string | null) => void;
}

export const LAUNCH_INPUT_FALLBACK_MS = 1_500;
export const TITLE_THROTTLE_MS = 250;
export const EARLY_EXIT_MS = 3_000;
export const RESIZE_SETTLE_MS = 150;
export const TERMINAL_LINE_HEIGHT = 1.1;
const TITLE_MAX_LENGTH = 200;
const LINK_TOOLTIP_DELAY_MS = 300;

const SEARCH_DECORATIONS = {
  matchBackground: "#f5c54266",
  activeMatchBackground: "#f5a623aa",
  matchOverviewRuler: "#f5c542",
  activeMatchColorOverviewRuler: "#f5a623",
};

function searchFor(addon: SearchAddon): TerminalSearch {
  return {
    findNext: (term, incremental) =>
      addon.findNext(term, { decorations: SEARCH_DECORATIONS, incremental: Boolean(incremental) }),
    findPrevious: (term) => addon.findPrevious(term, { decorations: SEARCH_DECORATIONS }),
    clear: () => addon.clearDecorations(),
    onResults: (listener) => {
      const subscription = addon.onDidChangeResults(({ resultIndex, resultCount }) =>
        listener(resultIndex, resultCount),
      );
      return () => subscription.dispose();
    },
  };
}

interface RendererSlot {
  current: WebglAddon | null;
}

function attachRenderer(terminal: Terminal, slot: RendererSlot): void {
  if (E2E_HOOKS || slot.current) return;
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => {
      webgl.dispose();
      if (slot.current === webgl) slot.current = null;
    });
    terminal.loadAddon(webgl);
    slot.current = webgl;
  } catch {
    slot.current = null;
  }
}

function releaseRenderer(slot: RendererSlot): void {
  slot.current?.dispose();
  slot.current = null;
}

function nameInput(terminal: Terminal | null, title: string | undefined): void {
  if (title) terminal?.textarea?.setAttribute("aria-label", title);
}

export function TerminalPane({
  projectId,
  tabId,
  sessionId: adoptedSessionId,
  slot,
  title,
  programTitle = null,
  visible = true,
  active = true,
  slotClassName,
  autoStart = false,
  cwd,
  env,
  launch,
  typed,
  onTyped,
  onExit,
  onRestart,
  onActivate,
  onStarted,
  onBell,
  onTitle,
  onActivity,
}: Readonly<TerminalPaneProps>) {
  const { t } = useTranslation(["common", "workspace"]);
  const paneRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const openedRef = useRef(false);
  const lastSizeRef = useRef<{ width: number; height: number } | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionLiveRef = useRef(false);
  const shellKindRef = useRef<TerminalShellKind>("posix");
  const shellIdRef = useRef<TerminalShellId | null>(null);
  const shellNameRef = useRef<string | null>(null);
  const rootRef = useRef<string | null>(null);
  const resizerRef = useRef<ReturnType<typeof createTerminalResizer> | null>(null);
  const surfacedErrorsRef = useRef(new Set<string>());
  const outputWrittenRef = useRef<(() => void) | undefined>(undefined);
  const visibleRef = useRef(visible);
  const activeRef = useRef(active);
  const autoStartRef = useRef(autoStart);
  const onExitRef = useRef(onExit);
  visibleRef.current = visible;
  activeRef.current = active;
  autoStartRef.current = autoStart;
  onExitRef.current = onExit;
  const onActivateRef = useRef(onActivate);
  onActivateRef.current = onActivate;
  const titleRef = useRef(title);
  titleRef.current = title;
  const programTitleRef = useRef(programTitle);
  programTitleRef.current = programTitle;
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  const shownAtRef = useRef<number | null>(null);
  const userInputRef = useRef(false);
  const rendererRef = useRef<RendererSlot>({ current: null });
  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;
  const onBellRef = useRef(onBell);
  onBellRef.current = onBell;
  const onTitleRef = useRef(onTitle);
  onTitleRef.current = onTitle;
  const onActivityRef = useRef(onActivity);
  onActivityRef.current = onActivity;
  const adoptedSessionRef = useRef(adoptedSessionId);
  adoptedSessionRef.current = adoptedSessionId;
  const slotRef = useRef(slot);
  slotRef.current = slot;
  const tabIdRef = useRef(tabId);
  tabIdRef.current = tabId;
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;
  const envRef = useRef(env);
  envRef.current = env;
  const launchRef = useRef(launch);
  launchRef.current = launch;
  const launchSentRef = useRef(false);
  const typedRef = useRef(typed);
  typedRef.current = typed;
  const onTypedRef = useRef(onTyped);
  onTypedRef.current = onTyped;
  const typedSentRef = useRef<number | null>(null);
  const typeQueuedRef = useRef<() => void>(() => {});
  const platformRef = useRef(terminalPlatform());
  const startWithProject = useSettingsStore((state) => state.terminalStartWithProject);
  const [backgroundRefusedFor, setBackgroundRefusedFor] = useState<string | null>(null);
  const backgroundStartRefused = backgroundRefusedFor === projectId;
  const shouldStart = visible || autoStart || (startWithProject && !backgroundStartRefused);
  const [booted, setBooted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [exitNotice, setExitNotice] = useState<string | null>(null);
  const [menuSelection, setMenuSelection] = useState("");
  const [activated, setActivated] = useState(shouldStart);
  const [opened, setOpened] = useState(false);
  const [linkTip, setLinkTip] = useState<TerminalLinkTip | null>(null);
  const [search, setSearch] = useState<TerminalSearch | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const openFindRef = useRef<() => void>(() => {});
  const terminalFontSize = useSettingsStore((state) => state.terminalFontSize);
  const terminalFontFamily = useSettingsStore((state) => state.terminalFontFamily);
  const terminalFontWeight = useSettingsStore((state) => state.terminalFontWeight);
  const terminalFontWeightBold = useSettingsStore((state) => state.terminalFontWeightBold);
  const terminalCursorStyle = useSettingsStore((state) => state.terminalCursorStyle);
  const terminalCursorBlink = useSettingsStore((state) => state.terminalCursorBlink);
  const terminalColorTheme = useSettingsStore((state) => state.terminalColorTheme);
  const terminalBackground = useSettingsStore((state) => state.terminalBackground);
  const terminalForeground = useSettingsStore((state) => state.terminalForeground);
  const terminalCursorColor = useSettingsStore((state) => state.terminalCursorColor);
  const terminalScrollback = useSettingsStore((state) => state.terminalScrollback);
  const terminalOptionIsMeta = useSettingsStore((state) => state.terminalOptionIsMeta);
  const reducedMotion = useReducedMotion();
  const appTheme = useAppTheme();
  const surface = useAppSurfaceColors();
  const appThemeRef = useRef(appTheme);
  appThemeRef.current = appTheme;
  const appearanceRef = useRef({
    terminalFontSize,
    terminalFontFamily,
    terminalFontWeight,
    terminalFontWeightBold,
    terminalCursorStyle,
    terminalCursorBlink,
    terminalColorTheme,
    terminalBackground,
    terminalForeground,
    terminalCursorColor,
    terminalScrollback,
    terminalOptionIsMeta,
  });
  appearanceRef.current = {
    terminalFontSize,
    terminalFontFamily,
    terminalFontWeight,
    terminalFontWeightBold,
    terminalCursorStyle,
    terminalCursorBlink,
    terminalColorTheme,
    terminalBackground,
    terminalForeground,
    terminalCursorColor,
    terminalScrollback,
    terminalOptionIsMeta,
  };

  const rememberSize = useCallback(() => {
    const rect = paneRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      lastSizeRef.current = { width: rect.width, height: rect.height };
    }
  }, []);

  const markOpened = useCallback(() => {
    openedRef.current = true;
    shownAtRef.current ??= Date.now();
    rememberSize();
    setOpened(true);
  }, [rememberSize]);

  useEffect(() => {
    if (shouldStart && !activated) setActivated(true);
  }, [activated, shouldStart]);

  useEffect(() => {
    if (!activated || ended) return;
    const host = hostRef.current;
    if (!host) return;
    setBooted(false);
    setExitNotice(null);
    sessionLiveRef.current = false;
    userInputRef.current = false;
    surfacedErrorsRef.current.clear();
    const platform = platformRef.current;
    const appearance = appearanceRef.current;
    const theme = withQuietScrollbar(resolveTerminalTheme(appearance, appThemeRef.current));
    let disposed = false;
    let typedLine: string | null = null;
    let linkTipTimer: number | null = null;
    const hideLinkTip = () => {
      if (linkTipTimer !== null) window.clearTimeout(linkTipTimer);
      linkTipTimer = null;
      setLinkTip(null);
    };
    const clicks: TerminalLinkClicks = {
      plain: () => (terminal.modes?.mouseTrackingMode ?? "none") === "none",
      pressedAt: () => pressRef.current,
    };
    const linkActions = createTerminalLinkActions(
      projectId,
      {
        hover: (info, event) => {
          hideLinkTip();
          const tip = { ...info, x: event.clientX, y: event.clientY, plain: clicks.plain() };
          linkTipTimer = window.setTimeout(() => {
            linkTipTimer = null;
            if (!disposed && visibleRef.current) setLinkTip(tip);
          }, LINK_TOOLTIP_DELAY_MS);
        },
        leave: hideLinkTip,
      },
      () => rootRef.current,
    );
    const terminal = new Terminal({
      fontSize: appearance.terminalFontSize,
      fontFamily: withTerminalGlyphFallbacks(appearance.terminalFontFamily),
      fontWeight: appearance.terminalFontWeight,
      fontWeightBold: appearance.terminalFontWeightBold,
      lineHeight: TERMINAL_LINE_HEIGHT,
      cursorStyle: appearance.terminalCursorStyle,
      cursorInactiveStyle: "underline",
      cursorBlink: appearance.terminalCursorBlink && !prefersReducedMotion(),
      drawBoldTextInBrightColors: true,
      scrollback: appearance.terminalScrollback,
      macOptionIsMeta: platform === "mac" && appearance.terminalOptionIsMeta,
      windowsPty: windowsPtyOption(platform),
      allowProposedApi: true,
      theme,
      overviewRuler: { width: TERMINAL_SCROLLBAR_WIDTH },
      linkHandler: createTerminalLinkHandler(linkActions, clicks),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    try {
      terminal.loadAddon(new Unicode11Addon());
      terminal.unicode.activeVersion = "11";
    } catch {
      terminal.unicode.activeVersion = "6";
    }
    const outputTarget = host.parentElement;
    const outputWritten = terminalOutputCallback(terminal, outputTarget);
    outputWrittenRef.current = outputWritten;
    if (outputWritten && outputTarget) outputTarget.dataset.terminalOutput = "";
    openedRef.current = false;
    setOpened(false);
    if (visibleRef.current) {
      terminal.open(host);
      markOpened();
      attachRenderer(terminal, rendererRef.current);
      nameInput(terminal, titleRef.current);
      fit.fit();
      if (activeRef.current) terminal.focus();
    }
    terminalRef.current = terminal;
    fitRef.current = fit;
    const linkProvider = terminal.registerLinkProvider(
      createTerminalLinkProvider(terminal, linkActions, clicks),
    );
    const scrollSub = terminal.onScroll(hideLinkTip);
    const scrollable = markScrollable(terminal, host);
    const keySub = terminal.onKey(() => {
      userInputRef.current = true;
      typedLine = null;
    });
    const releaseSelectAll = ownSelectAll(host, () => terminal.selectAll());

    attachTerminalKeys(
      {
        input: (data) => {
          userInputRef.current = true;
          terminal.input(data, true);
        },
        hasSelection: () => terminal.hasSelection(),
        getSelection: () => terminal.getSelection(),
        clearSelection: () => terminal.clearSelection(),
        clear: () => terminal.clear(),
        attachCustomKeyEventHandler: (handler) => terminal.attachCustomKeyEventHandler(handler),
      },
      {
        context: () => {
          const settings = useSettingsStore.getState();
          return {
            platform,
            shiftEnter: settings.terminalShiftEnter,
            wsl: shellIdRef.current === "wsl",
            shellName: shellNameRef.current,
            optionIsMeta: settings.terminalOptionIsMeta,
            isAppShortcut: isAllowListedTerminalShortcut,
          };
        },
        copy: (text) => void copyTerminalText(text),
        find: () => openFindRef.current(),
      },
    );

    const osc52 = terminal.parser.registerOscHandler(52, (data) => {
      const request = parseOsc52(data);
      if (request.kind === "write" && visibleRef.current) void copyTerminalText(request.text);
      return true;
    });
    const bellSub = terminal.onBell(() => {
      if (!visibleRef.current) onBellRef.current?.();
    });
    let titleTimer: number | null = null;
    let pendingTitle: string | null = null;
    let lastTitleAt = Number.NEGATIVE_INFINITY;
    const flushTitle = () => {
      titleTimer = null;
      if (pendingTitle === null) return;
      const title = pendingTitle;
      pendingTitle = null;
      lastTitleAt = Date.now();
      onTitleRef.current?.(title);
    };
    const titleSub = terminal.onTitleChange((title) => {
      pendingTitle = title.slice(0, TITLE_MAX_LENGTH);
      if (titleTimer !== null) return;
      const wait = Math.max(0, TITLE_THROTTLE_MS - (Date.now() - lastTitleAt));
      titleTimer = window.setTimeout(flushTitle, wait);
    });
    const copyOnSelect = () => {
      if (useSettingsStore.getState().terminalCopyOnSelect && terminal.hasSelection()) {
        void copyTerminalText(terminal.getSelection());
      }
    };
    host.addEventListener("mouseup", copyOnSelect);
    const pasteWithoutEscapes = (event: ClipboardEvent) => {
      userInputRef.current = true;
      const text = event.clipboardData?.getData("text/plain");
      if (!text?.includes("\x1b")) return;
      event.preventDefault();
      event.stopPropagation();
      terminal.paste(withoutEscapes(text));
    };
    host.addEventListener("paste", pasteWithoutEscapes, true);

    let sessionId: string | null = null;
    let sessionLive = false;
    let sessionExited = false;
    let adopted = false;
    let endedUnseen = false;
    let replaying = false;
    let startedAt: number | null = null;
    let unregisterSession: (() => void) | null = null;
    let resizer: ReturnType<typeof createTerminalResizer> | null = null;
    const pendingInput: string[] = [];
    const writeInput = (id: string, data: string) => {
      void termWrite(projectId, id, data).catch((error) => {
        if (!disposed && sessionLive) {
          writeTerminalErrorOnce(
            terminal,
            surfacedErrorsRef.current,
            i18n.t(($) => $.workspace.terminal.errors.input),
            terminalInputErrorText(undefined, String(error)),
            outputWritten,
          );
        }
      });
    };
    const acks = createAckBatcher((bytes) => {
      if (sessionId) void termAck(projectId, sessionId, bytes).catch(() => {});
    });

    let firstOutputParsed = false;
    let launchTimer: number | null = null;
    const launchLine = (): string | null => {
      const command = launchRef.current;
      return command ? `${shellCommandLine(shellKindRef.current, command)}\r` : null;
    };
    const typeQueued = () => {
      const next = typedRef.current;
      if (!next || typedSentRef.current === next.seq || disposed || !sessionLive || !sessionId || !firstOutputParsed) return;
      typedSentRef.current = next.seq;
      const replaced = typedLine !== null && textBeforeCursor(terminal).endsWith(typedLine) ? typedLine : "";
      writeInput(sessionId, BACKSPACE.repeat([...replaced].length) + next.text);
      typedLine = next.text;
      onTypedRef.current?.(next.seq);
    };
    typeQueuedRef.current = typeQueued;
    const sendLaunchInput = () => {
      if (launchSentRef.current || disposed || !sessionLive || !sessionId) return;
      const line = launchLine();
      if (!line) return;
      launchSentRef.current = true;
      if (launchTimer !== null) {
        window.clearTimeout(launchTimer);
        launchTimer = null;
      }
      writeInput(sessionId, line);
    };
    const noteOutputParsed = () => {
      if (firstOutputParsed) return;
      firstOutputParsed = true;
      sendLaunchInput();
      typeQueued();
    };
    const writeOutput = (data: string, bytes: number) => {
      terminal.write(data, () => {
        acks.written(bytes);
        outputWritten?.();
        noteOutputParsed();
      });
    };
    const replay = (data: string, bytes: number) => {
      replaying = true;
      terminal.reset();
      terminal.write(data, () => {
        replaying = false;
        acks.written(bytes);
        outputWritten?.();
        noteOutputParsed();
      });
    };
    const channel = new Channel<TerminalChannelMessage>();
    channel.onmessage = (message) => {
      recordTerminalEvent(
        message.event === "exit" ? `exit(disposed=${disposed},exited=${sessionExited})` : message.event,
      );
      if (disposed || sessionExited) return;
      if (message.event === "output" || message.event === "snapshot") {
        setBooted(true);
        const bytes = typeof message.bytes === "number" ? message.bytes : 0;
        if (message.event === "snapshot") replay(message.data, bytes);
        else writeOutput(message.data, bytes);
        return;
      }
      if (message.event === "activity") {
        onActivityRef.current?.(message.busy, message.program ?? null);
        return;
      }
      if (message.event === "input_error") {
        writeTerminalErrorOnce(
          terminal,
          surfacedErrorsRef.current,
          i18n.t(($) => $.workspace.terminal.errors.input),
          terminalInputErrorText(message.code, message.message),
          outputWritten,
        );
        return;
      }
      const exit: TerminalExit = { code: message.code ?? null, signal: message.signal ?? null };
      endedUnseen ||= adopted && !sessionLive;
      sessionExited = true;
      resizer?.dispose();
      resizerRef.current = null;
      sessionLive = false;
      sessionLiveRef.current = false;
      sessionId = null;
      sessionIdRef.current = null;
      unregisterSession?.();
      unregisterSession = null;
      acks.dispose();
      const now = Date.now();
      const title = titleRef.current ?? "";
      const status =
        terminalExitMessage(title, exit) ?? (endedUnseen ? i18n.t(($) => $.workspace.terminal.exited, { title }) : null);
      const early =
        !adopted && !userInputRef.current && now - Math.max(startedAt ?? now, shownAtRef.current ?? 0) < EARLY_EXIT_MS;
      if (early || endedUnseen || (launchRef.current && status)) {
        const notice = [early ? i18n.t(($) => $.workspace.terminal.earlyExit) : null, status]
          .filter(Boolean)
          .join(" ");
        terminal.writeln(`\r\n${notice}`, outputWritten);
        setExitNotice(notice);
        return;
      }
      setEnded(true);
      onExitRef.current?.(exit);
    };
    const openedCols = terminal.cols;
    const openedRows = terminal.rows;
    const settings = useSettingsStore.getState();
    const shell: TerminalOpenOptions["shell"] =
      launchRef.current && settings.terminalShell === "wsl"
        ? { id: "auto" }
        : { id: settings.terminalShell, path: settings.terminalShellPath };
    const begin = (session: TerminalOpened) => {
      const id = session.id;
      sessionId = id;
      sessionIdRef.current = id;
      sessionLive = true;
      sessionLiveRef.current = true;
      startedAt = Date.now();
      shellKindRef.current = session.shell;
      shellIdRef.current = session.shellId;
      shellNameRef.current = session.shellName ?? null;
      rootRef.current = session.root ?? null;
      if (tabIdRef.current) unregisterSession = registerTerminalSession(tabIdRef.current, projectId, id);
      acks.ready();
      resizer = createTerminalResizer(
        (cols, rows) => termResize(projectId, id, cols, rows),
        (error) => {
          if (!disposed && sessionLive) {
            writeTerminalErrorOnce(
              terminal,
              surfacedErrorsRef.current,
              i18n.t(($) => $.workspace.terminal.errors.resize),
              error,
              outputWritten,
            );
          }
        },
      );
      resizerRef.current = resizer;
      for (const data of pendingInput.splice(0)) writeInput(id, data);
      if (firstOutputParsed) {
        sendLaunchInput();
        typeQueued();
      } else if (!launchSentRef.current && launchLine()) {
        launchTimer = window.setTimeout(() => {
          launchTimer = null;
          sendLaunchInput();
        }, LAUNCH_INPUT_FALLBACK_MS);
      }
      setBooted(true);
      onStartedRef.current?.();
      if (visibleRef.current || terminal.cols !== openedCols || terminal.rows !== openedRows) {
        resizer.request(terminal.cols, terminal.rows);
      }
      if (visibleRef.current && activeRef.current) terminal.focus();
    };
    const openSession = () =>
      termOpen({
        projectId,
        cols: openedCols,
        rows: openedRows,
        autostart: !visibleRef.current && !autoStartRef.current,
        options: {
          cwd: cwdRef.current,
          env: envRef.current,
          shell,
          ...(launchRef.current ? { launch: true } : {}),
          ...(slotRef.current ? { slot: slotRef.current } : {}),
        },
        channel,
      })
        .then((session) => {
          recordTerminalEvent(`open:ok:${session.id}`);
          if (disposed || sessionExited) {
            killTerminalSession(session.id, projectId);
            return;
          }
          begin(session);
        })
        .catch((error) => {
          recordTerminalEvent(`open:error:${String(error)}`);
          pendingInput.length = 0;
          if (disposed || sessionExited) return;
          if (decodeAppError(error)?.code === "trust.terminal") {
            setBackgroundRefusedFor(projectId);
            setActivated(false);
            return;
          }
          setBooted(true);
          writeTerminalError(
            terminal,
            i18n.t(($) => $.workspace.terminal.errors.start),
            decodeAppError(error) ? describeError(error) : error,
            outputWritten,
          );
        });
    const attachSession = (id: string) => {
      adopted = true;
      return termAttach({
        projectId,
        id,
        cols: openedRef.current ? terminal.cols : 0,
        rows: openedRef.current ? terminal.rows : 0,
        channel,
      })
        .then((session) => {
          recordTerminalEvent(`attach:ok:${id}`);
          if (disposed || sessionExited) {
            void termDetach(projectId, id, channel.id).catch(() => {});
            return;
          }
          endedUnseen = session.exited;
          begin(session);
          onActivityRef.current?.(session.busy, session.program ?? null);
        })
        .catch(() => {
          if (disposed || sessionExited) return;
          adopted = false;
          void openSession();
        });
    };
    const adoptId = adoptedSessionRef.current;
    let openTimer: number | null = window.setTimeout(() => {
      openTimer = null;
      void (adoptId ? attachSession(adoptId) : openSession());
    }, 0);

    const dataSub = terminal.onData((data) => {
      if (replaying) return;
      if (sessionLive && sessionId) {
        writeInput(sessionId, data);
        return;
      }
      if (!sessionId && !sessionExited && !disposed) pendingInput.push(data);
    });
    let resizeTimer: number | null = null;
    const sendSize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = null;
      if (sessionLive && sessionId) resizer?.request(terminal.cols, terminal.rows);
    };
    const sendSizeOnRelease = () => {
      if (resizeTimer !== null) sendSize();
    };
    window.addEventListener("pointerup", sendSizeOnRelease, true);
    const observer = new ResizeObserver(() => {
      if (!visibleRef.current || !openedRef.current) return;
      rememberSize();
      fit.fit();
      if (!sessionLive || !sessionId) return;
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(sendSize, RESIZE_SETTLE_MS);
    });
    observer.observe(host);

    return () => {
      disposed = true;
      window.removeEventListener("pointerup", sendSizeOnRelease, true);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizer?.dispose();
      if (resizerRef.current === resizer) resizerRef.current = null;
      if (openTimer !== null) {
        window.clearTimeout(openTimer);
        openTimer = null;
      }
      if (launchTimer !== null) {
        window.clearTimeout(launchTimer);
        launchTimer = null;
      }
      if (titleTimer !== null) {
        window.clearTimeout(titleTimer);
        titleTimer = null;
      }
      sessionLive = false;
      sessionLiveRef.current = false;
      pendingInput.length = 0;
      acks.dispose();
      unregisterSession?.();
      unregisterSession = null;
      observer.disconnect();
      dataSub.dispose();
      scrollSub.dispose();
      scrollable.dispose();
      keySub.dispose();
      osc52.dispose();
      bellSub.dispose();
      titleSub.dispose();
      host.removeEventListener("mouseup", copyOnSelect);
      host.removeEventListener("paste", pasteWithoutEscapes, true);
      releaseSelectAll();
      linkProvider.dispose();
      hideLinkTip();
      if (sessionId) void termDetach(projectId, sessionId, channel.id).catch(() => {});
      sessionIdRef.current = null;
      terminalRef.current = null;
      fitRef.current = null;
      openedRef.current = false;
      setSearch(null);
      setFindOpen(false);
      if (outputWrittenRef.current === outputWritten) outputWrittenRef.current = undefined;
      rendererRef.current.current = null;
      terminal.dispose();
    };
  }, [activated, ended, markOpened, projectId, rememberSize]);

  const openFind = useCallback(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    if (search) {
      setFindOpen(true);
      return;
    }
    void import("@xterm/addon-search")
      .then(({ SearchAddon }) => {
        if (terminalRef.current !== terminal) return;
        const addon = new SearchAddon({ highlightLimit: 1000 });
        terminal.loadAddon(addon);
        setSearch(searchFor(addon));
        setFindOpen(true);
      })
      .catch(() => {});
  }, [search]);
  openFindRef.current = openFind;

  const closeFind = useCallback(() => {
    setFindOpen(false);
    terminalRef.current?.focus();
  }, []);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.fontSize = terminalFontSize;
    terminal.options.fontFamily = withTerminalGlyphFallbacks(terminalFontFamily);
    terminal.options.fontWeight = terminalFontWeight;
    terminal.options.fontWeightBold = terminalFontWeightBold;
    terminal.options.cursorStyle = terminalCursorStyle;
    terminal.options.cursorBlink = terminalCursorBlink && !reducedMotion;
    terminal.options.drawBoldTextInBrightColors = true;
    terminal.options.theme = withQuietScrollbar(
      resolveTerminalTheme(
        { terminalColorTheme, terminalBackground, terminalForeground, terminalCursorColor },
        appTheme,
        surface,
      ),
    );
    if (!visibleRef.current || !openedRef.current) return;
    fitRef.current?.fit();
    const id = sessionIdRef.current;
    if (id && sessionLiveRef.current) {
      resizerRef.current?.request(terminal.cols, terminal.rows);
    }
  }, [
    appTheme,
    reducedMotion,
    surface,
    terminalBackground,
    terminalColorTheme,
    terminalCursorBlink,
    terminalCursorColor,
    terminalCursorStyle,
    terminalFontFamily,
    terminalFontSize,
    terminalFontWeight,
    terminalFontWeightBold,
    terminalForeground,
  ]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.scrollback = terminalScrollback;
    terminal.options.macOptionIsMeta = platformRef.current === "mac" && terminalOptionIsMeta;
  }, [terminalOptionIsMeta, terminalScrollback]);

  useEffect(() => {
    if (!visible) return;
    return () => setLinkTip(null);
  }, [visible]);

  useEffect(() => {
    nameInput(terminalRef.current, title);
  }, [title]);

  useEffect(() => {
    if (typed) typeQueuedRef.current();
  }, [typed]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!visible) {
      releaseRenderer(renderer);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const terminal = terminalRef.current;
      const host = hostRef.current;
      if (terminal && host && !openedRef.current) {
        terminal.open(host);
        markOpened();
      }
      if (!terminal || !openedRef.current) return;
      attachRenderer(terminal, renderer);
      nameInput(terminal, titleRef.current);
      rememberSize();
      fitRef.current?.fit();
      if (active && !paneRef.current?.contains(document.activeElement)) terminal.focus();
      const id = sessionIdRef.current;
      if (id && sessionLiveRef.current) {
        resizerRef.current?.request(terminal.cols, terminal.rows);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, markOpened, rememberSize, visible]);

  const pasteText = (text: string) => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    userInputRef.current = true;
    terminal.paste(withoutEscapes(text));
  };

  const menuActions: TerminalViewportActions = {
    addToChat: () => {
      const terminal = terminalRef.current;
      const selection = terminal?.getSelection() ?? "";
      if (!terminal || !tabIdRef.current || selection !== menuSelection) return;
      const item = terminalExcerptItem({
        terminalId: tabIdRef.current,
        title: titleRef.current ?? "",
        programTitle: programTitleRef.current,
        selection,
      });
      if (!item) return;
      terminal.clearSelection();
      handoffToAssistant("", { context: [item] });
    },
    copy: () => void copyTerminalText(terminalRef.current?.getSelection() ?? ""),
    paste: () => {
      void readClipboardText()
        .then(pasteText)
        .catch(() => {});
    },
    selectAll: () => terminalRef.current?.selectAll(),
    find: openFind,
    clear: () => terminalRef.current?.clear(),
    scrollToBottom: () => terminalRef.current?.scrollToBottom(),
  };

  const paneBackground = resolveTerminalTheme(
    { terminalColorTheme, terminalBackground, terminalForeground, terminalCursorColor },
    appTheme,
    surface,
  ).background;
  const parked = !visible && opened;
  const parkedSize = parked ? lastSizeRef.current : null;
  let paneClass = "absolute left-0 top-0 h-0 overflow-hidden p-0";
  if (visible) paneClass = cn("h-full min-h-0 min-w-0 flex-1 p-1", slotClassName);
  else if (parked) paneClass = "absolute left-full top-0 invisible pointer-events-none p-1";

  const typeDrop = (drop: TerminalDrop) => {
    const terminal = terminalRef.current;
    if (!terminal || !sessionLiveRef.current) return;
    const refused = refusedDropPaths(drop).length;
    if (refused > 0) toast.error(i18n.t(($) => $.workspace.terminal.dropRefused, { count: refused }));
    const text = terminalDropText(drop, {
      shell: shellKindRef.current,
      platform: platformRef.current,
      wsl: shellIdRef.current === "wsl",
      startFolder: cwdRef.current ?? "",
      root: rootRef.current,
    });
    if (text) pasteText(text);
    terminal.focus();
  };
  const dropFiles = async (transfer: DataTransfer) => {
    const sessionId = sessionIdRef.current;
    const paths = await takeDropPaths(transfer);
    if (sessionIdRef.current !== sessionId) return;
    if (paths.length > 0) typeDrop({ kind: "absolute", paths });
    else toast.error(i18n.t(($) => $.workspace.terminal.dropWithoutPath));
  };
  const claimDrag = (event: DragEvent<HTMLElement>): boolean => {
    if (!sessionLiveRef.current || !canDropOnTerminal(event.dataTransfer)) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };
  const showDropCursor = (event: DragEvent<HTMLElement>) => {
    if (claimDrag(event)) event.dataTransfer.dropEffect = "copy";
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a terminal pane holds no form fields, so a named group fits it better than a fieldset
    <div
      ref={paneRef}
      id={tabId ? terminalPaneId(tabId) : undefined}
      role="group"
      aria-label={title}
      className={cn("relative w-full", paneClass)}
      data-testid={active ? "dock-terminal" : "dock-terminal-inactive"}
      data-terminal-font-size={terminalFontSize}
      data-terminal-color-theme={terminalColorTheme}
      aria-hidden={!visible}
      inert={parked ? true : undefined}
      onPointerDownCapture={(event) => {
        pressRef.current = { x: event.clientX, y: event.clientY };
        onActivateRef.current?.();
      }}
      onFocusCapture={() => onActivateRef.current?.()}
      onMouseDown={(event) => {
        const target = event.target as Partial<Pick<Element, "closest">> | null;
        if (target?.closest?.("[data-terminal-find]")) return;
        terminalRef.current?.focus();
      }}
      onDragEnterCapture={showDropCursor}
      onDragOverCapture={showDropCursor}
      onDropCapture={(event) => {
        if (!claimDrag(event)) return;
        const tree = treeDragPath(event.dataTransfer);
        if (tree) typeDrop({ kind: "tree", paths: [tree] });
        else void dropFiles(event.dataTransfer);
      }}
      style={{
        backgroundColor: paneBackground,
        ...(parkedSize ? { width: parkedSize.width, height: parkedSize.height } : {}),
      }}
    >
      <ContextMenu
        onOpenChange={(open) => {
          if (open) setMenuSelection(terminalRef.current?.getSelection() ?? "");
        }}
      >
        <ContextMenuTrigger asChild>
          <div
            ref={hostRef}
            className="h-full w-full"
            data-testid={active ? "dock-terminal-host" : "dock-terminal-host-inactive"}
          />
        </ContextMenuTrigger>
        <TerminalViewportMenu
          selection={menuSelection}
          platform={platformRef.current}
          actions={menuActions}
          refocus={() => terminalRef.current?.focus()}
        />
      </ContextMenu>
      {!booted && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground"
          data-testid={active ? "dock-terminal-loading" : "dock-terminal-loading-inactive"}
          style={{ backgroundColor: paneBackground }}
        >
          <Spinner size="xl" />
          <p className="text-xs">{t(($) => $.workspace.terminal.starting)}</p>
        </div>
      )}
      {visible && findOpen && search && (
        <Suspense fallback={null}>
          <TerminalFindBar search={search} onClose={closeFind} />
        </Suspense>
      )}
      {visible && linkTip && <TerminalLinkTooltip tip={linkTip} />}
      {visible && exitNotice && (
        <div className="absolute inset-x-2 bottom-2 z-10" data-testid="dock-terminal-early-exit">
          <InlineAlert tone="warning" icon={TriangleAlert} bordered>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {exitNotice}
              <span className="flex items-center gap-1">
                <Button size="xs" variant="outline" onClick={() => onRestart?.()}>
                  {t(($) => $.workspace.terminal.restart)}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => onExitRef.current?.()}>
                  {t(($) => $.common.actions.close)}
                </Button>
              </span>
            </span>
          </InlineAlert>
        </div>
      )}
    </div>
  );
}
