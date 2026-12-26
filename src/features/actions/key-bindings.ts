import type { ActionRecord } from "@oleafly/actions";
import { builtInLabel, keyActionLabel } from "@/components/settings/shortcuts/key-labels";
import { canonicalChord } from "@/lib/keyboard";
import { builtInUsingKey } from "@/lib/keymap-conflicts";
import { EDITOR_KEY_DEFINITIONS, useEditorKeymapStore } from "@/store/editor-keymap";
import { bindingKey, isValidBinding, reservedShortcutAction, SHORTCUT_DEFINITIONS, type ShortcutBinding, type ShortcutDefinition, sameShortcutBinding, useShortcutStore } from "@/store/shortcuts";
import { useActionStore } from "./store";

const MODIFIERS = { Mod: "mod", Ctrl: "ctrl", Alt: "alt", Shift: "shift" } as const;

/** Reads keys as an action file writes them, such as `Alt-Shift-F3` or `Mod-Alt-p`. */
export function bindingOf(keys: string): ShortcutBinding | null {
  const binding: ShortcutBinding = { key: "" };
  let rest = keys.trim();
  for (;;) {
    const match = /^(Mod|Ctrl|Alt|Shift)-(?=.)/iu.exec(rest);
    if (!match) break;
    const name = (match[1][0].toUpperCase() + match[1].slice(1).toLowerCase()) as keyof typeof MODIFIERS;
    binding[MODIFIERS[name]] = true;
    rest = rest.slice(match[0].length);
  }
  binding.key = rest === "Space" ? " " : rest;
  return isValidBinding(binding) ? binding : null;
}

/** The app shortcut or the recorded editor key with these keys. Both can be changed in Settings. */
export function changeableOwner(binding: ShortcutBinding, counts: (shortcut: ShortcutDefinition) => boolean): string | null {
  const wanted = canonicalChord(bindingKey(binding));
  if (wanted === null) return null;
  const { bindings } = useShortcutStore.getState();
  const app = SHORTCUT_DEFINITIONS.find((shortcut) => counts(shortcut) && canonicalChord(bindingKey(bindings[shortcut.id])) === wanted);
  if (app) return keyActionLabel({ kind: "app", id: app.id });
  const { keys } = useEditorKeymapStore.getState();
  const editor = EDITOR_KEY_DEFINITIONS.find(({ id }) => canonicalChord(keys[id]) === wanted);
  return editor ? keyActionLabel({ kind: "editor", id: editor.id }) : null;
}

/** What has these keys in a project: an app shortcut, an editor key or a built-in one. An empty name is a key the system or the editor can't do without. */
export function appKeyOwner(binding: ShortcutBinding): string | null {
  if (reservedShortcutAction(binding)) return "";
  const owner = changeableOwner(binding, ({ scope }) => scope !== "notes");
  if (owner !== null) return owner;
  const builtIn = builtInUsingKey(bindingKey(binding), (category) => category !== "notes");
  return builtIn ? builtInLabel(builtIn) : null;
}

/** The keys an imported action may keep: nothing in the app and no other action has them. */
export function keysToImport(keys: string, taken: Set<string>): string {
  const binding = keys ? bindingOf(keys) : null;
  if (!binding || appKeyOwner(binding) !== null || actionWithKeys(binding)) return "";
  const own = bindingKey(binding);
  if (taken.has(own)) return "";
  taken.add(own);
  return own;
}

export function actionWithKeys(binding: ShortcutBinding, except?: string): ActionRecord | undefined {
  return useActionStore.getState().records.find((record) => {
    const own = record.keys && record.id !== except ? bindingOf(record.keys) : null;
    return own !== null && sameShortcutBinding(own, binding);
  });
}
