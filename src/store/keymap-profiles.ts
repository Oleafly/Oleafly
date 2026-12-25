import { create } from "zustand";
import { isHistoryKey } from "@/lib/built-in-keys";
import { KEYMAP_PROFILES_KEY, setKeymapBase } from "@/lib/keymap-base";
import {
  isKeymapPresetId,
  KEYMAP_PRESET_IDS,
  KEYMAP_PRESET_NAMES,
  type KeymapPresetId,
} from "@/lib/keymap-presets";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";
import {
  EDITOR_KEY_DEFINITIONS,
  type EditorKeyBindings,
  editorKeysDifferFromOriginals,
  isValidEditorKey,
  normalizeEditorKey,
  originalEditorKeys,
  reloadEditorKeys,
  sameEditorKey,
  useEditorKeymapStore,
} from "@/store/editor-keymap";
import {
  bindingFromKey,
  bindingKey,
  isValidBinding,
  originalBindings,
  reloadShortcuts,
  reservedShortcutAction,
  sameShortcutBinding,
  SHORTCUT_DEFINITIONS,
  type ShortcutBindings,
  type ShortcutId,
  shortcutsDifferFromOriginals,
  useShortcutStore,
} from "@/store/shortcuts";

export const KEYMAP_PROFILE_LIMIT = 24;
export const KEYMAP_PROFILE_NAME_LIMIT = 60;

/** Keys that differ from the preset's, as key strings. "" is an action without a key. */
export interface KeymapChanges {
  readonly app: Readonly<Partial<Record<ShortcutId, string>>>;
  readonly editor: Readonly<Partial<EditorKeyBindings>>;
}

export interface KeymapSource extends KeymapChanges {
  readonly base: KeymapPresetId;
}

export interface KeymapProfile extends KeymapSource {
  readonly id: string;
  readonly name: string;
}

const NO_CHANGES: KeymapChanges = { app: {}, editor: {} };
const APP_IDS: ReadonlySet<string> = new Set(SHORTCUT_DEFINITIONS.map(({ id }) => id));
const EDITOR_IDS: ReadonlySet<string> = new Set(EDITOR_KEY_DEFINITIONS.map(({ id }) => id));

function entriesOf(value: unknown): [string, unknown][] {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
}

export function isValidAppKey(key: string): boolean {
  return isValidBinding(bindingFromKey(key));
}

function canBeUsed(key: string): boolean {
  return !isHistoryKey(key) && !reservedShortcutAction(bindingFromKey(key));
}

/** Keeps the actions this version knows with keys it can use, and names the rest. */
export function cleanChanges(app: unknown, editor: unknown): { changes: KeymapChanges; dropped: string[] } {
  const dropped: string[] = [];
  const keep = (value: unknown, ids: ReadonlySet<string>, usable: (key: string) => boolean) =>
    Object.fromEntries(
      entriesOf(value).filter(([id, key]) => {
        const kept = ids.has(id) && typeof key === "string" && (key === "" || (usable(key) && canBeUsed(key)));
        if (!kept) dropped.push(id);
        return kept;
      }),
    ) as Record<string, string>;
  const cleanEditor = keep(editor, EDITOR_IDS, isValidEditorKey);
  return {
    changes: {
      app: keep(app, APP_IDS, isValidAppKey),
      editor: Object.fromEntries(Object.entries(cleanEditor).map(([id, key]) => [id, normalizeEditorKey(key)])),
    },
    dropped,
  };
}

function keysWith({ base, app, editor }: KeymapSource): { bindings: ShortcutBindings; keys: EditorKeyBindings } {
  const bindings = originalBindings(base);
  for (const [id, key] of Object.entries(app) as [ShortcutId, string][]) bindings[id] = bindingFromKey(key);
  return { bindings, keys: { ...originalEditorKeys(base), ...editor } };
}

function changesNow(base: KeymapPresetId): KeymapChanges {
  const { bindings } = useShortcutStore.getState();
  const { keys } = useEditorKeymapStore.getState();
  const startBindings = originalBindings(base);
  const startKeys = originalEditorKeys(base);
  return {
    app: Object.fromEntries(
      SHORTCUT_DEFINITIONS.filter(({ id }) => !sameShortcutBinding(bindings[id], startBindings[id])).map(({ id }) => [
        id,
        bindingKey(bindings[id]),
      ]),
    ),
    editor: Object.fromEntries(
      EDITOR_KEY_DEFINITIONS.filter(({ id }) => keys[id] !== startKeys[id] && !sameEditorKey(keys[id], startKeys[id])).map(
        ({ id }) => [id, keys[id]],
      ),
    ),
  };
}

function hasChanges({ app, editor }: KeymapChanges): boolean {
  return Object.keys(app).length + Object.keys(editor).length > 0;
}

interface Stored {
  // A preset's id, or the id of one of `custom`.
  readonly active: string;
  // The preset `active` starts from. `keymapBase` reads it before this store loads.
  readonly base: KeymapPresetId;
  readonly custom: readonly KeymapProfile[];
  // What people changed in a preset, kept while they use another profile.
  readonly edits: Readonly<Partial<Record<KeymapPresetId, KeymapChanges>>>;
}

const FRESH: Stored = { active: "oleafly", base: "oleafly", custom: [], edits: {} };

function parseProfile(value: unknown): KeymapProfile | null {
  const { id, name, base, app, editor } = Object.fromEntries(entriesOf(value));
  if (typeof id !== "string" || !id || isKeymapPresetId(id) || typeof name !== "string" || !name.trim()) return null;
  return {
    id,
    name: name.trim().slice(0, KEYMAP_PROFILE_NAME_LIMIT),
    base: isKeymapPresetId(base) ? base : "oleafly",
    ...cleanChanges(app, editor).changes,
  };
}

export function parseProfiles(value: unknown): KeymapProfile[] {
  const profiles = (Array.isArray(value) ? value : []).map(parseProfile);
  return profiles
    .filter((profile): profile is KeymapProfile => profile !== null)
    .filter((profile, index, all) => all.findIndex(({ id }) => id === profile.id) === index)
    .slice(0, KEYMAP_PROFILE_LIMIT);
}

function parseStored(value: unknown): Stored {
  const record = Object.fromEntries(entriesOf(value));
  const custom = parseProfiles(record.custom);
  const edits: Partial<Record<KeymapPresetId, KeymapChanges>> = {};
  const storedEdits = Object.fromEntries(entriesOf(record.edits));
  for (const id of KEYMAP_PRESET_IDS) {
    const { app, editor } = Object.fromEntries(entriesOf(storedEdits[id]));
    const { changes } = cleanChanges(app, editor);
    if (hasChanges(changes)) edits[id] = changes;
  }
  const profile = custom.find(({ id }) => id === record.active);
  if (profile) return { active: profile.id, base: profile.base, custom, edits };
  const active = isKeymapPresetId(record.active) ? record.active : "oleafly";
  return { active, base: active, custom, edits };
}

function load(): Stored {
  return readJson(KEYMAP_PROFILES_KEY, FRESH, parseStored);
}

function newId(): string {
  return `keys-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function sameName(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase("en-US") === right.trim().toLocaleLowerCase("en-US");
}

/** The profile holds everything needed to use it: a preset's name counts as taken too. */
export function profileNameTaken(name: string, except: string | null = null): boolean {
  return (
    KEYMAP_PRESET_IDS.some((id) => sameName(KEYMAP_PRESET_NAMES[id], name)) ||
    useKeymapProfileStore.getState().custom.some((profile) => profile.id !== except && sameName(profile.name, name))
  );
}

export function freeProfileName(name: string): string {
  const wanted = name.trim().slice(0, KEYMAP_PROFILE_NAME_LIMIT - 4) || KEYMAP_PRESET_NAMES.oleafly;
  if (!profileNameTaken(wanted)) return wanted;
  let number = 2;
  while (profileNameTaken(`${wanted} ${number}`)) number += 1;
  return `${wanted} ${number}`;
}

interface KeymapProfileState extends Stored {
  select: (id: string) => void;
  /** Saves the keys in use under a new name and switches to it. */
  saveAs: (name: string) => void;
  add: (profile: KeymapSource & { name: string }) => void;
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  /** Puts back the keys the profile in use started from. */
  reset: () => void;
  /** Makes the saved profiles these ones, and the one in use `active`. */
  adopt: (custom: readonly KeymapProfile[], active: string) => void;
}

export const useKeymapProfileStore = create<KeymapProfileState>((set, get) => {
  const store = ({ active, base, custom, edits }: Stored) => {
    const next = { active, base, custom, edits };
    writeJson(KEYMAP_PROFILES_KEY, next);
    setKeymapBase(base);
    set(next);
  };

  const use = (source: KeymapSource) => {
    const { bindings, keys } = keysWith(source);
    useShortcutStore.getState().replaceAll(bindings);
    useEditorKeymapStore.getState().replaceAll(keys);
  };

  // The two key stores hold the profile in use, so what changed in it is
  // written down here only when another one takes its place.
  const settled = (): Stored => {
    const { active, base, custom, edits } = get();
    const changes = changesNow(base);
    if (!isKeymapPresetId(active)) {
      return { active, base, edits, custom: custom.map((each) => (each.id === active ? { ...each, ...changes } : each)) };
    }
    const { [active]: _before, ...others } = edits;
    return { active, base, custom, edits: hasChanges(changes) ? { ...others, [active]: changes } : others };
  };

  const sourceOf = (id: string, { custom, edits }: Stored): KeymapSource | null => {
    if (isKeymapPresetId(id)) return { base: id, ...(edits[id] ?? NO_CHANGES) };
    return custom.find((profile) => profile.id === id) ?? null;
  };

  const switchTo = (id: string, from: Stored) => {
    const source = sourceOf(id, from);
    if (!source) return;
    store({ ...from, active: id, base: source.base });
    use(source);
  };

  return {
    ...load(),
    select: (id) => {
      if (id !== get().active) switchTo(id, settled());
    },
    saveAs: (name) => {
      const from = settled();
      if (from.custom.length >= KEYMAP_PROFILE_LIMIT) return;
      const { active, base } = from;
      const profile: KeymapProfile = { id: newId(), name: freeProfileName(name), base, ...changesNow(base) };
      // A preset's changes move into the new profile, and the preset is itself again.
      const { [base]: _moved, ...edits } = from.edits;
      store({
        active: profile.id,
        base,
        custom: [...from.custom, profile],
        edits: isKeymapPresetId(active) ? edits : from.edits,
      });
    },
    add: ({ name, base, app, editor }) => {
      const from = settled();
      if (from.custom.length >= KEYMAP_PROFILE_LIMIT) return;
      const profile: KeymapProfile = { id: newId(), name: freeProfileName(name), base, app, editor };
      switchTo(profile.id, { ...from, custom: [...from.custom, profile] });
    },
    rename: (id, name) => {
      const trimmed = name.trim().slice(0, KEYMAP_PROFILE_NAME_LIMIT);
      if (!trimmed) return;
      const state = get();
      store({ ...state, custom: state.custom.map((each) => (each.id === id ? { ...each, name: trimmed } : each)) });
    },
    remove: (id) => {
      const from = settled();
      const removed = from.custom.find((profile) => profile.id === id);
      if (!removed) return;
      const custom = from.custom.filter((profile) => profile.id !== id);
      if (from.active === id) switchTo(removed.base, { ...from, custom });
      else store({ ...from, custom });
    },
    reset: () => {
      useShortcutStore.getState().resetAll();
      useEditorKeymapStore.getState().resetAll();
    },
    adopt: (custom, active) => {
      const from = { ...settled(), custom };
      switchTo(sourceOf(active, from) ? active : "oleafly", from);
    },
  };
});

/** The saved profiles, with the keys of the one in use as they are now. */
export function currentProfiles(): KeymapProfile[] {
  const { active, base, custom } = useKeymapProfileStore.getState();
  return custom.map((profile) => (profile.id === active ? { ...profile, ...changesNow(base) } : profile));
}

export function currentKeymap(): KeymapSource {
  const { base } = useKeymapProfileStore.getState();
  return { base, ...changesNow(base) };
}

export function profileName(id: string, custom: readonly KeymapProfile[]): string {
  if (isKeymapPresetId(id)) return KEYMAP_PRESET_NAMES[id];
  return custom.find((profile) => profile.id === id)?.name ?? KEYMAP_PRESET_NAMES.oleafly;
}

/** Whether the keys in use differ from the ones the profile started from. */
export function useKeymapChanged(): boolean {
  const app = useShortcutStore((state) => shortcutsDifferFromOriginals(state.bindings));
  const editor = useEditorKeymapStore((state) => editorKeysDifferFromOriginals(state.keys));
  return app || editor;
}

followStorage([KEYMAP_PROFILES_KEY], () => {
  const stored = load();
  setKeymapBase(stored.base);
  useKeymapProfileStore.setState(stored);
  reloadShortcuts();
  reloadEditorKeys();
});
