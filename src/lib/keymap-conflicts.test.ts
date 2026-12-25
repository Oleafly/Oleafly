// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import { originalEditorKeys } from "@/store/editor-keymap";
import { bindingFromKey, originalBindings, SHORTCUT_DEFINITIONS } from "@/store/shortcuts";
import { actionsUsingKey, builtInUsingKey, findKeyConflicts, type KeysInUse } from "./keymap-conflicts";

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

function inUse(app: Record<string, string> = {}, editor: Record<string, string> = {}, notes = true): KeysInUse {
  const bindings = originalBindings("oleafly");
  for (const [id, key] of Object.entries(app)) bindings[id as keyof typeof bindings] = bindingFromKey(key);
  return {
    bindings,
    keys: { ...originalEditorKeys("oleafly"), ...editor },
    inEffect: SHORTCUT_DEFINITIONS.filter(({ scope }) => notes || scope !== "notes"),
  };
}

beforeEach(() => setPlatform("Win32"));

describe("findKeyConflicts", () => {
  it("finds one key on two actions, however it is spelled", () => {
    expect(findKeyConflicts(inUse({ recompile: "Ctrl-k" }))).toEqual([
      { key: "Ctrl-k", actions: [{ kind: "app", id: "recompile" }, { kind: "app", id: "commandPalette" }] },
    ]);
    expect(findKeyConflicts(inUse({}, { fraction: "Mod-k" }))).toEqual([
      { key: "Ctrl-k", actions: [{ kind: "app", id: "commandPalette" }, { kind: "editor", id: "fraction" }] },
    ]);
  });

  it("keeps Command and Control apart on a Mac", () => {
    setPlatform("MacIntel");
    expect(findKeyConflicts(inUse({ recompile: "Ctrl-k" }))).toEqual([]);
  });

  it("leaves alone keys that never act in the same place", () => {
    expect(findKeyConflicts(inUse({ nextTab: "Mod-PageDown" })), "tabs and the terminal").toEqual([]);
    expect(findKeyConflicts(inUse({}, { toggleComment: "Mod-t" })), "the editor and the message box").toEqual([]);
    expect(findKeyConflicts(inUse({}, { fraction: "Mod-o" })), "the editor and Notes").toEqual([]);
    expect(findKeyConflicts(inUse()), "Ctrl-/ in the editor and outside it").toEqual([]);
  });

  it("only counts Notes' shortcuts while Notes is on", () => {
    expect(findKeyConflicts(inUse({ openFolder: "Mod-o" }))).toHaveLength(1);
    expect(findKeyConflicts(inUse({ openFolder: "Mod-o" }, {}, false))).toEqual([]);
  });

  it("does not mistake actions without a key for a clash", () => {
    expect(findKeyConflicts(inUse({ recompile: "", zoomIn: "" }, { gotoLine: "" }))).toEqual([]);
  });
});

describe("a key someone wants to use", () => {
  it("is taken by every action it would clash with, but never by the action itself", () => {
    const keys = inUse({}, { fraction: "Mod-k" });
    expect(actionsUsingKey("Mod-k", { kind: "app", id: "recompile" }, keys)).toEqual([
      { kind: "app", id: "commandPalette" },
      { kind: "editor", id: "fraction" },
    ]);
    expect(actionsUsingKey("Mod-Enter", { kind: "app", id: "recompile" }, keys)).toEqual([]);
  });

  it("is looked up among the fixed keys too, ranges included", () => {
    const editor = (category: string) => category === "editor";
    expect(builtInUsingKey("Mod-Shift-[", editor)).toBe("foldRegion");
    expect(builtInUsingKey("Mod-Alt-3", editor)).toBe("markdownHeadings");
    expect(builtInUsingKey("Mod-Alt-7", editor)).toBeNull();
    expect(builtInUsingKey("Mod-Shift-[", (category) => category === "notes")).toBeNull();
  });
});
