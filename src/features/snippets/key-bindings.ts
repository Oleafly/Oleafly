import { sharesDocuments, type SnippetRecord } from "@oleafly/snippets";
import { actionWithKeys, bindingOf } from "@/features/actions/key-bindings";
import type { BuiltInKeyId } from "@/lib/built-in-keys";
import { builtInLabel, builtInOwner, changeableOwner } from "@/lib/shortcut-owner";
import { bindingKey, reservedShortcutAction, type ShortcutBinding, sameShortcutBinding } from "@/store/shortcuts";
import { useSnippetStore } from "./store";

/** The editor is no use without these, so no snippet can have them. */
const ESSENTIAL: ReadonlySet<BuiltInKeyId> = new Set(["cut", "copy", "paste", "selectAll", "undo", "redo", "saveFile"]);

/**
 * Who keeps these keys when a snippet has them too: a shortcut that can be
 * changed in Settings, an action, or a key the editor can't do without. An
 * empty name belongs to the system. A snippet with such keys never runs.
 */
export function keysKeptBy(binding: ShortcutBinding): string | null {
  if (reservedShortcutAction(binding)) return "";
  // The terminal's own shortcuts work only inside it, so the editor can use the same keys.
  const owner = changeableOwner(binding, { terminal: false }) ?? actionWithKeys(binding)?.name;
  if (owner !== undefined) return owner;
  const essential = builtInOwner(binding);
  return essential && ESSENTIAL.has(essential) ? builtInLabel(essential) : null;
}

/** What a snippet with these keys takes over in the editor, such as Find previous for Shift+F3. */
export function keysTakenFrom(binding: ShortcutBinding, languages: SnippetRecord["languages"]): string | null {
  const id = builtInOwner(
    binding,
    (key) =>
      (key.category === "editor" || key.category === "codeIntelligence") &&
      (!key.languages || languages === "any" || key.languages.some((language) => languages.includes(language))),
  );
  return id ? builtInLabel(id) : null;
}

export function snippetWithKeys(binding: ShortcutBinding, among?: (record: SnippetRecord) => boolean): SnippetRecord | undefined {
  return useSnippetStore.getState().library.records.find((record) => {
    const own = record.keys ? bindingOf(record.keys) : null;
    return own !== null && sameShortcutBinding(own, binding) && (among?.(record) ?? true);
  });
}

/** The keys an imported snippet may keep: ones that work, and that no other snippet has. */
export function snippetKeysToImport(keys: string, taken: Set<string>): string {
  const binding = keys ? bindingOf(keys) : null;
  if (!binding || keysKeptBy(binding) !== null || snippetWithKeys(binding)) return "";
  const own = bindingKey(binding);
  if (taken.has(own)) return "";
  taken.add(own);
  return own;
}

/** Another snippet that these keys could mean in the same place. */
export function rivalForKeys(record: SnippetRecord, binding: ShortcutBinding): SnippetRecord | undefined {
  return snippetWithKeys(binding, (other) => !(other.id === record.id && other.collection === record.collection) && sharesDocuments(record, other));
}
