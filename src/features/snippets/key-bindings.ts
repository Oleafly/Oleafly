import type { SnippetRecord } from "@oleafly/snippets";
import { sharesDocuments } from "@oleafly/snippets/keys";
import { builtInLabel } from "@/components/settings/shortcuts/key-labels";
import { actionWithKeys, bindingOf, changeableOwner } from "@/features/actions/key-bindings";
import { BUILT_IN_KEYS, type BuiltInKeyId, type BuiltInKeyLanguage } from "@/lib/built-in-keys";
import { builtInUsingKey, worksInEditor } from "@/lib/keymap-conflicts";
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
  // Shortcuts of the terminal and the message box work only there, so the editor can use the same keys.
  const owner = changeableOwner(binding, ({ id }) => worksInEditor(id)) ?? actionWithKeys(binding)?.name;
  if (owner !== undefined) return owner;
  const essential = builtInUsingKey(bindingKey(binding), (_category, id) => ESSENTIAL.has(id));
  return essential && builtInLabel(essential);
}

/** What a snippet with these keys takes over in the editor, such as Find previous for Shift+F3. */
export function keysTakenFrom(binding: ShortcutBinding, languages: SnippetRecord["languages"]): string | null {
  const taken = builtInUsingKey(bindingKey(binding), (category, id) => {
    const { languages: only }: { languages?: readonly BuiltInKeyLanguage[] } = BUILT_IN_KEYS[id];
    return (category === "editor" || category === "codeIntelligence") && (!only || languages === "any" || only.some((language) => languages.includes(language)));
  });
  return taken && builtInLabel(taken);
}

/** Every snippet with these keys. They can share them when they work in different places. */
export function snippetsWithKeys(binding: ShortcutBinding): SnippetRecord[] {
  return useSnippetStore.getState().library.records.filter((record) => {
    const own = record.keys ? bindingOf(record.keys) : null;
    return own !== null && sameShortcutBinding(own, binding);
  });
}

export function snippetWithKeys(binding: ShortcutBinding, among?: (record: SnippetRecord) => boolean): SnippetRecord | undefined {
  return snippetsWithKeys(binding).find((record) => among?.(record) ?? true);
}

/** Leaves a snippet without its shortcut, for something else that gets the keys. */
export function clearSnippetKeys({ keys: _keys, ...record }: SnippetRecord): Promise<void> {
  return useSnippetStore.getState().saveRecord(record.collection, record);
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
