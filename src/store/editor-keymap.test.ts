// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EDITOR_KEY_DEFAULTS,
  EDITOR_KEY_DEFINITIONS,
  editorKeyFromEvent,
  editorKeysDifferFromOriginals,
  isValidEditorKey,
  mergeEditorKeys,
  normalizeEditorKey,
  parseEditorKey,
  sameEditorKey,
  useEditorKeymapStore,
} from "./editor-keymap";

function setPlatform(value: string) {
  Object.defineProperty(navigator, "platform", { value, configurable: true });
}

function keyEvent(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", init);
}

beforeEach(() => {
  setPlatform("");
  localStorage.clear();
  useEditorKeymapStore.setState({ keys: { ...EDITOR_KEY_DEFAULTS } });
});

describe("parseEditorKey", () => {
  it("accepts the supported modifier prefixes", () => {
    expect(parseEditorKey("Mod-d")).toEqual({ modifiers: ["Mod"], key: "d" });
    expect(parseEditorKey("Ctrl-Shift-u")).toEqual({ modifiers: ["Ctrl", "Shift"], key: "u" });
    expect(parseEditorKey("Ctrl-Alt-ArrowUp")).toEqual({
      modifiers: ["Ctrl", "Alt"],
      key: "ArrowUp",
    });
    expect(parseEditorKey("Cmd-/")).toEqual({ modifiers: ["Cmd"], key: "/" });
  });

  it("keeps a trailing dash as the key", () => {
    expect(parseEditorKey("Mod--")).toEqual({ modifiers: ["Mod"], key: "-" });
  });

  it("allows a bare function key but not a bare character", () => {
    expect(isValidEditorKey("F8")).toBe(true);
    expect(isValidEditorKey("d")).toBe(false);
  });

  it("rejects Shift alone with a character or Space, which only types text", () => {
    expect(parseEditorKey("Shift-!")).toBeNull();
    expect(parseEditorKey("Shift-a")).toBeNull();
    expect(parseEditorKey("Shift-Space")).toBeNull();
    expect(isValidEditorKey("Shift-Tab")).toBe(true);
    expect(isValidEditorKey("Ctrl-Shift-u")).toBe(true);
  });

  it("rejects unknown modifiers, unknown key names, duplicates and Mod with Cmd", () => {
    expect(isValidEditorKey("Hyper-d")).toBe(false);
    expect(isValidEditorKey("Mod-Nonsense")).toBe(false);
    expect(isValidEditorKey("Mod-Mod-d")).toBe(false);
    expect(isValidEditorKey("Mod-Cmd-d")).toBe(false);
    expect(isValidEditorKey("")).toBe(false);
  });
});

describe("normalizeEditorKey", () => {
  it("orders modifiers and lowercases single characters", () => {
    expect(normalizeEditorKey("Shift-Mod-D")).toBe("Mod-Shift-d");
    expect(normalizeEditorKey("alt-ctrl-ArrowDown")).toBe("Ctrl-Alt-ArrowDown");
  });

  it("treats differently spelled equivalents as the same key", () => {
    expect(sameEditorKey("Mod-Shift-d", "Shift-Mod-D")).toBe(true);
    expect(sameEditorKey("Mod-d", "Ctrl-d")).toBe(true);
    setPlatform("MacIntel");
    expect(sameEditorKey("Mod-d", "Ctrl-d")).toBe(false);
    expect(sameEditorKey("Mod-d", "Cmd-d")).toBe(true);
    expect(sameEditorKey("", "Mod-d")).toBe(false);
  });
});

describe("editorKeyFromEvent", () => {
  it("maps Ctrl to Mod away from Apple platforms", () => {
    expect(editorKeyFromEvent(keyEvent({ key: "d", ctrlKey: true }))).toBe("Mod-d");
    expect(editorKeyFromEvent(keyEvent({ key: "D", ctrlKey: true, shiftKey: true }))).toBe(
      "Mod-Shift-d",
    );
  });

  it("maps Meta to Mod and Ctrl to Ctrl on Apple platforms", () => {
    setPlatform("MacIntel");
    expect(editorKeyFromEvent(keyEvent({ key: "d", metaKey: true }))).toBe("Mod-d");
    expect(editorKeyFromEvent(keyEvent({ key: "u", ctrlKey: true }))).toBe("Ctrl-u");
  });

  it("declines modifier-only and unmodified keys", () => {
    expect(editorKeyFromEvent(keyEvent({ key: "Shift", shiftKey: true }))).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "d" }))).toBeNull();
  });

  it("names the space bar", () => {
    expect(editorKeyFromEvent(keyEvent({ key: " ", ctrlKey: true }))).toBe("Mod-Space");
  });

  it("ignores characters typed through AltGr on Windows", () => {
    setPlatform("Win32");
    expect(
      editorKeyFromEvent(
        keyEvent({ key: "@", ctrlKey: true, altKey: true, modifierAltGraph: true }),
      ),
    ).toBeNull();
    // WebView2: AltGr+Shift+4 on US-International.
    expect(
      editorKeyFromEvent(keyEvent({ key: "£", shiftKey: true, modifierAltGraph: true })),
    ).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "q", ctrlKey: true, altKey: true }))).toBe(
      "Mod-Alt-q",
    );
  });

  it("ignores AltGr and level-four characters on Linux", () => {
    setPlatform("Linux x86_64");
    expect(editorKeyFromEvent(keyEvent({ key: "AltGraph", ctrlKey: true }))).toBeNull();
    // WebKitGTK 2.54 and later report AltGraph; earlier versions do not.
    expect(editorKeyFromEvent(keyEvent({ key: "@", modifierAltGraph: true }))).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "@" }))).toBeNull();
    expect(
      editorKeyFromEvent(keyEvent({ key: "¡", shiftKey: true, modifierAltGraph: true })),
    ).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "¡", shiftKey: true }))).toBeNull();
  });

  it("records Ctrl with AltGr on Linux, where it types nothing", () => {
    setPlatform("Linux x86_64");
    expect(
      editorKeyFromEvent(keyEvent({ key: "]", ctrlKey: true, modifierAltGraph: true })),
    ).toBe("Mod-]");
    expect(editorKeyFromEvent(keyEvent({ key: "]", ctrlKey: true }))).toBe("Mod-]");
  });

  it("declines Shift with a character or Space but keeps Shift with named keys", () => {
    expect(editorKeyFromEvent(keyEvent({ key: "!", shiftKey: true }))).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "A", shiftKey: true }))).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: " ", shiftKey: true }))).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "Tab", shiftKey: true }))).toBe("Shift-Tab");
    expect(editorKeyFromEvent(keyEvent({ key: "F5", shiftKey: true }))).toBe("Shift-F5");
  });

  it("ignores Option typing plain ASCII on macOS but keeps US Option keys", () => {
    setPlatform("MacIntel");
    expect(editorKeyFromEvent(keyEvent({ key: "@", altKey: true }))).toBeNull();
    expect(editorKeyFromEvent(keyEvent({ key: "∂", altKey: true }))).toBe("Alt-∂");
    expect(editorKeyFromEvent(keyEvent({ key: "@", altKey: true, metaKey: true }))).toBe(
      "Mod-Alt-@",
    );
    expect(editorKeyFromEvent(keyEvent({ key: "ArrowUp", altKey: true }))).toBe(
      "Alt-ArrowUp",
    );
  });

  it.each([
    ["Mod-Shift-.", { key: ".", code: "Period", keyCode: 190, metaKey: true }],
    ["Mod-Shift-1", { key: "1", code: "Digit1", keyCode: 49, metaKey: true }],
    ["Mod-Shift-k", { key: "k", code: "KeyK", keyCode: 75, metaKey: true }],
    ["Mod-Ctrl->", { key: ">", code: "Period", keyCode: 190, metaKey: true, ctrlKey: true }],
    ["Mod-Alt-Shift-1", { key: "⁄", code: "Digit1", keyCode: 49, metaKey: true, altKey: true }],
    ["Ctrl-Alt-Shift-1", { key: "!", code: "Digit1", keyCode: 49, ctrlKey: true, altKey: true }],
    ["Ctrl->", { key: ">", code: "Period", keyCode: 190, ctrlKey: true }],
  ])("keeps Shift in %s, as WebKit reports the key on macOS", (expected, init) => {
    setPlatform("MacIntel");
    const event = keyEvent({ ...init, shiftKey: true });
    expect(editorKeyFromEvent(event)).toBe(expected);
  });
});


describe("mergeEditorKeys", () => {
  it("merges defaults, keeps explicit unbindings and drops unknown ids", () => {
    const merged = mergeEditorKeys({
      deleteLine: "Mod-Shift-k",
      duplicate: "",
      nonsense: "Mod-q",
    });
    expect(merged.deleteLine).toBe("Mod-Shift-k");
    expect(merged.duplicate).toBe("");
    expect(merged.uppercase).toBe(EDITOR_KEY_DEFAULTS.uppercase);
    expect("nonsense" in merged).toBe(false);
  });

  it("drops invalid key strings and non-objects", () => {
    expect(mergeEditorKeys({ deleteLine: "Hyper-q" }).deleteLine).toBe(
      EDITOR_KEY_DEFAULTS.deleteLine,
    );
    expect(mergeEditorKeys({ deleteLine: "Shift-!" }).deleteLine).toBe(
      EDITOR_KEY_DEFAULTS.deleteLine,
    );
    expect(EDITOR_KEY_DEFAULTS.deleteLine).toBe("Mod-Shift-k");
    expect(mergeEditorKeys(null)).toEqual({ ...EDITOR_KEY_DEFAULTS });
    expect(mergeEditorKeys("nope")).toEqual({ ...EDITOR_KEY_DEFAULTS });
  });
});

describe("useEditorKeymapStore", () => {
  it("persists a remap, an unbinding, a per-key reset and a full reset", () => {
    const store = useEditorKeymapStore.getState();
    store.setKey("deleteLine", "Shift-Mod-K");
    expect(useEditorKeymapStore.getState().keys.deleteLine).toBe("Mod-Shift-k");
    expect(JSON.parse(localStorage.getItem("oleafly.editorKeymap") ?? "{}").deleteLine).toBe(
      "Mod-Shift-k",
    );

    store.setKey("duplicate", "");
    expect(useEditorKeymapStore.getState().keys.duplicate).toBe("");

    store.resetKey("deleteLine");
    expect(useEditorKeymapStore.getState().keys.deleteLine).toBe(
      EDITOR_KEY_DEFAULTS.deleteLine,
    );

    store.resetAll();
    expect(useEditorKeymapStore.getState().keys).toEqual({ ...EDITOR_KEY_DEFAULTS });
  });

  it("tells when any key differs from its default", () => {
    useEditorKeymapStore.getState().resetAll();
    const differs = () => editorKeysDifferFromOriginals(useEditorKeymapStore.getState().keys);
    expect(differs()).toBe(false);

    useEditorKeymapStore.getState().setKey("deleteLine", "");
    expect(differs()).toBe(true);

    useEditorKeymapStore.getState().resetAll();
    expect(differs()).toBe(false);
  });

  it("refuses an invalid key without changing the stored bindings", () => {
    const before = useEditorKeymapStore.getState().keys;
    useEditorKeymapStore.getState().setKey("deleteLine", "Hyper-q");
    expect(useEditorKeymapStore.getState().keys).toBe(before);
  });
});

describe("EDITOR_KEY_DEFINITIONS", () => {
  it.each([
    ["MacIntel", { uppercase: "Ctrl-u", lowercase: "Ctrl-Shift-u", addCursorAbove: "Mod-Alt-ArrowUp", addCursorBelow: "Mod-Alt-ArrowDown" }],
    ["Win32", { uppercase: "", lowercase: "", addCursorAbove: "Ctrl-Alt-ArrowUp", addCursorBelow: "Ctrl-Alt-ArrowDown" }],
    ["Linux x86_64", { uppercase: "", lowercase: "", addCursorAbove: "Shift-Alt-ArrowUp", addCursorBelow: "Shift-Alt-ArrowDown" }],
  ])("ships VS Code's defaults on %s and leaves the rest unbound", async (platform, perPlatform) => {
    setPlatform(platform);
    vi.resetModules();
    const { EDITOR_KEY_DEFINITIONS: definitions } = await import("@/store/editor-keymap");
    const defaults = Object.fromEntries(definitions.map((definition) => [definition.id, definition.defaultKey]));
    expect(defaults).toMatchObject({
      ...perPlatform,
      titleCase: "",
      deleteLine: "Mod-Shift-k",
      duplicate: "Mod-Shift-d",
      gotoLine: "Ctrl-g",
      toggleComment: "Mod-/",
      selectNextOccurrence: "Mod-d",
      indentMore: "",
      indentLess: "",
    });
  });

  it("only ships key strings CodeMirror can parse", () => {
    for (const { defaultKey } of EDITOR_KEY_DEFINITIONS) {
      if (defaultKey) expect(isValidEditorKey(defaultKey)).toBe(true);
    }
  });
});
