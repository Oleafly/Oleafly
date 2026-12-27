import { NATIVE_MENU_SHORTCUTS } from "@/lib/native-dock-shortcuts";
import { matchesShortcut, type ShortcutBinding, type ShortcutId } from "@/store/shortcuts";

export type PreviewShortcutRoute =
  | { readonly runs: "window" }
  | { readonly runs: "main"; readonly raise: boolean }
  | { readonly runs: "surface" };

const MAIN = { runs: "main", raise: true } as const;
const MAIN_BEHIND = { runs: "main", raise: false } as const;
const WINDOW = { runs: "window" } as const;
const SURFACE = { runs: "surface" } as const;

export const PREVIEW_SHORTCUT_ROUTES = {
  recompile: MAIN_BEHIND,
  compileOnly: MAIN_BEHIND,
  forwardSync: MAIN_BEHIND,
  commandPalette: MAIN,
  searchDocuments: MAIN,
  shortcutReference: MAIN,
  openSettings: MAIN,
  toggleTerminal: MAIN,
  newTerminal: MAIN,
  closeTerminal: SURFACE,
  nextTerminal: SURFACE,
  previousTerminal: SURFACE,
  splitTerminalSideBySide: SURFACE,
  splitTerminalStacked: SURFACE,
  toggleSidebar: MAIN,
  toggleEditor: MAIN_BEHIND,
  togglePreview: MAIN_BEHIND,
  toggleAssistant: MAIN,
  toggleDiffPanel: MAIN,
  assistantModelPicker: SURFACE,
  assistantEffort: SURFACE,
  startDictation: SURFACE,
  toggleZenMode: MAIN,
  openFolder: MAIN,
  newProject: MAIN,
  newWindow: MAIN_BEHIND,
  zoomIn: WINDOW,
  zoomOut: WINDOW,
  resetZoom: WINDOW,
  copyPath: MAIN_BEHIND,
  copyRelativePath: MAIN_BEHIND,
  revealInFileManager: MAIN_BEHIND,
  nextTab: MAIN_BEHIND,
  previousTab: MAIN_BEHIND,
  openActions: MAIN,
  /** Comes forward only when it has a question. */
  runLastAction: MAIN_BEHIND,
  focusNextPart: MAIN,
  focusPreviousPart: MAIN,
  notesQuickSwitcher: SURFACE,
  notesTodayNote: SURFACE,
  notesGraph: SURFACE,
  notesLocalGraph: SURFACE,
  notesOutline: SURFACE,
  notesAskAgent: SURFACE,
  notesNewNote: SURFACE,
  notesSearch: SURFACE,
  notesBookmark: SURFACE,
  notesCopyLink: SURFACE,
  notesProperties: SURFACE,
  notesQuickCapture: SURFACE,
  notesCopyBlockLink: SURFACE,
  notesBack: SURFACE,
  notesForward: SURFACE,
} as const satisfies Record<ShortcutId, PreviewShortcutRoute>;

export type MainShortcut = {
  [Id in ShortcutId]: (typeof PREVIEW_SHORTCUT_ROUTES)[Id] extends { runs: "main" } ? Id : never;
}[ShortcutId];

export const MAIN_SHORTCUTS = (Object.keys(PREVIEW_SHORTCUT_ROUTES) as ShortcutId[]).filter(
  (id): id is MainShortcut => PREVIEW_SHORTCUT_ROUTES[id].runs === "main",
);

export function isMainShortcut(value: unknown): value is MainShortcut {
  return typeof value === "string" && (MAIN_SHORTCUTS as readonly string[]).includes(value);
}

export function raisesMain(id: MainShortcut): boolean {
  return PREVIEW_SHORTCUT_ROUTES[id].raise;
}

export function shortcutForMain(
  event: KeyboardEvent,
  bindings: Readonly<Record<ShortcutId, ShortcutBinding>>,
  nativeMenu: boolean,
): MainShortcut | null {
  return (
    MAIN_SHORTCUTS.find(
      (id) => !(nativeMenu && NATIVE_MENU_SHORTCUTS.has(id)) && matchesShortcut(event, bindings[id]),
    ) ?? null
  );
}
