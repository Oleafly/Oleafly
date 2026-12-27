import { type KeyPlatform, keyPlatform } from "@/lib/keyboard";
import type { EditorKeyId } from "@/store/editor-keymap";
import type { ShortcutId } from "@/store/shortcuts";

export const KEYMAP_PRESET_IDS = ["oleafly", "texstudio", "texmaker"] as const;
export type KeymapPresetId = (typeof KEYMAP_PRESET_IDS)[number];

export const KEYMAP_PRESET_NAMES: Readonly<Record<KeymapPresetId, string>> = {
  oleafly: "Oleafly",
  texstudio: "TeXstudio",
  texmaker: "Texmaker",
};

export function isKeymapPresetId(value: unknown): value is KeymapPresetId {
  return KEYMAP_PRESET_IDS.includes(value as KeymapPresetId);
}

// One key everywhere, or one per platform with `key` for the rest. A platform
// left out keeps Oleafly's own key, and "" leaves the action without one.
type PresetKey = string | Readonly<Partial<Record<"key" | KeyPlatform, string>>>;

interface KeymapPreset {
  readonly app: Readonly<Partial<Record<ShortcutId, PresetKey>>>;
  readonly editor: Readonly<Partial<Record<EditorKeyId, PresetKey>>>;
}

// GNOME and XFCE switch workspaces with Ctrl-Alt-arrow, so Linux moves the
// focus with F6's neighbours instead.
const FOCUS_PARTS = {
  focusNextPart: { key: "Mod-Alt-ArrowRight", linux: "Mod-F6" },
  focusPreviousPart: { key: "Mod-Alt-ArrowLeft", linux: "Mod-Shift-F6" },
} as const;

// TeXstudio's LaTeX and Math menus started out as Texmaker's, and the two still
// share these. A few need a key of their own on one system. Option with a letter
// types a character on macOS, so the editor leaves it alone, and Command-Shift-Q
// logs out before any app sees it. On Linux GTK takes Ctrl-Shift-U, with Alt or
// without, to type a character by its code, and that types over the selection.
const LATEX_KEYS = {
  emphasis: "Mod-Shift-e",
  typewriter: "Mod-Shift-t",
  smallCaps: "Mod-Shift-c",
  sansSerif: "Mod-Shift-a",
  listItem: "Mod-Shift-i",
  lineBreak: "Mod-Enter",
  inlineMath: "Mod-Shift-m",
  displayMath: { key: "Alt-Shift-m", mac: "Mod-Alt-Shift-m" },
  equation: "Mod-Shift-n",
  subscript: "Mod-Shift-d",
  superscript: { key: "Mod-Shift-u", linux: "Mod-Alt-u" },
  fraction: { key: "Alt-Shift-f", mac: "Mod-Alt-Shift-f" },
  displayFraction: "Mod-Shift-f",
  squareRoot: { key: "Mod-Shift-q", mac: "Ctrl-Shift-q" },
  leftDelimiter: "Mod-Shift-l",
  rightDelimiter: "Mod-Shift-r",
  duplicate: "",
  nextBookmark: "",
  previousBookmark: "",
  promoteSection: "",
  demoteSection: "",
} as const;

// Read from the editors' own sources: uiconfig.xml, texstudio.cpp and
// qeditor.cpp of TeXstudio 4.9.10, and texmaker.cpp of Texmaker 5.0.2, checked
// against the Texmaker 6 manual. Qt's Ctrl is Command on macOS, as Mod is here.
// docs/KeyboardShortcuts.md lists what each one maps to.
const PRESETS: Readonly<Record<KeymapPresetId, KeymapPreset>> = {
  oleafly: { app: {}, editor: {} },
  texstudio: {
    app: {
      recompile: "F5",
      compileOnly: "F6",
      forwardSync: "F7",
      commandPalette: "Mod-Shift-p",
      nextTab: "Mod-PageDown",
      previousTab: "Mod-PageUp",
      newWindow: "Mod-Alt-Shift-n",
      toggleZenMode: { windows: "F11", linux: "F11" },
      ...FOCUS_PARTS,
    },
    editor: {
      ...LATEX_KEYS,
      insertEnvironment: "Mod-e",
      closeEnvironment: "Alt-Enter",
      deleteLine: "Mod-k",
      deleteToLineEnd: { windows: "Alt-k", linux: "Alt-k" },
      toggleComment: "Mod-t",
      uncommentLine: "Mod-u",
      selectLine: { windows: "Mod-l", linux: "Mod-l" },
      gotoLine: { key: "Mod-g", mac: "Mod-l" },
      replace: "Mod-r",
      nextProblem: { windows: "Mod-Shift-ArrowDown", linux: "Mod-Shift-ArrowDown" },
      previousProblem: { windows: "Mod-Shift-ArrowUp", linux: "Mod-Shift-ArrowUp" },
      askAi: "Mod-j",
    },
  },
  texmaker: {
    app: {
      recompile: "F1",
      compileOnly: "F6",
      forwardSync: "F7",
      nextTab: "Alt-PageDown",
      previousTab: "Alt-PageUp",
      newWindow: "Mod-Alt-Shift-n",
      toggleZenMode: { windows: "Mod-Shift-F11", linux: "Mod-Shift-F11" },
      ...FOCUS_PARTS,
    },
    editor: {
      ...LATEX_KEYS,
      slanted: "Mod-Shift-s",
      commentLine: "Mod-t",
      uncommentLine: "Mod-u",
      indentMore: { key: "Mod->", mac: "Mod-Shift-." },
      indentLess: { key: "Mod-<", mac: "Mod-Shift-," },
      gotoLine: "Mod-g",
      findNext: { windows: "Mod-m", linux: "Mod-m" },
      replace: "Mod-r",
      nextProblem: "Alt-ArrowDown",
      previousProblem: "Alt-ArrowUp",
      toggleTabFocus: { windows: "Alt-m", linux: "Alt-m" },
    },
  },
};

function resolved<Id extends string>(
  keys: Readonly<Partial<Record<Id, PresetKey>>>,
  platform: KeyPlatform,
): Partial<Record<Id, string>> {
  const result: Partial<Record<Id, string>> = {};
  for (const [id, spec] of Object.entries(keys) as [Id, PresetKey][]) {
    const key = typeof spec === "string" ? spec : (spec[platform] ?? spec.key);
    if (key !== undefined) result[id] = key;
  }
  return result;
}

export function presetAppKeys(id: KeymapPresetId): Partial<Record<ShortcutId, string>> {
  return resolved(PRESETS[id].app, keyPlatform());
}

export function presetEditorKeys(id: KeymapPresetId): Partial<Record<EditorKeyId, string>> {
  return resolved(PRESETS[id].editor, keyPlatform());
}
