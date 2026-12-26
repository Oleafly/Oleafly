import { create } from "zustand";
import { EDITOR_COMMAND_IDS, type EditorCommandId } from "@oleafly/editor";
import {
  isAltGraphCharacter,
  isUnbindableKey,
  KEY_MODIFIERS,
  type KeyChord,
  type KeyPlatform,
  keyPlatform,
  parseKeyChord,
} from "@/lib/keyboard";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";

export type EditorKeyId = EditorCommandId;

export interface EditorKeyDefinition {
  id: EditorKeyId;
  defaultKey: string;
}

type PlatformKey = Readonly<Record<KeyPlatform, string>>;

function platformKey(id: EditorKeyId, keys: PlatformKey): EditorKeyDefinition {
  return { id, defaultKey: keys[keyPlatform()] };
}

export const EDITOR_KEY_DEFINITIONS: readonly EditorKeyDefinition[] = [
  platformKey("uppercase", { mac: "Ctrl-u", windows: "", linux: "" }),
  platformKey("lowercase", { mac: "Ctrl-Shift-u", windows: "", linux: "" }),
  { id: "titleCase", defaultKey: "" },
  { id: "deleteLine", defaultKey: "Mod-Shift-k" },
  { id: "duplicate", defaultKey: "Mod-Shift-d" },
  platformKey("addCursorAbove", { mac: "Mod-Alt-ArrowUp", windows: "Ctrl-Alt-ArrowUp", linux: "Shift-Alt-ArrowUp" }),
  platformKey("addCursorBelow", { mac: "Mod-Alt-ArrowDown", windows: "Ctrl-Alt-ArrowDown", linux: "Shift-Alt-ArrowDown" }),
  { id: "gotoLine", defaultKey: "Ctrl-g" },
  { id: "toggleComment", defaultKey: "Mod-/" },
  { id: "selectNextOccurrence", defaultKey: "Mod-d" },
  { id: "indentMore", defaultKey: "" },
  { id: "indentLess", defaultKey: "" },
  { id: "moveSectionUp", defaultKey: "" },
  { id: "moveSectionDown", defaultKey: "" },
  platformKey("promoteSection", { mac: "", windows: "Ctrl-Alt-ArrowLeft", linux: "" }),
  { id: "replaceInProject", defaultKey: "Mod-Shift-h" },
  { id: "highlightText", defaultKey: "" },
  { id: "strikeText", defaultKey: "" },
  { id: "insertPageBreak", defaultKey: "" },
  { id: "toggleEquationNumber", defaultKey: "" },
  { id: "toggleBookmark", defaultKey: "Mod-F7" },
  { id: "nextBookmark", defaultKey: "F7" },
  { id: "previousBookmark", defaultKey: "Shift-F7" },
  platformKey("demoteSection", { mac: "", windows: "Ctrl-Alt-ArrowRight", linux: "" }),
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
  if (!left || !right) return false;
  const effectiveKey = (value: string): string | null => {
    const parsed = parseEditorKey(normalizeEditorKey(value));
    if (!parsed) return null;
    const modifiers = new Set<string>(parsed.modifiers.map((modifier) =>
      modifier === "Mod" ? (isApple() ? "Cmd" : "Ctrl") : modifier,
    ));
    return [...KEY_MODIFIERS.filter((modifier) => modifiers.has(modifier)), parsed.key].join("-");
  };
  const normalized = effectiveKey(left);
  return normalized !== null && normalized === effectiveKey(right);
}

const APPLE_PLATFORM = /Mac|iPhone|iPad/;

function isApple(): boolean {
  return typeof navigator !== "undefined" && APPLE_PLATFORM.test(navigator.platform);
}

export function editorKeyFromEvent(event: KeyboardEvent): string | null {
  if (isUnbindableKey(event.key) || isAltGraphCharacter(event)) return null;
  const apple = isApple();
  const modifiers: string[] = [];
  if (event.metaKey && apple) modifiers.push("Mod");
  if (event.metaKey && !apple) modifiers.push("Cmd");
  if (event.ctrlKey) modifiers.push(apple ? "Ctrl" : "Mod");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  const key = event.key === " " ? "Space" : event.key;
  const named = key.length === 1 ? key.toLowerCase() : key;
  if (!isKeyName(named)) return null;
  const candidate = [...modifiers, named].join("-");
  return isValidEditorKey(candidate) ? normalizeEditorKey(candidate) : null;
}

const defaults = Object.fromEntries(
  EDITOR_KEY_DEFINITIONS.map((definition) => [definition.id, definition.defaultKey]),
) as EditorKeyBindings;

export const EDITOR_KEY_DEFAULTS: Readonly<EditorKeyBindings> = defaults;

export function editorKeysDifferFromDefaults(keys: EditorKeyBindings): boolean {
  return EDITOR_KEY_DEFINITIONS.some(
    ({ id }) => keys[id] !== defaults[id] && !sameEditorKey(keys[id], defaults[id]),
  );
}

const STORAGE_KEY = "oleafly.editorKeymap";

export function mergeEditorKeys(raw: unknown): EditorKeyBindings {
  if (!raw || typeof raw !== "object") return { ...defaults };
  const parsed = raw as Record<string, unknown>;
  const clean: Partial<EditorKeyBindings> = {};
  for (const id of EDITOR_COMMAND_IDS) {
    const value = parsed[id];
    if (typeof value !== "string") continue;
    if (value === "") clean[id] = "";
    else if (isValidEditorKey(value)) clean[id] = normalizeEditorKey(value);
  }
  return { ...defaults, ...clean };
}

function loadBindings(): EditorKeyBindings {
  return readJson(STORAGE_KEY, { ...defaults }, mergeEditorKeys);
}

function saveBindings(bindings: EditorKeyBindings) {
  writeJson(STORAGE_KEY, bindings);
}

interface EditorKeymapState {
  keys: EditorKeyBindings;
  setKey: (id: EditorKeyId, key: string) => void;
  resetKey: (id: EditorKeyId) => void;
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
      const keys = { ...state.keys, [id]: defaults[id] };
      saveBindings(keys);
      return { keys };
    }),
  resetAll: () => {
    const keys = { ...defaults };
    saveBindings(keys);
    set({ keys });
  },
}));

followStorage([STORAGE_KEY], () => useEditorKeymapStore.setState({ keys: loadBindings() }));
