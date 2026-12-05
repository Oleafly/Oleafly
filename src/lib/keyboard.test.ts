// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ariaKeyShortcuts,
  ENGLISH_KEY_NAMES,
  isAltGraphCharacter,
  isUnbindableKey,
  keyText,
  keyTokens,
  parseKeyChord,
  setKeyNames,
} from "./keyboard";

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

function keyEvent(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

beforeEach(() => {
  setPlatform("");
});

describe("isAltGraphCharacter on Windows", () => {
  beforeEach(() => {
    setPlatform("Win32");
  });

  it("recognises a character typed through AltGr", () => {
    // WebView2 reports AltGraph and clears Ctrl and Alt.
    expect(isAltGraphCharacter(keyEvent({ key: "@", modifierAltGraph: true }))).toBe(true);
    expect(
      isAltGraphCharacter(
        keyEvent({ key: "@", ctrlKey: true, altKey: true, modifierAltGraph: true }),
      ),
    ).toBe(true);
    expect(
      isAltGraphCharacter(keyEvent({ key: "]", ctrlKey: true, modifierAltGraph: true })),
    ).toBe(true);
    expect(
      isAltGraphCharacter(keyEvent({ key: "£", shiftKey: true, modifierAltGraph: true })),
    ).toBe(true);
    expect(isAltGraphCharacter(keyEvent({ key: "ह़", modifierAltGraph: true }))).toBe(true);
  });

  it("leaves a real Ctrl+Alt chord alone", () => {
    expect(isAltGraphCharacter(keyEvent({ key: "q", ctrlKey: true, altKey: true }))).toBe(
      false,
    );
  });

  it("leaves named keys pressed with AltGr alone", () => {
    for (const key of ["ArrowUp", "F5", "Enter", "AltGraph", "Dead"]) {
      expect(isAltGraphCharacter(keyEvent({ key, modifierAltGraph: true }))).toBe(false);
    }
  });

  it("accepts an event without getModifierState", () => {
    expect(isAltGraphCharacter({ key: "@" } as KeyboardEvent)).toBe(false);
  });
});

describe("isAltGraphCharacter on Linux", () => {
  beforeEach(() => {
    setPlatform("Linux x86_64");
  });

  it("recognises a bare AltGr character from WebKitGTK 2.54", () => {
    expect(isAltGraphCharacter(keyEvent({ key: "@", modifierAltGraph: true }))).toBe(true);
    expect(
      isAltGraphCharacter(keyEvent({ key: "¡", shiftKey: true, modifierAltGraph: true })),
    ).toBe(true);
  });

  it("treats Ctrl with AltGr as a shortcut, because it types nothing", () => {
    expect(
      isAltGraphCharacter(keyEvent({ key: "]", ctrlKey: true, modifierAltGraph: true })),
    ).toBe(false);
  });

  it("sees nothing on WebKitGTK before 2.54, which never reports AltGraph", () => {
    expect(isAltGraphCharacter(keyEvent({ key: "@" }))).toBe(false);
    expect(isAltGraphCharacter(keyEvent({ key: "]", ctrlKey: true }))).toBe(false);
  });
});

describe("isAltGraphCharacter on macOS", () => {
  beforeEach(() => {
    setPlatform("MacIntel");
  });

  it("recognises Option typing plain ASCII on a non-US layout", () => {
    expect(isAltGraphCharacter(keyEvent({ key: "@", altKey: true }))).toBe(true);
    expect(isAltGraphCharacter(keyEvent({ key: "\\", altKey: true, shiftKey: true }))).toBe(
      true,
    );
  });

  it("leaves US Option characters, Cmd and Ctrl chords and named keys alone", () => {
    expect(isAltGraphCharacter(keyEvent({ key: "∂", altKey: true }))).toBe(false);
    expect(isAltGraphCharacter(keyEvent({ key: "@", altKey: true, metaKey: true }))).toBe(
      false,
    );
    expect(isAltGraphCharacter(keyEvent({ key: "@", altKey: true, ctrlKey: true }))).toBe(
      false,
    );
    expect(isAltGraphCharacter(keyEvent({ key: "ArrowUp", altKey: true }))).toBe(false);
    expect(isAltGraphCharacter(keyEvent({ key: "@" }))).toBe(false);
  });
});

describe("isUnbindableKey", () => {
  it("rejects modifiers, lock keys, dead keys, IME keys and layout keys", () => {
    for (const key of [
      "AltGraph",
      "Dead",
      "Process",
      "Unidentified",
      "CapsLock",
      "GroupNext",
      "Super",
      "Compose",
      "ModeChange",
      "Hankaku",
      "Zenkaku",
      "Convert",
      "NonConvert",
      "KanjiMode",
      "HangulMode",
      "HanjaMode",
    ]) {
      expect(isUnbindableKey(key)).toBe(true);
    }
  });

  it("allows characters and named keys", () => {
    for (const key of ["q", "`", "Enter", "F5", " "]) {
      expect(isUnbindableKey(key)).toBe(false);
    }
  });
});

describe("key formatting", () => {
  afterEach(() => {
    setKeyNames(ENGLISH_KEY_NAMES);
  });

  it("writes macOS chords with glyphs, Command first", () => {
    setPlatform("MacIntel");
    expect(keyTokens("Mod-Shift-j")).toEqual(["⌘", "⇧", "J"]);
    expect(keyText("Mod-Shift-Alt-c")).toBe("⌘⇧⌥C");
    expect(keyText("Mod-Ctrl-Shift-f")).toBe("⌘⌃⇧F");
    expect(keyText("Mod-Enter")).toBe("⌘↵");
    expect(keyText("Shift-F12")).toBe("⇧F12");
    expect(keyText("Mod-Backspace")).toBe("⌘⌫");
  });

  it("writes Windows and Linux chords with words joined by plus", () => {
    setPlatform("Win32");
    expect(keyText("Mod-Shift-j")).toBe("Ctrl+Shift+J");
    expect(keyText("Mod-Ctrl-Shift-f")).toBe("Ctrl+Shift+F");
    expect(keyText("Cmd-l")).toBe("Win+L");
    expect(keyText("Shift-Alt-ArrowUp")).toBe("Shift+Alt+↑");
    setPlatform("Linux x86_64");
    expect(keyText("Cmd-l")).toBe("Super+L");
    expect(keyText("Mod-Enter")).toBe("Ctrl+Enter");
  });

  it("shows the backquote key for a shifted tilde and keeps minus as a key", () => {
    setPlatform("Win32");
    expect(keyText("Ctrl-Shift-~")).toBe("Ctrl+Shift+`");
    expect(keyText("Mod--")).toBe("Ctrl+-");
  });

  it("writes key sequences and plain keys", () => {
    setPlatform("Win32");
    expect(keyText("Escape Escape")).toBe("Esc Esc");
    expect(keyTokens("$ Space")).toEqual(["$", "Space"]);
    expect(keyText("F8")).toBe("F8");
  });

  it("returns nothing for empty or malformed keys", () => {
    expect(keyTokens("")).toEqual([]);
    expect(keyText("Hyper-x")).toBe("");
    expect(ariaKeyShortcuts("", undefined, null)).toBeUndefined();
  });

  it("uses the localised key names it is given", () => {
    setPlatform("Win32");
    setKeyNames({ ...ENGLISH_KEY_NAMES, ctrl: "Strg", shift: "Umschalt", escape: "Esc" });
    expect(keyText("Mod-Shift-p")).toBe("Strg+Umschalt+P");
  });

  it("formats aria-keyshortcuts with WAI-ARIA key names", () => {
    setPlatform("MacIntel");
    expect(ariaKeyShortcuts("Mod-Shift-j")).toBe("Meta+Shift+J");
    expect(ariaKeyShortcuts("Mod-Ctrl-Shift-f")).toBe("Meta+Control+Shift+F");
    setPlatform("Win32");
    expect(ariaKeyShortcuts("Mod-Shift-j")).toBe("Control+Shift+J");
    expect(ariaKeyShortcuts("Mod-Ctrl-Shift-f")).toBe("Control+Shift+F");
    expect(ariaKeyShortcuts("Mod-Shift-z", "Mod-y")).toBe("Control+Shift+Z Control+Y");
    expect(ariaKeyShortcuts("Mod-+")).toBe("Control+Plus");
    expect(ariaKeyShortcuts("Escape")).toBe("Escape");
  });

  it("leaves pointer gestures and sequences out of aria-keyshortcuts", () => {
    setPlatform("Win32");
    expect(ariaKeyShortcuts("Mod-Click")).toBeUndefined();
    expect(ariaKeyShortcuts("Escape Escape")).toBeUndefined();
  });

  it("parses modifier aliases and rejects repeats", () => {
    expect(parseKeyChord("Cmd-Option-x")).toEqual({ modifiers: ["Cmd", "Alt"], key: "x" });
    expect(parseKeyChord("Mod-Mod-x")).toBeNull();
    expect(parseKeyChord("Mod--")).toEqual({ modifiers: ["Mod"], key: "-" });
  });
});
