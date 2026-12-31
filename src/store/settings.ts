import { create, type StateCreator } from "zustand";
import { appFontSizeOf } from "@/lib/app-font-sizes";
import { readString, removeKey, writeString } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";
import type { EditorColorId } from "@oleafly/editor/color-roles";
import { EDITOR_BLOCK_RAILS, type EditorBlockRail } from "@oleafly/editor/block-rail";
import { EDITOR_CURSOR_BLINKING, type EditorCursorBlinking } from "@oleafly/editor/cursor-blink";
import { EDITOR_CURSOR_HEIGHTS, type EditorCursorHeight } from "@oleafly/editor/cursor-height";
import {
  isEditorThemeId,
  validateEditorColors,
  normalizeEditorColor,
  type EditorColorKey,
  type EditorColorSettings,
  type EditorThemeExport,
  type EditorThemeId,
} from "@/lib/editor-themes";
import type { Theme } from "@/lib/theme";
import { DEFAULT_THEME_PRESET, findThemePreset, readThemePresetId, THEME_PRESET_STORAGE_KEYS } from "@/lib/theme-presets";
import { COMMENT_COLOR_STORAGE_KEY, type CommentColor, readCommentColor } from "@/lib/comment-color";
import { PEER_NAME_MODES, type PeerNameMode, type PeerNameModeSource } from "@/lib/peer-name-modes";
import { sanitizeLintRuleNames } from "@/lib/proofreading/lint-profile";
import { forgetRuleSuppressedHere } from "@/lib/proofreading/ignored";
import {
  fontFamilyName,
  primaryFontFamily,
  withoutControlCharacters,
} from "@/lib/font-families";
import {
  NOTES_APPEARANCE_DEFAULTS,
  NOTES_APPEARANCE_STORAGE_KEYS,
  normalizeNotesSetting,
  readNotesAppearance,
  type NotesAppearance,
  type NotesAppearanceKey,
} from "@/lib/notes-appearance";
import { TEXT_LINE_HEIGHTS } from "@/lib/text-appearance";
import {
  FOLDER_LOOK_DEFAULTS,
  FOLDER_LOOK_STORAGE_KEYS,
  type FolderLook,
  readFolderLook,
} from "@/lib/folder-look";
import {
  VISUAL_APPEARANCE_DEFAULTS,
  VISUAL_APPEARANCE_STORAGE_KEYS,
  normalizeVisualSetting,
  readVisualAppearance,
  type VisualAppearance,
  type VisualAppearanceKey,
} from "@/lib/visual-appearance";
import { NOTES_PERIODIC_DEFAULTS, NOTES_PERIODIC_KEY, normalizePeriodic, type NotesPeriodic, type PeriodicKind, type PeriodicNoteSettings, readPeriodic, type WeekStartSetting } from "@/lib/notes-periodic";

const SETTINGS_SECTIONS = new Set([
  "general",
  "appearance",
  "dictionary",
  "snippets",
  "data",
  "ai",
  "research",
  "engine",
  "downloads",
  "integrations",
  "collaboration",
  "shortcuts",
  "experimentation",
  "help",
]);

export type ViewMode = "split" | "editor" | "pdf";
export type LayoutPreset =
  | "editor-preview-ai"
  | "editor-preview"
  | "editor-ai"
  | "preview-ai"
  | "editor-only"
  | "preview-only"
  | "ai-only";

export function layoutPresetViewMode(preset: LayoutPreset): ViewMode {
  if (preset === "editor-preview-ai" || preset === "editor-preview") return "split";
  if (preset === "editor-ai" || preset === "editor-only" || preset === "ai-only") return "editor";
  return "pdf";
}

export function layoutPresetWantsAi(preset: LayoutPreset): boolean {
  return (
    preset === "editor-preview-ai" ||
    preset === "editor-ai" ||
    preset === "preview-ai" ||
    preset === "ai-only"
  );
}

export function layoutPresetHidesWorkspace(preset: LayoutPreset): boolean {
  return preset === "ai-only";
}

export type RailTab =
  | "files"
  | "notes"
  | "search"
  | "source"
  | "review"
  | "preflight"
  | "refs"
  | "research"
  | "collab"
  | "comments"
  | "chat"
  | "mcp";

export type DockPlacement = "left" | "right" | "bottom";
export type BackgroundPattern = "dots" | "grid" | "none";
export type HomeProjectLayout = "grid" | "list";
export type OverleafDeletes = "ask" | "always" | "never";
export const PDF_DARK_MODES = ["off", "on", "follow"] as const;
export type PdfDarkMode = (typeof PDF_DARK_MODES)[number];
const PDF_DARK_MODE_STORAGE_KEY = "oleafly.pdf.darkMode";
export const PREVIEW_OPENS_ON = ["pdf", "live"] as const;
export type PreviewOpensOn = (typeof PREVIEW_OPENS_ON)[number];
const PREVIEW_OPENS_ON_STORAGE_KEY = "oleafly.preview.opensOn";
const HTML_DARK_MODE_STORAGE_KEY = "oleafly.html.darkMode";
type FileMarkers = "icons" | "badges";
export type GrammarDialect =
  | "american"
  | "british"
  | "australian"
  | "canadian"
  | "indian";
import { isLocalePreference, type LocalePreference } from "@oleafly/i18n-contract";
import { i18n } from "@/i18n";
import { changeLocalePreference } from "@/i18n/desktop";

export const DEFAULT_DICTIONARY_LOCALE = "en_US";
const DICTIONARY_LOCALE_ID = /^[a-z]{2,3}(?:_[A-Za-z]{2,4})?$/u;
export function readDictionaryLocale(raw: string): string {
  const normalized = raw.trim().replace("-", "_");
  return DICTIONARY_LOCALE_ID.test(normalized)
    ? normalized
    : DEFAULT_DICTIONARY_LOCALE;
}
export type { EditorThemeId } from "@/lib/editor-themes";
export type TerminalCursorStyle = "block" | "underline" | "bar";
export type ExternalTerminalId =
  | "mac-terminal"
  | "iterm"
  | "windows-terminal"
  | "powershell"
  | "cmd"
  | "x-terminal-emulator"
  | "gnome-terminal"
  | "konsole";
export type TerminalOpenWith = "builtin" | ExternalTerminalId;
export const TERMINAL_OPEN_WITH_IDS: readonly TerminalOpenWith[] = [
  "builtin",
  "mac-terminal",
  "iterm",
  "windows-terminal",
  "powershell",
  "cmd",
  "x-terminal-emulator",
  "gnome-terminal",
  "konsole",
];
export type TerminalShellId = "auto" | "pwsh" | "powershell" | "cmd" | "gitBash" | "wsl" | "custom";
export const TERMINAL_SHELL_IDS: readonly TerminalShellId[] = [
  "auto",
  "pwsh",
  "powershell",
  "cmd",
  "gitBash",
  "wsl",
  "custom",
];
export type TerminalShiftEnter = "newline" | "enter";
export const TERMINAL_SHIFT_ENTER_OPTIONS: readonly TerminalShiftEnter[] = ["newline", "enter"];
export const TERMINAL_SCROLLBACK_OPTIONS = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000] as const;
export const TERMINAL_SHELL_PATH_MAX_LENGTH = 1024;
export type TerminalColorThemeId =
  | "system"
  | "dark"
  | "light"
  | "one-dark"
  | "one-light"
  | "dracula"
  | "catppuccin-mocha"
  | "catppuccin-latte"
  | "tokyo-night"
  | "nord"
  | "github-dark"
  | "solarized-dark"
  | "solarized-light";
export interface TerminalThemeColors {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  selectionForeground: string;
  selectionInactiveBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface TerminalColorTheme {
  id: TerminalColorThemeId;
  name: string;
  appearance: "dark" | "light" | "system";
  colors: TerminalThemeColors;
}

function palette(
  base: Pick<
    TerminalThemeColors,
    "background" | "foreground" | "cursor" | "selectionBackground"
  >,
  ansi: [
    string, string, string, string, string, string, string, string,
    string, string, string, string, string, string, string, string,
  ],
): TerminalThemeColors {
  const [
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
  ] = ansi;
  return {
    ...base,
    cursorAccent: base.background,
    selectionForeground: base.foreground,
    selectionInactiveBackground: base.selectionBackground,
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
  };
}

export const TERMINAL_COLOR_THEMES: Record<TerminalColorThemeId, TerminalColorTheme> = {
  system: {
    id: "system",
    get name() { return i18n.t(($) => $.core.themes.matchApp); },
    appearance: "system",
    colors: palette(
      { background: "#1e1e1e", foreground: "#f2f2f2", cursor: "#ffffff", selectionBackground: "#264f78" },
      ["#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5",
       "#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff"],
    ),
  },
  dark: {
    appearance: "dark",
    id: "dark",
    name: "Dark",
    colors: {
      background: "#1e1e1e",
      foreground: "#f2f2f2",
      cursor: "#ffffff",
      cursorAccent: "#1e1e1e",
      selectionBackground: "#264f78",
      selectionForeground: "#ffffff",
      selectionInactiveBackground: "#3a3d41",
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
    id: "light",
    name: "Light",
    appearance: "light",
    colors: {
      background: "#ffffff",
      foreground: "#1f2328",
      cursor: "#1f2328",
      cursorAccent: "#ffffff",
      selectionBackground: "#add6ff",
      selectionForeground: "#1f2328",
      selectionInactiveBackground: "#d7e7f7",
      black: "#24292f",
      red: "#cf222e",
      green: "#1a7f37",
      yellow: "#9a6700",
      blue: "#0969da",
      magenta: "#8250df",
      cyan: "#1b7c83",
      white: "#6e7781",
      brightBlack: "#57606a",
      brightRed: "#a40e26",
      brightGreen: "#2da44e",
      brightYellow: "#bf8700",
      brightBlue: "#218bff",
      brightMagenta: "#a475f9",
      brightCyan: "#3192aa",
      brightWhite: "#24292f",
    },
  },
  "one-dark": {
    id: "one-dark",
    name: "One Dark",
    appearance: "dark",
    colors: palette(
      { background: "#282c34", foreground: "#abb2bf", cursor: "#528bff", selectionBackground: "#3e4451" },
      ["#3f4451", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#d7dae0",
       "#4f5666", "#ff7b86", "#b1e18b", "#ffd68a", "#67cdff", "#e48bff", "#63d4e0", "#ffffff"],
    ),
  },
  "one-light": {
    id: "one-light",
    name: "One Light",
    appearance: "light",
    colors: palette(
      { background: "#fafafa", foreground: "#383a42", cursor: "#526eff", selectionBackground: "#e5e5e6" },
      ["#383a42", "#e45649", "#50a14f", "#c18401", "#4078f2", "#a626a4", "#0184bc", "#a0a1a7",
       "#4f525e", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#ffffff"],
    ),
  },
  dracula: {
    id: "dracula",
    name: "Dracula",
    appearance: "dark",
    colors: palette(
      { background: "#282a36", foreground: "#f8f8f2", cursor: "#f8f8f2", selectionBackground: "#44475a" },
      ["#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6", "#8be9fd", "#f8f8f2",
       "#6272a4", "#ff6e6e", "#69ff94", "#ffffa5", "#d6acff", "#ff92df", "#a4ffff", "#ffffff"],
    ),
  },
  "catppuccin-mocha": {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    appearance: "dark",
    colors: palette(
      { background: "#1e1e2e", foreground: "#cdd6f4", cursor: "#f5e0dc", selectionBackground: "#45475a" },
      ["#45475a", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#bac2de",
       "#585b70", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#a6adc8"],
    ),
  },
  "catppuccin-latte": {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    appearance: "light",
    colors: palette(
      { background: "#eff1f5", foreground: "#4c4f69", cursor: "#dc8a78", selectionBackground: "#ccd0da" },
      ["#5c5f77", "#d20f39", "#40a02b", "#df8e1d", "#1e66f5", "#ea76cb", "#179299", "#acb0be",
       "#6c6f85", "#d20f39", "#40a02b", "#df8e1d", "#1e66f5", "#ea76cb", "#179299", "#bcc0cc"],
    ),
  },
  "tokyo-night": {
    id: "tokyo-night",
    name: "Tokyo Night",
    appearance: "dark",
    colors: palette(
      { background: "#1a1b26", foreground: "#c0caf5", cursor: "#c0caf5", selectionBackground: "#33467c" },
      ["#15161e", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#a9b1d6",
       "#414868", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#c0caf5"],
    ),
  },
  nord: {
    id: "nord",
    name: "Nord",
    appearance: "dark",
    colors: palette(
      { background: "#2e3440", foreground: "#d8dee9", cursor: "#d8dee9", selectionBackground: "#434c5e" },
      ["#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0",
       "#4c566a", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#8fbcbb", "#eceff4"],
    ),
  },
  "github-dark": {
    id: "github-dark",
    name: "GitHub Dark",
    appearance: "dark",
    colors: palette(
      { background: "#0d1117", foreground: "#e6edf3", cursor: "#e6edf3", selectionBackground: "#264f78" },
      ["#484f58", "#ff7b72", "#3fb950", "#d29922", "#58a6ff", "#bc8cff", "#39c5cf", "#b1bac4",
       "#6e7681", "#ffa198", "#56d364", "#e3b341", "#79c0ff", "#d2a8ff", "#56d4dd", "#ffffff"],
    ),
  },
  "solarized-dark": {
    id: "solarized-dark",
    name: "Solarized Dark",
    appearance: "dark",
    colors: palette(
      { background: "#002b36", foreground: "#839496", cursor: "#93a1a1", selectionBackground: "#073642" },
      ["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5",
       "#586e75", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3"],
    ),
  },
  "solarized-light": {
    id: "solarized-light",
    name: "Solarized Light",
    appearance: "light",
    colors: palette(
      { background: "#fdf6e3", foreground: "#657b83", cursor: "#586e75", selectionBackground: "#eee8d5" },
      ["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5",
       "#586e75", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3"],
    ),
  },
};

export const DEFAULT_TERMINAL_FONT_FAMILY =
  'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

/**
 * Fonts consulted per glyph after the chosen family, so prompt/ls icons from
 * Nerd Fonts (Powerlevel10k, Starship, eza, lsd) render whichever one the
 * user happens to have installed. Missing families are skipped by the browser.
 */
export const TERMINAL_GLYPH_FALLBACK_FONTS = [
  '"MesloLGS NF"',
  '"MesloLGS Nerd Font Mono"',
  '"MesloLGM Nerd Font Mono"',
  '"JetBrainsMono Nerd Font Mono"',
  '"JetBrainsMono NF"',
  '"FiraCode Nerd Font Mono"',
  '"Hack Nerd Font Mono"',
  '"CaskaydiaCove Nerd Font Mono"',
  '"CaskaydiaCove NF"',
  '"SFMono Nerd Font"',
  '"Symbols Nerd Font Mono"',
  '"Symbols Nerd Font"',
].join(", ");

export function withTerminalGlyphFallbacks(fontFamily: string): string {
  const family = fontFamily.trim() || DEFAULT_TERMINAL_FONT_FAMILY;
  if (family.includes("Nerd Font") && family.includes("Symbols")) return family;
  const generic = /,\s*monospace\s*$/iu;
  return generic.test(family)
    ? `${family.replace(generic, "")}, ${TERMINAL_GLYPH_FALLBACK_FONTS}, monospace`
    : `${family}, ${TERMINAL_GLYPH_FALLBACK_FONTS}, monospace`;
}

function ls(k: string, fb: string): string {
  return readString(k) ?? fb;
}

export const LAYOUT_PRESETS: readonly LayoutPreset[] = [
  "editor-preview-ai",
  "editor-preview",
  "editor-ai",
  "preview-ai",
  "editor-only",
  "preview-only",
  "ai-only",
];
const LEGACY_VIEW_MODE_TO_PRESET: Record<string, LayoutPreset> = {
  split: "editor-preview",
  editor: "editor-only",
  pdf: "preview-only",
};

function readDefaultView(raw: string): LayoutPreset {
  if ((LAYOUT_PRESETS as readonly string[]).includes(raw)) return raw as LayoutPreset;
  return LEGACY_VIEW_MODE_TO_PRESET[raw] ?? "editor-only";
}
function readEditorTheme(raw: string): EditorThemeId {
  return isEditorThemeId(raw) ? raw : "system";
}

function readEditorColors(raw: string): EditorColorSettings {
  try {
    return validateEditorColors(JSON.parse(raw));
  } catch {
    return {};
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readNumberInRange(
  raw: string | number,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= minimum && value <= maximum
    ? value
    : fallback;
}
function readTerminalCursorStyle(raw: string): TerminalCursorStyle {
  return raw === "underline" || raw === "bar" ? raw : "block";
}
function readTerminalColorTheme(raw: string): TerminalColorThemeId {
  return raw in TERMINAL_COLOR_THEMES ? (raw as TerminalColorThemeId) : "system";
}
function readTerminalShell(raw: string): TerminalShellId {
  return (TERMINAL_SHELL_IDS as readonly string[]).includes(raw) ? (raw as TerminalShellId) : "auto";
}
function readTerminalShellPath(raw: string): string {
  return raw.trim().slice(0, TERMINAL_SHELL_PATH_MAX_LENGTH);
}
function readTerminalOpenWith(raw: string): TerminalOpenWith {
  return (TERMINAL_OPEN_WITH_IDS as readonly string[]).includes(raw) ? (raw as TerminalOpenWith) : "builtin";
}
function readTerminalShiftEnter(raw: string): TerminalShiftEnter {
  return raw === "enter" ? "enter" : "newline";
}
function readTerminalScrollback(raw: string | number): number {
  const value = Number(raw);
  return (TERMINAL_SCROLLBACK_OPTIONS as readonly number[]).includes(value) ? value : 5_000;
}
function readHexColor(raw: string, fallback: string): string {
  return /^#[\da-f]{6}$/iu.test(raw) ? raw.toLowerCase() : fallback;
}
const GRAMMAR_DIALECT_IDS = new Set<GrammarDialect>([
  "american",
  "british",
  "australian",
  "canadian",
  "indian",
]);
function readGrammarDialect(raw: string): GrammarDialect {
  return GRAMMAR_DIALECT_IDS.has(raw as GrammarDialect)
    ? (raw as GrammarDialect)
    : "american";
}
const saveLs = writeString;

function notifyProofreadingSettingsChanged(
  setting: string,
  settings: { spellcheck: boolean; harper: boolean },
) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("oleafly:proofreading-settings-changed", {
      detail: {
        setting,
        spellcheck: settings.spellcheck,
        harper: settings.harper,
      },
    }),
  );
}

// Font choices offered in Appearance. "" means the app default stack. Names
// apply if installed, otherwise the browser falls back (like VS Code).
export const APP_FONTS: { name: string; value: string }[] = [
  { get name() { return i18n.t(($) => $.core.fonts.systemDefault); }, value: "" },
  { name: "Inter", value: '"Inter", system-ui, sans-serif' },
  { name: "Helvetica Neue", value: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { name: "Segoe UI", value: '"Segoe UI", system-ui, sans-serif' },
  { name: "Georgia (serif)", value: 'Georgia, "Times New Roman", serif' },
];
export const EDITOR_FONTS: { name: string; value: string }[] = [
  { get name() { return i18n.t(($) => $.core.fonts.systemDefault); }, value: "" },
  { name: "JetBrains Mono", value: '"JetBrains Mono", ui-monospace, monospace' },
  { name: "Fira Code", value: '"Fira Code", ui-monospace, monospace' },
  { name: "Cascadia Code", value: '"Cascadia Code", ui-monospace, monospace' },
  { name: "SF Mono", value: '"SF Mono", ui-monospace, monospace' },
  { name: "Menlo", value: "Menlo, Monaco, monospace" },
  { name: "Consolas", value: "Consolas, ui-monospace, monospace" },
];
export const TERMINAL_FONTS: { name: string; value: string }[] = [
  { get name() { return i18n.t(($) => $.core.fonts.terminalDefault); }, value: DEFAULT_TERMINAL_FONT_FAMILY },
  { name: "MesloLGS Nerd Font (Powerlevel10k)", value: '"MesloLGS NF", "MesloLGS Nerd Font Mono", ui-monospace, monospace' },
  { name: "JetBrainsMono Nerd Font", value: '"JetBrainsMono Nerd Font Mono", "JetBrainsMono NF", ui-monospace, monospace' },
  { name: "FiraCode Nerd Font", value: '"FiraCode Nerd Font Mono", "FiraCode NF", ui-monospace, monospace' },
  { name: "Hack Nerd Font", value: '"Hack Nerd Font Mono", ui-monospace, monospace' },
  { name: "CaskaydiaCove Nerd Font", value: '"CaskaydiaCove Nerd Font Mono", "CaskaydiaCove NF", ui-monospace, monospace' },
  ...EDITOR_FONTS.filter(({ value }) => value),
];

export const EDITOR_THEMES: { id: EditorThemeId; name: string }[] = [
  { id: "system", get name() { return i18n.t(($) => $.core.themes.matchApp); } },
  { id: "linear", name: "Linear" },
  { id: "github-dark", name: "GitHub Dark" },
  { id: "dracula", name: "Dracula" },
  { id: "nord", name: "Nord" },
  { id: "tokyo-night", name: "Tokyo Night" },
  { id: "rose-pine", name: "Rosé Pine" },
  { id: "catppuccin", name: "Catppuccin" },
  { id: "one-dark", name: "One Dark" },
  { id: "paper", name: "Paper" },
  { id: "one-light", name: "One Light" },
];

export const ACCENTS: { id: string; name: string; color: string }[] = [
  { id: "blue", get name() { return i18n.t(($) => $.core.accents.blue); }, color: "#2563eb" },
  { id: "green", get name() { return i18n.t(($) => $.core.accents.green); }, color: "#0b8842" },
  { id: "purple", get name() { return i18n.t(($) => $.core.accents.purple); }, color: "#7c3aed" },
  { id: "rose", get name() { return i18n.t(($) => $.core.accents.rose); }, color: "#db2777" },
  { id: "orange", get name() { return i18n.t(($) => $.core.accents.orange); }, color: "#ea580c" },
  { id: "teal", get name() { return i18n.t(($) => $.core.accents.teal); }, color: "#0d9488" },
];

const LATEX_OUTPUT_PATTERNS: readonly string[] = [
  "*.aux",
  "*.log",
  "*.toc",
  "*.out",
  "*.fls",
  "*.fdb_latexmk",
  "*.synctex.gz",
  "*.dvi",
  "*.lof",
  "*.lot",
  "*.bit",
  "*.idx",
  "*.glo",
  "*.bbl",
  "*.blg",
  "*.ilg",
  "*.ind",
  "*.glg",
  "*.gls",
  "*.acr",
  "*.alg",
  "*.xdy",
  "*.xdv",
  "*.snm",
  "*.nav",
  "*.vrb",
  "*.bcf",
  "*.run.xml",
  "*.spl",
];

export const DEFAULT_HIDDEN_FILE_PATTERNS = [
  ...LATEX_OUTPUT_PATTERNS,
  "*.gz",
  "*.bak",
  "*.sav",
  "*.tmp",
  "*~",
  "*.swp",
  "*.swo",
  ".git",
  ".DS_Store",
  ".gitignore",
  "node_modules",
  ".next",
] as const;

function readLintRuleNames(raw: string): string[] {
  try {
    return sanitizeLintRuleNames(JSON.parse(raw));
  } catch {
    return [];
  }
}

function readHiddenFilePatterns(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_HIDDEN_FILE_PATTERNS];
    return [
      ...new Set(
        parsed
          .filter((value): value is string => typeof value === "string")
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ];
  } catch {
    return [...DEFAULT_HIDDEN_FILE_PATTERNS];
  }
}

function filePatternRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/gu, String.raw`\$&`);
  return new RegExp(`^${escaped.replaceAll("*", ".*").replaceAll("?", ".")}$`, "u");
}

interface CompiledFilePatterns {
  names: ReadonlySet<string>;
  suffixes: readonly string[];
  segmentExpressions: readonly RegExp[];
  pathExpressions: readonly RegExp[];
}

const compiledFilePatterns = new WeakMap<readonly string[], CompiledFilePatterns>();

const WILDCARD = /[*?]/u;

function compileFilePatterns(patterns: readonly string[]): CompiledFilePatterns {
  const known = compiledFilePatterns.get(patterns);
  if (known) return known;
  const names = new Set<string>();
  const suffixes: string[] = [];
  const segmentExpressions: RegExp[] = [];
  const pathExpressions: RegExp[] = [];
  for (const rawPattern of patterns) {
    const pattern = rawPattern.trim().replaceAll("\\", "/");
    if (!pattern) continue;
    if (pattern.includes("/")) pathExpressions.push(filePatternRegex(pattern));
    else if (!WILDCARD.test(pattern)) names.add(pattern);
    else if (pattern.startsWith("*") && !WILDCARD.test(pattern.slice(1))) suffixes.push(pattern.slice(1));
    else segmentExpressions.push(filePatternRegex(pattern));
  }
  const compiled = { names, suffixes, segmentExpressions, pathExpressions };
  compiledFilePatterns.set(patterns, compiled);
  return compiled;
}

function segmentIsHidden(segment: string, compiled: CompiledFilePatterns): boolean {
  return (
    compiled.names.has(segment) ||
    compiled.suffixes.some((suffix) => segment.endsWith(suffix)) ||
    compiled.segmentExpressions.some((expression) => expression.test(segment))
  );
}

const TEX_SOURCE_EXTENSIONS = ["tex", "ltx", "latex", "dtx"] as const;
const patternsBesideLatexOutput = new WeakMap<readonly string[], readonly string[]>();

function patternsMatch(normalized: string, patterns: readonly string[]): boolean {
  const compiled = compileFilePatterns(patterns);
  return (
    normalized.split("/").some((segment) => segment !== "" && segmentIsHidden(segment, compiled)) ||
    compiled.pathExpressions.some((expression) => expression.test(normalized))
  );
}

function withoutLatexOutputPatterns(patterns: readonly string[]): readonly string[] {
  let other = patternsBesideLatexOutput.get(patterns);
  if (!other) {
    other = patterns.filter((pattern) => !LATEX_OUTPUT_PATTERNS.includes(pattern));
    patternsBesideLatexOutput.set(patterns, other);
  }
  return other;
}

export function fileTreePathIsHidden(
  path: string,
  patterns: readonly string[],
  projectFiles?: ReadonlySet<string>,
): boolean {
  const normalized = path.replaceAll("\\", "/").replace(/^\.\//u, "");
  if (!patternsMatch(normalized, patterns)) return false;
  const output = LATEX_OUTPUT_PATTERNS.find((pattern) => normalized.endsWith(pattern.slice(1)));
  if (!projectFiles || !output || patternsMatch(normalized, withoutLatexOutputPatterns(patterns))) return true;
  const stem = normalized.slice(0, normalized.length - output.length + 1);
  return TEX_SOURCE_EXTENSIONS.some((extension) => projectFiles.has(`${stem}.${extension}`));
}

export const GRAMMAR_DIALECTS: {
  id: GrammarDialect;
  name: string;
}[] = [
  { id: "american", name: "English (US)" },
  { id: "british", name: "English (UK)" },
  { id: "australian", name: "English (Australia)" },
  { id: "canadian", name: "English (Canada)" },
  { id: "indian", name: "English (India)" },
];

export type EditorKeymapMode = "default" | "vim" | "emacs";

export const EDITOR_KEYMAP_MODES: readonly EditorKeymapMode[] = [
  "default",
  "vim",
  "emacs",
];

export type EditorLineHeightPreset = "compact" | "normal" | "wide";

export type EditorLineHeight = EditorLineHeightPreset | "custom";

export const EDITOR_LINE_HEIGHTS: Readonly<Record<EditorLineHeightPreset, number>> = {
  compact: 1.4,
  normal: 1.7,
  wide: 2,
};

export const EDITOR_LINE_HEIGHT_OPTIONS: readonly EditorLineHeight[] = [
  "compact",
  "normal",
  "wide",
  "custom",
];

export const EDITOR_CUSTOM_LINE_HEIGHT = { min: 1, max: 3, step: 0.05 } as const;

export function clampEditorLineHeight(value: number): number {
  if (!Number.isFinite(value)) return EDITOR_LINE_HEIGHTS.normal;
  const { min, max } = EDITOR_CUSTOM_LINE_HEIGHT;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

export function editorLineHeightValue(choice: EditorLineHeight, custom: number): number {
  return choice === "custom" ? clampEditorLineHeight(custom) : EDITOR_LINE_HEIGHTS[choice];
}

export type EditorLetterSpacingPreset = "normal" | "slight" | "wide" | "wider";

export type EditorLetterSpacing = EditorLetterSpacingPreset | "custom";

export const EDITOR_LETTER_SPACINGS: Readonly<Record<EditorLetterSpacingPreset, number>> = {
  normal: 0,
  slight: 0.5,
  wide: 1,
  wider: 1.5,
};

export const EDITOR_LETTER_SPACING_OPTIONS: readonly EditorLetterSpacing[] = [
  "normal",
  "slight",
  "wide",
  "wider",
  "custom",
];

export const EDITOR_CUSTOM_LETTER_SPACING = { min: 0, max: 4, step: 0.1 } as const;

export function clampEditorLetterSpacing(value: number): number {
  if (!Number.isFinite(value)) return EDITOR_LETTER_SPACINGS.normal;
  const { min, max } = EDITOR_CUSTOM_LETTER_SPACING;
  return Math.round(Math.min(max, Math.max(min, value)) * 100) / 100;
}

export function editorLetterSpacingValue(choice: EditorLetterSpacing, custom: number): number {
  return choice === "custom" ? clampEditorLetterSpacing(custom) : EDITOR_LETTER_SPACINGS[choice];
}

export const APP_ZOOM_LEVELS: readonly number[] = [80, 90, 100, 110, 125, 150, 175, 200];

export const APP_ZOOM_RANGE = { min: 80, max: 200, step: 5 } as const;

export function appZoomLevel(value: unknown): number {
  const level = Number(value);
  if (!Number.isFinite(level) || level <= 0) return 100;
  const { min, max, step } = APP_ZOOM_RANGE;
  return Math.round(Math.min(max, Math.max(min, level)) / step) * step;
}

export const APP_ZOOM_STORAGE_KEY = "oleafly.appZoom";

export function storedAppZoom(): number {
  return appZoomLevel(ls(APP_ZOOM_STORAGE_KEY, "100"));
}

export const APP_ICONS = [
  { id: "classic", src: "/app-icon/classic.png", quill: ["#34B44A"] },
  { id: "pastel", src: "/app-icon/pastel.png", quill: ["#67E8F9", "#A78BFA", "#F472B6", "#FBBF24"] },
  { id: "blue", src: "/app-icon/blue.png", quill: ["#2F6FDB"] },
  { id: "light", src: "/app-icon/light.png", quill: ["#2F6FDB"] },
  {
    id: "prism",
    src: "/app-icon/prism.png",
    quill: ["#FF3B30", "#FF9500", "#FFCC00", "#34C759", "#00B8D9", "#2F6FDB", "#8E44EF"],
  },
  { id: "iridescent", src: "/app-icon/iridescent.png", quill: ["#22D3EE", "#3B82F6", "#8B5CF6", "#EC4899"] },
  { id: "ocean", src: "/app-icon/ocean.png", quill: ["#06B6D4", "#2563EB", "#1E3A8A"] },
  { id: "mint", src: "/app-icon/mint.png", quill: ["#2DD4BF", "#0EA5E9", "#3B82F6"] },
  { id: "aurora", src: "/app-icon/aurora.png", quill: ["#22D3EE", "#34D399", "#84CC16"] },
  { id: "sunset", src: "/app-icon/sunset.png", quill: ["#F59E0B", "#F43F5E", "#A855F7"] },
  { id: "coral", src: "/app-icon/coral.png", quill: ["#FDBA74", "#FB7185", "#E11D48"] },
] as const;

export type AppIconId = (typeof APP_ICONS)[number]["id"];

export const APP_ICON_IDS: readonly AppIconId[] = APP_ICONS.map((icon) => icon.id);

export function readAppIcon(value: unknown): AppIconId {
  return APP_ICON_IDS.find((id) => id === value) ?? "classic";
}

export function appIconSource(id: AppIconId): string {
  return (APP_ICONS.find((icon) => icon.id === id) ?? APP_ICONS[0]).src;
}

export function appIconQuill(id: AppIconId): readonly string[] {
  return (APP_ICONS.find((icon) => icon.id === id) ?? APP_ICONS[0]).quill;
}

export const EDITOR_FONT_SIZES: readonly number[] = [11, 12, 13, 14, 15, 16, 18, 20, 24];

export const EDITOR_FONT_SIZE_RANGE = { min: 6, max: 100, step: 1 } as const;

export function clampEditorFontSize(value: number): number {
  if (!Number.isFinite(value)) return 13;
  const { min, max } = EDITOR_FONT_SIZE_RANGE;
  return Math.round(Math.min(max, Math.max(min, value)) * 10) / 10;
}

export const EDITOR_CURSOR_WIDTH_RANGE = { min: 1, max: 3, step: 1 } as const;

export { EDITOR_CURSOR_BLINKING, EDITOR_CURSOR_HEIGHTS, type EditorCursorBlinking, type EditorCursorHeight };
export { EDITOR_BLOCK_RAILS, type EditorBlockRail } from "@oleafly/editor/block-rail";

export type EditorSurface = "light" | "dark";

export const EDITOR_SURFACES: readonly EditorSurface[] = ["light", "dark"];

export const EDITOR_TAB_SIZE_RANGE = { min: 1, max: 8, step: 1 } as const;

function wholeIn(range: Readonly<{ min: number; max: number; step: number }>, value: number, fallback: number): number {
  return Number.isInteger(value) && value >= range.min && value <= range.max && (value - range.min) % range.step === 0
    ? value
    : fallback;
}

export const EDITOR_MODE_SWITCH_STYLES = ["labels", "icons", "both"] as const;

export type EditorModeSwitchStyle = (typeof EDITOR_MODE_SWITCH_STYLES)[number];

export type FileMoveReferences = "ask" | "always" | "never";

export const FILE_MOVE_REFERENCE_OPTIONS: readonly FileMoveReferences[] = [
  "ask",
  "always",
  "never",
];

export const LATEX_FORMATTER_LINE_WIDTH_RANGE = { min: 60, max: 160, step: 10 } as const;

export const LATEX_FORMATTER_INDENT_RANGE = { min: 1, max: 8, step: 1 } as const;

export const TYPST_FORMATTER_LINE_WIDTH_RANGE = { min: 40, max: 200, step: 10 } as const;

export const TYPST_FORMATTER_INDENT_RANGE = { min: 1, max: 8, step: 1 } as const;

interface SettingsState extends FolderLook {
  editorKeymap: EditorKeymapMode;
  setEditorKeymap: (v: EditorKeymapMode) => void;
  vim: boolean;
  toggleVim: () => void;
  editorTabSize: number;
  setEditorTabSize: (v: number) => void;
  editorLineWrap: boolean;
  setEditorLineWrap: (v: boolean) => void;
  editorLineHeight: EditorLineHeight;
  setEditorLineHeight: (v: EditorLineHeight) => void;
  editorCustomLineHeight: number;
  setEditorCustomLineHeight: (v: number) => void;
  editorLetterSpacing: EditorLetterSpacing;
  setEditorLetterSpacing: (v: EditorLetterSpacing) => void;
  editorCustomLetterSpacing: number;
  setEditorCustomLetterSpacing: (v: number) => void;
  editorCursorWidth: number;
  setEditorCursorWidth: (v: number) => void;
  editorCursorHeight: EditorCursorHeight;
  setEditorCursorHeight: (v: EditorCursorHeight) => void;
  editorCursorColorLight: string;
  editorCursorColorDark: string;
  setEditorCursorColor: (surface: EditorSurface, v: string) => void;
  editorAutocomplete: boolean;
  setEditorAutocomplete: (v: boolean) => void;
  editorAutoCloseBrackets: boolean;
  setEditorAutoCloseBrackets: (v: boolean) => void;
  editorAutoCloseMath: boolean;
  setEditorAutoCloseMath: (v: boolean) => void;
  editorGroupScripts: boolean;
  setEditorGroupScripts: (v: boolean) => void;
  scrollSync: boolean;
  setScrollSync: (v: boolean) => void;
  editorMathTabOut: boolean;
  setEditorMathTabOut: (v: boolean) => void;
  editorMathCells: boolean;
  setEditorMathCells: (v: boolean) => void;
  editorGrowBrackets: boolean;
  setEditorGrowBrackets: (v: boolean) => void;
  editorScriptOperators: boolean;
  setEditorScriptOperators: (v: boolean) => void;
  editorAutoCloseEnvironments: boolean;
  setEditorAutoCloseEnvironments: (v: boolean) => void;
  editorGhostCompletion: boolean;
  setEditorGhostCompletion: (v: boolean) => void;
  snippetsInList: boolean;
  setSnippetsInList: (v: boolean) => void;
  snippetsTab: boolean;
  setSnippetsTab: (v: boolean) => void;
  snippetsAuto: boolean;
  setSnippetsAuto: (v: boolean) => void;
  snippetsHint: boolean;
  setSnippetsHint: (v: boolean) => void;
  snippetAutoNoteShown: boolean;
  setSnippetAutoNoteShown: (v: boolean) => void;
  snippetFastMathTipShown: boolean;
  setSnippetFastMathTipShown: (v: boolean) => void;
  editorCursorBlinking: EditorCursorBlinking;
  setEditorCursorBlinking: (v: EditorCursorBlinking) => void;
  collaboratorNames: PeerNameMode;
  setCollaboratorNames: (v: PeerNameMode) => void;
  editorHighlightCurrentLine: boolean;
  setEditorHighlightCurrentLine: (v: boolean) => void;
  editorStickyScroll: boolean;
  setEditorStickyScroll: (v: boolean) => void;
  editorBlockRail: EditorBlockRail;
  setEditorBlockRail: (v: EditorBlockRail) => void;
  editorChangeMarks: boolean;
  setEditorChangeMarks: (v: boolean) => void;
  editorIndentGuides: boolean;
  setEditorIndentGuides: (v: boolean) => void;
  editorBracketColors: boolean;
  setEditorBracketColors: (v: boolean) => void;
  editorMinimap: boolean;
  setEditorMinimap: (v: boolean) => void;
  editorMathPreview: boolean;
  setEditorMathPreview: (v: boolean) => void;
  editorKeepVisualMode: boolean;
  setEditorKeepVisualMode: (v: boolean) => void;
  editorModeSwitchStyle: EditorModeSwitchStyle;
  setEditorModeSwitchStyle: (v: EditorModeSwitchStyle) => void;
  fileMoveReferences: FileMoveReferences;
  setFileMoveReferences: (v: FileMoveReferences) => void;
  zenFullScreen: boolean;
  setZenFullScreen: (v: boolean) => void;
  zenShowPdfOnCompile: boolean;
  setZenShowPdfOnCompile: (v: boolean) => void;
  latexFormatOnSave: boolean;
  setLatexFormatOnSave: (v: boolean) => void;
  latexFormatterWrap: boolean;
  setLatexFormatterWrap: (v: boolean) => void;
  latexFormatterLineWidth: number;
  setLatexFormatterLineWidth: (v: number) => void;
  latexFormatterIndent: number;
  setLatexFormatterIndent: (v: number) => void;
  latexFormatterAlign: boolean;
  setLatexFormatterAlign: (v: boolean) => void;
  typstFormatOnSave: boolean;
  setTypstFormatOnSave: (v: boolean) => void;
  typstFormatterLineWidth: number;
  setTypstFormatterLineWidth: (v: number) => void;
  typstFormatterIndent: number;
  setTypstFormatterIndent: (v: number) => void;
  typstInlayHints: boolean;
  setTypstInlayHints: (v: boolean) => void;
  typstLint: boolean;
  setTypstLint: (v: boolean) => void;
  spellcheck: boolean;
  toggleSpellcheck: () => void;
  harper: boolean;
  setHarper: (v: boolean) => void;
  pdfViewer: PdfViewerKind;
  setPdfViewer: (v: PdfViewerKind) => void;
  pdfViewerCommand: string;
  setPdfViewerCommand: (v: string) => void;
  pdfViewerForGoToPdf: boolean;
  setPdfViewerForGoToPdf: (v: boolean) => void;
  languageTool: boolean;
  setLanguageTool: (v: boolean) => void;
  languageToolServer: string;
  setLanguageToolServer: (v: string) => void;
  languageToolForEnglish: boolean;
  setLanguageToolForEnglish: (v: boolean) => void;
  grammarDialect: GrammarDialect;
  setGrammarDialect: (v: GrammarDialect) => void;
  uiLocalePreference: LocalePreference;
  setUiLocalePreference: (v: LocalePreference) => void;
  dictionaryLocale: string;
  setDictionaryLocale: (v: string) => void;
  showRegionalism: boolean;
  setShowRegionalism: (v: boolean) => void;
  showWordChoice: boolean;
  setShowWordChoice: (v: boolean) => void;
  showPreflightHints: boolean;
  setShowPreflightHints: (v: boolean) => void;
  harperDisabledRules: string[];
  setHarperDisabledRules: (v: readonly string[]) => void;
  disableHarperRule: (rule: string) => void;
  harperEnabledRules: string[];
  setHarperEnabledRules: (v: readonly string[]) => void;
  enableHarperRule: (rule: string) => void;
  offline: boolean;
  setOffline: (v: boolean) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
  newProjectOpen: boolean;
  setNewProjectOpen: (v: boolean) => void;
  wordCountOpen: boolean;
  setWordCountOpen: (v: boolean) => void;
  versioningOpen: boolean;
  openVersioning: () => void;
  closeVersioning: () => void;
  checkpointsRevision: number;
  bumpCheckpointsRevision: () => void;
  checkpointPublishingProjectId: string | null;
  setCheckpointPublishingProjectId: (projectId: string | null) => void;
  searchOpen: boolean;
  searchInitialQuery: string | null;
  setSearchOpen: (v: boolean, query?: string) => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  settingsInitialSection: string | null;
  setSettingsInitialSection: (v: string | null) => void;
  settingsLastSection: string;
  rememberSettingsSection: (section: string) => void;
  settingsLastTabs: Readonly<Record<string, string>>;
  rememberSettingsTab: (section: string, tab: string) => void;
  settingsInitialAppearanceTab: string | null;
  setSettingsInitialAppearanceTab: (v: string | null) => void;
  openSettingsAt: (section: string, appearanceTab?: string | null) => void;
  settingsScrollTarget: string | null;
  setSettingsScrollTarget: (v: string | null) => void;
  viewMode: ViewMode;
  setViewMode: (v: ViewMode) => void;
  revealEditor: () => void;
  workspaceHidden: boolean;
  defaultView: LayoutPreset;
  setDefaultView: (v: LayoutPreset) => void;
  openInTree: boolean;
  setOpenInTree: (v: boolean) => void;
  hoverPreview: boolean;
  setHoverPreview: (v: boolean) => void;
  pdfSyncByDefault: boolean;
  setPdfSyncByDefault: (v: boolean) => void;
  chatFloating: boolean;
  setChatFloating: (v: boolean) => void;
  aiComposerHeight: number;
  setAiComposerHeight: (v: number) => void;
  terminalOpen: boolean;
  setTerminalOpen: (v: boolean) => void;
  dockView: "terminal" | "output";
  toggleTerminal: () => void;
  showActionOutput: () => void;
  assistantOpen: boolean;
  setAssistantOpen: (v: boolean) => void;
  closeDocks: () => void;
  terminalFontSize: number;
  setTerminalFontSize: (v: number) => void;
  terminalFontFamily: string;
  setTerminalFontFamily: (v: string) => void;
  terminalFontWeight: number;
  setTerminalFontWeight: (v: number) => void;
  terminalFontWeightBold: number;
  setTerminalFontWeightBold: (v: number) => void;
  terminalCursorStyle: TerminalCursorStyle;
  setTerminalCursorStyle: (v: TerminalCursorStyle) => void;
  terminalCursorBlink: boolean;
  setTerminalCursorBlink: (v: boolean) => void;
  terminalStartWithProject: boolean;
  setTerminalStartWithProject: (v: boolean) => void;
  terminalColorTheme: TerminalColorThemeId;
  setTerminalColorTheme: (v: TerminalColorThemeId) => void;
  terminalBackground: string;
  setTerminalBackground: (v: string) => void;
  terminalForeground: string;
  setTerminalForeground: (v: string) => void;
  terminalCursorColor: string;
  setTerminalCursorColor: (v: string) => void;
  terminalShell: TerminalShellId;
  setTerminalShell: (v: TerminalShellId) => void;
  terminalShellPath: string;
  setTerminalShellPath: (v: string) => void;
  terminalOpenWith: TerminalOpenWith;
  setTerminalOpenWith: (v: TerminalOpenWith) => void;
  terminalShiftEnter: TerminalShiftEnter;
  setTerminalShiftEnter: (v: TerminalShiftEnter) => void;
  terminalCopyOnSelect: boolean;
  setTerminalCopyOnSelect: (v: boolean) => void;
  /** macOS only: Option sends Meta (ESC prefixes) instead of typing characters. */
  terminalOptionIsMeta: boolean;
  setTerminalOptionIsMeta: (v: boolean) => void;
  terminalScrollback: number;
  setTerminalScrollback: (v: number) => void;
  terminalConfirmClose: boolean;
  setTerminalConfirmClose: (v: boolean) => void;
  editorFontSize: number;
  setEditorFontSize: (v: number) => void;
  appFontSize: number;
  setAppFontSize: (v: number) => void;
  appZoom: number;
  setAppZoom: (v: number) => void;
  appFontFamily: string;
  setAppFontFamily: (v: string) => void;
  alwaysShowScrollbars: boolean;
  setAlwaysShowScrollbars: (v: boolean) => void;
  editorFontFamily: string;
  setEditorFontFamily: (v: string) => void;
  editorCjkFontFamily: string;
  setEditorCjkFontFamily: (v: string) => void;
  editorRtlFontFamily: string;
  setEditorRtlFontFamily: (v: string) => void;
  editorUsesAppFont: boolean;
  setEditorUsesAppFont: (v: boolean) => void;
  editorThemeLight: EditorThemeId;
  editorThemeDark: EditorThemeId;
  setEditorTheme: (mode: Theme, v: EditorThemeId) => void;
  editorColors: EditorColorSettings;
  setEditorColor: (key: EditorColorKey, id: EditorColorId, color: string) => void;
  resetEditorColors: (key: EditorColorKey) => void;
  importEditorThemes: (exported: EditorThemeExport) => void;
  pdfDarkMode: PdfDarkMode;
  setPdfDarkMode: (v: PdfDarkMode) => void;
  htmlDarkMode: PdfDarkMode;
  setHtmlDarkMode: (v: PdfDarkMode) => void;
  hiddenFilePatterns: readonly string[];
  addHiddenFilePattern: (pattern: string) => void;
  removeHiddenFilePattern: (pattern: string) => void;
  accentColor: string;
  setAccentColor: (v: string) => void;
  appThemeLight: string;
  appThemeDark: string;
  setAppTheme: (mode: Theme, id: string) => void;
  commentColor: CommentColor;
  setCommentColor: (v: CommentColor) => void;
  showTree: boolean;
  toggleTree: () => void;
  setShowTree: (v: boolean) => void;
  hotkeysOpen: boolean;
  setHotkeysOpen: (v: boolean) => void;
  railTab: RailTab;
  setRailTab: (v: RailTab) => void;
  setLayoutPreset: (v: LayoutPreset) => void;
  dockPlacement: DockPlacement;
  setDockPlacement: (v: DockPlacement) => void;
  setFolderLook: <K extends keyof FolderLook>(key: K, value: FolderLook[K]) => void;
  bgPattern: BackgroundPattern;
  setBgPattern: (v: BackgroundPattern) => void;
  appIcon: AppIconId;
  setAppIcon: (v: AppIconId) => void;
  homeProjectLayout: HomeProjectLayout;
  setHomeProjectLayout: (v: HomeProjectLayout) => void;
  fileMarkers: FileMarkers;
  setFileMarkers: (v: FileMarkers) => void;
  latexTools: boolean;
  setLatexTools: (v: boolean) => void;
  notes: boolean;
  setNotes: (v: boolean) => void;
  overleafLive: boolean;
  setOverleafLive: (v: boolean) => void;
  overleafDeletes: OverleafDeletes;
  setOverleafDeletes: (v: OverleafDeletes) => void;
  pdfReview: boolean;
  setPdfReview: (v: boolean) => void;
  livePages: boolean;
  setLivePages: (v: boolean) => void;
  /** The tab a project opens on when it can show live pages. */
  previewOpensOn: PreviewOpensOn;
  setPreviewOpensOn: (v: PreviewOpensOn) => void;
  pdfBookSpreads: boolean;
  setPdfBookSpreads: (v: boolean) => void;
  aiCompletion: boolean;
  setAiCompletion: (v: boolean) => void;
  aiCompletionProvider: string;
  aiCompletionModel: string;
  setAiCompletionModel: (providerId: string, modelId: string) => void;
  notesTypeface: NotesAppearance["notesTypeface"];
  notesFontFamily: string;
  notesFontSize: number;
  notesLineHeight: NotesAppearance["notesLineHeight"];
  notesCustomLineHeight: number;
  notesParagraphSpacing: NotesAppearance["notesParagraphSpacing"];
  notesHeadingTypeface: NotesAppearance["notesHeadingTypeface"];
  notesHeadingFontFamily: string;
  notesHeadingSize: NotesAppearance["notesHeadingSize"];
  notesTitleSize: number;
  notesWidth: NotesAppearance["notesWidth"];
  notesCodeFontFamily: string;
  notesCodeTheme: NotesAppearance["notesCodeTheme"];
  notesAccentColor: string;
  notesCalloutStyle: NotesAppearance["notesCalloutStyle"];
  notesTaskBox: NotesAppearance["notesTaskBox"];
  notesFieldStyle: NotesAppearance["notesFieldStyle"];
  notesInfo: NotesAppearance["notesInfo"];
  notesShowWordCount: boolean;
  notesSpellcheck: boolean;
  notesTextReplace: boolean;
  notesTextReplacements: NotesAppearance["notesTextReplacements"];
  notesKeepUndo: boolean;
  notesXPostsLive: boolean;
  notesTikzPreamble: string;
  setNotesAppearance: <K extends NotesAppearanceKey>(key: K, value: NotesAppearance[K]) => void;
  visualTypeface: VisualAppearance["visualTypeface"];
  visualFontFamily: string;
  visualFontSize: number;
  visualLineHeight: VisualAppearance["visualLineHeight"];
  visualCustomLineHeight: number;
  visualParagraphSpacing: VisualAppearance["visualParagraphSpacing"];
  visualParagraphIndent: number;
  visualTextAlign: VisualAppearance["visualTextAlign"];
  visualTextWidth: VisualAppearance["visualTextWidth"];
  visualHeadingTypeface: VisualAppearance["visualHeadingTypeface"];
  visualHeadingFontFamily: string;
  visualHeadingSize: VisualAppearance["visualHeadingSize"];
  visualHeadingColor: string;
  visualMarkdown: boolean;
  setVisualAppearance: <K extends VisualAppearanceKey>(key: K, value: VisualAppearance[K]) => void;
  notesPeriodic: NotesPeriodic;
  setNotesPeriodic: (kind: PeriodicKind, patch: Partial<PeriodicNoteSettings>) => void;
  setNotesWeekStart: (weekStart: WeekStartSetting) => void;
  defaultLatexEngine: DefaultLatexEngine;
  setDefaultLatexEngine: (v: DefaultLatexEngine) => void;
  resetGeneralPreferences: () => void;
  resetAppearancePreferences: () => void;
  resetExperimentationPreferences: () => void;
  resetEnginePreferences: () => void;
  resetSnippetsPreferences: () => void;
  resetToDefaults: () => void;
}

export type DefaultLatexEngine = "tectonic" | "latexmk";

export const PDF_VIEWER_KINDS = ["none", "system", "sumatra", "skim", "okular", "zathura", "custom"] as const;
export type PdfViewerKind = (typeof PDF_VIEWER_KINDS)[number];

function readPdfViewer(): PdfViewerKind {
  const stored = ls("oleafly.pdfViewer", "none");
  return PDF_VIEWER_KINDS.find((kind) => kind === stored) ?? "none";
}

function readDefaultLatexEngine(raw: string): DefaultLatexEngine {
  return raw === "latexmk" ? "latexmk" : "tectonic";
}

function readEditorKeymap(): EditorKeymapMode {
  const stored = ls("oleafly.editor.keymap", "");
  if (EDITOR_KEYMAP_MODES.includes(stored as EditorKeymapMode)) {
    return stored as EditorKeymapMode;
  }
  return ls("oleafly.vim", "0") === "1" ? "vim" : "default";
}

function readEditorTabSize(): number {
  return wholeIn(EDITOR_TAB_SIZE_RANGE, Number(ls("oleafly.editor.tabSize", "")), 4);
}

function readEditorLineHeight(): EditorLineHeight {
  const stored = ls("oleafly.editor.lineHeight", "");
  return EDITOR_LINE_HEIGHT_OPTIONS.includes(stored as EditorLineHeight)
    ? (stored as EditorLineHeight)
    : "normal";
}

function readEditorLetterSpacing(): EditorLetterSpacing {
  const stored = ls("oleafly.editor.letterSpacing", "");
  return EDITOR_LETTER_SPACING_OPTIONS.includes(stored as EditorLetterSpacing)
    ? (stored as EditorLetterSpacing)
    : "normal";
}

function readEditorCustomLetterSpacing(): number {
  const stored = ls("oleafly.editor.letterSpacingCustom", "");
  return stored === "" ? EDITOR_LETTER_SPACINGS.normal : clampEditorLetterSpacing(Number(stored));
}

function readEditorCustomLineHeight(): number {
  const stored = ls("oleafly.editor.lineHeightCustom", "");
  return stored === ""
    ? EDITOR_LINE_HEIGHTS.normal
    : clampEditorLineHeight(Number(stored));
}

function readFontFamilySetting(key: string): string {
  const stored = ls(key, "");
  return stored.includes(",") ? primaryFontFamily(stored) : fontFamilyName(stored);
}

function readFileMoveReferences(): FileMoveReferences {
  const stored = ls("oleafly.editor.fileMoveReferences", "");
  return FILE_MOVE_REFERENCE_OPTIONS.includes(stored as FileMoveReferences)
    ? (stored as FileMoveReferences)
    : "ask";
}

function readEditorCursorBlinking(): EditorCursorBlinking {
  const stored = ls("oleafly.editor.cursorBlinking", "");
  const blinking = EDITOR_CURSOR_BLINKING.find((style) => style === stored);
  if (blinking) return blinking;
  return ls("oleafly.editor.solidCursor", "0") === "1" ? "off" : PREF_DEFAULTS.editorCursorBlinking;
}

function readEditorCursorHeight(): EditorCursorHeight {
  const stored = ls("oleafly.editor.cursorHeight", "");
  return EDITOR_CURSOR_HEIGHTS.find((height) => height === stored) ?? PREF_DEFAULTS.editorCursorHeight;
}

const PREF_DEFAULTS = {
  editorKeymap: "default" as EditorKeymapMode,
  vim: false,
  editorTabSize: 4,
  editorLineWrap: true,
  editorLineHeight: "normal" as EditorLineHeight,
  editorCustomLineHeight: EDITOR_LINE_HEIGHTS.normal,
  editorLetterSpacing: "normal" as EditorLetterSpacing,
  editorCustomLetterSpacing: EDITOR_LETTER_SPACINGS.normal,
  editorCursorWidth: 1,
  editorCursorHeight: "text" as EditorCursorHeight,
  editorCursorColorLight: "",
  editorCursorColorDark: "",
  editorAutocomplete: true,
  editorAutoCloseBrackets: true,
  editorAutoCloseMath: true,
  editorGroupScripts: true,
  scrollSync: false,
  editorMathTabOut: true,
  editorMathCells: true,
  editorGrowBrackets: true,
  editorScriptOperators: false,
  editorAutoCloseEnvironments: true,
  editorGhostCompletion: true,
  snippetsInList: true,
  snippetsTab: true,
  snippetsAuto: true,
  snippetsHint: true,
  snippetAutoNoteShown: false,
  snippetFastMathTipShown: false,
  editorCursorBlinking: "blink" as EditorCursorBlinking,
  collaboratorNames: "active" as PeerNameMode,
  editorHighlightCurrentLine: true,
  editorStickyScroll: true,
  editorBlockRail: "off" as EditorBlockRail,
  editorChangeMarks: false,
  editorIndentGuides: false,
  editorBracketColors: false,
  editorMinimap: false,
  editorMathPreview: true,
  editorKeepVisualMode: false,
  editorModeSwitchStyle: "labels" as EditorModeSwitchStyle,
  fileMoveReferences: "ask" as FileMoveReferences,
  zenFullScreen: true,
  zenShowPdfOnCompile: true,
  latexFormatOnSave: false,
  latexFormatterWrap: false,
  latexFormatterLineWidth: 80,
  latexFormatterIndent: 2,
  latexFormatterAlign: true,
  typstFormatOnSave: false,
  typstFormatterLineWidth: 120,
  typstFormatterIndent: 2,
  typstInlayHints: false,
  typstLint: false,
  spellcheck: true,
  harper: true,
  languageTool: false,
  languageToolServer: "http://localhost:8081",
  languageToolForEnglish: false,
  pdfViewer: "none" as PdfViewerKind,
  pdfViewerCommand: "",
  pdfViewerForGoToPdf: false,
  grammarDialect: "american" as GrammarDialect,
  uiLocalePreference: "system" as LocalePreference,
  dictionaryLocale: DEFAULT_DICTIONARY_LOCALE,
  showRegionalism: true,
  showWordChoice: true,
  showPreflightHints: true,
  harperDisabledRules: [] as readonly string[],
  harperEnabledRules: [] as readonly string[],
  offline: false,
  editorFontSize: 13,
  appFontSize: 16,
  appZoom: 100,
  appFontFamily: "",
  alwaysShowScrollbars: false,
  editorFontFamily: "",
  editorCjkFontFamily: "",
  editorRtlFontFamily: "",
  editorUsesAppFont: false,
  editorThemeLight: "system" as EditorThemeId,
  editorThemeDark: "system" as EditorThemeId,
  editorColors: {} as EditorColorSettings,
  pdfDarkMode: "off" as PdfDarkMode,
  htmlDarkMode: "follow" as PdfDarkMode,
  hiddenFilePatterns: [...DEFAULT_HIDDEN_FILE_PATTERNS] as readonly string[],
  defaultView: "editor-only" as LayoutPreset,
  openInTree: true,
  hoverPreview: true,
  pdfSyncByDefault: false,
  terminalOpen: false,
  terminalFontSize: 12,
  terminalFontFamily: DEFAULT_TERMINAL_FONT_FAMILY,
  terminalFontWeight: 500,
  terminalFontWeightBold: 700,
  terminalCursorStyle: "block" as TerminalCursorStyle,
  terminalCursorBlink: true,
  terminalStartWithProject: true,
  terminalColorTheme: "system" as TerminalColorThemeId,
  terminalBackground: TERMINAL_COLOR_THEMES.dark.colors.background,
  terminalForeground: TERMINAL_COLOR_THEMES.dark.colors.foreground,
  terminalCursorColor: TERMINAL_COLOR_THEMES.dark.colors.cursor,
  terminalShell: "auto" as TerminalShellId,
  terminalShellPath: "",
  terminalOpenWith: "builtin" as TerminalOpenWith,
  terminalShiftEnter: "newline" as TerminalShiftEnter,
  terminalCopyOnSelect: false,
  terminalOptionIsMeta: false,
  terminalScrollback: 5_000 as number,
  terminalConfirmClose: true,
  accentColor: "",
  appThemeLight: DEFAULT_THEME_PRESET,
  appThemeDark: DEFAULT_THEME_PRESET,
  commentColor: "indigo" as CommentColor,
  dockPlacement: "left" as DockPlacement,
  ...FOLDER_LOOK_DEFAULTS,
  bgPattern: "dots" as BackgroundPattern,
  appIcon: "classic" as AppIconId,
  homeProjectLayout: "grid" as HomeProjectLayout,
  fileMarkers: "icons" as FileMarkers,
  latexTools: false,
  notes: false,
  overleafLive: false,
  overleafDeletes: "ask" as OverleafDeletes,
  pdfReview: true,
  livePages: false,
  previewOpensOn: "pdf" as PreviewOpensOn,
  pdfBookSpreads: true,
  aiCompletion: false,
  aiCompletionProvider: "",
  aiCompletionModel: "",
  ...NOTES_APPEARANCE_DEFAULTS,
  ...VISUAL_APPEARANCE_DEFAULTS,
  notesPeriodic: NOTES_PERIODIC_DEFAULTS,
  defaultLatexEngine: "tectonic" as DefaultLatexEngine,
} as const;

type PrefKey = keyof typeof PREF_DEFAULTS;

export type PreferenceKey = Exclude<PrefKey, "vim" | "offline">;

export type PreferenceValues = { [K in PreferenceKey]: SettingsState[K] };

export const SECTION_SETTINGS = {
  general: {
    uiLocalePreference: "oleafly.locale",
    spellcheck: "oleafly.spellcheck",
    harper: "oleafly.harper",
    languageTool: "oleafly.languageTool",
    languageToolServer: "oleafly.languageTool.server",
    languageToolForEnglish: "oleafly.languageTool.english",
    pdfViewer: "oleafly.pdfViewer",
    pdfViewerCommand: "oleafly.pdfViewer.command",
    pdfViewerForGoToPdf: "oleafly.pdfViewer.goToPdf",
    grammarDialect: "oleafly.harper.dialect",
    dictionaryLocale: "oleafly.dictionary.locale",
    showRegionalism: "oleafly.harper.regionalism",
    showWordChoice: "oleafly.harper.wordchoice",
    showPreflightHints: "oleafly.preflight.editorHints",
    harperDisabledRules: "oleafly.harper.disabledRules",
    harperEnabledRules: "oleafly.harper.enabledRules",
    offline: null,
  },
  appearance: {
    editorKeymap: "oleafly.editor.keymap",
    vim: "oleafly.vim",
    editorTabSize: "oleafly.editor.tabSize",
    editorLineWrap: "oleafly.editor.lineWrap",
    editorLineHeight: "oleafly.editor.lineHeight",
    editorCustomLineHeight: "oleafly.editor.lineHeightCustom",
    editorLetterSpacing: "oleafly.editor.letterSpacing",
    editorCustomLetterSpacing: "oleafly.editor.letterSpacingCustom",
    editorCursorWidth: "oleafly.editor.cursorWidth",
    editorCursorHeight: "oleafly.editor.cursorHeight",
    editorCursorColorLight: "oleafly.editor.cursorColor.light",
    editorCursorColorDark: "oleafly.editor.cursorColor.dark",
    editorAutocomplete: "oleafly.editor.autocomplete",
    editorAutoCloseBrackets: "oleafly.editor.closeBrackets",
    editorAutoCloseMath: "oleafly.editor.closeMath",
    editorGroupScripts: "oleafly.editor.groupScripts",
    scrollSync: "oleafly.scrollSync",
    editorMathTabOut: "oleafly.editor.mathTabOut",
    editorMathCells: "oleafly.editor.mathCells",
    editorGrowBrackets: "oleafly.editor.growBrackets",
    editorScriptOperators: "oleafly.editor.scriptOperators",
    editorAutoCloseEnvironments: "oleafly.editor.closeEnvironments",
    editorGhostCompletion: "oleafly.editor.ghostCompletion",
    editorCursorBlinking: "oleafly.editor.cursorBlinking",
    collaboratorNames: "oleafly.editor.collaboratorNames",
    editorHighlightCurrentLine: "oleafly.editor.highlightCurrentLine",
    editorStickyScroll: "oleafly.editor.stickyScroll",
    editorBlockRail: "oleafly.editor.blockRail",
    editorChangeMarks: "oleafly.editor.changeMarks",
    editorIndentGuides: "oleafly.editor.indentGuides",
    editorBracketColors: "oleafly.editor.bracketColors",
    editorMinimap: "oleafly.editor.minimap",
    editorMathPreview: "oleafly.editor.mathPreview",
    editorKeepVisualMode: "oleafly.editor.keepVisualMode",
    editorModeSwitchStyle: "oleafly.editor.modeSwitchStyle",
    fileMoveReferences: "oleafly.editor.fileMoveReferences",
    zenFullScreen: "oleafly.zen.fullScreen",
    zenShowPdfOnCompile: "oleafly.zen.showPdfOnCompile",
    latexFormatOnSave: "oleafly.latex.formatOnSave",
    latexFormatterWrap: "oleafly.latex.formatterWrap",
    latexFormatterLineWidth: "oleafly.latex.formatterLineWidth",
    latexFormatterIndent: "oleafly.latex.formatterIndent",
    latexFormatterAlign: "oleafly.latex.formatterAlign",
    typstFormatOnSave: "oleafly.typst.formatOnSave",
    typstFormatterLineWidth: "oleafly.typst.formatterLineWidth",
    typstFormatterIndent: "oleafly.typst.formatterIndent",
    typstInlayHints: "oleafly.typst.inlayHints",
    typstLint: "oleafly.typst.lint",
    terminalFontSize: "oleafly.terminal.fontSize",
    terminalFontFamily: "oleafly.terminal.fontFamily",
    terminalFontWeight: "oleafly.terminal.fontWeight",
    terminalFontWeightBold: "oleafly.terminal.fontWeightBold",
    terminalCursorStyle: "oleafly.terminal.cursorStyle",
    terminalCursorBlink: "oleafly.terminal.cursorBlink",
    terminalStartWithProject: "oleafly.terminal.startWithProject",
    terminalColorTheme: "oleafly.terminal.colorTheme",
    terminalBackground: "oleafly.terminal.background",
    terminalForeground: "oleafly.terminal.foreground",
    terminalCursorColor: "oleafly.terminal.cursorColor",
    terminalShell: "oleafly.terminal.shell",
    terminalShellPath: "oleafly.terminal.shellPath",
    terminalOpenWith: "oleafly.terminal.openWith",
    terminalShiftEnter: "oleafly.terminal.shiftEnter",
    terminalCopyOnSelect: "oleafly.terminal.copyOnSelect",
    terminalOptionIsMeta: "oleafly.terminal.optionIsMeta",
    terminalScrollback: "oleafly.terminal.scrollback",
    terminalConfirmClose: "oleafly.terminal.confirmClose",
    editorFontSize: "oleafly.fontSize",
    appFontSize: "oleafly.appFontSize",
    appZoom: APP_ZOOM_STORAGE_KEY,
    appFontFamily: "oleafly.appFont",
    alwaysShowScrollbars: "oleafly.alwaysShowScrollbars",
    editorFontFamily: "oleafly.editorFont",
    editorCjkFontFamily: "oleafly.editor.cjkFont",
    editorRtlFontFamily: "oleafly.editor.rtlFont",
    editorUsesAppFont: "oleafly.editor.useAppFont",
    editorThemeLight: "oleafly.editorTheme.light",
    editorThemeDark: "oleafly.editorTheme.dark",
    editorColors: "oleafly.editor.colors",
    pdfDarkMode: PDF_DARK_MODE_STORAGE_KEY,
    previewOpensOn: PREVIEW_OPENS_ON_STORAGE_KEY,
    htmlDarkMode: HTML_DARK_MODE_STORAGE_KEY,
    hiddenFilePatterns: "oleafly.fileTree.hiddenPatterns",
    defaultView: "oleafly.defaultView",
    openInTree: "oleafly.openInTree",
    hoverPreview: "oleafly.hoverPreview",
    pdfSyncByDefault: "oleafly.pdfSyncByDefault",
    pdfReview: "oleafly.pdfReview",
    pdfBookSpreads: "oleafly.pdfBookSpreads",
    accentColor: "oleafly.accent",
    appThemeLight: THEME_PRESET_STORAGE_KEYS.light,
    appThemeDark: THEME_PRESET_STORAGE_KEYS.dark,
    commentColor: COMMENT_COLOR_STORAGE_KEY,
    dockPlacement: "oleafly.dockPlacement",
    ...FOLDER_LOOK_STORAGE_KEYS,
    bgPattern: "oleafly.bgPattern",
    appIcon: "oleafly.appIcon",
    homeProjectLayout: "oleafly.library.projectLayout",
    fileMarkers: "oleafly.fileTree.markers",
    ...NOTES_APPEARANCE_STORAGE_KEYS,
    ...VISUAL_APPEARANCE_STORAGE_KEYS,
    notesPeriodic: NOTES_PERIODIC_KEY,
  },
  experimentation: {
    latexTools: "oleafly.latexTools",
    notes: "oleafly.notes",
    overleafLive: "oleafly.overleafLive",
    overleafDeletes: "oleafly.overleafDeletes",
    livePages: "oleafly.livePages",
    aiCompletion: "oleafly.aiCompletion",
    aiCompletionProvider: "oleafly.aiCompletion.provider",
    aiCompletionModel: "oleafly.aiCompletion.model",
  },
  engine: {
    defaultLatexEngine: "oleafly.defaultLatexEngine",
  },
  snippets: {
    snippetsInList: "oleafly.snippets.list",
    snippetsTab: "oleafly.snippets.tab",
    snippetsAuto: "oleafly.snippets.auto",
    snippetsHint: "oleafly.snippets.hint",
  },
  research: {},
} satisfies Record<string, Partial<Record<PrefKey, string | null>>>;

export type SettingsSection = keyof typeof SECTION_SETTINGS;

const PDF_DARK_MODE_STORED: Readonly<Record<PdfDarkMode, string>> = { off: "0", on: "1", follow: "follow" };

function storedDarkMode(key: string, fallback: PdfDarkMode): PdfDarkMode {
  const stored = ls(key, PDF_DARK_MODE_STORED[fallback]);
  if (stored === "1" || stored === "on") return "on";
  return stored === "follow" ? "follow" : "off";
}

function storedPdfDarkMode(): PdfDarkMode {
  return storedDarkMode(PDF_DARK_MODE_STORAGE_KEY, "off");
}

function storedHtmlDarkMode(): PdfDarkMode {
  return storedDarkMode(HTML_DARK_MODE_STORAGE_KEY, "follow");
}

function overleafDeletesFrom(stored: string): OverleafDeletes {
  return stored === "always" || stored === "never" ? stored : "ask";
}

function sectionEntries(section: SettingsSection): [PrefKey, string | null][] {
  return Object.entries(SECTION_SETTINGS[section]) as [PrefKey, string | null][];
}

export function storedDefault(value: unknown): string {
  if (typeof value === "boolean") return value ? "1" : "0";
  return typeof value === "string" ? value : JSON.stringify(value);
}

function restoreSection(section: SettingsSection): Partial<SettingsState> {
  const restored: Record<string, unknown> = {};
  for (const [key, storageKey] of sectionEntries(section)) {
    const value = PREF_DEFAULTS[key];
    if (storageKey) saveLs(storageKey, storedDefault(value));
    if (Array.isArray(value)) restored[key] = [...value];
    else restored[key] = isPlainObject(value) ? { ...value } : value;
  }
  return restored as Partial<SettingsState>;
}

export function sectionDiffersFromDefaults(
  section: SettingsSection,
  state: Readonly<Record<PrefKey, unknown>>,
): boolean {
  return sectionEntries(section).some(([key]) => {
    const value: unknown = PREF_DEFAULTS[key];
    const current = state[key];
    if (Array.isArray(value) && Array.isArray(current)) {
      return (
        value.length !== current.length ||
        value.some((item) => !current.includes(item))
      );
    }
    if (isPlainObject(value) && isPlainObject(current)) {
      return JSON.stringify(current) !== JSON.stringify(value);
    }
    return !Object.is(current, value);
  });
}

function seedCustomLineHeight(storageKey: string, seed: () => number): number | null {
  if (ls(storageKey, "") !== "") return null;
  const seeded = seed();
  saveLs(storageKey, String(seeded));
  return seeded;
}

const RETIRED_KEYS = [
  "oleafly.webBrowser",
  "oleafly.browser.homePage",
  "oleafly.browser.searchEngine",
  "oleafly.liveCollaboration",
] as const;

function migrateStoredSettings(): void {
  for (const key of RETIRED_KEYS) removeKey(key);
  for (const key of ["oleafly.appFont", "oleafly.editorFont", "oleafly.editor.cjkFont"]) {
    if (ls(key, "").includes(",")) saveLs(key, readFontFamilySetting(key));
  }
  if (readEditorKeymap() === "vim" && ls("oleafly.editor.keymap", "") !== "vim") saveLs("oleafly.editor.keymap", "vim");
}

migrateStoredSettings();

const settingsState: StateCreator<SettingsState> = (set, get) => ({
  editorKeymap: readEditorKeymap(),
  setEditorKeymap: (v) => {
    saveLs("oleafly.editor.keymap", v);
    saveLs("oleafly.vim", v === "vim" ? "1" : "0");
    set({ editorKeymap: v, vim: v === "vim" });
  },
  vim: readEditorKeymap() === "vim",
  toggleVim: () => get().setEditorKeymap(get().vim ? "default" : "vim"),
  editorTabSize: readEditorTabSize(),
  setEditorTabSize: (v) => {
    const size = wholeIn(EDITOR_TAB_SIZE_RANGE, v, PREF_DEFAULTS.editorTabSize);
    saveLs("oleafly.editor.tabSize", String(size));
    set({ editorTabSize: size });
  },
  editorLineWrap: ls("oleafly.editor.lineWrap", "1") !== "0",
  setEditorLineWrap: (v) => {
    saveLs("oleafly.editor.lineWrap", v ? "1" : "0");
    set({ editorLineWrap: v });
  },
  editorLineHeight: readEditorLineHeight(),
  setEditorLineHeight: (v) => {
    const choice = EDITOR_LINE_HEIGHT_OPTIONS.includes(v) ? v : PREF_DEFAULTS.editorLineHeight;
    const previous = get().editorLineHeight;
    saveLs("oleafly.editor.lineHeight", choice);
    const seeded =
      choice === "custom" && previous !== "custom"
        ? seedCustomLineHeight("oleafly.editor.lineHeightCustom", () => EDITOR_LINE_HEIGHTS[previous])
        : null;
    set(seeded === null ? { editorLineHeight: choice } : { editorLineHeight: choice, editorCustomLineHeight: seeded });
  },
  editorCustomLineHeight: readEditorCustomLineHeight(),
  setEditorCustomLineHeight: (v) => {
    const value = clampEditorLineHeight(v);
    saveLs("oleafly.editor.lineHeightCustom", String(value));
    set({ editorCustomLineHeight: value });
  },
  editorLetterSpacing: readEditorLetterSpacing(),
  setEditorLetterSpacing: (v) => {
    const choice = EDITOR_LETTER_SPACING_OPTIONS.includes(v) ? v : PREF_DEFAULTS.editorLetterSpacing;
    const previous = get().editorLetterSpacing;
    saveLs("oleafly.editor.letterSpacing", choice);
    if (choice === "custom" && previous !== "custom" && ls("oleafly.editor.letterSpacingCustom", "") === "") {
      const seeded = EDITOR_LETTER_SPACINGS[previous];
      saveLs("oleafly.editor.letterSpacingCustom", String(seeded));
      set({ editorLetterSpacing: choice, editorCustomLetterSpacing: seeded });
      return;
    }
    set({ editorLetterSpacing: choice });
  },
  editorCustomLetterSpacing: readEditorCustomLetterSpacing(),
  setEditorCustomLetterSpacing: (v) => {
    const value = clampEditorLetterSpacing(v);
    saveLs("oleafly.editor.letterSpacingCustom", String(value));
    set({ editorCustomLetterSpacing: value });
  },
  editorCursorWidth: wholeIn(
    EDITOR_CURSOR_WIDTH_RANGE,
    Number(ls("oleafly.editor.cursorWidth", "")),
    PREF_DEFAULTS.editorCursorWidth,
  ),
  setEditorCursorWidth: (v) => {
    const width = wholeIn(EDITOR_CURSOR_WIDTH_RANGE, v, PREF_DEFAULTS.editorCursorWidth);
    saveLs("oleafly.editor.cursorWidth", String(width));
    set({ editorCursorWidth: width });
  },
  editorCursorHeight: readEditorCursorHeight(),
  setEditorCursorHeight: (v) => {
    const height = EDITOR_CURSOR_HEIGHTS.includes(v) ? v : PREF_DEFAULTS.editorCursorHeight;
    saveLs("oleafly.editor.cursorHeight", height);
    set({ editorCursorHeight: height });
  },
  editorCursorColorLight: readHexColor(ls("oleafly.editor.cursorColor.light", ""), ""),
  editorCursorColorDark: readHexColor(ls("oleafly.editor.cursorColor.dark", ""), ""),
  setEditorCursorColor: (surface, v) => {
    const color = readHexColor(v, "");
    saveLs(`oleafly.editor.cursorColor.${surface}`, color);
    set(surface === "light" ? { editorCursorColorLight: color } : { editorCursorColorDark: color });
  },
  editorAutocomplete: ls("oleafly.editor.autocomplete", "1") !== "0",
  setEditorAutocomplete: (v) => {
    saveLs("oleafly.editor.autocomplete", v ? "1" : "0");
    set({ editorAutocomplete: v });
  },
  editorAutoCloseBrackets: ls("oleafly.editor.closeBrackets", "1") !== "0",
  setEditorAutoCloseBrackets: (v) => {
    saveLs("oleafly.editor.closeBrackets", v ? "1" : "0");
    set({ editorAutoCloseBrackets: v });
  },
  editorAutoCloseMath: ls("oleafly.editor.closeMath", "1") !== "0",
  setEditorAutoCloseMath: (v) => {
    saveLs("oleafly.editor.closeMath", v ? "1" : "0");
    set({ editorAutoCloseMath: v });
  },
  editorGroupScripts: ls("oleafly.editor.groupScripts", "1") !== "0",
  setEditorGroupScripts: (v) => {
    saveLs("oleafly.editor.groupScripts", v ? "1" : "0");
    set({ editorGroupScripts: v });
  },
  scrollSync: ls("oleafly.scrollSync", "0") === "1",
  setScrollSync: (v) => {
    saveLs("oleafly.scrollSync", v ? "1" : "0");
    set({ scrollSync: v });
  },
  editorMathTabOut: ls("oleafly.editor.mathTabOut", "1") !== "0",
  setEditorMathTabOut: (v) => {
    saveLs("oleafly.editor.mathTabOut", v ? "1" : "0");
    set({ editorMathTabOut: v });
  },
  editorMathCells: ls("oleafly.editor.mathCells", "1") !== "0",
  setEditorMathCells: (v) => {
    saveLs("oleafly.editor.mathCells", v ? "1" : "0");
    set({ editorMathCells: v });
  },
  editorGrowBrackets: ls("oleafly.editor.growBrackets", "1") !== "0",
  setEditorGrowBrackets: (v) => {
    saveLs("oleafly.editor.growBrackets", v ? "1" : "0");
    set({ editorGrowBrackets: v });
  },
  editorScriptOperators: ls("oleafly.editor.scriptOperators", "0") === "1",
  setEditorScriptOperators: (v) => {
    saveLs("oleafly.editor.scriptOperators", v ? "1" : "0");
    set({ editorScriptOperators: v });
  },
  editorAutoCloseEnvironments:
    ls("oleafly.editor.closeEnvironments", "1") !== "0",
  setEditorAutoCloseEnvironments: (v) => {
    saveLs("oleafly.editor.closeEnvironments", v ? "1" : "0");
    set({ editorAutoCloseEnvironments: v });
  },
  editorGhostCompletion: ls("oleafly.editor.ghostCompletion", "1") !== "0",
  setEditorGhostCompletion: (v) => {
    saveLs("oleafly.editor.ghostCompletion", v ? "1" : "0");
    set({ editorGhostCompletion: v });
  },
  snippetsInList: ls("oleafly.snippets.list", "1") !== "0",
  setSnippetsInList: (v) => {
    saveLs("oleafly.snippets.list", v ? "1" : "0");
    set({ snippetsInList: v });
  },
  snippetsTab: ls("oleafly.snippets.tab", "1") !== "0",
  setSnippetsTab: (v) => {
    saveLs("oleafly.snippets.tab", v ? "1" : "0");
    set({ snippetsTab: v });
  },
  snippetsAuto: ls("oleafly.snippets.auto", "1") !== "0",
  setSnippetsAuto: (v) => {
    saveLs("oleafly.snippets.auto", v ? "1" : "0");
    set({ snippetsAuto: v });
  },
  snippetsHint: ls("oleafly.snippets.hint", "1") !== "0",
  setSnippetsHint: (v) => {
    saveLs("oleafly.snippets.hint", v ? "1" : "0");
    set({ snippetsHint: v });
  },
  snippetAutoNoteShown: ls("oleafly.snippets.autoNote", "0") === "1",
  setSnippetAutoNoteShown: (v) => {
    saveLs("oleafly.snippets.autoNote", v ? "1" : "0");
    set({ snippetAutoNoteShown: v });
  },
  snippetFastMathTipShown: ls("oleafly.snippets.fastMathTip", "0") === "1",
  setSnippetFastMathTipShown: (v) => {
    saveLs("oleafly.snippets.fastMathTip", v ? "1" : "0");
    set({ snippetFastMathTipShown: v });
  },
  zenFullScreen: ls("oleafly.zen.fullScreen", "1") !== "0",
  setZenFullScreen: (v) => {
    saveLs("oleafly.zen.fullScreen", v ? "1" : "0");
    set({ zenFullScreen: v });
  },
  zenShowPdfOnCompile: ls("oleafly.zen.showPdfOnCompile", "1") !== "0",
  setZenShowPdfOnCompile: (v) => {
    saveLs("oleafly.zen.showPdfOnCompile", v ? "1" : "0");
    set({ zenShowPdfOnCompile: v });
  },
  editorStickyScroll: ls("oleafly.editor.stickyScroll", "1") !== "0",
  setEditorStickyScroll: (v) => {
    saveLs("oleafly.editor.stickyScroll", v ? "1" : "0");
    set({ editorStickyScroll: v });
  },
  editorBlockRail:
    EDITOR_BLOCK_RAILS.find((rail) => rail === ls("oleafly.editor.blockRail", "")) ?? PREF_DEFAULTS.editorBlockRail,
  setEditorBlockRail: (v) => {
    const rail = EDITOR_BLOCK_RAILS.includes(v) ? v : PREF_DEFAULTS.editorBlockRail;
    saveLs("oleafly.editor.blockRail", rail);
    set({ editorBlockRail: rail });
  },
  editorChangeMarks: ls("oleafly.editor.changeMarks", "0") === "1",
  setEditorChangeMarks: (v) => {
    saveLs("oleafly.editor.changeMarks", v ? "1" : "0");
    set({ editorChangeMarks: v });
  },
  editorIndentGuides: ls("oleafly.editor.indentGuides", "0") === "1",
  setEditorIndentGuides: (v) => {
    saveLs("oleafly.editor.indentGuides", v ? "1" : "0");
    set({ editorIndentGuides: v });
  },
  editorBracketColors: ls("oleafly.editor.bracketColors", "0") === "1",
  setEditorBracketColors: (v) => {
    saveLs("oleafly.editor.bracketColors", v ? "1" : "0");
    set({ editorBracketColors: v });
  },
  editorMinimap: ls("oleafly.editor.minimap", "0") === "1",
  setEditorMinimap: (v) => {
    saveLs("oleafly.editor.minimap", v ? "1" : "0");
    set({ editorMinimap: v });
  },
  editorCursorBlinking: readEditorCursorBlinking(),
  setEditorCursorBlinking: (v) => {
    const blinking = EDITOR_CURSOR_BLINKING.includes(v) ? v : PREF_DEFAULTS.editorCursorBlinking;
    saveLs("oleafly.editor.cursorBlinking", blinking);
    set({ editorCursorBlinking: blinking });
  },
  collaboratorNames:
    PEER_NAME_MODES.find((mode) => mode === ls("oleafly.editor.collaboratorNames", "")) ??
    PREF_DEFAULTS.collaboratorNames,
  setCollaboratorNames: (v) => {
    const mode = PEER_NAME_MODES.includes(v) ? v : PREF_DEFAULTS.collaboratorNames;
    saveLs("oleafly.editor.collaboratorNames", mode);
    set({ collaboratorNames: mode });
  },
  editorHighlightCurrentLine: ls("oleafly.editor.highlightCurrentLine", "1") !== "0",
  setEditorHighlightCurrentLine: (v) => {
    saveLs("oleafly.editor.highlightCurrentLine", v ? "1" : "0");
    set({ editorHighlightCurrentLine: v });
  },
  editorMathPreview: ls("oleafly.editor.mathPreview", "1") !== "0",
  setEditorMathPreview: (v) => {
    saveLs("oleafly.editor.mathPreview", v ? "1" : "0");
    set({ editorMathPreview: v });
  },
  editorKeepVisualMode: ls("oleafly.editor.keepVisualMode", "0") === "1",
  setEditorKeepVisualMode: (v) => {
    saveLs("oleafly.editor.keepVisualMode", v ? "1" : "0");
    set({ editorKeepVisualMode: v });
  },
  editorModeSwitchStyle:
    EDITOR_MODE_SWITCH_STYLES.find((style) => style === ls("oleafly.editor.modeSwitchStyle", "")) ??
    PREF_DEFAULTS.editorModeSwitchStyle,
  setEditorModeSwitchStyle: (v) => {
    const style = EDITOR_MODE_SWITCH_STYLES.includes(v) ? v : PREF_DEFAULTS.editorModeSwitchStyle;
    saveLs("oleafly.editor.modeSwitchStyle", style);
    set({ editorModeSwitchStyle: style });
  },
  fileMoveReferences: readFileMoveReferences(),
  setFileMoveReferences: (v) => {
    saveLs("oleafly.editor.fileMoveReferences", v);
    set({ fileMoveReferences: v });
  },
  latexFormatOnSave: ls("oleafly.latex.formatOnSave", "0") === "1",
  setLatexFormatOnSave: (v) => {
    saveLs("oleafly.latex.formatOnSave", v ? "1" : "0");
    set({ latexFormatOnSave: v });
  },
  latexFormatterWrap: ls("oleafly.latex.formatterWrap", "0") === "1",
  setLatexFormatterWrap: (v) => {
    saveLs("oleafly.latex.formatterWrap", v ? "1" : "0");
    set({ latexFormatterWrap: v });
  },
  latexFormatterLineWidth: wholeIn(
    LATEX_FORMATTER_LINE_WIDTH_RANGE,
    Number(ls("oleafly.latex.formatterLineWidth", "")),
    PREF_DEFAULTS.latexFormatterLineWidth,
  ),
  setLatexFormatterLineWidth: (v) => {
    const width = wholeIn(LATEX_FORMATTER_LINE_WIDTH_RANGE, v, PREF_DEFAULTS.latexFormatterLineWidth);
    saveLs("oleafly.latex.formatterLineWidth", String(width));
    set({ latexFormatterLineWidth: width });
  },
  latexFormatterIndent: wholeIn(
    LATEX_FORMATTER_INDENT_RANGE,
    Number(ls("oleafly.latex.formatterIndent", "")),
    PREF_DEFAULTS.latexFormatterIndent,
  ),
  setLatexFormatterIndent: (v) => {
    const indent = wholeIn(LATEX_FORMATTER_INDENT_RANGE, v, PREF_DEFAULTS.latexFormatterIndent);
    saveLs("oleafly.latex.formatterIndent", String(indent));
    set({ latexFormatterIndent: indent });
  },
  latexFormatterAlign: ls("oleafly.latex.formatterAlign", "1") !== "0",
  setLatexFormatterAlign: (v) => {
    saveLs("oleafly.latex.formatterAlign", v ? "1" : "0");
    set({ latexFormatterAlign: v });
  },
  typstFormatOnSave: ls("oleafly.typst.formatOnSave", "0") === "1",
  setTypstFormatOnSave: (v) => {
    saveLs("oleafly.typst.formatOnSave", v ? "1" : "0");
    set({ typstFormatOnSave: v });
  },
  typstFormatterLineWidth: wholeIn(
    TYPST_FORMATTER_LINE_WIDTH_RANGE,
    Number(ls("oleafly.typst.formatterLineWidth", "")),
    PREF_DEFAULTS.typstFormatterLineWidth,
  ),
  setTypstFormatterLineWidth: (v) => {
    const width = wholeIn(TYPST_FORMATTER_LINE_WIDTH_RANGE, v, PREF_DEFAULTS.typstFormatterLineWidth);
    saveLs("oleafly.typst.formatterLineWidth", String(width));
    set({ typstFormatterLineWidth: width });
  },
  typstFormatterIndent: wholeIn(
    TYPST_FORMATTER_INDENT_RANGE,
    Number(ls("oleafly.typst.formatterIndent", "")),
    PREF_DEFAULTS.typstFormatterIndent,
  ),
  setTypstFormatterIndent: (v) => {
    const indent = wholeIn(TYPST_FORMATTER_INDENT_RANGE, v, PREF_DEFAULTS.typstFormatterIndent);
    saveLs("oleafly.typst.formatterIndent", String(indent));
    set({ typstFormatterIndent: indent });
  },
  typstInlayHints: ls("oleafly.typst.inlayHints", "0") === "1",
  setTypstInlayHints: (v) => {
    saveLs("oleafly.typst.inlayHints", v ? "1" : "0");
    set({ typstInlayHints: v });
  },
  typstLint: ls("oleafly.typst.lint", "0") === "1",
  setTypstLint: (v) => {
    saveLs("oleafly.typst.lint", v ? "1" : "0");
    set({ typstLint: v });
  },
  spellcheck: ls("oleafly.spellcheck", "1") !== "0",
  toggleSpellcheck: () => {
    const spellcheck = !get().spellcheck;
    saveLs("oleafly.spellcheck", spellcheck ? "1" : "0");
    set({ spellcheck });
    notifyProofreadingSettingsChanged("spellcheck", get());
  },
  harper: ls("oleafly.harper", "1") !== "0",
  setHarper: (v) => {
    saveLs("oleafly.harper", v ? "1" : "0");
    set({ harper: v });
    notifyProofreadingSettingsChanged("harper", get());
  },
  pdfViewer: readPdfViewer(),
  setPdfViewer: (v) => {
    saveLs("oleafly.pdfViewer", v);
    set({ pdfViewer: v });
  },
  pdfViewerCommand: ls("oleafly.pdfViewer.command", ""),
  setPdfViewerCommand: (v) => {
    saveLs("oleafly.pdfViewer.command", v);
    set({ pdfViewerCommand: v });
  },
  pdfViewerForGoToPdf: ls("oleafly.pdfViewer.goToPdf", "0") === "1",
  setPdfViewerForGoToPdf: (v) => {
    saveLs("oleafly.pdfViewer.goToPdf", v ? "1" : "0");
    set({ pdfViewerForGoToPdf: v });
  },
  languageTool: ls("oleafly.languageTool", "0") === "1",
  setLanguageTool: (v) => {
    saveLs("oleafly.languageTool", v ? "1" : "0");
    set({ languageTool: v });
    notifyProofreadingSettingsChanged("languageTool", get());
  },
  languageToolServer: ls("oleafly.languageTool.server", "") || PREF_DEFAULTS.languageToolServer,
  setLanguageToolServer: (v) => {
    const languageToolServer = v.trim() || PREF_DEFAULTS.languageToolServer;
    saveLs("oleafly.languageTool.server", languageToolServer);
    set({ languageToolServer });
    notifyProofreadingSettingsChanged("languageToolServer", get());
  },
  languageToolForEnglish: ls("oleafly.languageTool.english", "0") === "1",
  setLanguageToolForEnglish: (v) => {
    saveLs("oleafly.languageTool.english", v ? "1" : "0");
    set({ languageToolForEnglish: v });
    notifyProofreadingSettingsChanged("languageToolForEnglish", get());
  },
  grammarDialect: readGrammarDialect(
    ls("oleafly.harper.dialect", "american"),
  ),
  setGrammarDialect: (v) => {
    const dialect = readGrammarDialect(v);
    saveLs("oleafly.harper.dialect", dialect);
    set({ grammarDialect: dialect });
    notifyProofreadingSettingsChanged("grammarDialect", get());
  },
  uiLocalePreference: (() => {
    const raw = ls("oleafly.locale", "system");
    return isLocalePreference(raw) ? raw : PREF_DEFAULTS.uiLocalePreference;
  })(),
  setUiLocalePreference: (v) => {
    saveLs("oleafly.locale", v);
    set({ uiLocalePreference: v });
    void changeLocalePreference(v);
  },
  dictionaryLocale: readDictionaryLocale(
    ls("oleafly.dictionary.locale", DEFAULT_DICTIONARY_LOCALE),
  ),
  setDictionaryLocale: (v) => {
    const locale = readDictionaryLocale(v);
    saveLs("oleafly.dictionary.locale", locale);
    set({ dictionaryLocale: locale });
    notifyProofreadingSettingsChanged("dictionaryLocale", get());
  },
  showRegionalism: ls("oleafly.harper.regionalism", "1") !== "0",
  setShowRegionalism: (v) => {
    saveLs("oleafly.harper.regionalism", v ? "1" : "0");
    set({ showRegionalism: v });
    notifyProofreadingSettingsChanged("regionalism", get());
  },
  showWordChoice: ls("oleafly.harper.wordchoice", "1") !== "0",
  setShowWordChoice: (v) => {
    saveLs("oleafly.harper.wordchoice", v ? "1" : "0");
    set({ showWordChoice: v });
    notifyProofreadingSettingsChanged("wordChoice", get());
  },
  showPreflightHints: ls("oleafly.preflight.editorHints", "1") !== "0",
  setShowPreflightHints: (v) => {
    saveLs("oleafly.preflight.editorHints", v ? "1" : "0");
    set({ showPreflightHints: v });
  },
  harperDisabledRules: readLintRuleNames(
    ls("oleafly.harper.disabledRules", "[]"),
  ),
  setHarperDisabledRules: (v) => {
    const harperDisabledRules = sanitizeLintRuleNames(v);
    const stillDisabled = new Set(harperDisabledRules);
    for (const rule of get().harperDisabledRules) {
      if (!stillDisabled.has(rule)) forgetRuleSuppressedHere(rule);
    }
    saveLs(
      "oleafly.harper.disabledRules",
      JSON.stringify(harperDisabledRules),
    );
    set({ harperDisabledRules });
    notifyProofreadingSettingsChanged("harperDisabledRules", get());
  },
  disableHarperRule: (rule) => {
    get().setHarperDisabledRules([...get().harperDisabledRules, rule]);
  },
  harperEnabledRules: readLintRuleNames(
    ls("oleafly.harper.enabledRules", "[]"),
  ),
  setHarperEnabledRules: (v) => {
    const harperEnabledRules = sanitizeLintRuleNames(v);
    saveLs(
      "oleafly.harper.enabledRules",
      JSON.stringify(harperEnabledRules),
    );
    set({ harperEnabledRules });
    notifyProofreadingSettingsChanged("harperEnabledRules", get());
  },
  enableHarperRule: (rule) => {
    get().setHarperDisabledRules(
      get().harperDisabledRules.filter((candidate) => candidate !== rule),
    );
  },
  offline: false,
  setOffline: (v) => set({ offline: v }),
  paletteOpen: false,
  setPaletteOpen: (v) => set({ paletteOpen: v }),
  newProjectOpen: false,
  setNewProjectOpen: (v) => set({ newProjectOpen: v }),
  wordCountOpen: false,
  setWordCountOpen: (v) => set({ wordCountOpen: v }),
  versioningOpen: false,
  openVersioning: () => set({ versioningOpen: true }),
  closeVersioning: () => set({ versioningOpen: false }),
  checkpointsRevision: 0,
  bumpCheckpointsRevision: () =>
    set((state) => ({ checkpointsRevision: state.checkpointsRevision + 1 })),
  checkpointPublishingProjectId: null,
  setCheckpointPublishingProjectId: (projectId) =>
    set({ checkpointPublishingProjectId: projectId }),
  searchOpen: false,
  searchInitialQuery: null,
  setSearchOpen: (v, query) => set({ searchOpen: v, searchInitialQuery: v ? (query ?? null) : null }),
  settingsOpen: false,
  setSettingsOpen: (v) => set(v ? { settingsOpen: true } : { settingsOpen: false, settingsInitialSection: null }),
  settingsInitialSection: null,
  setSettingsInitialSection: (v) =>
    set({ settingsInitialSection: v === null || SETTINGS_SECTIONS.has(v) ? v : "general" }),
  settingsLastSection: "general",
  rememberSettingsSection: (section) => {
    if (get().settingsLastSection !== section) set({ settingsLastSection: section });
  },
  settingsLastTabs: {},
  rememberSettingsTab: (section, tab) => {
    const tabs = get().settingsLastTabs;
    if (tabs[section] !== tab) set({ settingsLastTabs: { ...tabs, [section]: tab } });
  },
  settingsInitialAppearanceTab: null,
  setSettingsInitialAppearanceTab: (v) => set({ settingsInitialAppearanceTab: v }),
  openSettingsAt: (section, appearanceTab = null) => {
    get().setSettingsInitialSection(section);
    set({ settingsInitialAppearanceTab: appearanceTab, settingsOpen: true });
  },
  settingsScrollTarget: null,
  setSettingsScrollTarget: (v) => set({ settingsScrollTarget: v }),
  viewMode: "editor",
  setViewMode: (v) => set({ viewMode: v, workspaceHidden: false }),
  revealEditor: () => {
    const s = get();
    const needsEditor = s.viewMode === "pdf";
    if (s.workspaceHidden || needsEditor) {
      set({ workspaceHidden: false, viewMode: needsEditor ? "split" : s.viewMode });
    }
  },
  workspaceHidden: false,
  defaultView: readDefaultView(ls("oleafly.defaultView", "editor-only")),
  setDefaultView: (v) => {
    saveLs("oleafly.defaultView", v);
    set({ defaultView: v });
  },
  hoverPreview: ls("oleafly.hoverPreview", "1") === "1",
  setHoverPreview: (v) => {
    saveLs("oleafly.hoverPreview", v ? "1" : "0");
    set({ hoverPreview: v });
  },
  pdfSyncByDefault: ls("oleafly.pdfSyncByDefault", "0") === "1",
  setPdfSyncByDefault: (v) => {
    saveLs("oleafly.pdfSyncByDefault", v ? "1" : "0");
    set({ pdfSyncByDefault: v });
  },
  chatFloating: ls("oleafly.ai.floating", "0") === "1",
  setChatFloating: (v) => {
    saveLs("oleafly.ai.floating", v ? "1" : "0");
    set({ chatFloating: v });
  },
  aiComposerHeight: readNumberInRange(ls("oleafly.ai.composerHeight", "56"), 56, 56, 2000),
  setAiComposerHeight: (v) => {
    const value = Number.isFinite(v) ? Math.round(Math.min(2000, Math.max(56, v))) : 56;
    saveLs("oleafly.ai.composerHeight", String(value));
    set({ aiComposerHeight: value });
  },
  terminalOpen: false,
  setTerminalOpen: (v) => {
    set(v ? { terminalOpen: true, dockView: "terminal" } : { terminalOpen: false });
  },
  dockView: "terminal",
  toggleTerminal: () => {
    set((s) => (s.terminalOpen && s.dockView === "terminal" ? { terminalOpen: false } : { terminalOpen: true, dockView: "terminal" }));
  },
  showActionOutput: () => {
    set({ terminalOpen: true, dockView: "output" });
  },
  assistantOpen: false,
  setAssistantOpen: (v) => {
    set(v ? { assistantOpen: true } : { assistantOpen: false, workspaceHidden: false });
  },
  closeDocks: () => {
    set({ terminalOpen: false });
  },
  terminalFontSize: readNumberInRange(
    ls("oleafly.terminal.fontSize", "12"),
    12,
    8,
    32,
  ),
  setTerminalFontSize: (v) => {
    const value = readNumberInRange(v, 12, 8, 32);
    saveLs("oleafly.terminal.fontSize", String(value));
    set({ terminalFontSize: value });
  },
  terminalFontFamily: ls(
    "oleafly.terminal.fontFamily",
    DEFAULT_TERMINAL_FONT_FAMILY,
  ),
  setTerminalFontFamily: (v) => {
    const value = v.trim() || DEFAULT_TERMINAL_FONT_FAMILY;
    saveLs("oleafly.terminal.fontFamily", value);
    set({ terminalFontFamily: value });
  },
  terminalFontWeight: readNumberInRange(
    ls("oleafly.terminal.fontWeight", "500"),
    500,
    100,
    900,
  ),
  setTerminalFontWeight: (v) => {
    const value = readNumberInRange(v, 500, 100, 900);
    saveLs("oleafly.terminal.fontWeight", String(value));
    set({ terminalFontWeight: value });
  },
  terminalFontWeightBold: readNumberInRange(
    ls("oleafly.terminal.fontWeightBold", "700"),
    700,
    100,
    900,
  ),
  setTerminalFontWeightBold: (v) => {
    const value = readNumberInRange(v, 700, 100, 900);
    saveLs("oleafly.terminal.fontWeightBold", String(value));
    set({ terminalFontWeightBold: value });
  },
  terminalCursorStyle: readTerminalCursorStyle(
    ls("oleafly.terminal.cursorStyle", "block"),
  ),
  setTerminalCursorStyle: (v) => {
    const value = readTerminalCursorStyle(v);
    saveLs("oleafly.terminal.cursorStyle", value);
    set({ terminalCursorStyle: value });
  },
  terminalCursorBlink: ls("oleafly.terminal.cursorBlink", "1") !== "0",
  setTerminalCursorBlink: (v) => {
    saveLs("oleafly.terminal.cursorBlink", v ? "1" : "0");
    set({ terminalCursorBlink: v });
  },
  terminalStartWithProject: ls("oleafly.terminal.startWithProject", "1") !== "0",
  setTerminalStartWithProject: (v) => {
    saveLs("oleafly.terminal.startWithProject", v ? "1" : "0");
    set({ terminalStartWithProject: v });
  },
  terminalColorTheme: readTerminalColorTheme(
    ls("oleafly.terminal.colorTheme", "system"),
  ),
  setTerminalColorTheme: (v) => {
    const terminalColorTheme = readTerminalColorTheme(v);
    const colors = TERMINAL_COLOR_THEMES[terminalColorTheme].colors;
    saveLs("oleafly.terminal.colorTheme", terminalColorTheme);
    saveLs("oleafly.terminal.background", colors.background);
    saveLs("oleafly.terminal.foreground", colors.foreground);
    saveLs("oleafly.terminal.cursorColor", colors.cursor);
    set({
      terminalColorTheme,
      terminalBackground: colors.background,
      terminalForeground: colors.foreground,
      terminalCursorColor: colors.cursor,
    });
  },
  terminalBackground: (() => {
    const theme = readTerminalColorTheme(
      ls("oleafly.terminal.colorTheme", "system"),
    );
    const fallback = TERMINAL_COLOR_THEMES[theme].colors.background;
    return readHexColor(ls("oleafly.terminal.background", fallback), fallback);
  })(),
  setTerminalBackground: (v) => {
    const value = readHexColor(v, get().terminalBackground);
    saveLs("oleafly.terminal.background", value);
    set({ terminalBackground: value });
  },
  terminalForeground: (() => {
    const theme = readTerminalColorTheme(
      ls("oleafly.terminal.colorTheme", "system"),
    );
    const fallback = TERMINAL_COLOR_THEMES[theme].colors.foreground;
    return readHexColor(ls("oleafly.terminal.foreground", fallback), fallback);
  })(),
  setTerminalForeground: (v) => {
    const value = readHexColor(v, get().terminalForeground);
    saveLs("oleafly.terminal.foreground", value);
    set({ terminalForeground: value });
  },
  terminalCursorColor: (() => {
    const theme = readTerminalColorTheme(
      ls("oleafly.terminal.colorTheme", "system"),
    );
    const fallback = TERMINAL_COLOR_THEMES[theme].colors.cursor;
    return readHexColor(ls("oleafly.terminal.cursorColor", fallback), fallback);
  })(),
  setTerminalCursorColor: (v) => {
    const value = readHexColor(v, get().terminalCursorColor);
    saveLs("oleafly.terminal.cursorColor", value);
    set({ terminalCursorColor: value });
  },
  terminalShell: readTerminalShell(ls("oleafly.terminal.shell", "auto")),
  setTerminalShell: (v) => {
    const value = readTerminalShell(v);
    saveLs("oleafly.terminal.shell", value);
    set({ terminalShell: value });
  },
  terminalShellPath: readTerminalShellPath(ls("oleafly.terminal.shellPath", "")),
  setTerminalShellPath: (v) => {
    const value = readTerminalShellPath(v);
    saveLs("oleafly.terminal.shellPath", value);
    set({ terminalShellPath: value });
  },
  terminalOpenWith: readTerminalOpenWith(ls("oleafly.terminal.openWith", "builtin")),
  setTerminalOpenWith: (v) => {
    const value = readTerminalOpenWith(v);
    saveLs("oleafly.terminal.openWith", value);
    set({ terminalOpenWith: value });
  },
  terminalShiftEnter: readTerminalShiftEnter(ls("oleafly.terminal.shiftEnter", "newline")),
  setTerminalShiftEnter: (v) => {
    const value = readTerminalShiftEnter(v);
    saveLs("oleafly.terminal.shiftEnter", value);
    set({ terminalShiftEnter: value });
  },
  terminalCopyOnSelect: ls("oleafly.terminal.copyOnSelect", "0") === "1",
  setTerminalCopyOnSelect: (v) => {
    saveLs("oleafly.terminal.copyOnSelect", v ? "1" : "0");
    set({ terminalCopyOnSelect: v });
  },
  terminalOptionIsMeta: ls("oleafly.terminal.optionIsMeta", "0") === "1",
  setTerminalOptionIsMeta: (v) => {
    saveLs("oleafly.terminal.optionIsMeta", v ? "1" : "0");
    set({ terminalOptionIsMeta: v });
  },
  terminalScrollback: readTerminalScrollback(ls("oleafly.terminal.scrollback", "5000")),
  setTerminalScrollback: (v) => {
    const value = readTerminalScrollback(v);
    saveLs("oleafly.terminal.scrollback", String(value));
    set({ terminalScrollback: value });
  },
  terminalConfirmClose: ls("oleafly.terminal.confirmClose", "1") !== "0",
  setTerminalConfirmClose: (v) => {
    saveLs("oleafly.terminal.confirmClose", v ? "1" : "0");
    set({ terminalConfirmClose: v });
  },
  openInTree: ls("oleafly.openInTree", "1") !== "0",
  setOpenInTree: (v) => {
    saveLs("oleafly.openInTree", v ? "1" : "0");
    set({ openInTree: v });
  },
  editorFontSize: clampEditorFontSize(Number(ls("oleafly.fontSize", "13")) || 13),
  setEditorFontSize: (v) => {
    const size = clampEditorFontSize(v);
    saveLs("oleafly.fontSize", String(size));
    set({ editorFontSize: size });
  },
  appFontSize: appFontSizeOf(ls("oleafly.appFontSize", "16")),
  setAppFontSize: (v) => {
    const size = appFontSizeOf(v);
    saveLs("oleafly.appFontSize", String(size));
    set({ appFontSize: size });
  },
  appZoom: storedAppZoom(),
  setAppZoom: (v) => {
    const level = appZoomLevel(v);
    saveLs(APP_ZOOM_STORAGE_KEY, String(level));
    set({ appZoom: level });
  },
  alwaysShowScrollbars: ls("oleafly.alwaysShowScrollbars", "0") === "1",
  setAlwaysShowScrollbars: (v) => {
    saveLs("oleafly.alwaysShowScrollbars", v ? "1" : "0");
    set({ alwaysShowScrollbars: v });
  },
  editorUsesAppFont: ls("oleafly.editor.useAppFont", "0") === "1",
  setEditorUsesAppFont: (v) => {
    saveLs("oleafly.editor.useAppFont", v ? "1" : "0");
    set({ editorUsesAppFont: v });
  },
  appFontFamily: readFontFamilySetting("oleafly.appFont"),
  setAppFontFamily: (v) => {
    const family = withoutControlCharacters(v);
    saveLs("oleafly.appFont", family);
    set({ appFontFamily: family });
  },
  editorFontFamily: readFontFamilySetting("oleafly.editorFont"),
  setEditorFontFamily: (v) => {
    const family = withoutControlCharacters(v);
    saveLs("oleafly.editorFont", family);
    set({ editorFontFamily: family });
  },
  editorCjkFontFamily: readFontFamilySetting("oleafly.editor.cjkFont"),
  setEditorCjkFontFamily: (v) => {
    const family = withoutControlCharacters(v);
    saveLs("oleafly.editor.cjkFont", family);
    set({ editorCjkFontFamily: family });
  },
  editorRtlFontFamily: readFontFamilySetting("oleafly.editor.rtlFont"),
  setEditorRtlFontFamily: (v) => {
    const family = withoutControlCharacters(v);
    saveLs("oleafly.editor.rtlFont", family);
    set({ editorRtlFontFamily: family });
  },
  editorThemeLight: readEditorTheme(ls("oleafly.editorTheme.light", ls("oleafly.editorTheme", "system"))),
  editorThemeDark: readEditorTheme(ls("oleafly.editorTheme.dark", ls("oleafly.editorTheme", "system"))),
  setEditorTheme: (mode, v) => {
    const theme = readEditorTheme(v);
    if (mode === "light") {
      saveLs("oleafly.editorTheme.light", theme);
      set({ editorThemeLight: theme });
    } else {
      saveLs("oleafly.editorTheme.dark", theme);
      set({ editorThemeDark: theme });
    }
  },
  editorColors: readEditorColors(ls("oleafly.editor.colors", "{}")),
  setEditorColor: (key, id, color) => {
    const overrides = { ...get().editorColors[key] };
    const normalized = normalizeEditorColor(color);
    if (normalized) overrides[id] = normalized;
    else delete overrides[id];
    const editorColors = validateEditorColors({ ...get().editorColors, [key]: overrides });
    saveLs("oleafly.editor.colors", JSON.stringify(editorColors));
    set({ editorColors });
  },
  resetEditorColors: (key) => {
    const editorColors = { ...get().editorColors };
    delete editorColors[key];
    saveLs("oleafly.editor.colors", JSON.stringify(editorColors));
    set({ editorColors });
  },
  importEditorThemes: (exported) => {
    get().setEditorTheme("light", exported.themes.light);
    get().setEditorTheme("dark", exported.themes.dark);
    const editorColors = validateEditorColors({ ...get().editorColors, ...exported.colors });
    saveLs("oleafly.editor.colors", JSON.stringify(editorColors));
    set({ editorColors });
  },
  pdfDarkMode: storedPdfDarkMode(),
  setPdfDarkMode: (v) => {
    saveLs(PDF_DARK_MODE_STORAGE_KEY, PDF_DARK_MODE_STORED[v]);
    set({ pdfDarkMode: v });
  },
  htmlDarkMode: storedHtmlDarkMode(),
  setHtmlDarkMode: (v) => {
    saveLs(HTML_DARK_MODE_STORAGE_KEY, PDF_DARK_MODE_STORED[v]);
    set({ htmlDarkMode: v });
  },
  hiddenFilePatterns: readHiddenFilePatterns(
    ls("oleafly.fileTree.hiddenPatterns", JSON.stringify(DEFAULT_HIDDEN_FILE_PATTERNS)),
  ),
  addHiddenFilePattern: (rawPattern) => {
    const pattern = rawPattern.trim();
    if (!pattern) return;
    set((state) => {
      if (state.hiddenFilePatterns.includes(pattern)) return state;
      const hiddenFilePatterns = [...state.hiddenFilePatterns, pattern];
      saveLs("oleafly.fileTree.hiddenPatterns", JSON.stringify(hiddenFilePatterns));
      return { hiddenFilePatterns };
    });
  },
  removeHiddenFilePattern: (pattern) => {
    set((state) => {
      const hiddenFilePatterns = state.hiddenFilePatterns.filter(
        (candidate) => candidate !== pattern,
      );
      saveLs("oleafly.fileTree.hiddenPatterns", JSON.stringify(hiddenFilePatterns));
      return { hiddenFilePatterns };
    });
  },
  accentColor: ls("oleafly.accent", ""),
  setAccentColor: (v) => {
    saveLs("oleafly.accent", v);
    set({ accentColor: v });
  },
  appThemeLight: readThemePresetId("light"),
  appThemeDark: readThemePresetId("dark"),
  setAppTheme: (mode, id) => {
    const preset = findThemePreset(mode, id).id;
    saveLs(THEME_PRESET_STORAGE_KEYS[mode], preset);
    set(mode === "light" ? { appThemeLight: preset } : { appThemeDark: preset });
  },
  commentColor: readCommentColor(ls(COMMENT_COLOR_STORAGE_KEY, "indigo")),
  setCommentColor: (v) => {
    const color = readCommentColor(v);
    saveLs(COMMENT_COLOR_STORAGE_KEY, color);
    set({ commentColor: color });
  },
  dockPlacement: (ls("oleafly.dockPlacement", "left") as DockPlacement) || "left",
  setDockPlacement: (v) => {
    saveLs("oleafly.dockPlacement", v);
    set({ dockPlacement: v });
  },
  ...readFolderLook((key) => ls(key, "")),
  setFolderLook: (key, value) => {
    saveLs(FOLDER_LOOK_STORAGE_KEYS[key], storedDefault(value));
    set({ [key]: value });
  },
  bgPattern: (ls("oleafly.bgPattern", "dots") as BackgroundPattern) || "dots",
  setBgPattern: (v) => {
    saveLs("oleafly.bgPattern", v);
    set({ bgPattern: v });
  },
  appIcon: readAppIcon(ls("oleafly.appIcon", "classic")),
  setAppIcon: (v) => {
    const icon = readAppIcon(v);
    saveLs("oleafly.appIcon", icon);
    set({ appIcon: icon });
  },
  homeProjectLayout:
    ls("oleafly.library.projectLayout", "grid") === "list" ? "list" : "grid",
  setHomeProjectLayout: (v) => {
    saveLs("oleafly.library.projectLayout", v);
    set({ homeProjectLayout: v });
  },
  fileMarkers: ls("oleafly.fileTree.markers", "icons") === "badges" ? "badges" : "icons",
  setFileMarkers: (v) => {
    saveLs("oleafly.fileTree.markers", v);
    set({ fileMarkers: v });
  },
  latexTools: ls("oleafly.latexTools", "0") === "1",
  setLatexTools: (v) => {
    saveLs("oleafly.latexTools", v ? "1" : "0");
    set({ latexTools: v });
  },
  overleafLive: ls("oleafly.overleafLive", "0") === "1",
  setOverleafLive: (v) => {
    saveLs("oleafly.overleafLive", v ? "1" : "0");
    set({ overleafLive: v });
  },
  overleafDeletes: overleafDeletesFrom(ls("oleafly.overleafDeletes", "ask")),
  setOverleafDeletes: (v) => {
    saveLs("oleafly.overleafDeletes", v);
    set({ overleafDeletes: v });
  },
  notes: ls("oleafly.notes", "0") === "1",
  setNotes: (v) => {
    saveLs("oleafly.notes", v ? "1" : "0");
    set({ notes: v });
  },
  pdfReview: ls("oleafly.pdfReview", "1") !== "0",
  setPdfReview: (v) => {
    saveLs("oleafly.pdfReview", v ? "1" : "0");
    set({ pdfReview: v });
  },
  previewOpensOn: ls(PREVIEW_OPENS_ON_STORAGE_KEY, "pdf") === "live" ? "live" : "pdf",
  setPreviewOpensOn: (v) => {
    saveLs(PREVIEW_OPENS_ON_STORAGE_KEY, v);
    set({ previewOpensOn: v });
  },
  livePages: ls("oleafly.livePages", "0") === "1",
  setLivePages: (v) => {
    saveLs("oleafly.livePages", v ? "1" : "0");
    set({ livePages: v });
  },
  pdfBookSpreads: ls("oleafly.pdfBookSpreads", "1") !== "0",
  setPdfBookSpreads: (v) => {
    saveLs("oleafly.pdfBookSpreads", v ? "1" : "0");
    set({ pdfBookSpreads: v });
  },
  aiCompletion: ls("oleafly.aiCompletion", "0") === "1",
  setAiCompletion: (v) => {
    saveLs("oleafly.aiCompletion", v ? "1" : "0");
    set({ aiCompletion: v });
  },
  aiCompletionProvider: ls("oleafly.aiCompletion.provider", ""),
  aiCompletionModel: ls("oleafly.aiCompletion.model", ""),
  setAiCompletionModel: (providerId, modelId) => {
    saveLs("oleafly.aiCompletion.provider", providerId);
    saveLs("oleafly.aiCompletion.model", modelId);
    set({ aiCompletionProvider: providerId, aiCompletionModel: modelId });
  },
  ...readNotesAppearance((key) => ls(key, "")),
  setNotesAppearance: (key, v) => {
    const value = normalizeNotesSetting(key, v);
    saveLs(NOTES_APPEARANCE_STORAGE_KEYS[key], storedDefault(value));
    const previous = get().notesLineHeight;
    const seeded =
      key === "notesLineHeight" && value === "custom" && previous !== "custom"
        ? seedCustomLineHeight(NOTES_APPEARANCE_STORAGE_KEYS.notesCustomLineHeight, () => TEXT_LINE_HEIGHTS[previous])
        : null;
    set(seeded === null ? ({ [key]: value } as Partial<SettingsState>) : { notesLineHeight: "custom", notesCustomLineHeight: seeded });
  },
  ...readVisualAppearance((key) => ls(key, "")),
  setVisualAppearance: (key, v) => {
    const value = normalizeVisualSetting(key, v);
    saveLs(VISUAL_APPEARANCE_STORAGE_KEYS[key], storedDefault(value));
    const state = get();
    const previous = state.visualLineHeight;
    const seeded =
      key === "visualLineHeight" && value === "custom" && previous !== "custom"
        ? seedCustomLineHeight(VISUAL_APPEARANCE_STORAGE_KEYS.visualCustomLineHeight, () =>
            previous === "editor"
              ? editorLineHeightValue(state.editorLineHeight, state.editorCustomLineHeight)
              : TEXT_LINE_HEIGHTS[previous],
          )
        : null;
    set(seeded === null ? ({ [key]: value } as Partial<SettingsState>) : { visualLineHeight: "custom", visualCustomLineHeight: seeded });
  },
  notesPeriodic: readPeriodic(ls(NOTES_PERIODIC_KEY, "")),
  setNotesPeriodic: (kind, patch) => {
    const current = get().notesPeriodic;
    const notesPeriodic = normalizePeriodic({ ...current, [kind]: { ...current[kind], ...patch } });
    saveLs(NOTES_PERIODIC_KEY, JSON.stringify(notesPeriodic));
    set({ notesPeriodic });
  },
  setNotesWeekStart: (weekStart) => {
    const notesPeriodic = normalizePeriodic({ ...get().notesPeriodic, weekStart });
    saveLs(NOTES_PERIODIC_KEY, JSON.stringify(notesPeriodic));
    set({ notesPeriodic });
  },
  showTree: true,
  toggleTree: () => set((s) => ({ showTree: !s.showTree })),
  setShowTree: (v) => set({ showTree: v }),
  hotkeysOpen: false,
  setHotkeysOpen: (v) => set({ hotkeysOpen: v }),
  railTab: "files",
  setRailTab: (v) => set({ railTab: v }),
  setLayoutPreset: (preset) => {
    switch (preset) {
      case "editor-preview-ai":
        set({ viewMode: "split", assistantOpen: true, workspaceHidden: false });
        break;
      case "editor-preview":
        set({ viewMode: "split", assistantOpen: false, workspaceHidden: false });
        break;
      case "editor-ai":
        set({ viewMode: "editor", assistantOpen: true, workspaceHidden: false });
        break;
      case "preview-ai":
        set({ viewMode: "pdf", assistantOpen: true, workspaceHidden: false });
        break;
      case "editor-only":
        set({ viewMode: "editor", assistantOpen: false, workspaceHidden: false });
        break;
      case "preview-only":
        set({ viewMode: "pdf", assistantOpen: false, workspaceHidden: false });
        break;
      case "ai-only":
        set({ assistantOpen: true, workspaceHidden: true });
        break;
    }
  },
  defaultLatexEngine: readDefaultLatexEngine(ls("oleafly.defaultLatexEngine", "tectonic")),
  setDefaultLatexEngine: (v) => {
    saveLs("oleafly.defaultLatexEngine", v);
    set({ defaultLatexEngine: v });
  },
  resetGeneralPreferences: () => {
    get().setUiLocalePreference(PREF_DEFAULTS.uiLocalePreference);
    for (const rule of get().harperDisabledRules) {
      forgetRuleSuppressedHere(rule);
    }
    set(restoreSection("general"));
    notifyProofreadingSettingsChanged("reset", get());
  },
  resetAppearancePreferences: () => {
    set(restoreSection("appearance"));
  },
  resetExperimentationPreferences: () => {
    set(restoreSection("experimentation"));
  },
  resetEnginePreferences: () => {
    set(restoreSection("engine"));
  },
  resetSnippetsPreferences: () => {
    set(restoreSection("snippets"));
  },
  resetToDefaults: () => {
    get().resetGeneralPreferences();
    get().resetAppearancePreferences();
    get().resetExperimentationPreferences();
    get().resetEnginePreferences();
    get().resetSnippetsPreferences();
    set({ terminalOpen: false });
  },
});

export const useSettingsStore = create<SettingsState>(settingsState);

const SYNCED_SETTINGS: Readonly<Record<string, string | null>> = Object.assign(
  { snippetAutoNoteShown: "oleafly.snippets.autoNote", snippetFastMathTipShown: "oleafly.snippets.fastMathTip" },
  ...Object.values(SECTION_SETTINGS),
);

const PROOFREADING_SETTINGS: readonly PrefKey[] = [
  "spellcheck",
  "harper",
  "languageTool",
  "languageToolServer",
  "languageToolForEnglish",
  "grammarDialect",
  "dictionaryLocale",
  "showRegionalism",
  "showWordChoice",
  "harperDisabledRules",
  "harperEnabledRules",
];

function applyStoredSettings(): void {
  const current = useSettingsStore.getState();
  const stored = settingsState(() => undefined, useSettingsStore.getState, useSettingsStore);
  const changed: Partial<Record<keyof SettingsState, unknown>> = {};
  for (const [key, storageKey] of Object.entries(SYNCED_SETTINGS) as [keyof SettingsState, string | null][]) {
    if (storageKey && storedDefault(stored[key]) !== storedDefault(current[key])) changed[key] = stored[key];
  }
  if (Object.keys(changed).length === 0) return;
  for (const rule of current.harperDisabledRules) {
    if (!stored.harperDisabledRules.includes(rule)) forgetRuleSuppressedHere(rule);
  }
  useSettingsStore.setState(changed as Partial<SettingsState>);
  if (PROOFREADING_SETTINGS.some((key) => key in changed)) {
    notifyProofreadingSettingsChanged("sync", useSettingsStore.getState());
  }
}

export const collaboratorNameModes: PeerNameModeSource = {
  mode: () => useSettingsStore.getState().collaboratorNames,
  subscribe: (listener) =>
    useSettingsStore.subscribe((state, previous) => {
      if (state.collaboratorNames !== previous.collaboratorNames) listener();
    }),
};

followStorage(
  Object.values(SYNCED_SETTINGS).filter((key): key is string => key !== null),
  applyStoredSettings,
);
