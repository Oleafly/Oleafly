// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { latexStructureKeymap } from "@oleafly/editor";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import { parseKeyChord } from "@/lib/keyboard";
import { BUILT_IN_KEY_IDS, builtInKey, builtInKeyLabelId, builtInKeys, headingKey } from "./built-in-keys";

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

afterEach(() => setPlatform(""));

describe("built-in keys", () => {
  it("gives every key a label in the Settings catalog", () => {
    const labels: Record<string, string> = enSettings.shortcuts.builtIn.labels;
    for (const id of BUILT_IN_KEY_IDS) {
      expect(labels[builtInKeyLabelId(id)], id).toBeTruthy();
    }
  });

  it("resolves the platform variants", () => {
    setPlatform("MacIntel");
    expect(builtInKeys("triggerAutocomplete")).toEqual(["Ctrl-Space", "Alt-Escape"]);
    expect(builtInKey("selectLine")).toBe("Ctrl-l");
    expect(builtInKeys("toggleTabFocusMode")).toEqual(["Ctrl-Shift-m"]);
    expect(builtInKeys("toggleBlockComment")).toEqual([]);
    setPlatform("Win32");
    expect(builtInKeys("triggerAutocomplete")).toEqual(["Ctrl-Space"]);
    expect(builtInKey("selectLine")).toBe("Alt-l");
    expect(builtInKeys("toggleTabFocusMode")).toEqual(["Ctrl-m"]);
    expect(builtInKeys("toggleBlockComment")).toEqual(["Shift-Alt-a"]);
  });

  it("lists no macOS key that is Option with a character, which the editor leaves to typing", () => {
    setPlatform("MacIntel");
    const typed = BUILT_IN_KEY_IDS.flatMap((id) =>
      builtInKeys(id).filter((key) => {
        const chord = parseKeyChord(key);
        if (!chord?.modifiers.includes("Alt") || chord.key.length !== 1) return false;
        return !chord.modifiers.some((modifier) => modifier === "Mod" || modifier === "Cmd" || modifier === "Ctrl");
      }),
    );
    expect(typed).toEqual([]);
  });

  it("expands the heading range for one level", () => {
    expect(headingKey("markdownHeadings", 3)).toBe("Mod-Alt-3");
  });

  it("matches the keys the LaTeX structure keymap binds", () => {
    const bound = latexStructureKeymap.map((binding) => binding.key);
    expect(bound).toContain(builtInKey("closeEnvironment"));
    expect(bound).toContain(builtInKey("surroundEnvironment"));
  });
});
