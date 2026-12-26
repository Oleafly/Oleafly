import { BUILT_IN_KEY_IDS, BUILT_IN_KEYS, type BuiltInKeyCategory, type BuiltInKeyId, builtInKeys } from "@/lib/built-in-keys";
import { canonicalChord } from "@/lib/keyboard";
import {
  EDITOR_KEY_DEFINITIONS,
  type EditorKeyBindings,
  type EditorKeyId,
  useEditorKeymapStore,
} from "@/store/editor-keymap";
import {
  bindingFromKey,
  bindingKey,
  CLEARED_BINDING,
  SHORTCUT_DEFINITIONS,
  type ShortcutBinding,
  type ShortcutDefinition,
  type ShortcutId,
  shortcutScopesOverlap,
  useShortcutStore,
} from "@/store/shortcuts";

export type KeyAction =
  | { readonly kind: "app"; readonly id: ShortcutId }
  | { readonly kind: "editor"; readonly id: EditorKeyId };

export interface KeyConflict {
  readonly key: string;
  readonly actions: readonly KeyAction[];
}

export interface KeysInUse {
  readonly bindings: Readonly<Record<ShortcutId, ShortcutBinding>>;
  readonly keys: Readonly<EditorKeyBindings>;
  // The shortcuts that can act now, which leaves out Notes' while it is off.
  readonly inEffect: readonly ShortcutDefinition[];
}

const SCOPES: ReadonlyMap<ShortcutId, ShortcutDefinition["scope"]> = new Map(
  SHORTCUT_DEFINITIONS.map(({ id, scope }) => [id, scope]),
);

export function actionId({ kind, id }: KeyAction): string {
  return `${kind}:${id}`;
}

export function sameAction(left: KeyAction, right: KeyAction): boolean {
  return left.kind === right.kind && left.id === right.id;
}

// Ctrl-/ toggles a comment in the editor and opens the shortcut reference
// everywhere else, as the shortcut reference itself says.
function sharesOnPurpose(app: ShortcutId, editor: EditorKeyId): boolean {
  return app === "shortcutReference" && editor === "toggleComment";
}

/** Whether an application shortcut also waits for its key while the document has the focus. */
export function worksInEditor(id: ShortcutId): boolean {
  const scope = SCOPES.get(id);
  return scope === undefined || scope === "tabs";
}

/** Whether both actions can be waiting for a key at the same moment. */
export function actionsMeet(left: KeyAction, right: KeyAction): boolean {
  if (left.kind === "app" && right.kind === "app") return shortcutScopesOverlap(SCOPES.get(left.id), SCOPES.get(right.id));
  if (left.kind === "editor" && right.kind === "editor") return true;
  const [app, editor] = left.kind === "app" ? [left, right] : [right, left];
  return worksInEditor(app.id as ShortcutId) && !sharesOnPurpose(app.id as ShortcutId, editor.id as EditorKeyId);
}

function actionsByKey({ bindings, keys, inEffect }: KeysInUse): Map<string, KeyAction[]> {
  const byKey = new Map<string, KeyAction[]>();
  const add = (key: string | null, action: KeyAction) => {
    if (key === null) return;
    const actions = byKey.get(key);
    if (actions) actions.push(action);
    else byKey.set(key, [action]);
  };
  for (const { id } of inEffect) add(canonicalChord(bindingKey(bindings[id])), { kind: "app", id });
  for (const { id } of EDITOR_KEY_DEFINITIONS) add(canonicalChord(keys[id]), { kind: "editor", id });
  return byKey;
}

/** Keys that two actions wait for at once, so only one of them can answer. */
export function findKeyConflicts(inUse: KeysInUse): KeyConflict[] {
  return [...actionsByKey(inUse)].flatMap(([key, actions]) => {
    if (actions.length < 2) return [];
    const meeting = actions.filter((action) =>
      actions.some((other) => !sameAction(action, other) && actionsMeet(action, other)),
    );
    return meeting.length > 1 ? [{ key, actions: meeting }] : [];
  });
}

export function actionsUsingKey(key: string, action: KeyAction, inUse: KeysInUse): KeyAction[] {
  const canonical = canonicalChord(key);
  if (canonical === null) return [];
  return (actionsByKey(inUse).get(canonical) ?? []).filter(
    (other) => !sameAction(action, other) && actionsMeet(action, other),
  );
}

const KEY_RANGE = /^(.*)(\d)–(\d)$/u;

// "Mod-Alt-1–6" stands for six keys.
function eachKey(key: string): string[] {
  const range = KEY_RANGE.exec(key);
  if (!range) return [key];
  const [, prefix, first, last] = range;
  return Array.from({ length: Number(last) - Number(first) + 1 }, (_, index) => `${prefix}${Number(first) + index}`);
}

/** The fixed key that already answers to `key`, among the categories that matter. */
export function builtInUsingKey(
  key: string,
  matters: (category: BuiltInKeyCategory, id: BuiltInKeyId) => boolean,
): BuiltInKeyId | null {
  const canonical = canonicalChord(key);
  if (canonical === null) return null;
  const found = BUILT_IN_KEY_IDS.find(
    (id) =>
      matters(BUILT_IN_KEYS[id].category, id) &&
      builtInKeys(id).some((builtIn) => eachKey(builtIn).some((each) => canonicalChord(each) === canonical)),
  );
  return found ?? null;
}

export function assignKey(action: KeyAction, key: string): void {
  if (action.kind === "editor") useEditorKeymapStore.getState().setKey(action.id, key);
  else useShortcutStore.getState().setBinding(action.id, key ? bindingFromKey(key) : CLEARED_BINDING);
}

export function resetActionKey(action: KeyAction): void {
  if (action.kind === "editor") useEditorKeymapStore.getState().resetKey(action.id);
  else useShortcutStore.getState().resetBinding(action.id);
}

export function keyOfAction(action: KeyAction): string {
  return action.kind === "editor"
    ? useEditorKeymapStore.getState().keys[action.id]
    : bindingKey(useShortcutStore.getState().bindings[action.id]);
}
