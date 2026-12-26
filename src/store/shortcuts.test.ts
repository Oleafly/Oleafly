import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };

const values = new Map<string, string>();

function keyboard(
  key: string,
  options: Partial<KeyboardEvent> = {},
): KeyboardEvent {
  return {
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...options,
  } as KeyboardEvent;
}

const altGraph = (key: string) => key === "AltGraph";

describe("shortcut bindings", () => {
  beforeAll(() => {
    vi.stubGlobal("localStorage", {
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  });

  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("matches platform modifier shortcuts exactly", async () => {
    const { matchesShortcut } = await import("@/store/shortcuts");
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    const event = keyboard("K", apple ? { metaKey: true } : { ctrlKey: true });

    expect(matchesShortcut(event, { key: "k", mod: true })).toBe(true);
    expect(matchesShortcut(event, { key: "k", mod: true, shift: true })).toBe(false);
    expect(matchesShortcut(event, { key: "k" })).toBe(false);
  });

  it("records non-modifier keys and ignores modifier-only presses", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    try {
      const { bindingFromEvent, sameShortcutBinding } = await import(
        "@/store/shortcuts"
      );

      expect(bindingFromEvent(keyboard("Shift"))).toBeNull();
      expect(bindingFromEvent(keyboard("g"))).toBeNull();
      expect(bindingFromEvent(keyboard("Tab", { metaKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("Escape", { metaKey: true }))).toBeNull();
      expect(
        bindingFromEvent(
          keyboard("J", {
            ctrlKey: true,
            shiftKey: true,
            altKey: true,
          }),
        ),
      ).toEqual({
        key: "j",
        mod: true,
        shift: true,
        alt: true,
      });
      expect(
        sameShortcutBinding(
          { key: "b", mod: true },
          { key: "B", mod: true, shift: false, alt: false },
        ),
      ).toBe(true);
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("records and keeps Alt with an arrow key, the browser's back and forward chord, without Ctrl", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { bindingFromEvent, isValidBinding, matchesShortcut } = await import("@/store/shortcuts");
      const left = keyboard("ArrowLeft", { altKey: true });
      expect(bindingFromEvent(left)).toEqual({ key: "ArrowLeft", shift: false, alt: true });
      expect(isValidBinding({ key: "ArrowRight", alt: true })).toBe(true);
      expect(isValidBinding({ key: "ArrowRight" })).toBe(false);
      expect(isValidBinding({ key: "x", alt: true })).toBe(false);
      expect(bindingFromEvent(keyboard("ArrowLeft"))).toBeNull();
      expect(matchesShortcut(left, { key: "ArrowLeft", alt: true })).toBe(true);
      expect(matchesShortcut(keyboard("ArrowLeft", { altKey: true, ctrlKey: true }), { key: "ArrowLeft", alt: true })).toBe(false);
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("follows the physical backquote key on layouts that type something else there", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    try {
      const { matchesShortcut, bindingFromEvent, SHORTCUT_DEFINITIONS } = await import("@/store/shortcuts");
      const binding = (id: string) => SHORTCUT_DEFINITIONS.find((definition) => definition.id === id)?.defaultBinding;
      const newTerminal = binding("newTerminal");
      const toggleTerminal = binding("toggleTerminal");
      if (!newTerminal || !toggleTerminal) throw new Error("missing terminal bindings");
      const backquote = { code: "Backquote", ctrlKey: true };

      expect(matchesShortcut(keyboard("\u00ac", { ...backquote, shiftKey: true }), newTerminal)).toBe(true);
      expect(matchesShortcut(keyboard("Dead", { ...backquote, shiftKey: true }), newTerminal)).toBe(true);
      expect(matchesShortcut(keyboard("Dead", backquote), toggleTerminal)).toBe(true);
      expect(matchesShortcut(keyboard("~", { ctrlKey: true, shiftKey: true }), newTerminal)).toBe(true);
      expect(matchesShortcut(keyboard("`", { ctrlKey: true }), toggleTerminal)).toBe(true);
      expect(matchesShortcut(keyboard("\u00ac", backquote), newTerminal)).toBe(false);
      expect(matchesShortcut(keyboard("\u00ac", { ...backquote, shiftKey: true }), toggleTerminal)).toBe(false);
      expect(
        matchesShortcut(keyboard("\u00ac", { code: "IntlBackslash", ctrlKey: true, shiftKey: true }), newTerminal),
      ).toBe(false);

      expect(bindingFromEvent(keyboard("\u00ac", { ...backquote, shiftKey: true }))).toEqual({
        key: "~",
        mod: true,
        shift: true,
        alt: false,
      });
      expect(bindingFromEvent(keyboard("\u00ba", backquote))).toEqual({
        key: "`",
        mod: true,
        shift: false,
        alt: false,
      });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("records macOS Ctrl as a fixed modifier", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    try {
      const { bindingFromEvent } = await import("@/store/shortcuts");

      expect(bindingFromEvent(keyboard("`", { ctrlKey: true }))).toEqual({
        key: "`",
        ctrl: true,
        shift: false,
        alt: false,
      });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("ignores characters typed through AltGr on Windows", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { bindingFromEvent } = await import("@/store/shortcuts");
      const altGr = { ctrlKey: true, altKey: true, getModifierState: altGraph };

      expect(bindingFromEvent(keyboard("@", altGr))).toBeNull();
      expect(bindingFromEvent(keyboard("{", altGr))).toBeNull();
      // WebView2 clears Ctrl and Alt, so Ctrl held with AltGr carries Ctrl only.
      expect(
        bindingFromEvent(keyboard("@", { ctrlKey: true, getModifierState: altGraph })),
      ).toBeNull();
      expect(bindingFromEvent(keyboard("Dead", { ctrlKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("q", { ctrlKey: true, altKey: true }))).toEqual({
        key: "q",
        mod: true,
        shift: false,
        alt: true,
      });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("ignores AltGr, layout switching and other non-keys held with Ctrl on Linux", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    try {
      const { bindingFromEvent } = await import("@/store/shortcuts");

      expect(bindingFromEvent(keyboard("AltGraph", { ctrlKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("GroupNext", { ctrlKey: true }))).toBeNull();
      expect(
        bindingFromEvent(keyboard("GroupNext", { ctrlKey: true, altKey: true })),
      ).toBeNull();
      expect(bindingFromEvent(keyboard("Super", { ctrlKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("Compose", { ctrlKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("@", { getModifierState: altGraph }))).toBeNull();
      expect(bindingFromEvent(keyboard("Dead", { ctrlKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("Unidentified", { ctrlKey: true }))).toBeNull();
      expect(bindingFromEvent(keyboard("Process", { ctrlKey: true }))).toBeNull();
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("never matches a character typed through AltGr on Windows", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { matchesShortcut } = await import("@/store/shortcuts");

      expect(
        matchesShortcut(
          keyboard("@", { ctrlKey: true, altKey: true, getModifierState: altGraph }),
          { key: "@", mod: true, alt: true },
        ),
      ).toBe(false);
      expect(
        matchesShortcut(keyboard("@", { ctrlKey: true, getModifierState: altGraph }), {
          key: "@",
          mod: true,
        }),
      ).toBe(false);
      expect(
        matchesShortcut(keyboard("q", { ctrlKey: true, altKey: true }), {
          key: "q",
          mod: true,
          alt: true,
        }),
      ).toBe(true);
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("records and matches Ctrl with AltGr on Linux, where it types nothing", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    try {
      const { bindingFromEvent, matchesShortcut } = await import("@/store/shortcuts");
      // Ctrl+AltGr+9 on a German layout. WebKitGTK reports AltGraph from 2.54
      // and leaves it out before that.
      const webKit254 = keyboard("]", { ctrlKey: true, getModifierState: altGraph });
      const webKit252 = keyboard("]", { ctrlKey: true });

      for (const event of [webKit254, webKit252]) {
        expect(bindingFromEvent(event)).toEqual({
          key: "]",
          mod: true,
          shift: false,
          alt: false,
        });
        expect(matchesShortcut(event, { key: "]", mod: true })).toBe(true);
      }
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("still records macOS Option characters with Cmd", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    try {
      const { bindingFromEvent } = await import("@/store/shortcuts");

      expect(bindingFromEvent(keyboard("@", { metaKey: true, altKey: true }))).toEqual({
        key: "@",
        mod: true,
        shift: false,
        alt: true,
      });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("matches and records Cmd+Option+letter by the key pressed when Option types another character", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    try {
      const { bindingFromEvent, matchesShortcut } = await import("@/store/shortcuts");
      const pi = keyboard("π", { code: "KeyP", metaKey: true, altKey: true });

      expect(matchesShortcut(pi, { key: "p", mod: true, alt: true })).toBe(true);
      expect(matchesShortcut(pi, { key: "π", mod: true, alt: true })).toBe(true);
      expect(matchesShortcut(pi, { key: "o", mod: true, alt: true })).toBe(false);
      expect(bindingFromEvent(pi)).toEqual({ key: "p", mod: true, shift: false, alt: true });
      expect(
        bindingFromEvent(keyboard("@", { code: "KeyL", metaKey: true, altKey: true })),
      ).toEqual({ key: "@", mod: true, shift: false, alt: true });
      const dead = keyboard("Dead", { code: "KeyN", metaKey: true, altKey: true });
      expect(matchesShortcut(dead, { key: "n", mod: true, alt: true })).toBe(true);
      expect(matchesShortcut(dead, { key: "i", mod: true, alt: true })).toBe(false);
      expect(bindingFromEvent(dead)).toEqual({ key: "n", mod: true, shift: false, alt: true });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("matches and records Cmd+letter by the key pressed on a Russian layout on macOS", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    try {
      const { bindingFromEvent, matchesShortcut } = await import("@/store/shortcuts");
      const askAgent = { key: "j", mod: true };
      const cmdJ = keyboard("о", { code: "KeyJ", metaKey: true });

      expect(matchesShortcut(cmdJ, askAgent)).toBe(true);
      expect(matchesShortcut(keyboard("О", { code: "KeyJ", metaKey: true, shiftKey: true }), { ...askAgent, shift: true })).toBe(true);
      expect(matchesShortcut(cmdJ, { key: "o", mod: true })).toBe(false);
      expect(matchesShortcut(cmdJ, { ...askAgent, shift: true })).toBe(false);
      expect(matchesShortcut(keyboard("о", { code: "KeyJ", ctrlKey: true }), askAgent)).toBe(false);
      expect(matchesShortcut(keyboard("ф", { code: "KeyA", metaKey: true, altKey: true }), { key: "a", mod: true, alt: true })).toBe(true);
      expect(bindingFromEvent(cmdJ)).toEqual({ key: "j", mod: true, shift: false, alt: false });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("matches and records Ctrl+letter and Ctrl+digit by the key pressed on non-Latin layouts on Windows", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { bindingFromEvent, matchesShortcut } = await import("@/store/shortcuts");
      const askAgent = { key: "j", mod: true };
      const russian = keyboard("о", { code: "KeyJ", ctrlKey: true });

      expect(matchesShortcut(russian, askAgent)).toBe(true);
      expect(matchesShortcut(keyboard("ξ", { code: "KeyJ", ctrlKey: true }), askAgent)).toBe(true);
      expect(matchesShortcut(keyboard("ח", { code: "KeyJ", ctrlKey: true }), askAgent)).toBe(true);
      expect(matchesShortcut(keyboard("ت", { code: "KeyJ", ctrlKey: true }), askAgent)).toBe(true);
      expect(matchesShortcut(keyboard("۱", { code: "Digit1", ctrlKey: true }), { key: "1", mod: true })).toBe(true);
      expect(matchesShortcut(russian, { key: "o", mod: true })).toBe(false);
      expect(matchesShortcut(keyboard("о", { code: "KeyJ", metaKey: true }), askAgent)).toBe(false);
      expect(matchesShortcut(keyboard("о", { code: "KeyJ" }), askAgent)).toBe(false);
      expect(bindingFromEvent(russian)).toEqual({ key: "j", mod: true, shift: false, alt: false });
      const lamAlef = keyboard("Unidentified", { code: "KeyB", ctrlKey: true });
      expect(matchesShortcut(lamAlef, { key: "b", mod: true })).toBe(true);
      expect(bindingFromEvent(lamAlef)).toEqual({ key: "b", mod: true, shift: false, alt: false });
      expect(bindingFromEvent(keyboard("Unidentified", { code: "Lang1", ctrlKey: true }))).toBeNull();
      const persianBracket = keyboard("]", { code: "KeyO", keyCode: 79, ctrlKey: true, shiftKey: true });
      expect(matchesShortcut(persianBracket, { key: "o", mod: true, shift: true })).toBe(true);
      expect(
        matchesShortcut(keyboard("о", { code: "KeyJ", ctrlKey: true, altKey: true, getModifierState: altGraph }), {
          key: "j",
          mod: true,
          alt: true,
        }),
      ).toBe(false);
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("keeps matching Latin layouts by the character they type", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { bindingFromEvent, matchesShortcut } = await import("@/store/shortcuts");
      const azertyTwo = keyboard("é", { code: "Digit2", ctrlKey: true });
      const germanThree = keyboard("§", { code: "Digit3", ctrlKey: true, shiftKey: true });

      expect(matchesShortcut(azertyTwo, { key: "2", mod: true })).toBe(false);
      expect(matchesShortcut(azertyTwo, { key: "é", mod: true })).toBe(true);
      expect(matchesShortcut(germanThree, { key: "3", mod: true, shift: true })).toBe(false);
      expect(matchesShortcut(keyboard("ö", { code: "Semicolon", ctrlKey: true }), { key: "ö", mod: true })).toBe(true);
      expect(matchesShortcut(keyboard("z", { code: "KeyY", ctrlKey: true }), { key: "z", mod: true })).toBe(true);
      expect(matchesShortcut(keyboard("z", { code: "KeyY", ctrlKey: true }), { key: "y", mod: true })).toBe(false);
      expect(bindingFromEvent(azertyTwo)).toEqual({ key: "é", mod: true, shift: false, alt: false });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("keeps fixed Ctrl distinct from the macOS platform modifier", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    try {
      const { matchesShortcut, sameShortcutBinding } = await import(
        "@/store/shortcuts"
      );

      expect(
        matchesShortcut(keyboard("`", { ctrlKey: true }), {
          key: "`",
          ctrl: true,
        }),
      ).toBe(true);
      expect(
        matchesShortcut(keyboard("`", { metaKey: true }), {
          key: "`",
          ctrl: true,
        }),
      ).toBe(false);
      expect(
        sameShortcutBinding(
          { key: "`", ctrl: true },
          { key: "`", mod: true },
        ),
      ).toBe(false);
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("registers the terminal dock toggle default", async () => {
    const { SHORTCUT_DEFINITIONS, useShortcutStore } = await import(
      "@/store/shortcuts"
    );

    expect(useShortcutStore.getState().bindings.toggleTerminal).toEqual({
      key: "`",
      ctrl: true,
    });
    expect(
      SHORTCUT_DEFINITIONS.map(({ id }) => id).filter((id) => id === "toggleTerminal"),
    ).toEqual(["toggleTerminal"]);
  });

  it("drops the toggleBrowser binding 0.4.7 saved and keeps the rest", async () => {
    localStorage.setItem(
      "oleafly.shortcuts",
      JSON.stringify({
        toggleBrowser: { key: "b", ctrl: true, alt: true },
        commandPalette: { key: "p", mod: true },
      }),
    );
    const { useShortcutStore, SHORTCUT_DEFINITIONS } = await import("@/store/shortcuts");
    expect(SHORTCUT_DEFINITIONS.map(({ id }) => id)).not.toContain("toggleBrowser");
    expect(useShortcutStore.getState().bindings).not.toHaveProperty("toggleBrowser");
    expect(useShortcutStore.getState().bindings.commandPalette).toEqual({ key: "p", mod: true });
  });

  it("opens a folder with Cmd or Ctrl+Shift+O by default", async () => {
    const { useShortcutStore } = await import("@/store/shortcuts");
    expect(useShortcutStore.getState().bindings.openFolder).toEqual({ key: "o", mod: true, shift: true });
  });

  it.each([
    [
      "MacIntel",
      { key: "c", mod: true, alt: true },
      { key: "c", mod: true, shift: true, alt: true },
      { key: "r", mod: true, alt: true },
    ],
    [
      "Win32",
      { key: "c", shift: true, alt: true },
      { key: "c", mod: true, shift: true, alt: true },
      { key: "r", shift: true, alt: true },
    ],
    [
      "Linux x86_64",
      { key: "c", mod: true, alt: true },
      { key: "c", mod: true, shift: true, alt: true },
      { key: "r", mod: true, alt: true },
    ],
  ])("copies paths and shows files with VS Code's keys on %s", async (platform, copyPath, copyRelativePath, revealInFileManager) => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform });
    try {
      const { isValidBinding, useShortcutStore } = await import("@/store/shortcuts");
      const { bindings } = useShortcutStore.getState();

      expect({ copyPath: bindings.copyPath, copyRelativePath: bindings.copyRelativePath, revealInFileManager: bindings.revealInFileManager })
        .toEqual({ copyPath, copyRelativePath, revealInFileManager });
      for (const id of ["copyPath", "copyRelativePath", "revealInFileManager"] as const) {
        expect(isValidBinding(bindings[id])).toBe(true);
      }
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("records Shift+Alt with a letter on Windows and Linux, and leaves it to typing on macOS", async () => {
    const originalNavigator = globalThis.navigator;
    const shiftAltC = keyboard("C", { code: "KeyC", shiftKey: true, altKey: true });
    for (const [platform, recorded] of [
      ["Win32", { key: "c", shift: true, alt: true }],
      ["Linux x86_64", { key: "c", shift: true, alt: true }],
      ["MacIntel", null],
    ] as const) {
      vi.stubGlobal("navigator", { platform });
      try {
        const { bindingFromEvent, isValidBinding, matchesShortcut } = await import("@/store/shortcuts");
        expect(bindingFromEvent(shiftAltC)).toEqual(recorded);
        expect(isValidBinding({ key: "c", shift: true, alt: true })).toBe(recorded !== null);
        expect(bindingFromEvent(keyboard("!", { code: "Digit1", shiftKey: true, altKey: true }))).toBeNull();
        if (recorded) expect(matchesShortcut(shiftAltC, recorded)).toBe(true);
      } finally {
        vi.stubGlobal("navigator", originalNavigator);
        vi.resetModules();
      }
    }
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { bindingFromEvent } = await import("@/store/shortcuts");
      expect(bindingFromEvent(keyboard("С", { code: "KeyC", shiftKey: true, altKey: true }))).toEqual({
        key: "c",
        shift: true,
        alt: true,
      });
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("opens settings with Cmd or Ctrl+Comma by default", async () => {
    const { useShortcutStore } = await import("@/store/shortcuts");
    expect(useShortcutStore.getState().bindings.openSettings).toEqual({ key: ",", mod: true });
  });

  it("registers the terminal tab shortcuts", async () => {
    const { isValidBinding, useShortcutStore } = await import("@/store/shortcuts");
    const bindings = useShortcutStore.getState().bindings;
    expect(bindings.newTerminal).toEqual({ key: "~", ctrl: true, shift: true });
    expect(bindings.closeTerminal).toEqual({ key: "w", ctrl: true, shift: true });
    expect(bindings.nextTerminal).toEqual({ key: "PageDown", ctrl: true });
    expect(bindings.previousTerminal).toEqual({ key: "PageUp", ctrl: true });
    for (const id of ["newTerminal", "closeTerminal", "nextTerminal", "previousTerminal"] as const) {
      expect(isValidBinding(bindings[id])).toBe(true);
    }
  });

  it.each([
    ["MacIntel", { key: "d", mod: true }, { key: "d", mod: true, shift: true }],
    ["Win32", { key: "d", mod: true, shift: true }, { key: "d", mod: true, shift: true, alt: true }],
    ["Linux x86_64", { key: "d", mod: true, shift: true }, { key: "d", mod: true, shift: true, alt: true }],
  ])(
    "splits terminals with Cmd+D and Cmd+Shift+D on macOS, Ctrl+Shift+D and Ctrl+Shift+Alt+D elsewhere (%s)",
    async (platform, sideBySide, stacked) => {
      const originalNavigator = globalThis.navigator;
      vi.stubGlobal("navigator", { platform });
      try {
        const { isValidBinding, useShortcutStore } = await import("@/store/shortcuts");
        const { bindings } = useShortcutStore.getState();
        expect(bindings.splitTerminalSideBySide).toEqual(sideBySide);
        expect(bindings.splitTerminalStacked).toEqual(stacked);
        expect(isValidBinding(bindings.splitTerminalSideBySide)).toBe(true);
        expect(isValidBinding(bindings.splitTerminalStacked)).toBe(true);
      } finally {
        vi.stubGlobal("navigator", originalNavigator);
      }
    },
  );

  it("scopes the shortcuts that only act inside the terminal dock", async () => {
    const { SHORTCUT_DEFINITIONS, shortcutScopesOverlap } = await import("@/store/shortcuts");
    const dock = SHORTCUT_DEFINITIONS.filter(({ scope }) => scope === "dock").map(({ id }) => id);
    expect(dock).toEqual(["closeTerminal", "nextTerminal", "previousTerminal", "splitTerminalSideBySide", "splitTerminalStacked"]);
    expect(shortcutScopesOverlap("dock", "notes")).toBe(false);
    expect(shortcutScopesOverlap("dock", "dock")).toBe(true);
    expect(shortcutScopesOverlap("dock", undefined)).toBe(true);
    expect(shortcutScopesOverlap(undefined, "notes")).toBe(true);
  });

  it("ships Toggle diff and Open model picker with no key", async () => {
    const { useShortcutStore, shortcutLabel } = await import("@/store/shortcuts");
    const { bindings } = useShortcutStore.getState();
    expect(bindings.toggleDiffPanel).toEqual({ key: "" });
    expect(bindings.assistantModelPicker).toEqual({ key: "" });
    expect(shortcutLabel(bindings.assistantModelPicker)).toBe(enSettings.shortcuts.application.unbound);
  });

  it("opens and closes the panes with the VS Code and LaTeX Workshop keys by default", async () => {
    const { useShortcutStore } = await import("@/store/shortcuts");
    const { bindings } = useShortcutStore.getState();
    expect(bindings.toggleEditor).toEqual({ key: "k", mod: true, alt: true });
    expect(bindings.togglePreview).toEqual({ key: "v", mod: true, alt: true });
    expect(bindings.toggleAssistant).toEqual({ key: "b", mod: true, alt: true });
    expect(bindings.toggleTerminal).toEqual({ key: "`", ctrl: true });
  });

  it.each(["MacIntel", "Win32", "Linux x86_64"])(
    "ships defaults that never share a key where both act on %s, apart from the comment toggle the editor keeps",
    async (platform) => {
      const originalNavigator = globalThis.navigator;
      vi.stubGlobal("navigator", { platform });
      try {
        const { SHORTCUT_DEFINITIONS, bindingKey, sameShortcutBinding, shortcutScopesOverlap } = await import(
          "@/store/shortcuts"
        );
        const { EDITOR_KEY_DEFINITIONS, sameEditorKey } = await import("@/store/editor-keymap");
        const clashes: string[] = [];
        const bound = SHORTCUT_DEFINITIONS.filter((shortcut) => shortcut.defaultBinding.key !== "");
        bound.forEach((shortcut, index) => {
          for (const other of bound.slice(index + 1)) {
            if (!shortcutScopesOverlap(shortcut.scope, other.scope)) continue;
            if (sameShortcutBinding(shortcut.defaultBinding, other.defaultBinding)) clashes.push(`${shortcut.id}/${other.id}`);
          }
          if (shortcut.scope) return;
          for (const editorKey of EDITOR_KEY_DEFINITIONS) {
            if (sameEditorKey(bindingKey(shortcut.defaultBinding), editorKey.defaultKey)) clashes.push(`${shortcut.id}/${editorKey.id}`);
          }
        });
        EDITOR_KEY_DEFINITIONS.forEach((editorKey, index) => {
          for (const other of EDITOR_KEY_DEFINITIONS.slice(index + 1)) {
            if (sameEditorKey(editorKey.defaultKey, other.defaultKey)) clashes.push(`${editorKey.id}/${other.id}`);
          }
        });
        expect(clashes).toEqual(["shortcutReference/toggleComment"]);
      } finally {
        vi.stubGlobal("navigator", originalNavigator);
      }
    },
    20_000,
  );

  it("persists edits and restores individual and global defaults", async () => {
    const { useShortcutStore } = await import("@/store/shortcuts");

    useShortcutStore.getState().setBinding("commandPalette", {
      key: "p",
      mod: true,
      alt: true,
    });
    expect(JSON.parse(localStorage.getItem("oleafly.shortcuts") ?? "{}").commandPalette).toEqual({
      key: "p",
      mod: true,
      alt: true,
    });

    useShortcutStore.getState().resetBinding("commandPalette");
    expect(useShortcutStore.getState().bindings.commandPalette).toEqual({
      key: "k",
      mod: true,
    });

    useShortcutStore.getState().setBinding("recompile", { key: "r", mod: true });
    useShortcutStore.getState().resetAll();
    expect(useShortcutStore.getState().bindings.recompile).toEqual({
      key: "Enter",
      mod: true,
    });
  });

  it("tells when any binding differs from its default", async () => {
    const { shortcutsDifferFromOriginals, useShortcutStore } = await import("@/store/shortcuts");
    const differs = () => shortcutsDifferFromOriginals(useShortcutStore.getState().bindings);
    expect(differs()).toBe(false);

    useShortcutStore.getState().setBinding("recompile", { key: "r", mod: true });
    expect(differs()).toBe(true);

    useShortcutStore.getState().resetAll();
    expect(differs()).toBe(false);
  });

  it("merges stored bindings with defaults and survives malformed storage", async () => {
    localStorage.setItem(
      "oleafly.shortcuts",
      JSON.stringify({ commandPalette: { key: "p", mod: true } }),
    );
    const stored = await import("@/store/shortcuts");
    expect(stored.useShortcutStore.getState().bindings.commandPalette.key).toBe("p");
    expect(stored.useShortcutStore.getState().bindings.recompile.key).toBe("Enter");
    expect(stored.useShortcutStore.getState().bindings.toggleTerminal).toEqual({
      key: "`",
      ctrl: true,
    });

    vi.resetModules();
    localStorage.setItem("oleafly.shortcuts", "{");
    const malformed = await import("@/store/shortcuts");
    expect(malformed.useShortcutStore.getState().bindings.commandPalette.key).toBe("k");
  });

  it("falls back to the default for a stored binding the recorder cannot produce", async () => {
    localStorage.setItem(
      "oleafly.shortcuts",
      JSON.stringify({
        commandPalette: { key: "AltGraph", mod: true },
        searchDocuments: { key: "GroupNext", mod: true },
        recompile: { key: "k" },
        forwardSync: { key: "y", mod: true, shift: true },
        toggleTerminal: { key: "t", ctrl: true },
      }),
    );
    const { useShortcutStore } = await import("@/store/shortcuts");
    const bindings = useShortcutStore.getState().bindings;

    expect(bindings.commandPalette).toEqual({ key: "k", mod: true });
    expect(bindings.searchDocuments).toEqual({ key: "" });
    expect(bindings.recompile).toEqual({ key: "Enter", mod: true });
    expect(bindings.forwardSync).toEqual({ key: "y", mod: true, shift: true });
    expect(bindings.toggleTerminal).toEqual({ key: "t", ctrl: true });
  });

  it("rejects operating-system chords that would shadow core editing", async () => {
    const { reservedShortcutAction } = await import("@/store/shortcuts");
    expect(reservedShortcutAction({ key: "a", mod: true })).toBe("selectAll");
    expect(reservedShortcutAction({ key: "v", mod: true })).toBe("paste");
    expect(reservedShortcutAction({ key: "s", mod: true })).toBe("save");
    expect(reservedShortcutAction({ key: "k", mod: true })).toBeNull();
    expect(reservedShortcutAction({ key: "s", mod: true, shift: true })).toBeNull();
  });

  it("leaves Hide and Minimize free where the menu has no such items", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "Win32" });
    try {
      const { reservedShortcutAction } = await import("@/store/shortcuts");
      expect(reservedShortcutAction({ key: "h", mod: true })).toBeNull();
      expect(reservedShortcutAction({ key: "m", mod: true })).toBeNull();
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });

  it("reserves the macOS window switching shortcut", async () => {
    const originalNavigator = globalThis.navigator;
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    try {
      const { reservedShortcutAction } = await import("@/store/shortcuts");
      expect(reservedShortcutAction({ key: "`", mod: true })).toBe("windowSwitching");
      expect(reservedShortcutAction({ key: "`", ctrl: true })).toBeNull();
      expect(reservedShortcutAction({ key: "h", mod: true })).toBe("hide");
      expect(reservedShortcutAction({ key: "m", mod: true })).toBe("minimize");
    } finally {
      vi.stubGlobal("navigator", originalNavigator);
    }
  });
});

describe("shortcut labels", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function label(platform: string, binding: Parameters<typeof import("@/store/shortcuts").shortcutLabel>[0]) {
    vi.stubGlobal("navigator", { platform });
    const { shortcutLabel } = await import("@/store/shortcuts");
    return shortcutLabel(binding);
  }

  it("uses the Mac modifier symbols without separators", async () => {
    expect(await label("MacIntel", { key: "k", mod: true, shift: true, alt: true })).toBe("⌘⇧⌥K");
    expect(await label("MacIntel", { key: " ", ctrl: true })).toBe("⌃Space");
    expect(await label("MacIntel", { key: "ArrowUp", mod: true, ctrl: true })).toBe("⌘⌃↑");
  });

  it("spells out modifiers joined with plus signs elsewhere", async () => {
    expect(await label("Win32", { key: "k", mod: true, shift: true, alt: true })).toBe("Ctrl+Shift+Alt+K");
    expect(await label("Linux x86_64", { key: "Enter", mod: true, ctrl: true })).toBe("Ctrl+Enter");
    expect(await label("Linux x86_64", { key: "p", ctrl: true })).toBe("Ctrl+P");
    expect(await label("Win32", { key: "ArrowLeft", alt: true })).toBe("Alt+←");
  });
});
