import { i18n } from "@/i18n";
import { BUILT_IN_KEY_IDS, BUILT_IN_KEYS, type BuiltInKeyCategory, type BuiltInKeyId, type BuiltInKeyLanguage, builtInKeyLabelId, builtInKeys } from "@/lib/built-in-keys";
import { parseKeyChord } from "@/lib/keyboard";
import { EDITOR_KEY_DEFINITIONS, useEditorKeymapStore } from "@/store/editor-keymap";
import { SHORTCUT_DEFINITIONS, type ShortcutBinding, sameShortcutBinding, useShortcutStore } from "@/store/shortcuts";

const KEY_RANGE = /^(\d)–(\d)$/u;

/** A built-in key can stand for a range, such as `Mod-1–9`. */
export function chordBindings(key: string): ShortcutBinding[] {
  const chord = parseKeyChord(key);
  if (!chord || chord.key === "Click") return [];
  const range = KEY_RANGE.exec(chord.key);
  const names = range
    ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, index) => String(Number(range[1]) + index))
    : [chord.key === "Space" ? " " : chord.key];
  return names.map((name) => ({
    key: name,
    mod: chord.modifiers.includes("Mod") || chord.modifiers.includes("Cmd"),
    ctrl: chord.modifiers.includes("Ctrl"),
    shift: chord.modifiers.includes("Shift"),
    alt: chord.modifiers.includes("Alt"),
  }));
}

export function builtInLabel(id: BuiltInKeyId): string {
  const labelId = builtInKeyLabelId(id);
  return i18n.t(($) => $.settings.shortcuts.builtIn.labels[labelId]);
}

/** The app shortcut or the recorded editor key with these keys. Both can be changed in Settings. */
export function changeableOwner(binding: ShortcutBinding, { terminal = true } = {}): string | null {
  const { bindings } = useShortcutStore.getState();
  const app = SHORTCUT_DEFINITIONS.find(({ id, scope }) => scope !== "notes" && (terminal || scope !== "dock") && sameShortcutBinding(bindings[id], binding));
  if (app) return i18n.t(($) => $.settings.shortcuts.actions[app.id].label);
  const holds = (key: string) => chordBindings(key).some((own) => sameShortcutBinding(own, binding));
  const { keys } = useEditorKeymapStore.getState();
  const editor = EDITOR_KEY_DEFINITIONS.find(({ id }) => holds(keys[id]));
  return editor ? i18n.t(($) => $.settings.shortcuts.editorKeys.labels[editor.id]) : null;
}

/** The fixed key of the editor, the PDF or a language with these keys. */
export function builtInOwner(
  binding: ShortcutBinding,
  counts: (key: { category: BuiltInKeyCategory; languages?: readonly BuiltInKeyLanguage[] }) => boolean = ({ category }) => category !== "notes",
): BuiltInKeyId | null {
  const holds = (key: string) => chordBindings(key).some((own) => sameShortcutBinding(own, binding));
  return BUILT_IN_KEY_IDS.find((id) => counts(BUILT_IN_KEYS[id]) && builtInKeys(id).some(holds)) ?? null;
}

/** What already uses these keys in a project: an app shortcut, an editor key or a built-in one. */
export function shortcutOwner(binding: ShortcutBinding): string | null {
  const changeable = changeableOwner(binding);
  if (changeable !== null) return changeable;
  const builtIn = builtInOwner(binding);
  return builtIn ? builtInLabel(builtIn) : null;
}
