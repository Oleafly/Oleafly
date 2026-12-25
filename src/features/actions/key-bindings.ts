import type { ActionRecord } from "@oleafly/actions";
import { shortcutOwner } from "@/lib/shortcut-owner";
import { bindingKey, isValidBinding, reservedShortcutAction, type ShortcutBinding, sameShortcutBinding } from "@/store/shortcuts";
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

/** The app command that has these keys. An empty name is a key the system or the editor can't do without. */
export const appKeyOwner = (binding: ShortcutBinding): string | null => (reservedShortcutAction(binding) ? "" : shortcutOwner(binding));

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
