import { useMemo } from "react";
import { type BuiltInKeyId, builtInKeys } from "@/lib/built-in-keys";
import { canonicalChord } from "@/lib/keyboard";
import {
  EDITOR_KEY_DEFINITIONS,
  type EditorKeyBindings,
  type EditorKeyId,
  useEditorKeymapStore,
} from "@/store/editor-keymap";
import { bindingKey, type ShortcutBinding, useShortcutStore } from "@/store/shortcuts";

const BUILT_IN_BY_ACTION: ReadonlyMap<EditorKeyId, BuiltInKeyId> = new Map(
  EDITOR_KEY_DEFINITIONS.flatMap(({ id, builtIn }) => (builtIn ? [[id, builtIn] as const] : [])),
);

/** Fixed keys that an action in the Editor tab already shows as its own. */
export const BUILT_INS_WITH_AN_ACTION: ReadonlySet<BuiltInKeyId> = new Set(BUILT_IN_BY_ACTION.values());

/** Keys the editor never sees as fixed ones: recorded for an action, or compiling. */
export function takenEditorKeys(
  keys: Readonly<EditorKeyBindings>,
  compile: readonly ShortcutBinding[],
): ReadonlySet<string> {
  const taken = [...Object.values(keys), ...compile.map(bindingKey)].map(canonicalChord);
  return new Set(taken.filter((key): key is string => key !== null));
}

export function untakenBuiltInKeys(id: BuiltInKeyId, taken: ReadonlySet<string>): string[] {
  return builtInKeys(id).filter((key) => {
    const canonical = canonicalChord(key);
    return canonical === null || !taken.has(canonical);
  });
}

/** Every key that runs the action now, the recorded one first. */
export function editorActionKeysIn(
  id: EditorKeyId,
  keys: Readonly<EditorKeyBindings>,
  taken: ReadonlySet<string>,
): string[] {
  const builtIn = BUILT_IN_BY_ACTION.get(id);
  return [...(keys[id] ? [keys[id]] : []), ...(builtIn ? untakenBuiltInKeys(builtIn, taken) : [])];
}

function takenNow(): ReadonlySet<string> {
  const { recompile, compileOnly } = useShortcutStore.getState().bindings;
  return takenEditorKeys(useEditorKeymapStore.getState().keys, [recompile, compileOnly]);
}

export function editorActionKeys(id: EditorKeyId): string[] {
  return editorActionKeysIn(id, useEditorKeymapStore.getState().keys, takenNow());
}

/** A fixed key to show beside its action, or "" once a recorded key took it. */
export function untakenBuiltInKey(id: BuiltInKeyId): string {
  return untakenBuiltInKeys(id, takenNow())[0] ?? "";
}

/** Finds the key to show beside an action in a tooltip or a menu, and follows changes. */
export function useEditorActionKey(): (id: EditorKeyId) => string {
  const keys = useEditorKeymapStore((state) => state.keys);
  const recompile = useShortcutStore((state) => state.bindings.recompile);
  const compileOnly = useShortcutStore((state) => state.bindings.compileOnly);
  return useMemo(() => {
    const taken = takenEditorKeys(keys, [recompile, compileOnly]);
    return (id) => editorActionKeysIn(id, keys, taken)[0] ?? "";
  }, [keys, recompile, compileOnly]);
}
