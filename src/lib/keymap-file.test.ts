// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { keymapFileName, keymapFileText, readKeymapFile } from "./keymap-file";

describe("keyboard profile files", () => {
  it("reads back what it wrote", () => {
    const profile = { base: "texmaker", app: { recompile: "F9", zoomIn: "" }, editor: { fraction: "Mod-Alt-f" } } as const;
    expect(readKeymapFile(JSON.parse(keymapFileText("My keys", profile)))).toEqual({ name: "My keys", ...profile, dropped: [] });
  });

  it("keeps what it can from a newer or hand-written file and names the rest", () => {
    const file = {
      type: "oleafly-keyboard-profile",
      version: 9,
      basedOn: "winedt",
      shortcuts: { recompile: "F9", teleport: "F2", zoomIn: "q", zoomOut: "Mod-z", resetZoom: "Mod-c" },
      editorKeys: { fraction: "Hyper-f", duplicate: "" },
    };
    expect(readKeymapFile(file)).toEqual({
      name: "",
      base: "oleafly",
      app: { recompile: "F9" },
      editor: { duplicate: "" },
      dropped: ["fraction", "teleport", "zoomIn", "zoomOut", "resetZoom"],
    });
  });

  it.each([null, [], "text", {}, { type: "something-else", shortcuts: {} }])("refuses %j", (value) => {
    expect(readKeymapFile(value)).toBeNull();
  });

  it.each([
    ["My keys", "My-keys.keys.json"],
    ['a/b\\c:d*e?"f', "a-b-c-d-e-f.keys.json"],
    ["  ..  ", "oleafly.keys.json"],
    ["Клавиши", "Клавиши.keys.json"],
  ])("names the file for %j safely", (name, file) => {
    expect(keymapFileName(name)).toBe(file);
  });
});
