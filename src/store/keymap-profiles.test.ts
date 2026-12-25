// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { KEYMAP_PRESET_IDS, type KeymapPresetId, presetAppKeys, presetEditorKeys } from "@/lib/keymap-presets";
import { setKeymapBase } from "@/lib/keymap-base";
import { findKeyConflicts } from "@/lib/keymap-conflicts";
import { NATIVE_MENU_SHORTCUTS, nativeAccelerator } from "@/lib/native-dock-shortcuts";
import {
  EDITOR_KEY_DEFINITIONS,
  isValidEditorKey,
  normalizeEditorKey,
  originalEditorKeys,
  useEditorKeymapStore,
} from "@/store/editor-keymap";
import {
  bindingFromKey,
  bindingKey,
  isValidBinding,
  originalBindings,
  reservedShortcutAction,
  SHORTCUT_DEFINITIONS,
  type ShortcutId,
  useShortcutStore,
} from "@/store/shortcuts";
import { currentKeymap, currentProfiles, parseProfiles, profileName, useKeymapProfileStore } from "./keymap-profiles";

const PLATFORMS = ["Win32", "Linux x86_64", "MacIntel"] as const;
const PROFILES_KEY = "oleafly.keymapProfiles";

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

function startFresh(platform = "Win32") {
  localStorage.clear();
  setPlatform(platform);
  setKeymapBase("oleafly");
  useKeymapProfileStore.setState({ active: "oleafly", base: "oleafly", custom: [], edits: {} });
  useShortcutStore.getState().resetAll();
  useEditorKeymapStore.getState().resetAll();
}

const profiles = () => useKeymapProfileStore.getState();
const appKey = (id: ShortcutId) => bindingKey(useShortcutStore.getState().bindings[id]);
const editorKeys = () => useEditorKeymapStore.getState().keys;

beforeEach(() => startFresh());

const EVERY_PRESET = PLATFORMS.flatMap((platform) => KEYMAP_PRESET_IDS.map((id) => [platform, id] as const));

describe("built-in profiles", () => {
  it.each(EVERY_PRESET)("on %s, %s gives no key to two actions that can act together", (platform, id) => {
    setPlatform(platform);
    for (const inEffect of [SHORTCUT_DEFINITIONS, SHORTCUT_DEFINITIONS.filter(({ scope }) => scope !== "notes")]) {
      expect(findKeyConflicts({ bindings: originalBindings(id), keys: originalEditorKeys(id), inEffect })).toEqual([]);
    }
  });

  it.each(EVERY_PRESET)("on %s, %s only uses keys the app can record and the system leaves alone", (platform, id) => {
    setPlatform(platform);
    for (const [action, key] of Object.entries(presetAppKeys(id))) {
      const binding = bindingFromKey(key);
      expect(isValidBinding(binding), `${action} ${key}`).toBe(true);
      expect(bindingKey(binding), action).toBe(key);
      expect(reservedShortcutAction(binding), `${action} ${key}`).toBeNull();
    }
    for (const [action, key] of Object.entries(presetEditorKeys(id)).filter(([, value]) => value !== "")) {
      expect(isValidEditorKey(key), `${action} ${key}`).toBe(true);
      expect(normalizeEditorKey(key), action).toBe(key);
      expect(reservedShortcutAction(bindingFromKey(key)), `${action} ${key}`).toBeNull();
    }
  });

  it("keeps every macOS menu shortcut on a key the menu can show, and off Command-Shift-Q", () => {
    setPlatform("MacIntel");
    for (const id of KEYMAP_PRESET_IDS) {
      const bindings = originalBindings(id);
      for (const action of NATIVE_MENU_SHORTCUTS) expect(nativeAccelerator(bindings[action], true), `${id} ${action}`).not.toBeNull();
      expect(Object.values(originalEditorKeys(id))).not.toContain("Mod-Shift-q");
    }
  });

  it("gives TeXstudio and Texmaker the keys their users know", () => {
    expect(presetEditorKeys("texstudio")).toMatchObject({
      inlineMath: "Mod-Shift-m",
      displayMath: "Alt-Shift-m",
      toggleComment: "Mod-t",
      deleteLine: "Mod-k",
      lineBreak: "Mod-Enter",
      listItem: "Mod-Shift-i",
    });
    expect(presetAppKeys("texstudio")).toMatchObject({ recompile: "F5", compileOnly: "F6", forwardSync: "F7" });
    expect(presetEditorKeys("texmaker")).toMatchObject({ commentLine: "Mod-t", uncommentLine: "Mod-u", findNext: "Mod-m" });
    expect(presetAppKeys("texmaker")).toMatchObject({ recompile: "F1", compileOnly: "F6", forwardSync: "F7" });
  });

  it("names only actions that exist", () => {
    const apps = new Set<string>(SHORTCUT_DEFINITIONS.map(({ id }) => id));
    const editors = new Set<string>(EDITOR_KEY_DEFINITIONS.map(({ id }) => id));
    for (const id of KEYMAP_PRESET_IDS) {
      expect(Object.keys(presetAppKeys(id)).filter((action) => !apps.has(action))).toEqual([]);
      expect(Object.keys(presetEditorKeys(id)).filter((action) => !editors.has(action))).toEqual([]);
    }
  });
});

describe("switching profiles", () => {
  it("changes every key at once, with one update for each store", () => {
    const app = vi.fn();
    const editor = vi.fn();
    const stops = [useShortcutStore.subscribe(app), useEditorKeymapStore.subscribe(editor)];
    profiles().select("texstudio");
    for (const stop of stops) stop();

    expect(app).toHaveBeenCalledOnce();
    expect(editor).toHaveBeenCalledOnce();
    expect(appKey("recompile")).toBe("F5");
    expect(editorKeys().inlineMath).toBe("Mod-Shift-m");
    profiles().select("oleafly");
    expect(appKey("recompile")).toBe("Mod-Enter");
    expect(editorKeys()).toEqual(originalEditorKeys("oleafly"));
  });

  it("does nothing for the profile in use or an unknown one", () => {
    profiles().select("texmaker");
    const listener = vi.fn();
    const stop = useShortcutStore.subscribe(listener);
    profiles().select("texmaker");
    profiles().select("missing");
    stop();
    expect(listener).not.toHaveBeenCalled();
    expect(profiles().active).toBe("texmaker");
  });

  it("keeps what someone changed in each profile while they use another", () => {
    useShortcutStore.getState().setBinding("recompile", { key: "r", mod: true, shift: true });
    profiles().select("texstudio");
    useEditorKeymapStore.getState().setKey("inlineMath", "Mod-Alt-j");
    profiles().select("texmaker");
    expect(editorKeys().inlineMath).toBe("Mod-Shift-m");

    profiles().select("texstudio");
    expect(editorKeys().inlineMath).toBe("Mod-Alt-j");
    expect(appKey("recompile")).toBe("F5");
    profiles().select("oleafly");
    expect(appKey("recompile")).toBe("Mod-Shift-r");
  });

  it("resets one action, or all of them, to the profile's own keys", () => {
    profiles().select("texstudio");
    useShortcutStore.getState().setBinding("recompile", { key: "r", mod: true, shift: true });
    useEditorKeymapStore.getState().setKey("deleteLine", "");
    useShortcutStore.getState().resetBinding("recompile");
    expect(appKey("recompile")).toBe("F5");
    expect(editorKeys().deleteLine).toBe("");
    profiles().reset();
    expect(editorKeys().deleteLine).toBe("Mod-k");
    expect(currentKeymap()).toEqual({ base: "texstudio", app: {}, editor: {} });
  });
});

describe("saved profiles", () => {
  it("moves a preset's changes into the new profile and leaves the preset as it was", () => {
    profiles().select("texstudio");
    useShortcutStore.getState().setBinding("commandPalette", { key: "k", mod: true, alt: true, shift: true });
    profiles().saveAs("My keys");

    const [saved] = profiles().custom;
    expect(saved).toMatchObject({ name: "My keys", base: "texstudio", app: { commandPalette: "Mod-Alt-Shift-k" } });
    expect(profiles().active).toBe(saved.id);
    profiles().select("texstudio");
    expect(appKey("commandPalette")).toBe("Mod-Shift-p");
    profiles().select(saved.id);
    expect(appKey("commandPalette")).toBe("Mod-Alt-Shift-k");
  });

  it("saves each later change in the profile itself, and copies it as it is now", () => {
    profiles().saveAs("One");
    const one = profiles().active;
    useEditorKeymapStore.getState().setKey("fraction", "Mod-Alt-f");
    expect(currentProfiles()[0].editor).toEqual({ fraction: "Mod-Alt-f" });
    profiles().saveAs("Two");
    useEditorKeymapStore.getState().setKey("fraction", "Mod-Alt-g");
    profiles().select(one);
    expect(editorKeys().fraction).toBe("Mod-Alt-f");
    expect(currentProfiles().map(({ name, editor }) => [name, editor.fraction])).toEqual([
      ["One", "Mod-Alt-f"],
      ["Two", "Mod-Alt-g"],
    ]);
  });

  it("never lets two profiles, or a preset, share a name", () => {
    profiles().saveAs("Thesis");
    profiles().saveAs("thesis");
    profiles().add({ name: "TeXstudio", base: "oleafly", app: {}, editor: {} });
    expect(profiles().custom.map(({ name }) => name)).toEqual(["Thesis", "thesis 2", "TeXstudio 2"]);
  });

  it("goes back to the preset it was based on when the one in use is deleted", () => {
    profiles().select("texmaker");
    profiles().saveAs("Mine");
    useShortcutStore.getState().setBinding("recompile", { key: "F9" });
    profiles().remove(profiles().active);
    expect(profiles()).toMatchObject({ active: "texmaker", base: "texmaker", custom: [] });
    expect(appKey("recompile")).toBe("F1");
  });

  it("keeps the one in use when another is deleted or renamed", () => {
    profiles().saveAs("First");
    const first = profiles().active;
    profiles().saveAs("Second");
    useShortcutStore.getState().setBinding("recompile", { key: "F9" });
    profiles().rename(first, "  Renamed  ");
    expect(profileName(first, profiles().custom)).toBe("Renamed");
    profiles().remove(first);
    expect(appKey("recompile")).toBe("F9");
    expect(currentProfiles().map(({ name, app }) => [name, app.recompile])).toEqual([["Second", "F9"]]);
  });
});

describe("stored profiles", () => {
  async function reload() {
    vi.resetModules();
    const { useKeymapProfileStore: store } = await import("./keymap-profiles");
    const { useShortcutStore: shortcuts, SHORTCUT_DEFINITIONS: definitions } = await import("@/store/shortcuts");
    const { useEditorKeymapStore: keys } = await import("@/store/editor-keymap");
    return { store: store.getState(), bindings: shortcuts.getState().bindings, keys: keys.getState().keys, shortcuts, editor: keys, definitions };
  }

  it.each(PLATFORMS)("starts everyone on Oleafly's own keys on %s", async (platform) => {
    localStorage.clear();
    setPlatform(platform);
    const fresh = await reload();
    expect(fresh.store).toMatchObject({ active: "oleafly", base: "oleafly", custom: [], edits: {} });
    for (const { id, defaultBinding } of fresh.definitions) expect(fresh.bindings[id], id).toEqual(defaultBinding);
    expect(presetAppKeys("oleafly")).toEqual({});
    expect(presetEditorKeys("oleafly")).toEqual({});
  });

  it("keeps someone who changed keys before there were profiles on Oleafly, with those keys", async () => {
    localStorage.clear();
    localStorage.setItem("oleafly.shortcuts", JSON.stringify({ recompile: { key: "F9" } }));
    localStorage.setItem("oleafly.editorKeymap", JSON.stringify({ deleteLine: "Mod-Shift-y" }));
    const upgraded = await reload();
    expect(upgraded.store).toMatchObject({ active: "oleafly", base: "oleafly" });
    expect(upgraded.bindings.recompile).toEqual({ key: "F9" });
    expect(upgraded.bindings.commandPalette).toEqual({ key: "k", mod: true });
    expect(upgraded.keys).toMatchObject({ deleteLine: "Mod-Shift-y", gotoLine: "Ctrl-g", inlineMath: "" });
  });

  it("comes back after a restart, and a reset still knows the profile's own keys", async () => {
    profiles().select("texstudio");
    useShortcutStore.getState().setBinding("recompile", { key: "F9" });
    const again = await reload();
    expect(again.store).toMatchObject({ active: "texstudio", base: "texstudio" });
    expect(again.bindings.recompile).toEqual({ key: "F9" });
    again.shortcuts.getState().resetBinding("recompile");
    expect(again.shortcuts.getState().bindings.recompile).toEqual({ key: "F5" });
  });

  it("gives an action added since the profile was saved the profile's key, not Oleafly's", async () => {
    profiles().select("texstudio");
    for (const [name, action] of [["oleafly.shortcuts", "compileOnly"], ["oleafly.editorKeymap", "smallCaps"]]) {
      const { [action]: _gone, ...rest } = JSON.parse(localStorage.getItem(name) ?? "{}");
      localStorage.setItem(name, JSON.stringify(rest));
    }
    const again = await reload();
    expect(again.bindings.compileOnly).toEqual({ key: "F6" });
    expect(again.keys.smallCaps).toBe("Mod-Shift-c");
  });

  it("remembers a key someone took away, but not an old default that had none", async () => {
    localStorage.setItem(
      "oleafly.shortcuts",
      JSON.stringify({ startDictation: { key: "" }, recompile: { key: "", cleared: true } }),
    );
    const again = await reload();
    expect(again.bindings.startDictation).toEqual({ key: " ", mod: true, shift: true });
    expect(again.bindings.recompile.key).toBe("");
  });

  it.each([
    ["not json at all"],
    ["[]"],
    ['{"active":"gone","base":"nope","custom":[{"id":"x"},7,null,{"id":"texstudio","name":"Fake"}],"edits":3}'],
  ])("falls back to Oleafly's own keys on storage it can't use: %s", async (stored) => {
    localStorage.setItem(PROFILES_KEY, stored);
    const again = await reload();
    expect(again.store).toMatchObject({ active: "oleafly", base: "oleafly", custom: [] });
    expect(again.bindings.recompile).toEqual({ key: "Enter", mod: true });
  });

  it("drops actions and keys it doesn't know from a saved profile", () => {
    const parsed = parseProfiles([
      { id: "a", name: "A", base: "emacs" as KeymapPresetId, app: { recompile: "F9", nope: "F8", zoomIn: "q" }, editor: { fraction: 4, duplicate: "", deleteLine: "shift-mod-X" } },
    ]);
    expect(parsed).toEqual([
      { id: "a", name: "A", base: "oleafly", app: { recompile: "F9" }, editor: { duplicate: "", deleteLine: "Mod-Shift-x" } },
    ]);
  });
});

describe("keys the system keeps", () => {
  it("never asks Linux for Ctrl-Shift-U, which GTK takes to type a character by its code", () => {
    setPlatform("Linux x86_64");
    for (const id of KEYMAP_PRESET_IDS) {
      const taken = Object.values(originalEditorKeys(id)).filter((key) => /^(?:Mod|Ctrl)-(?:Alt-)?Shift-u$/u.test(key));
      expect(taken, id).toEqual([]);
    }
  });

  it("never asks a Mac for Option with a letter alone, which types a character", () => {
    setPlatform("MacIntel");
    for (const id of KEYMAP_PRESET_IDS) {
      const typed = Object.entries(originalEditorKeys(id)).filter(([, key]) => /^(?:Shift-|Alt-)*.$/u.test(key));
      expect(typed, id).toEqual([]);
    }
  });
});
