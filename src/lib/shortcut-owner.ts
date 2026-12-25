import { i18n } from "@/i18n";
import { BUILT_IN_KEY_IDS, BUILT_IN_KEYS, type BuiltInKeyId, builtInKeyLabelId, builtInKeys } from "@/lib/built-in-keys";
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

/** What already uses these keys in a project: an app shortcut, an editor key or a built-in one. */
export function shortcutOwner(binding: ShortcutBinding): string | null {
  const { bindings } = useShortcutStore.getState();
  const app = SHORTCUT_DEFINITIONS.find(({ id, scope }) => scope !== "notes" && sameShortcutBinding(bindings[id], binding));
  if (app) return i18n.t(($) => $.settings.shortcuts.actions[app.id].label);
  const holds = (key: string) => chordBindings(key).some((own) => sameShortcutBinding(own, binding));
  const { keys } = useEditorKeymapStore.getState();
  const editor = EDITOR_KEY_DEFINITIONS.find(({ id }) => holds(keys[id]));
  if (editor) return i18n.t(($) => $.settings.shortcuts.editorKeys.labels[editor.id]);
  const builtIn = BUILT_IN_KEY_IDS.find((id) => {
    const { category }: { category: string } = BUILT_IN_KEYS[id];
    return category !== "notes" && builtInKeys(id).some(holds);
  });
  return builtIn ? builtInLabel(builtIn) : null;
}
