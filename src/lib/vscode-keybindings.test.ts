// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import { findKeyConflicts } from "@/lib/keymap-conflicts";
import { originalEditorKeys } from "@/store/editor-keymap";
import { bindingFromKey, originalBindings, SHORTCUT_DEFINITIONS, type ShortcutBindings } from "@/store/shortcuts";
import { chordFromVscode, isVscodeKeybindings, parseJsonWithComments, readVscodeKeybindings } from "./vscode-keybindings";

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

const read = (...rules: [key: string, command: string][]) =>
  readVscodeKeybindings(rules.map(([key, command]) => ({ key, command })));

beforeEach(() => setPlatform("Win32"));

describe("parseJsonWithComments", () => {
  it.each([
    ["// top\n[1, 2,]", [1, 2]],
    ['[{"key": "ctrl+/", "command": "a//b", /* not "this" */ }]', [{ key: "ctrl+/", command: "a//b" }]],
    ['{"text": "a \\" // b, ]"}', { text: 'a " // b, ]' }],
    ["\uFEFF[]", []],
    ["[] // the end", []],
  ])("reads %j", (text, value) => {
    expect(parseJsonWithComments(text)).toEqual(value);
  });

  it.each(["", "// only a comment", "[1", '{"open": "', "/* never closed"])("throws on %j instead of hanging", (text) => {
    expect(() => parseJsonWithComments(text)).toThrow();
  });
});

describe("isVscodeKeybindings", () => {
  it("wants a list where each rule has a key and a command", () => {
    expect(isVscodeKeybindings([])).toBe(true);
    expect(isVscodeKeybindings([{ key: "f5", command: "x", when: "y", args: {} }])).toBe(true);
    expect(isVscodeKeybindings([{ key: "f5" }])).toBe(false);
    expect(isVscodeKeybindings([null])).toBe(false);
    expect(isVscodeKeybindings({ key: "f5", command: "x" })).toBe(false);
  });
});

describe("chordFromVscode", () => {
  it.each([
    ["ctrl+shift+m", "Mod-Shift-m"],
    ["shift+ctrl+M", "Mod-Shift-m"],
    ["f5", "F5"],
    ["ctrl+alt+up", "Mod-Alt-ArrowUp"],
    ["ctrl+pagedown", "Mod-PageDown"],
    ["ctrl+[Slash]", "Mod-/"],
    ["ctrl+[KeyK]", "Mod-k"],
    ["ctrl+[Digit1]", "Mod-1"],
    ["ctrl++", "Mod-+"],
    ["ctrl+-", "Mod--"],
    ["ctrl+space", "Mod-Space"],
  ])("reads %s on Windows", (key, chord) => {
    expect(chordFromVscode(key)).toBe(chord);
  });

  it.each(["win+k", "cmd+k", "ctrl+numpad_add", "ctrl+oem_8", "", "ctrl+"])("has no name for %j on Windows", (key) => {
    expect(chordFromVscode(key)).toBeNull();
  });

  it("keeps Command and Control apart on a Mac", () => {
    setPlatform("MacIntel");
    expect(chordFromVscode("cmd+shift+p")).toBe("Mod-Shift-p");
    expect(chordFromVscode("ctrl+g")).toBe("Ctrl-g");
    expect(chordFromVscode("ctrl+alt+cmd+l")).toBe("Mod-Ctrl-Alt-l");
  });
});

describe("readVscodeKeybindings", () => {
  it("maps VS Code's and LaTeX Workshop's commands onto Oleafly's actions", () => {
    const { source, skipped } = read(
      ["ctrl+alt+b", "latex-workshop.build"],
      ["ctrl+alt+j", "latex-workshop.synctex"],
      ["ctrl+tab", "workbench.action.nextEditor"],
      ["ctrl+pagedown", "workbench.action.nextEditor"],
      ["ctrl+shift+t", "latex-workshop.shortcut.texttt"],
      ["ctrl+shift+/", "workbench.action.openGlobalKeybindings"],
    );
    expect(source).toMatchObject({
      base: "oleafly",
      app: { recompile: "Mod-Alt-b", forwardSync: "Mod-Alt-j", nextTab: "Mod-PageDown", shortcutReference: "Mod-Shift-?" },
      editor: { typewriter: "Mod-Shift-t" },
    });
    expect(skipped).toEqual([]);
  });

  it("takes an imported key away from the action that had it, as VS Code would", () => {
    const { source } = read(["ctrl+k", "editor.action.deleteLines"], ["ctrl+b", "latex-workshop.build"]);
    expect(source.app).toEqual({ recompile: "Mod-b", commandPalette: "", toggleSidebar: "" });
    expect(source.editor).toEqual({ deleteLine: "Mod-k" });
  });

  it("lets the later rule win, for one command and for one key", () => {
    const { source } = read(
      ["f5", "latex-workshop.build"],
      ["f7", "latex-workshop.build"],
      ["f8", "latex-workshop.synctex"],
      ["f8", "editor.action.marker.next"],
    );
    expect(source.app).toEqual({ recompile: "F7" });
    expect(source.editor).toEqual({ nextProblem: "F8" });
  });

  it("follows a rule that takes VS Code's own key away when Oleafly has the same one", () => {
    const { source, skipped } = read(
      ["ctrl+shift+k", "-editor.action.deleteLines"],
      ["ctrl+shift+p", "-workbench.action.showCommands"],
      ["ctrl+k ctrl+s", "-workbench.action.openGlobalKeybindings"],
      ["ctrl+d", "-something.else"],
    );
    expect(source).toEqual({ base: "oleafly", app: {}, editor: { deleteLine: "" } });
    expect(skipped).toEqual([]);
    expect(read(["ctrl+shift+k", "-editor.action.deleteLines"], ["ctrl+shift+y", "editor.action.deleteLines"]).source.editor).toEqual({
      deleteLine: "Mod-Shift-y",
    });
  });

  it("says why a rule was left out", () => {
    const { imported, skipped } = read(
      ["ctrl+k ctrl+c", "editor.action.addCommentLine"],
      ["ctrl+shift+g", "workbench.view.scm"],
      ["ctrl+s", "latex-workshop.build"],
      ["b", "latex-workshop.build"],
      ["win+b", "latex-workshop.build"],
      ["ctrl+y", "editor.action.deleteLines"],
    );
    expect(imported).toEqual([]);
    expect(skipped.map(({ reason }) => reason)).toEqual([
      "keySequence",
      "unknownCommand",
      "unusableKey",
      "unusableKey",
      "unusableKey",
      "unusableKey",
    ]);
  });

  it.each(["Win32", "Linux x86_64", "MacIntel"])("never leaves two actions on one key (%s)", (platform) => {
    setPlatform(platform);
    const mod = platform === "MacIntel" ? "cmd" : "ctrl";
    const commands = [
      "latex-workshop.build",
      "editor.action.deleteLines",
      "workbench.action.showCommands",
      "editor.action.commentLine",
      "workbench.action.nextEditor",
      "editor.action.marker.next",
    ];
    for (let turn = 0; turn < commands.length; turn += 1) {
      const rules = ["b", "k", "d", "/", "f3", "k"].map((key, index): [string, string] => [
        key === "f3" ? key : `${mod}+${key}`,
        commands[(index + turn) % commands.length],
      ]);
      const { source } = read(...rules);
      const bindings: ShortcutBindings = originalBindings("oleafly");
      for (const [id, key] of Object.entries(source.app)) bindings[id as keyof ShortcutBindings] = bindingFromKey(key);
      const keys = { ...originalEditorKeys("oleafly"), ...source.editor };
      expect(findKeyConflicts({ bindings, keys, inEffect: SHORTCUT_DEFINITIONS }), JSON.stringify(rules)).toEqual([]);
    }
  });
});
