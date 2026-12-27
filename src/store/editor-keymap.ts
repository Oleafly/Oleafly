import { create } from "zustand";
import type { EditorCommandId } from "@oleafly/editor";
import { nonLatinLayoutKey, physicalKey, typesWithoutShift } from "@oleafly/editor/pressed-key";
import type { BuiltInKeyId } from "@/lib/built-in-keys";
import {
  canonicalChord,
  isAltGraphCharacter,
  isUnbindableKey,
  KEY_MODIFIERS,
  type KeyChord,
  type KeyPlatform,
  keyPlatform,
  parseKeyChord,
} from "@/lib/keyboard";
import { keymapBase } from "@/lib/keymap-base";
import { presetEditorKeys } from "@/lib/keymap-presets";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";

/** Commands the app runs itself. `EDITOR_KEY_COMMANDS` has one for each. */
export type AppEditorKeyId =
  | "commentLine"
  | "uncommentLine"
  | "selectLine"
  | "deleteToLineEnd"
  | "findNext"
  | "findPrevious"
  | "replace"
  | "nextProblem"
  | "previousProblem"
  | "askAi"
  | "toggleTabFocus"
  | "emphasis"
  | "underline"
  | "slanted"
  | "typewriter"
  | "smallCaps"
  | "sansSerif"
  | "inlineMath"
  | "displayMath"
  | "equation"
  | "subscript"
  | "superscript"
  | "fraction"
  | "displayFraction"
  | "squareRoot"
  | "leftDelimiter"
  | "rightDelimiter"
  | "listItem"
  | "lineBreak"
  | "insertEnvironment"
  | "closeEnvironment";

export type EditorKeyId = EditorCommandId | AppEditorKeyId;

export const EDITOR_KEY_GROUPS = ["editing", "text", "math", "structure"] as const;
export type EditorKeyGroup = (typeof EDITOR_KEY_GROUPS)[number];

export interface EditorKeyDefinition {
  id: EditorKeyId;
  defaultKey: string;
  group: EditorKeyGroup;
  // The action also has keys of its own that can't be changed. They keep
  // working beside the recorded one until another action takes them.
  builtIn?: BuiltInKeyId;
}

type PlatformKey = Readonly<Record<KeyPlatform, string>>;

function editing(id: EditorKeyId, keys: string | PlatformKey = ""): EditorKeyDefinition {
  return { id, defaultKey: typeof keys === "string" ? keys : keys[keyPlatform()], group: "editing" };
}

function builtInAction(id: AppEditorKeyId, builtIn: BuiltInKeyId, group: EditorKeyGroup = "editing"): EditorKeyDefinition {
  return { id, defaultKey: "", group, builtIn };
}

function writing(group: EditorKeyGroup, ...ids: EditorKeyId[]): EditorKeyDefinition[] {
  return ids.map((id) => ({ id, defaultKey: "", group }));
}

export const EDITOR_KEY_DEFINITIONS: readonly EditorKeyDefinition[] = [
  editing("toggleComment", "Mod-/"),
  editing("commentLine"),
  editing("uncommentLine"),
  editing("gotoLine", "Ctrl-g"),
  builtInAction("findNext", "findNext"),
  builtInAction("findPrevious", "findPrevious"),
  builtInAction("replace", "openReplace"),
  builtInAction("nextProblem", "nextDiagnostic"),
  builtInAction("previousProblem", "previousDiagnostic"),
  editing("deleteLine", "Mod-Shift-k"),
  editing("deleteToLineEnd"),
  editing("duplicate", "Mod-Shift-d"),
  builtInAction("selectLine", "selectLine"),
  editing("selectNextOccurrence", "Mod-d"),
  editing("addCursorAbove", { mac: "Mod-Alt-ArrowUp", windows: "Ctrl-Alt-ArrowUp", linux: "Shift-Alt-ArrowUp" }),
  editing("addCursorBelow", { mac: "Mod-Alt-ArrowDown", windows: "Ctrl-Alt-ArrowDown", linux: "Shift-Alt-ArrowDown" }),
  editing("indentMore"),
  editing("indentLess"),
  editing("uppercase", { mac: "Ctrl-u", windows: "", linux: "" }),
  editing("lowercase", { mac: "Ctrl-Shift-u", windows: "", linux: "" }),
  editing("titleCase"),
  editing("replaceInProject", "Mod-Shift-h"),
  editing("toggleBookmark", "Mod-F7"),
  editing("nextBookmark", "F7"),
  editing("previousBookmark", "Shift-F7"),
  builtInAction("askAi", "askAiEditSelection"),
  builtInAction("toggleTabFocus", "toggleTabFocusMode"),
  ...writing("text", "emphasis", "underline", "slanted", "typewriter", "smallCaps", "sansSerif", "highlightText", "strikeText"),
  ...writing(
    "math",
    "inlineMath",
    "displayMath",
    "equation",
    "subscript",
    "superscript",
    "fraction",
    "displayFraction",
    "squareRoot",
    "leftDelimiter",
    "rightDelimiter",
    "toggleEquationNumber",
  ),
  builtInAction("insertEnvironment", "surroundEnvironment", "structure"),
  builtInAction("closeEnvironment", "closeEnvironment", "structure"),
  ...writing("structure", "listItem", "lineBreak", "insertPageBreak", "moveSectionUp", "moveSectionDown"),
  { ...editing("promoteSection", { mac: "", windows: "Ctrl-Alt-ArrowLeft", linux: "" }), group: "structure" },
  { ...editing("demoteSection", { mac: "", windows: "Ctrl-Alt-ArrowRight", linux: "" }), group: "structure" },
];

export type EditorKeyBindings = Record<EditorKeyId, string>;

const NAMED_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Backspace",
  "Delete",
  "End",
  "Enter",
  "Escape",
  "Home",
  "Insert",
  "PageDown",
  "PageUp",
  "Space",
  "Tab",
]);

function isFunctionKey(value: string): boolean {
  return /^F([1-9]|1[0-2])$/.test(value);
}

function isKeyName(value: string): boolean {
  if (value.length === 1) return value.trim().length === 1;
  return isFunctionKey(value) || NAMED_KEYS.has(value);
}

export function parseEditorKey(value: string): KeyChord | null {
  const chord = parseKeyChord(value);
  if (!chord || !isKeyName(chord.key)) return null;
  const { modifiers, key } = chord;
  if (modifiers.length === 0 && !isFunctionKey(key)) return null;
  const shiftOnly = modifiers.every((modifier) => modifier === "Shift");
  if (shiftOnly && (key.length === 1 || key === "Space")) return null;
  if (modifiers.includes("Mod") && modifiers.includes("Cmd")) return null;
  return chord;
}

export function isValidEditorKey(value: string): boolean {
  return parseEditorKey(value) !== null;
}

export function normalizeEditorKey(value: string): string {
  const parsed = parseEditorKey(value);
  if (!parsed) return "";
  const ordered = KEY_MODIFIERS.filter((modifier) => parsed.modifiers.includes(modifier));
  const key = parsed.key.length === 1 ? parsed.key.toLowerCase() : parsed.key;
  return [...ordered, key].join("-");
}

export function sameEditorKey(left: string, right: string): boolean {
  return isValidEditorKey(left) && canonicalChord(left) === canonicalChord(right);
}

const APPLE_PLATFORM = /Mac|iPhone|iPad/;

function isApple(): boolean {
  return typeof navigator !== "undefined" && APPLE_PLATFORM.test(navigator.platform);
}

// Shift is part of typing ">" or "!", and CodeMirror looks for "Ctrl->", never
// "Ctrl-Shift->". While Command is held, macOS reports "." for Shift and "."
// instead, and CodeMirror looks for "Cmd-Shift-.".
function isShiftedSymbol(event: KeyboardEvent, key: string): boolean {
  return (
    key.length === 1 &&
    key !== " " &&
    key.toLowerCase() === key.toUpperCase() &&
    !typesWithoutShift(event, key)
  );
}

// The name of the key as CodeMirror can find it again: the Latin letter on the
// key when the layout, or Option beside Command on a Mac, types another character.
function pressedKeyName(event: KeyboardEvent, apple: boolean): string {
  if (event.key === " ") return "Space";
  const optionLevel = apple && event.altKey && event.key.length === 1;
  return (optionLevel ? physicalKey(event) : nonLatinLayoutKey(event)) ?? event.key;
}

// Option alone with a key is matched by the character it types ("å"), and with
// Shift as well that is a capital letter no binding is ever spelled with.
function typesOptionCapital(event: KeyboardEvent): boolean {
  return event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.length === 1;
}

function heldModifiers(event: KeyboardEvent, key: string, apple: boolean): string[] {
  const held: readonly (readonly [boolean, string])[] = [
    [event.metaKey, apple ? "Mod" : "Cmd"],
    [event.ctrlKey, apple ? "Ctrl" : "Mod"],
    [event.altKey, "Alt"],
    [event.shiftKey && !isShiftedSymbol(event, key), "Shift"],
  ];
  return held.filter(([down]) => down).map(([, name]) => name);
}

export function editorKeyFromEvent(event: KeyboardEvent): string | null {
  const apple = isApple();
  if (apple && typesOptionCapital(event)) return null;
  const optionAlone = apple && event.altKey && !event.ctrlKey && !event.metaKey;
  const key = optionAlone ? event.key : pressedKeyName(event, apple);
  if (isUnbindableKey(key) || isAltGraphCharacter(event)) return null;
  const named = key.length === 1 ? key.toLowerCase() : key;
  if (!isKeyName(named)) return null;
  const candidate = [...heldModifiers(event, key, apple), named].join("-");
  return isValidEditorKey(candidate) ? normalizeEditorKey(candidate) : null;
}

const defaults = Object.fromEntries(
  EDITOR_KEY_DEFINITIONS.map((definition) => [definition.id, definition.defaultKey]),
) as EditorKeyBindings;

export const EDITOR_KEY_DEFAULTS: Readonly<EditorKeyBindings> = defaults;

/** The keys a profile starts from, which a reset goes back to. */
export function originalEditorKeys(preset = keymapBase()): EditorKeyBindings {
  return { ...defaults, ...presetEditorKeys(preset) };
}

export function editorKeysDifferFromOriginals(keys: EditorKeyBindings): boolean {
  const originals = originalEditorKeys();
  return EDITOR_KEY_DEFINITIONS.some(
    ({ id }) => keys[id] !== originals[id] && !sameEditorKey(keys[id], originals[id]),
  );
}

const STORAGE_KEY = "oleafly.editorKeymap";

export function mergeEditorKeys(raw: unknown): EditorKeyBindings {
  const originals = originalEditorKeys();
  if (!raw || typeof raw !== "object") return originals;
  const parsed = raw as Record<string, unknown>;
  const clean: Partial<EditorKeyBindings> = {};
  for (const { id } of EDITOR_KEY_DEFINITIONS) {
    const value = parsed[id];
    if (typeof value !== "string") continue;
    if (value === "") clean[id] = "";
    else if (isValidEditorKey(value)) clean[id] = normalizeEditorKey(value);
  }
  return { ...originals, ...clean };
}

function loadBindings(): EditorKeyBindings {
  return readJson(STORAGE_KEY, originalEditorKeys(), mergeEditorKeys);
}

function saveBindings(bindings: EditorKeyBindings) {
  writeJson(STORAGE_KEY, bindings);
}

interface EditorKeymapState {
  keys: EditorKeyBindings;
  setKey: (id: EditorKeyId, key: string) => void;
  resetKey: (id: EditorKeyId) => void;
  replaceAll: (keys: EditorKeyBindings) => void;
  resetAll: () => void;
}

export const useEditorKeymapStore = create<EditorKeymapState>((set) => ({
  keys: loadBindings(),
  setKey: (id, key) =>
    set((state) => {
      const normalized = key ? normalizeEditorKey(key) : "";
      if (key && !normalized) return state;
      const keys = { ...state.keys, [id]: normalized };
      saveBindings(keys);
      return { keys };
    }),
  resetKey: (id) =>
    set((state) => {
      const keys = { ...state.keys, [id]: originalEditorKeys()[id] };
      saveBindings(keys);
      return { keys };
    }),
  replaceAll: (keys) => {
    saveBindings(keys);
    set({ keys });
  },
  resetAll: () => {
    const keys = originalEditorKeys();
    saveBindings(keys);
    set({ keys });
  },
}));

export function reloadEditorKeys(): void {
  useEditorKeymapStore.setState({ keys: loadBindings() });
}

followStorage([STORAGE_KEY], reloadEditorKeys);
