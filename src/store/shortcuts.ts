import { nonLatinLayoutKey, physicalKey } from "@oleafly/editor/pressed-key";
import { create } from "zustand";
import { i18n } from "@/i18n";
import { isAltGraphCharacter, isUnbindableKey, keyText, parseKeyChord } from "@/lib/keyboard";
import { keymapBase } from "@/lib/keymap-base";
import { presetAppKeys } from "@/lib/keymap-presets";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";
import { isWindows } from "@/lib/utils";

export type ShortcutId =
  | "recompile"
  | "compileOnly"
  | "commandPalette"
  | "searchDocuments"
  | "forwardSync"
  | "shortcutReference"
  | "toggleTerminal"
  | "newTerminal"
  | "closeTerminal"
  | "nextTerminal"
  | "previousTerminal"
  | "splitTerminalSideBySide"
  | "splitTerminalStacked"
  | "toggleSidebar"
  | "toggleEditor"
  | "togglePreview"
  | "toggleAssistant"
  | "toggleDiffPanel"
  | "assistantModelPicker"
  | "assistantEffort"
  | "startDictation"
  | "toggleZenMode"
  | "openFolder"
  | "newWindow"
  | "newProject"
  | "openSettings"
  | "zoomIn"
  | "zoomOut"
  | "resetZoom"
  | "copyPath"
  | "copyRelativePath"
  | "revealInFileManager"
  | "nextTab"
  | "previousTab"
  | "openActions"
  | "runLastAction"
  | "focusNextPart"
  | "focusPreviousPart"
  | "notesQuickSwitcher"
  | "notesTodayNote"
  | "notesGraph"
  | "notesLocalGraph"
  | "notesOutline"
  | "notesAskAgent"
  | "notesNewNote"
  | "notesSearch"
  | "notesBookmark"
  | "notesCopyLink"
  | "notesProperties"
  | "notesQuickCapture"
  | "notesCopyBlockLink"
  | "notesBack"
  | "notesForward";

export interface ShortcutBinding {
  key: string;
  mod?: boolean;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  // Someone took the key away. Without this mark an empty key in storage is
  // only an old default, which a newer version may have given a key since.
  cleared?: true;
}

type ShortcutScope = "notes" | "dock" | "tabs" | "composer";

export interface ShortcutDefinition {
  id: ShortcutId;
  defaultBinding: ShortcutBinding;
  scope?: ShortcutScope;
}

const UNBOUND: ShortcutBinding = { key: "" };
export const CLEARED_BINDING: ShortcutBinding = { key: "", cleared: true };

const FUNCTION_KEY = /^F(?:[1-9]|1\d|2[0-4])$/;
const ALT_MOVE_KEY = /^(?:Arrow(?:Left|Right|Up|Down)|Page(?:Up|Down))$/;
const LATIN_LETTER = /^[a-z]$/i;

function onApplePlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

function shiftAltChord(alt: boolean, shift: boolean, key: string): boolean {
  return alt && shift && !onApplePlatform() && LATIN_LETTER.test(key);
}

function platformDefault(
  id: ShortcutId,
  apple: ShortcutBinding,
  other: ShortcutBinding,
  scope?: ShortcutScope,
): ShortcutDefinition {
  return {
    id,
    get defaultBinding() {
      return onApplePlatform() ? apple : other;
    },
    ...(scope ? { scope } : {}),
  };
}

function vscodeAltDefault(id: ShortcutId, key: string): ShortcutDefinition {
  return {
    id,
    get defaultBinding() {
      return isWindows ? { key, shift: true, alt: true } : { key, mod: true, alt: true };
    },
  };
}

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  {
    id: "recompile",
    defaultBinding: { key: "Enter", mod: true },
  },
  {
    id: "compileOnly",
    defaultBinding: UNBOUND,
  },
  {
    id: "commandPalette",
    defaultBinding: { key: "k", mod: true },
  },
  {
    id: "searchDocuments",
    defaultBinding: UNBOUND,
  },
  {
    id: "forwardSync",
    defaultBinding: { key: "j", mod: true, shift: true },
  },
  {
    id: "shortcutReference",
    defaultBinding: { key: "/", mod: true },
  },
  {
    id: "toggleTerminal",
    defaultBinding: { key: "`", ctrl: true },
  },
  {
    id: "newTerminal",
    defaultBinding: { key: "~", ctrl: true, shift: true },
  },
  {
    id: "closeTerminal",
    defaultBinding: { key: "w", ctrl: true, shift: true },
    scope: "dock",
  },
  {
    id: "nextTerminal",
    defaultBinding: { key: "PageDown", ctrl: true },
    scope: "dock",
  },
  {
    id: "previousTerminal",
    defaultBinding: { key: "PageUp", ctrl: true },
    scope: "dock",
  },
  platformDefault("splitTerminalSideBySide", { key: "d", mod: true }, { key: "d", mod: true, shift: true }, "dock"),
  platformDefault(
    "splitTerminalStacked",
    { key: "d", mod: true, shift: true },
    { key: "d", mod: true, shift: true, alt: true },
    "dock",
  ),
  {
    id: "toggleSidebar",
    defaultBinding: { key: "b", mod: true },
  },
  {
    id: "toggleEditor",
    defaultBinding: { key: "k", mod: true, alt: true },
  },
  {
    id: "togglePreview",
    defaultBinding: { key: "v", mod: true, alt: true },
  },
  {
    id: "toggleAssistant",
    defaultBinding: { key: "b", mod: true, alt: true },
  },
  {
    id: "toggleDiffPanel",
    defaultBinding: UNBOUND,
  },
  {
    id: "assistantModelPicker",
    defaultBinding: UNBOUND,
    scope: "composer",
  },
  {
    id: "assistantEffort",
    defaultBinding: { key: "t", ctrl: true },
    scope: "composer",
  },
  {
    id: "startDictation",
    defaultBinding: { key: " ", mod: true, shift: true },
  },
  platformDefault("toggleZenMode", { key: "f", mod: true, ctrl: true, shift: true }, { key: "F11", shift: true }),
  {
    id: "openFolder",
    defaultBinding: { key: "o", mod: true, shift: true },
  },
  {
    id: "newWindow",
    defaultBinding: { key: "n", mod: true, shift: true },
  },
  platformDefault("newProject", { key: "n", mod: true }, { key: "n", mod: true, alt: true }),
  {
    id: "openSettings",
    defaultBinding: { key: ",", mod: true },
  },
  {
    id: "zoomIn",
    defaultBinding: { key: "=", mod: true },
  },
  {
    id: "zoomOut",
    defaultBinding: { key: "-", mod: true },
  },
  {
    id: "resetZoom",
    defaultBinding: { key: "0", mod: true },
  },
  vscodeAltDefault("copyPath", "c"),
  {
    id: "copyRelativePath",
    defaultBinding: { key: "c", mod: true, shift: true, alt: true },
  },
  vscodeAltDefault("revealInFileManager", "r"),
  {
    id: "nextTab",
    defaultBinding: UNBOUND,
    scope: "tabs",
  },
  {
    id: "previousTab",
    defaultBinding: UNBOUND,
    scope: "tabs",
  },
  {
    id: "openActions",
    defaultBinding: { key: "F9" },
  },
  {
    id: "runLastAction",
    defaultBinding: { key: "F9", shift: true },
  },
  {
    id: "focusNextPart",
    defaultBinding: { key: "F6" },
  },
  {
    id: "focusPreviousPart",
    defaultBinding: { key: "F6", shift: true },
  },
  {
    id: "notesQuickSwitcher",
    defaultBinding: { key: "o", mod: true },
    scope: "notes",
  },
  {
    id: "notesTodayNote",
    defaultBinding: { key: "d", mod: true, shift: true },
    scope: "notes",
  },
  {
    id: "notesGraph",
    defaultBinding: { key: "g", mod: true, shift: true },
    scope: "notes",
  },
  platformDefault("notesLocalGraph", { key: "g", mod: true, alt: true }, { key: "m", mod: true, shift: true }, "notes"),
  platformDefault("notesOutline", { key: "o", mod: true, alt: true }, { key: "q", mod: true, shift: true }, "notes"),
  {
    id: "notesAskAgent",
    defaultBinding: { key: "j", mod: true },
    scope: "notes",
  },
  platformDefault("notesNewNote", { key: "n", mod: true, alt: true }, { key: "n", mod: true }, "notes"),
  platformDefault("notesSearch", { key: "f", mod: true, alt: true }, { key: "a", mod: true, shift: true }, "notes"),
  { id: "notesBookmark", defaultBinding: { key: "y", mod: true, shift: true }, scope: "notes" },
  platformDefault("notesCopyLink", { key: "l", mod: true, alt: true }, { key: "x", mod: true, shift: true }, "notes"),
  platformDefault("notesProperties", { key: "i", mod: true, alt: true }, { key: "t", mod: true, shift: true }, "notes"),
  {
    id: "notesQuickCapture",
    defaultBinding: { key: " ", mod: true, shift: true, alt: true },
    scope: "notes",
  },
  {
    id: "notesCopyBlockLink",
    defaultBinding: { key: "l", mod: true, shift: true },
    scope: "notes",
  },
  platformDefault("notesBack", { key: "[", mod: true }, { key: "ArrowLeft", alt: true }, "notes"),
  platformDefault("notesForward", { key: "]", mod: true }, { key: "ArrowRight", alt: true }, "notes"),
];

export type ShortcutBindings = Record<ShortcutId, ShortcutBinding>;

const SHORTCUTS_WITHOUT_NOTES = SHORTCUT_DEFINITIONS.filter((definition) => definition.scope !== "notes");

export function shortcutDefinitionsInEffect(notes: boolean): readonly ShortcutDefinition[] {
  return notes ? SHORTCUT_DEFINITIONS : SHORTCUTS_WITHOUT_NOTES;
}

// Keys that never act in the same place, so both can use one key. Notes has a
// message box of its own, and switching tabs works from the assistant's.
const SCOPES_APART: Readonly<Record<ShortcutScope, readonly ShortcutScope[]>> = {
  dock: ["notes", "tabs", "composer"],
  notes: ["dock", "tabs"],
  tabs: ["dock", "notes"],
  composer: ["dock"],
};

export function shortcutScopesOverlap(left?: ShortcutScope, right?: ShortcutScope): boolean {
  return !left || !right || !SCOPES_APART[left].includes(right);
}

function defaultBindings(): ShortcutBindings {
  return Object.fromEntries(
    SHORTCUT_DEFINITIONS.map((definition) => [definition.id, definition.defaultBinding]),
  ) as ShortcutBindings;
}

export function bindingFromKey(key: string): ShortcutBinding {
  const chord = parseKeyChord(key);
  if (!chord) return CLEARED_BINDING;
  const has = (modifier: (typeof chord.modifiers)[number]) => chord.modifiers.includes(modifier);
  return {
    key: chord.key === "Space" ? " " : chord.key,
    ...(has("Mod") || has("Cmd") ? { mod: true } : {}),
    ...(has("Ctrl") ? { ctrl: true } : {}),
    ...(has("Shift") ? { shift: true } : {}),
    ...(has("Alt") ? { alt: true } : {}),
  };
}

/** The keys a profile starts from, which a reset goes back to. */
export function originalBindings(preset = keymapBase()): ShortcutBindings {
  const bindings = defaultBindings();
  for (const [id, key] of Object.entries(presetAppKeys(preset)) as [ShortcutId, string][]) {
    bindings[id] = bindingFromKey(key);
  }
  return bindings;
}

export function shortcutsDifferFromOriginals(bindings: ShortcutBindings): boolean {
  const originals = originalBindings();
  return SHORTCUT_DEFINITIONS.some(({ id }) => !sameShortcutBinding(bindings[id], originals[id]));
}

export function isValidBinding(value: unknown): value is ShortcutBinding {
  if (!value || typeof value !== "object") return false;
  const { key, mod, ctrl, shift, alt } = value as {
    key?: unknown;
    mod?: unknown;
    ctrl?: unknown;
    shift?: unknown;
    alt?: unknown;
  };
  return (
    typeof key === "string" &&
    key !== "" &&
    !isUnbindableKey(key) &&
    Boolean(
      mod ||
        ctrl ||
        FUNCTION_KEY.test(key) ||
        (alt && ALT_MOVE_KEY.test(key)) ||
        shiftAltChord(Boolean(alt), Boolean(shift), key),
    )
  );
}

const NOTES_NEW_NOTE_BEFORE_NEW_WINDOW: ShortcutBinding = { key: "n", mod: true, shift: true };

function isClearedBinding(value: unknown): boolean {
  const binding = value as ShortcutBinding | null | undefined;
  return binding?.key === "" && binding.cleared === true;
}

function storedBindings(value: unknown): ShortcutBindings {
  const originals = originalBindings();
  const parsed = value as Record<string, unknown>;
  const clean: Partial<ShortcutBindings> = {};
  for (const id of Object.keys(originals) as ShortcutId[]) {
    const binding = parsed[id];
    if (isValidBinding(binding)) clean[id] = binding;
    else if (isClearedBinding(binding)) clean[id] = CLEARED_BINDING;
  }
  if (
    parsed.newWindow === undefined &&
    !onApplePlatform() &&
    clean.notesNewNote &&
    sameShortcutBinding(clean.notesNewNote, NOTES_NEW_NOTE_BEFORE_NEW_WINDOW)
  ) {
    delete clean.notesNewNote;
  }
  return { ...originals, ...clean };
}

const STORAGE_KEY = "oleafly.shortcuts";

function loadBindings(): ShortcutBindings {
  return readJson(STORAGE_KEY, originalBindings(), storedBindings);
}

function saveBindings(bindings: ShortcutBindings) {
  writeJson(STORAGE_KEY, bindings);
}

interface ShortcutState {
  bindings: ShortcutBindings;
  setBinding: (id: ShortcutId, binding: ShortcutBinding) => void;
  resetBinding: (id: ShortcutId) => void;
  replaceAll: (bindings: ShortcutBindings) => void;
  resetAll: () => void;
}

export const useShortcutStore = create<ShortcutState>((set) => ({
  bindings: loadBindings(),
  setBinding: (id, binding) =>
    set((state) => {
      const bindings = { ...state.bindings, [id]: binding };
      saveBindings(bindings);
      return { bindings };
    }),
  resetBinding: (id) =>
    set((state) => {
      const bindings = { ...state.bindings, [id]: originalBindings()[id] };
      saveBindings(bindings);
      return { bindings };
    }),
  replaceAll: (bindings) => {
    saveBindings(bindings);
    set({ bindings });
  },
  resetAll: () => {
    const bindings = originalBindings();
    saveBindings(bindings);
    set({ bindings });
  },
}));

export function reloadShortcuts(): void {
  useShortcutStore.setState({ bindings: loadBindings() });
}

followStorage([STORAGE_KEY], reloadShortcuts);

const PRINTABLE_ASCII = /^[\x20-\x7e]$/;

function optionLevelKey(event: KeyboardEvent, apple: boolean): string | null {
  if (!apple || !event.altKey) return null;
  if (event.key !== "Dead" && (event.key.length !== 1 || PRINTABLE_ASCII.test(event.key))) return null;
  return physicalKey(event);
}

function isBackquoteBinding(key: string): boolean {
  return key === "`" || key === "~";
}

export interface BindingModifiers {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function bindingModifiers(binding: ShortcutBinding): BindingModifiers {
  const apple = onApplePlatform();
  return {
    ctrlKey: Boolean(binding.ctrl) || (!apple && Boolean(binding.mod)),
    metaKey: apple && Boolean(binding.mod),
    shiftKey: Boolean(binding.shift),
    altKey: Boolean(binding.alt),
  };
}

export function matchesShortcut(event: KeyboardEvent, binding: ShortcutBinding): boolean {
  if (!binding.key || isAltGraphCharacter(event)) return false;
  const apple = onApplePlatform();
  const { ctrlKey: ctrl, metaKey: meta } = bindingModifiers(binding);
  const key = binding.key.toLowerCase();
  const physicalBackquote = isBackquoteBinding(key) && event.code === "Backquote";
  return (
    (event.key.toLowerCase() === key ||
      optionLevelKey(event, apple) === key ||
      nonLatinLayoutKey(event) === key ||
      physicalBackquote) &&
    event.ctrlKey === ctrl &&
    event.metaKey === meta &&
    event.shiftKey === Boolean(binding.shift) &&
    event.altKey === Boolean(binding.alt)
  );
}

function eventKey(event: KeyboardEvent, apple: boolean): string {
  if (event.code === "Backquote") return event.shiftKey ? "~" : "`";
  const physical = optionLevelKey(event, apple) ?? nonLatinLayoutKey(event);
  if (physical) return physical;
  return event.key.length === 1 ? event.key.toLowerCase() : event.key;
}

export function bindingFromEvent(event: KeyboardEvent): ShortcutBinding | null {
  const apple = onApplePlatform();
  if (
    (!event.metaKey &&
      !event.ctrlKey &&
      !FUNCTION_KEY.test(event.key) &&
      !(event.altKey && ALT_MOVE_KEY.test(event.key)) &&
      !shiftAltChord(event.altKey, event.shiftKey, eventKey(event, apple))) ||
    (isUnbindableKey(event.key) && !optionLevelKey(event, apple) && !nonLatinLayoutKey(event)) ||
    event.key === "Tab" ||
    event.key === "Escape" ||
    isAltGraphCharacter(event)
  ) {
    return null;
  }
  return {
    key: eventKey(event, apple),
    ...(event.metaKey || (event.ctrlKey && !apple) ? { mod: true } : {}),
    ...(event.ctrlKey && apple ? { ctrl: true } : {}),
    shift: event.shiftKey,
    alt: event.altKey,
  };
}

export type ReservedShortcutAction =
  | "closeWindow"
  | "copy"
  | "cut"
  | "hide"
  | "minimize"
  | "paste"
  | "quit"
  | "save"
  | "selectAll"
  | "systemSearch"
  | "windowSwitching";

export function reservedShortcutAction(binding: ShortcutBinding): ReservedShortcutAction | null {
  const apple = onApplePlatform();
  const primaryModifier = apple
    ? Boolean(binding.mod) && !binding.ctrl
    : Boolean(binding.mod || binding.ctrl);
  if (!primaryModifier || binding.alt || binding.shift) return null;
  if (apple && binding.key === "`") return "windowSwitching";
  const reserved: Record<string, ReservedShortcutAction> = {
    a: "selectAll",
    c: "copy",
    q: "quit",
    s: "save",
    v: "paste",
    w: "closeWindow",
    x: "cut",
    " ": "systemSearch",
    space: "systemSearch",
    ...(apple ? { h: "hide", m: "minimize" } : {}),
  };
  return reserved[binding.key.toLowerCase()] ?? null;
}

export function sameShortcutBinding(left: ShortcutBinding, right: ShortcutBinding): boolean {
  const a = bindingModifiers(left);
  const b = bindingModifiers(right);
  return (
    left.key.toLowerCase() === right.key.toLowerCase() &&
    a.ctrlKey === b.ctrlKey &&
    a.metaKey === b.metaKey &&
    a.shiftKey === b.shiftKey &&
    a.altKey === b.altKey
  );
}

export function bindingKey(binding: ShortcutBinding): string {
  if (!binding.key) return "";
  const parts: string[] = [];
  if (binding.mod) parts.push("Mod");
  if (binding.ctrl) parts.push("Ctrl");
  if (binding.alt) parts.push("Alt");
  if (binding.shift) parts.push("Shift");
  parts.push(binding.key === " " ? "Space" : binding.key);
  return parts.join("-");
}

export function shortcutKey(id: ShortcutId): string {
  return bindingKey(useShortcutStore.getState().bindings[id]);
}

export function useShortcutKey(id: ShortcutId): string {
  return useShortcutStore((state) => bindingKey(state.bindings[id]));
}

export function shortcutLabel(binding: ShortcutBinding): string {
  if (!binding.key) return i18n.t(($) => $.settings.shortcuts.application.unbound);
  return keyText(bindingKey(binding));
}
