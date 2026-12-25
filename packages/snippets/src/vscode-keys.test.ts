import { describe, expect, it } from "vitest";
import { snippetsFromKeybindings } from "./vscode-keys";

const read = (entries: unknown) => snippetsFromKeybindings(JSON.stringify(entries));
const insert = (key: string, snippet: unknown, rest: object = {}) => ({ key, command: "editor.action.insertSnippet", args: { snippet }, ...rest });

describe("snippetsFromKeybindings", () => {
  it("brings over the shortcuts that insert a snippet", () => {
    expect(
      snippetsFromKeybindings(`// mine
        [
          { "key": "ctrl+alt+h", "command": "editor.action.insertSnippet", "when": "editorTextFocus && editorLangId == latex", "args": { "snippet": "\\\\hl{$TM_SELECTED_TEXT}" } },
          { "key": "f5", "command": "workbench.action.files.save" },
        ]`),
    ).toEqual([{ name: "\\hl{$TM_SELECTED_TEXT}", keys: "Mod-Alt-h", body: "\\hl{$TM_SELECTED_TEXT}", scope: "latex" }]);
  });

  it.each([
    ["shift+f1", "Shift-F1"],
    ["ctrl+shift+=", "Mod-Shift-="],
    ["ctrl++", "Mod-+"],
    ["alt+shift+up", "Alt-Shift-ArrowUp"],
    ["ctrl+k ctrl+h", ""],
    ["ctrl+oem_102", ""],
  ])("reads %s as %s", (key, keys) => {
    expect(read([insert(key, "x")])?.[0].keys).toBe(keys);
  });

  it("knows a file from macOS by its cmd key", () => {
    expect(read([insert("cmd+shift+h", "a"), insert("ctrl+h", "b")])?.map(({ keys }) => keys)).toEqual(["Mod-Shift-h", "Ctrl-h"]);
  });

  it("joins several languages and skips what has no text", () => {
    expect(read([insert("f6", "x", { when: "editorLangId == 'typst' || editorLangId == markdown" }), insert("f7", ""), insert("f8", 5), { args: 1 }, null])).toMatchObject([{ scope: "typst,markdown" }]);
  });

  it("leaves other files alone", () => {
    expect(snippetsFromKeybindings('{ "a": { "body": "x" } }')).toBeNull();
    expect(snippetsFromKeybindings("not json")).toBeNull();
    expect(read([])).toEqual([]);
  });
});
