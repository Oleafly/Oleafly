import { pressedKey } from "@oleafly/editor/pressed-key";

export type TerminalPlatform = "mac" | "windows" | "linux";
export type TerminalShiftEnter = "newline" | "enter";

export interface TerminalKeyEvent {
  type: string;
  key: string;
  code: string;
  keyCode: number;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
}

type TerminalChord = Pick<TerminalKeyEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"> &
  Partial<Pick<TerminalKeyEvent, "code" | "keyCode">>;

export interface TerminalKeyContext {
  platform: TerminalPlatform;
  shiftEnter: TerminalShiftEnter;
  wsl: boolean;
  shellName?: string | null;
  hasSelection: boolean;
  optionIsMeta: boolean;
  isAppShortcut: (event: TerminalKeyEvent) => boolean;
}

export type TerminalKeyAction =
  | { kind: "default" }
  | { kind: "send"; data: string }
  | { kind: "app" }
  | { kind: "copy"; clearSelection: boolean }
  /** The webview runs its own paste, which xterm turns into a bracketed paste. */
  | { kind: "paste" }
  | { kind: "find" }
  | { kind: "clear" }
  | { kind: "ignore" };

export type TerminalChordAction = "clear" | "menu" | "find" | "copy" | "paste" | "undo" | "move" | "delete";

export const TERMINAL_DOCK_ATTRIBUTE = "data-terminal-dock";

const DEFAULT: TerminalKeyAction = { kind: "default" };

const MODIFIER_KEYS = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "AltGraph",
  "CapsLock",
  "OS",
  "Fn",
]);

const NAMED_TERMINAL_KEYS = new Set([
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

const FUNCTION_KEY = /^F(?:[1-9]|1\d|2[0-4])$/;
const LETTER = /^[a-z]$/i;

const CTRL_SYMBOLS = new Set([" ", "[", "\\", "]", "/", "@", "^", "_", "?", "2", "3", "4", "5", "6", "7", "8"]);

export function terminalPlatform(): TerminalPlatform {
  const platform =
    typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent || "";
  if (/Mac|iPhone|iPad/.test(platform)) return "mac";
  if (/Win/.test(platform)) return "windows";
  return "linux";
}

interface Modifiers {
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
}

function only(chord: TerminalChord, modifiers: Modifiers): boolean {
  return (
    chord.ctrlKey === Boolean(modifiers.ctrl) &&
    chord.shiftKey === Boolean(modifiers.shift) &&
    chord.altKey === Boolean(modifiers.alt) &&
    chord.metaKey === Boolean(modifiers.meta)
  );
}

function keyName(chord: TerminalChord): string {
  return chord.key.length === 1 ? pressedKey(chord) : chord.key;
}

function send(data: string): TerminalKeyAction {
  return { kind: "send", data };
}

const ESC_CR_SHELLS: ReadonlySet<string> = new Set(["zsh", "fish"]);
const READLINE_SHELLS: ReadonlySet<string> = new Set(["bash", "sh"]);

function shellProgram(ctx: TerminalKeyContext): string {
  return ctx.shellName?.replace(/\.exe$/i, "").toLowerCase() ?? "";
}

function windowsShiftEnterBytes(ctx: TerminalKeyContext): string {
  // WSL forwards raw input to Linux, where LF is the newline CLI agents read.
  if (ctx.wsl) return "\n";
  const shell = shellProgram(ctx);
  // Git Bash is bash with the same readline binding as on Linux.
  if (READLINE_SHELLS.has(shell)) return "\n";
  if (shell === "cmd") return "\r";
  // ESC CR survives ConPTY and libuv and is a no-op at a PSReadLine prompt.
  return "\x1b\r";
}

function shiftEnterBytes(ctx: TerminalKeyContext): string {
  if (ctx.shiftEnter === "enter") return "\r";
  if (ctx.platform === "windows") return windowsShiftEnterBytes(ctx);
  // ESC CR is Option+Enter: zsh and fish add a line to the command, and CLI
  // agents such as Claude Code add a line to the prompt. LF would run the
  // command at a zsh prompt. macOS's bash binds nothing to ESC CR; bash on
  // Linux may switch to vi mode on it, so it keeps LF.
  if (ctx.platform === "mac") return "\x1b\r";
  return ESC_CR_SHELLS.has(shellProgram(ctx)) ? "\x1b\r" : "\n";
}

/** Windows Terminal: Ctrl+C copies a selection (else it is ^C), Ctrl+V pastes. */
function isWindowsClipboardChord(chord: TerminalChord, platform: TerminalPlatform): boolean {
  return platform === "windows" && only(chord, { ctrl: true });
}

function clipboardChord(chord: TerminalChord, key: string, platform: TerminalPlatform): "copy" | "paste" | null {
  if (platform === "mac" || (key !== "c" && key !== "v")) return null;
  if (!only(chord, { ctrl: true, shift: true }) && !isWindowsClipboardChord(chord, platform)) return null;
  return key === "c" ? "copy" : "paste";
}

function copyAction(chord: TerminalChord, hasSelection: boolean): TerminalKeyAction {
  if (hasSelection) return { kind: "copy", clearSelection: !chord.shiftKey };
  return chord.shiftKey ? { kind: "ignore" } : DEFAULT;
}

function altArrowBytes(key: string, platform: TerminalPlatform): string | null {
  switch (key) {
    case "ArrowLeft":
      return platform === "mac" ? "\x1bb" : "\x1b[1;5D";
    case "ArrowRight":
      return platform === "mac" ? "\x1bf" : "\x1b[1;5C";
    case "ArrowUp":
      return "\x1b[1;5A";
    case "ArrowDown":
      return "\x1b[1;5B";
    default:
      return null;
  }
}

function macLineBytes(key: string): string | null {
  if (key === "ArrowLeft") return "\x01";
  if (key === "ArrowRight") return "\x05";
  return key === "Backspace" ? "\x15" : null;
}

function ctrlWordBytes(key: string, platform: TerminalPlatform): string | null {
  if (key === "Delete") return "\x1bd";
  return platform === "linux" && key === "Backspace" ? "\x17" : null;
}

function isCtrlSlash(chord: TerminalChord): boolean {
  return chord.key === "/" && chord.ctrlKey && !chord.altKey && !chord.metaKey;
}

function editingBytes(chord: TerminalChord, platform: TerminalPlatform): string | null {
  if (isCtrlSlash(chord)) return "\x1f";
  if (only(chord, { alt: true })) return altArrowBytes(chord.key, platform);
  if (platform === "mac") return only(chord, { meta: true }) ? macLineBytes(chord.key) : null;
  return only(chord, { ctrl: true }) ? ctrlWordBytes(chord.key, platform) : null;
}

function editingAction(chord: TerminalChord, platform: TerminalPlatform): TerminalChordAction | null {
  if (editingBytes(chord, platform) === null) return null;
  if (chord.key === "/") return "undo";
  return chord.key === "Backspace" || chord.key === "Delete" ? "delete" : "move";
}

function isFindChord(chord: TerminalChord, key: string, platform: TerminalPlatform): boolean {
  if (key !== "f") return false;
  // Plain Ctrl+F belongs to the program (vim and less page forward, readline
  // moves a character), so Windows and Linux use Ctrl+Shift+F, as Windows
  // Terminal and GNOME Terminal do.
  return platform === "mac" ? only(chord, { meta: true }) : only(chord, { ctrl: true, shift: true });
}

export function terminalChordAction(chord: TerminalChord, platform: TerminalPlatform): TerminalChordAction | null {
  const key = keyName(chord);
  if (key === "F10" && only(chord, { shift: true })) return "menu";
  if (platform === "mac" && key === "k" && only(chord, { meta: true })) return "clear";
  if (isFindChord(chord, key, platform)) return "find";
  return clipboardChord(chord, key, platform) ?? editingAction(chord, platform);
}

export function routeTerminalKey(event: TerminalKeyEvent, ctx: TerminalKeyContext): TerminalKeyAction {
  if (event.type !== "keydown") return DEFAULT;
  // IME composition (including its Enter) and keyCode 229 belong to the IME.
  if (event.isComposing || event.keyCode === 229) return DEFAULT;
  const action = terminalChordAction(event, ctx.platform);
  if (action === "clear") return { kind: "clear" };
  if (action === "menu") return { kind: "app" };
  if (ctx.isAppShortcut(event)) return { kind: "app" };
  if (action === "copy") return copyAction(event, ctx.hasSelection);
  if (action === "find" || action === "paste") return { kind: action };
  if (event.key === "Enter" && only(event, { shift: true })) return send(shiftEnterBytes(ctx));
  const data = action ? editingBytes(event, ctx.platform) : null;
  if (data !== null) return send(data);
  return ctx.platform === "mac" && event.metaKey ? { kind: "app" } : DEFAULT;
}

export function isTerminalKey(event: TerminalKeyEvent, platform: TerminalPlatform): boolean {
  if (MODIFIER_KEYS.has(event.key)) return false;
  if (event.metaKey) return terminalChordAction(event, platform) !== null;
  if (NAMED_TERMINAL_KEYS.has(event.key) || FUNCTION_KEY.test(event.key)) return true;
  if (event.key.length !== 1) return false;
  if (event.ctrlKey && !event.altKey) {
    if (LETTER.test(event.key)) return !event.shiftKey;
    return CTRL_SYMBOLS.has(event.key);
  }
  return true;
}

/**
 * Whether Ctrl, alone, turns this key into something a program reads: a
 * control character (Ctrl+K kills the line in readline and nano) or a named
 * key (vim moves between tabs on Ctrl+PageDown). Off macOS an app shortcut
 * bound to one of these gives way to a focused terminal.
 */
export function isCtrlTerminalKey(event: TerminalKeyEvent): boolean {
  if (!event.ctrlKey || event.altKey || event.metaKey) return false;
  if (event.key.length === 1) {
    if (LETTER.test(event.key)) return !event.shiftKey;
    return CTRL_SYMBOLS.has(event.key);
  }
  return !event.shiftKey && (NAMED_TERMINAL_KEYS.has(event.key) || FUNCTION_KEY.test(event.key));
}

export function terminalClaimsKey(event: TerminalKeyEvent, ctx: TerminalKeyContext): boolean {
  const action = routeTerminalKey(event, ctx);
  if (action.kind === "app") return false;
  if (action.kind !== "default") return true;
  return isTerminalKey(event, ctx.platform);
}

function closestFrom(target: EventTarget | null, selector: string): Element | null {
  const element = target as Partial<Pick<Element, "closest">> | null;
  return typeof element?.closest === "function" ? element.closest(selector) : null;
}

/** Whether the event target is inside an xterm (its helper textarea). */
export function isTerminalTarget(target: EventTarget | null): boolean {
  return closestFrom(target, ".xterm") !== null;
}

export function isInsideTerminalDock(target: EventTarget | null): boolean {
  return closestFrom(target, `[${TERMINAL_DOCK_ATTRIBUTE}]`) !== null;
}
