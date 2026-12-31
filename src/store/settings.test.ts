import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_HIDDEN_FILE_PATTERNS,
  DEFAULT_TERMINAL_FONT_FAMILY,
  EDITOR_LETTER_SPACINGS,
  EDITOR_LINE_HEIGHTS,
  TERMINAL_COLOR_THEMES,
  clampEditorFontSize,
  clampEditorLetterSpacing,
  clampEditorLineHeight,
  editorLetterSpacingValue,
  editorLineHeightValue,
  fileTreePathIsHidden,
  sectionDiffersFromDefaults,
  type SettingsSection,
  useSettingsStore,
  withTerminalGlyphFallbacks,
} from "./settings";
import {
  clearWordsIgnoredHere,
  isFindingSuppressedHere,
  suppressFindingHere,
} from "@/lib/proofreading/ignored";

const lsValues = new Map<string, string>();

describe("useSettingsStore dock appearance settings", () => {
  beforeAll(() => {
    vi.stubGlobal("localStorage", {
      clear: () => lsValues.clear(),
      getItem: (key: string) => lsValues.get(key) ?? null,
      setItem: (key: string, value: string) => lsValues.set(key, value),
      removeItem: (key: string) => lsValues.delete(key),
    });
  });

  beforeEach(() => {
    lsValues.clear();
  });

  it("defaults dockPlacement to left", () => {
    expect(useSettingsStore.getState().dockPlacement).toBe("left");
  });

  it("rejects the removed top-level MCP settings section", () => {
    useSettingsStore.setState({ settingsInitialSection: "general" });

    useSettingsStore.getState().setSettingsInitialSection("mcp");

    expect(useSettingsStore.getState().settingsInitialSection).toBe("general");
  });

  it("accepts the Collaboration section", () => {
    useSettingsStore.getState().setSettingsInitialSection("collaboration");
    expect(useSettingsStore.getState().settingsInitialSection).toBe("collaboration");
    useSettingsStore.getState().setSettingsInitialSection("general");
  });

  it("setDockPlacement updates state and persists to localStorage", () => {
    useSettingsStore.getState().setDockPlacement("bottom");
    expect(useSettingsStore.getState().dockPlacement).toBe("bottom");
    expect(localStorage.getItem("oleafly.dockPlacement")).toBe("bottom");
    useSettingsStore.getState().setDockPlacement("left");
  });

  it("keeps the terminal dock closed by default and does not persist its open state", () => {
    expect(useSettingsStore.getState().terminalOpen).toBe(false);

    useSettingsStore.getState().setTerminalOpen(true);

    expect(useSettingsStore.getState().terminalOpen).toBe(true);
    expect(localStorage.getItem("oleafly.dock.terminalOpen")).toBeNull();

    useSettingsStore.getState().closeDocks();
    expect(useSettingsStore.getState().terminalOpen).toBe(false);

    useSettingsStore.getState().resetToDefaults();

    expect(useSettingsStore.getState().terminalOpen).toBe(false);
    expect(localStorage.getItem("oleafly.dock.terminalOpen")).toBeNull();
  });

  it("has no browser settings", () => {
    const state = useSettingsStore.getState() as unknown as Record<string, unknown>;
    for (const key of ["webBrowser", "browserOpen", "browserHomePage", "browserSearchEngine", "setWebBrowser", "setBrowserOpen"]) {
      expect(state, key).not.toHaveProperty(key);
    }
  });

  it("removes the browser keys 0.4.7 left in localStorage", async () => {
    localStorage.setItem("oleafly.webBrowser", "1");
    localStorage.setItem("oleafly.browser.homePage", "https://x.org/");
    localStorage.setItem("oleafly.browser.searchEngine", "bing");
    vi.resetModules();
    await import("./settings");
    expect(localStorage.getItem("oleafly.webBrowser")).toBeNull();
    expect(localStorage.getItem("oleafly.browser.homePage")).toBeNull();
    expect(localStorage.getItem("oleafly.browser.searchEngine")).toBeNull();
  });

  it("defaults terminal appearance preferences", () => {
    useSettingsStore.getState().resetToDefaults();

    expect(useSettingsStore.getState()).toMatchObject({
      terminalFontSize: 12,
      terminalFontFamily: DEFAULT_TERMINAL_FONT_FAMILY,
      terminalFontWeight: 500,
      terminalFontWeightBold: 700,
      terminalCursorStyle: "block",
      terminalCursorBlink: true,
      terminalColorTheme: "system",
      terminalBackground: "#1e1e1e",
      terminalForeground: "#f2f2f2",
      terminalCursorColor: "#ffffff",
    });
  });

  it("persists terminal appearance preferences", () => {
    const settings = useSettingsStore.getState();
    expect(typeof settings.setTerminalFontSize).toBe("function");

    settings.setTerminalFontSize(16);
    settings.setTerminalFontFamily("JetBrains Mono");
    settings.setTerminalFontWeight(600);
    settings.setTerminalFontWeightBold(800);
    settings.setTerminalCursorStyle("bar");
    settings.setTerminalCursorBlink(false);
    settings.setTerminalColorTheme("light");
    settings.setTerminalBackground("#f8f8f8");
    settings.setTerminalForeground("#202124");
    settings.setTerminalCursorColor("#111111");

    expect(useSettingsStore.getState()).toMatchObject({
      terminalFontSize: 16,
      terminalFontFamily: "JetBrains Mono",
      terminalFontWeight: 600,
      terminalFontWeightBold: 800,
      terminalCursorStyle: "bar",
      terminalCursorBlink: false,
      terminalColorTheme: "light",
      terminalBackground: "#f8f8f8",
      terminalForeground: "#202124",
      terminalCursorColor: "#111111",
    });
    expect(localStorage.getItem("oleafly.terminal.fontSize")).toBe("16");
    expect(localStorage.getItem("oleafly.terminal.fontFamily")).toBe(
      "JetBrains Mono",
    );
    expect(localStorage.getItem("oleafly.terminal.fontWeight")).toBe("600");
    expect(localStorage.getItem("oleafly.terminal.fontWeightBold")).toBe("800");
    expect(localStorage.getItem("oleafly.terminal.cursorStyle")).toBe("bar");
    expect(localStorage.getItem("oleafly.terminal.cursorBlink")).toBe("0");
    expect(localStorage.getItem("oleafly.terminal.colorTheme")).toBe("light");
    expect(localStorage.getItem("oleafly.terminal.background")).toBe("#f8f8f8");
    expect(localStorage.getItem("oleafly.terminal.foreground")).toBe("#202124");
    expect(localStorage.getItem("oleafly.terminal.cursorColor")).toBe("#111111");
  });

  it("loads safe defaults for malformed terminal preferences", async () => {
    localStorage.setItem("oleafly.terminal.fontSize", "huge");
    localStorage.setItem("oleafly.terminal.fontWeight", "950");
    localStorage.setItem("oleafly.terminal.fontWeightBold", "0");
    localStorage.setItem("oleafly.terminal.cursorStyle", "beam");
    localStorage.setItem("oleafly.terminal.colorTheme", "neon");
    localStorage.setItem("oleafly.terminal.background", "black");
    localStorage.setItem("oleafly.terminal.foreground", "#12");
    localStorage.setItem("oleafly.terminal.cursorColor", "#12345g");
    vi.resetModules();

    const { useSettingsStore: loadedStore } = await import("./settings");

    expect(loadedStore.getState()).toMatchObject({
      terminalFontSize: 12,
      terminalFontWeight: 500,
      terminalFontWeightBold: 700,
      terminalCursorStyle: "block",
      terminalColorTheme: "system",
      terminalBackground: "#1e1e1e",
      terminalForeground: "#f2f2f2",
      terminalCursorColor: "#ffffff",
    });
  });

  it("loads the selected preset colors when custom colors are absent", async () => {
    localStorage.setItem("oleafly.terminal.colorTheme", "light");
    vi.resetModules();

    const { useSettingsStore: loadedStore } = await import("./settings");

    expect(loadedStore.getState()).toMatchObject({
      terminalColorTheme: "light",
      terminalBackground: "#ffffff",
      terminalForeground: "#1f2328",
      terminalCursorColor: "#1f2328",
    });
  });
});

describe("useSettingsStore layout presets", () => {
  it("ai-only hides the whole workspace and shows only the assistant", () => {
    useSettingsStore.getState().setLayoutPreset("ai-only");
    const s = useSettingsStore.getState();
    expect(s.assistantOpen).toBe(true);
    expect(s.workspaceHidden).toBe(true);
  });

  it("every non-ai-only preset keeps the workspace visible", () => {
    for (const preset of [
      "editor-preview-ai",
      "editor-preview",
      "editor-ai",
      "preview-ai",
      "editor-only",
      "preview-only",
    ] as const) {
      useSettingsStore.getState().setLayoutPreset(preset);
      expect(useSettingsStore.getState().workspaceHidden).toBe(false);
    }
  });

  it("maps each preset to the right editor/preview/AI panes", () => {
    const expected: Record<string, { viewMode: string; ai: boolean }> = {
      "editor-preview-ai": { viewMode: "split", ai: true },
      "editor-preview": { viewMode: "split", ai: false },
      "editor-ai": { viewMode: "editor", ai: true },
      "preview-ai": { viewMode: "pdf", ai: true },
      "editor-only": { viewMode: "editor", ai: false },
      "preview-only": { viewMode: "pdf", ai: false },
    };
    for (const [preset, want] of Object.entries(expected)) {
      useSettingsStore.getState().setLayoutPreset(preset as never);
      const s = useSettingsStore.getState();
      expect(s.viewMode).toBe(want.viewMode);
      expect(s.assistantOpen).toBe(want.ai);
    }
  });

  it("does not touch the file tree: the tree is an independent surface", () => {
    useSettingsStore.setState({ showTree: true });
    useSettingsStore.getState().setLayoutPreset("editor-only");
    expect(useSettingsStore.getState().showTree).toBe(true);
    useSettingsStore.setState({ showTree: false });
    useSettingsStore.getState().setLayoutPreset("editor-preview-ai");
    expect(useSettingsStore.getState().showTree).toBe(false);
  });

  it("choosing a view mode reveals a hidden workspace", () => {
    useSettingsStore.getState().setLayoutPreset("ai-only");
    expect(useSettingsStore.getState().workspaceHidden).toBe(true);
    useSettingsStore.getState().setViewMode("split");
    expect(useSettingsStore.getState().workspaceHidden).toBe(false);
  });

  it("closing the assistant from ai-only restores the workspace", () => {
    useSettingsStore.getState().setLayoutPreset("ai-only");
    useSettingsStore.getState().setAssistantOpen(false);
    const s = useSettingsStore.getState();
    expect(s.assistantOpen).toBe(false);
    expect(s.workspaceHidden).toBe(false);
  });
});

describe("useSettingsStore reset", () => {
  it("restores and persists every editor-behavior default", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorAutocomplete(false);
    settings.setEditorAutoCloseBrackets(false);
    settings.setEditorAutoCloseMath(false);
    settings.setEditorGroupScripts(false);
    settings.setEditorScriptOperators(true);
    settings.setEditorAutoCloseEnvironments(false);
    settings.setEditorGhostCompletion(false);
    settings.setEditorCursorBlinking("off");
    settings.setEditorKeymap("emacs");
    settings.setEditorTabSize(2);
    settings.setEditorLineWrap(false);
    settings.setEditorLineHeight("wide");

    expect(localStorage.getItem("oleafly.editor.closeMath")).toBe("0");
    expect(localStorage.getItem("oleafly.editor.groupScripts")).toBe("0");
    expect(localStorage.getItem("oleafly.editor.scriptOperators")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.closeEnvironments")).toBe("0");
    expect(localStorage.getItem("oleafly.editor.keymap")).toBe("emacs");
    expect(localStorage.getItem("oleafly.editor.tabSize")).toBe("2");
    expect(localStorage.getItem("oleafly.editor.lineWrap")).toBe("0");
    expect(localStorage.getItem("oleafly.editor.lineHeight")).toBe("wide");

    settings.resetToDefaults();

    expect(useSettingsStore.getState()).toMatchObject({
      editorAutocomplete: true,
      editorAutoCloseBrackets: true,
      editorAutoCloseMath: true,
      editorGroupScripts: true,
      editorScriptOperators: false,
      editorAutoCloseEnvironments: true,
      editorGhostCompletion: true,
      editorCursorBlinking: "blink",
      editorKeymap: "default",
      vim: false,
      editorTabSize: 4,
      editorLineWrap: true,
      editorLineHeight: "normal",
    });
    expect(localStorage.getItem("oleafly.editor.autocomplete")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.closeBrackets")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.closeMath")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.groupScripts")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.scriptOperators")).toBe("0");
    expect(localStorage.getItem("oleafly.editor.closeEnvironments")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.ghostCompletion")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.cursorBlinking")).toBe("blink");
    expect(localStorage.getItem("oleafly.editor.keymap")).toBe("default");
    expect(localStorage.getItem("oleafly.vim")).toBe("0");
    expect(localStorage.getItem("oleafly.editor.tabSize")).toBe("4");
    expect(localStorage.getItem("oleafly.editor.lineWrap")).toBe("1");
    expect(localStorage.getItem("oleafly.editor.lineHeight")).toBe("normal");
  });

  it("keeps the derived vim flag in step with the keymap mode", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorKeymap("vim");
    expect(useSettingsStore.getState().vim).toBe(true);
    expect(localStorage.getItem("oleafly.vim")).toBe("1");

    useSettingsStore.getState().toggleVim();
    expect(useSettingsStore.getState()).toMatchObject({ editorKeymap: "default", vim: false });

    useSettingsStore.getState().toggleVim();
    expect(useSettingsStore.getState()).toMatchObject({ editorKeymap: "vim", vim: true });

    settings.setEditorKeymap("emacs");
    expect(useSettingsStore.getState().vim).toBe(false);
    settings.resetToDefaults();
  });

  it("keeps a custom line height inside the allowed range", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorLineHeight("custom");
    settings.setEditorCustomLineHeight(1.55);
    expect(useSettingsStore.getState()).toMatchObject({
      editorLineHeight: "custom",
      editorCustomLineHeight: 1.55,
    });
    expect(localStorage.getItem("oleafly.editor.lineHeight")).toBe("custom");
    expect(localStorage.getItem("oleafly.editor.lineHeightCustom")).toBe("1.55");

    settings.setEditorCustomLineHeight(9);
    expect(useSettingsStore.getState().editorCustomLineHeight).toBe(3);
    settings.setEditorCustomLineHeight(0.2);
    expect(useSettingsStore.getState().editorCustomLineHeight).toBe(1);
    settings.setEditorCustomLineHeight(Number.NaN);
    expect(useSettingsStore.getState().editorCustomLineHeight).toBe(EDITOR_LINE_HEIGHTS.normal);

    settings.resetToDefaults();
    expect(useSettingsStore.getState()).toMatchObject({
      editorLineHeight: "normal",
      editorCustomLineHeight: EDITOR_LINE_HEIGHTS.normal,
    });
  });

  it("offers cursor widths of one to three pixels and resets to one", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorCursorWidth(3);
    expect(useSettingsStore.getState().editorCursorWidth).toBe(3);
    expect(localStorage.getItem("oleafly.editor.cursorWidth")).toBe("3");
    settings.setEditorCursorWidth(7);
    expect(useSettingsStore.getState().editorCursorWidth).toBe(1);
    settings.setEditorCursorWidth(2);
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(true);
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorCursorWidth).toBe(1);
    expect(localStorage.getItem("oleafly.editor.cursorWidth")).toBe("1");
  });

  it("keeps the dragged message box height out of Appearance's changed mark and reset", () => {
    const settings = useSettingsStore.getState();
    settings.setAiComposerHeight(300);
    expect(useSettingsStore.getState().aiComposerHeight).toBe(300);
    expect(localStorage.getItem("oleafly.ai.composerHeight")).toBe("300");
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(false);
    settings.resetAppearancePreferences();
    expect(useSettingsStore.getState().aiComposerHeight).toBe(300);
  });

  it("offers VS Code's cursor blinking styles and falls back to Blink", () => {
    const settings = useSettingsStore.getState();
    expect(useSettingsStore.getState().editorCursorBlinking).toBe("blink");
    for (const style of ["smooth", "phase", "expand", "off", "blink"] as const) {
      settings.setEditorCursorBlinking(style);
      expect(useSettingsStore.getState().editorCursorBlinking).toBe(style);
      expect(localStorage.getItem("oleafly.editor.cursorBlinking")).toBe(style);
    }
    settings.setEditorCursorBlinking("wobble" as never);
    expect(useSettingsStore.getState().editorCursorBlinking).toBe("blink");
  });

  it("draws the cursor as tall as the text or the line and resets to text", () => {
    const settings = useSettingsStore.getState();
    expect(useSettingsStore.getState().editorCursorHeight).toBe("text");
    settings.setEditorCursorHeight("line");
    expect(useSettingsStore.getState().editorCursorHeight).toBe("line");
    expect(localStorage.getItem("oleafly.editor.cursorHeight")).toBe("line");
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(true);
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorCursorHeight).toBe("text");
    expect(localStorage.getItem("oleafly.editor.cursorHeight")).toBe("text");
  });

  it("shows the current block rail once chosen and turns it off on reset", () => {
    const settings = useSettingsStore.getState();
    expect(useSettingsStore.getState().editorBlockRail).toBe("off");
    for (const rail of ["block", "blockAndParent"] as const) {
      settings.setEditorBlockRail(rail);
      expect(useSettingsStore.getState().editorBlockRail).toBe(rail);
      expect(localStorage.getItem("oleafly.editor.blockRail")).toBe(rail);
      expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(true);
    }
    settings.setEditorBlockRail("grandparent" as never);
    expect(useSettingsStore.getState().editorBlockRail).toBe("off");
    settings.setEditorBlockRail("block");
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorBlockRail).toBe("off");
    expect(localStorage.getItem("oleafly.editor.blockRail")).toBe("off");
  });

  it("highlights the current line until it is turned off and restores it on reset", () => {
    const settings = useSettingsStore.getState();
    expect(useSettingsStore.getState().editorHighlightCurrentLine).toBe(true);
    settings.setEditorHighlightCurrentLine(false);
    expect(useSettingsStore.getState().editorHighlightCurrentLine).toBe(false);
    expect(localStorage.getItem("oleafly.editor.highlightCurrentLine")).toBe("0");
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(true);
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorHighlightCurrentLine).toBe(true);
  });

  it("keeps a valid custom cursor color for each editor surface and follows the theme otherwise", () => {
    const settings = useSettingsStore.getState();
    expect(useSettingsStore.getState()).toMatchObject({ editorCursorColorLight: "", editorCursorColorDark: "" });
    settings.setEditorCursorColor("light", "#FF8800");
    settings.setEditorCursorColor("dark", "#88CCFF");
    expect(useSettingsStore.getState()).toMatchObject({
      editorCursorColorLight: "#ff8800",
      editorCursorColorDark: "#88ccff",
    });
    expect(localStorage.getItem("oleafly.editor.cursorColor.light")).toBe("#ff8800");
    expect(localStorage.getItem("oleafly.editor.cursorColor.dark")).toBe("#88ccff");
    settings.setEditorCursorColor("light", "orange");
    expect(useSettingsStore.getState().editorCursorColorLight).toBe("");
    settings.setEditorCursorColor("light", "#123456");
    settings.resetToDefaults();
    expect(useSettingsStore.getState()).toMatchObject({ editorCursorColorLight: "", editorCursorColorDark: "" });
    expect(localStorage.getItem("oleafly.editor.cursorColor.light")).toBe("");
    expect(localStorage.getItem("oleafly.editor.cursorColor.dark")).toBe("");
  });

  it("keeps letter spacing to a preset or a custom value from 0 to 4 pixels", () => {
    const settings = useSettingsStore.getState();
    expect(useSettingsStore.getState()).toMatchObject({ editorLetterSpacing: "normal", editorCustomLetterSpacing: 0 });
    settings.setEditorLetterSpacing("wide");
    expect(localStorage.getItem("oleafly.editor.letterSpacing")).toBe("wide");
    expect(editorLetterSpacingValue("wide", 3)).toBe(EDITOR_LETTER_SPACINGS.wide);
    localStorage.removeItem("oleafly.editor.letterSpacingCustom");
    settings.setEditorLetterSpacing("custom");
    expect(useSettingsStore.getState().editorCustomLetterSpacing).toBe(1);
    settings.setEditorCustomLetterSpacing(9);
    expect(useSettingsStore.getState().editorCustomLetterSpacing).toBe(4);
    expect(editorLetterSpacingValue("custom", 2.345)).toBe(2.35);
    expect(clampEditorLetterSpacing(-1)).toBe(0);
    expect(clampEditorLetterSpacing(Number.NaN)).toBe(0);
    settings.setEditorLetterSpacing("tight" as never);
    expect(useSettingsStore.getState().editorLetterSpacing).toBe("normal");
    settings.setEditorLetterSpacing("wider");
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(true);
    settings.resetToDefaults();
    expect(useSettingsStore.getState()).toMatchObject({ editorLetterSpacing: "normal", editorCustomLetterSpacing: 0 });
  });

  it("takes any editor font size from 6 to 100 pixels, like VS Code", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorFontSize(28);
    expect(useSettingsStore.getState().editorFontSize).toBe(28);
    expect(localStorage.getItem("oleafly.fontSize")).toBe("28");
    settings.setEditorFontSize(240);
    expect(useSettingsStore.getState().editorFontSize).toBe(100);
    settings.setEditorFontSize(2);
    expect(useSettingsStore.getState().editorFontSize).toBe(6);
    expect(clampEditorFontSize(13.37)).toBe(13.4);
    expect(clampEditorFontSize(Number.NaN)).toBe(13);
    settings.setEditorFontSize(13);
  });

  it("starts a first custom line height at the preset it replaces", () => {
    localStorage.removeItem("oleafly.editor.lineHeightCustom");
    useSettingsStore.setState({ editorLineHeight: "wide", editorCustomLineHeight: EDITOR_LINE_HEIGHTS.normal });
    useSettingsStore.getState().setEditorLineHeight("custom");
    expect(useSettingsStore.getState()).toMatchObject({ editorLineHeight: "custom", editorCustomLineHeight: 2 });
    expect(localStorage.getItem("oleafly.editor.lineHeightCustom")).toBe("2");

    useSettingsStore.getState().setEditorCustomLineHeight(1.35);
    useSettingsStore.getState().setEditorLineHeight("compact");
    useSettingsStore.getState().setEditorLineHeight("custom");
    expect(useSettingsStore.getState().editorCustomLineHeight).toBe(1.35);
  });

  it("stores the editor font as the typed family name", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorFontFamily("iA Writer Mono S ");
    expect(useSettingsStore.getState().editorFontFamily).toBe("iA Writer Mono S ");
    settings.setEditorFontFamily("Fira\u0007 Code");
    expect(localStorage.getItem("oleafly.editorFont")).toBe("Fira Code");
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorFontFamily).toBe("");
  });

  it("stores the CJK editor font on its own key", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorCjkFontFamily("PingFang\u0007 SC");
    expect(useSettingsStore.getState().editorCjkFontFamily).toBe("PingFang SC");
    expect(localStorage.getItem("oleafly.editor.cjkFont")).toBe("PingFang SC");
    expect(useSettingsStore.getState().editorFontFamily).toBe("");
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorCjkFontFamily).toBe("");
  });

  it("stores the right-to-left editor font on its own key", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorRtlFontFamily("Vazir\u0007 Code");
    expect(useSettingsStore.getState().editorRtlFontFamily).toBe("Vazir Code");
    expect(localStorage.getItem("oleafly.editor.rtlFont")).toBe("Vazir Code");
    expect(useSettingsStore.getState().editorFontFamily).toBe("");
    expect(useSettingsStore.getState().editorCjkFontFamily).toBe("");
    settings.resetToDefaults();
    expect(useSettingsStore.getState().editorRtlFontFamily).toBe("");
  });

  it("persists what happens to references when a file moves", () => {
    const settings = useSettingsStore.getState();
    expect(settings.fileMoveReferences).toBe("ask");
    settings.setFileMoveReferences("never");
    expect(useSettingsStore.getState().fileMoveReferences).toBe("never");
    expect(localStorage.getItem("oleafly.editor.fileMoveReferences")).toBe("never");
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(true);
    settings.resetToDefaults();
    expect(useSettingsStore.getState().fileMoveReferences).toBe("ask");
    expect(localStorage.getItem("oleafly.editor.fileMoveReferences")).toBe("ask");
  });

  it("takes a whole tab size from 1 to 8 and rejects anything else", () => {
    const settings = useSettingsStore.getState();
    settings.setEditorTabSize(3);
    expect(useSettingsStore.getState().editorTabSize).toBe(3);
    settings.setEditorTabSize(9);
    expect(useSettingsStore.getState().editorTabSize).toBe(4);
    settings.setEditorTabSize(2.5);
    expect(useSettingsStore.getState().editorTabSize).toBe(4);
    settings.setEditorTabSize(8);
    expect(useSettingsStore.getState().editorTabSize).toBe(8);
    settings.resetToDefaults();
  });
});

describe("editor keymap migration", () => {
  it("promotes a stored Vim flag to the keymap mode once", async () => {
    lsValues.clear();
    lsValues.set("oleafly.vim", "1");
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState()).toMatchObject({
      editorKeymap: "vim",
      vim: true,
    });
    expect(localStorage.getItem("oleafly.editor.keymap")).toBe("vim");
  });

  it("prefers an explicit keymap mode over the legacy flag", async () => {
    lsValues.clear();
    lsValues.set("oleafly.vim", "1");
    lsValues.set("oleafly.editor.keymap", "default");
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState()).toMatchObject({
      editorKeymap: "default",
      vim: false,
    });
  });

  it("falls back to the default mode for an unknown stored value", async () => {
    lsValues.clear();
    lsValues.set("oleafly.editor.keymap", "acme");
    lsValues.set("oleafly.editor.tabSize", "12");
    lsValues.set("oleafly.editor.lineHeight", "huge");
    lsValues.set("oleafly.editor.fileMoveReferences", "sometimes");
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState()).toMatchObject({
      editorKeymap: "default",
      editorTabSize: 4,
      editorLineHeight: "normal",
      fileMoveReferences: "ask",
    });
  });
});

describe("editor line height values", () => {
  it("resolves presets and rounds a custom value to two decimals", () => {
    expect(editorLineHeightValue("compact", 2.5)).toBe(1.4);
    expect(editorLineHeightValue("wide", 2.5)).toBe(2);
    expect(editorLineHeightValue("custom", 1.234)).toBe(1.23);
    expect(clampEditorLineHeight(Number.POSITIVE_INFINITY)).toBe(EDITOR_LINE_HEIGHTS.normal);
  });
});

describe("editor appearance migration", () => {
  it("turns a stored font stack into its first family name", async () => {
    lsValues.clear();
    lsValues.set("oleafly.editorFont", '"JetBrains Mono", ui-monospace, monospace');
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState().editorFontFamily).toBe("JetBrains Mono");
    expect(localStorage.getItem("oleafly.editorFont")).toBe("JetBrains Mono");
  });

  it("turns a stored app font stack into its first family name", async () => {
    lsValues.clear();
    lsValues.set("oleafly.appFont", '"Helvetica Neue", Helvetica, Arial, sans-serif');
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState().appFontFamily).toBe("Helvetica Neue");
    expect(localStorage.getItem("oleafly.appFont")).toBe("Helvetica Neue");
  });

  it("keeps a plain family name and reads the custom line height and cursor settings", async () => {
    lsValues.clear();
    lsValues.set("oleafly.editorFont", "  iA Writer Quattro S ");
    lsValues.set("oleafly.editor.lineHeight", "custom");
    lsValues.set("oleafly.editor.lineHeightCustom", "1.62");
    lsValues.set("oleafly.editor.cursorWidth", "2");
    lsValues.set("oleafly.editor.cursorHeight", "line");
    lsValues.set("oleafly.editor.highlightCurrentLine", "0");
    lsValues.set("oleafly.editor.cursorBlinking", "phase");
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState()).toMatchObject({
      editorFontFamily: "iA Writer Quattro S",
      editorLineHeight: "custom",
      editorCustomLineHeight: 1.62,
      editorCursorWidth: 2,
      editorCursorHeight: "line",
      editorHighlightCurrentLine: false,
      editorCursorBlinking: "phase",
    });
  });

  it("turns a solid cursor saved before blinking styles existed into Off", async () => {
    lsValues.clear();
    lsValues.set("oleafly.editor.solidCursor", "1");
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState().editorCursorBlinking).toBe("off");
    lsValues.set("oleafly.editor.cursorBlinking", "expand");
    vi.resetModules();
    const chosen = await import("./settings");
    expect(chosen.useSettingsStore.getState().editorCursorBlinking).toBe("expand");
  });

  it("falls back for a bad custom line height, cursor width or cursor height", async () => {
    lsValues.clear();
    lsValues.set("oleafly.editor.lineHeightCustom", "tall");
    lsValues.set("oleafly.editor.cursorWidth", "9");
    lsValues.set("oleafly.editor.cursorHeight", "huge");
    vi.resetModules();
    const migrated = await import("./settings");
    expect(migrated.useSettingsStore.getState()).toMatchObject({
      editorCustomLineHeight: EDITOR_LINE_HEIGHTS.normal,
      editorCursorWidth: 1,
      editorCursorHeight: "text",
    });
  });
});

describe("file tree visibility settings", () => {
  it("matches generated files and hidden folders at any path depth", () => {
    expect(fileTreePathIsHidden("paper.aux", DEFAULT_HIDDEN_FILE_PATTERNS)).toBe(true);
    const files = new Set(["paper.tex", "paper.aux", "build-example/main.aux", "build-example/main.bbl", "notes.ltx"]);
    expect(fileTreePathIsHidden("paper.aux", DEFAULT_HIDDEN_FILE_PATTERNS, files)).toBe(true);
    expect(fileTreePathIsHidden("notes.synctex.gz", DEFAULT_HIDDEN_FILE_PATTERNS, files)).toBe(true);
    expect(fileTreePathIsHidden("build-example/main.aux", DEFAULT_HIDDEN_FILE_PATTERNS, files)).toBe(false);
    expect(fileTreePathIsHidden("build-example/main.bbl", DEFAULT_HIDDEN_FILE_PATTERNS, files)).toBe(false);
    expect(fileTreePathIsHidden("build-example/.DS_Store", DEFAULT_HIDDEN_FILE_PATTERNS, files)).toBe(true);
    expect(fileTreePathIsHidden("notes.log", DEFAULT_HIDDEN_FILE_PATTERNS, files)).toBe(true);
    expect(fileTreePathIsHidden("build/paper.run.xml", DEFAULT_HIDDEN_FILE_PATTERNS)).toBe(true);
    expect(fileTreePathIsHidden("chapters/.git/config", DEFAULT_HIDDEN_FILE_PATTERNS)).toBe(true);
    expect(fileTreePathIsHidden("chapters/results.tex", DEFAULT_HIDDEN_FILE_PATTERNS)).toBe(false);
  });

  it("supports custom wildcard and path patterns", () => {
    expect(fileTreePathIsHidden("figures/draft-2.png", ["draft-?.png"])).toBe(true);
    expect(fileTreePathIsHidden("generated/cache/data.json", ["generated/*"])).toBe(true);
    expect(fileTreePathIsHidden("src/generated/cache.ts", ["generated/*"])).toBe(false);
    expect(fileTreePathIsHidden("notes/old-draft-v2.tex", ["*draft*"])).toBe(true);
    expect(fileTreePathIsHidden("notes/final.tex", ["*draft*"])).toBe(false);
    expect(fileTreePathIsHidden("paper.tex.bak", ["*.bak"])).toBe(true);
    expect(fileTreePathIsHidden("bakery.tex", ["*.bak"])).toBe(false);
  });

  it("adds, removes, and persists custom patterns", () => {
    const settings = useSettingsStore.getState();
    settings.resetToDefaults();
    settings.addHiddenFilePattern("*.generated.tex");
    settings.addHiddenFilePattern("*.generated.tex");

    expect(useSettingsStore.getState().hiddenFilePatterns).toContain("*.generated.tex");
    expect(
      useSettingsStore.getState().hiddenFilePatterns.filter(
        (pattern) => pattern === "*.generated.tex",
      ),
    ).toHaveLength(1);
    expect(localStorage.getItem("oleafly.fileTree.hiddenPatterns")).toContain(
      "*.generated.tex",
    );

    settings.removeHiddenFilePattern("*.generated.tex");
    expect(useSettingsStore.getState().hiddenFilePatterns).not.toContain(
      "*.generated.tex",
    );
  });
});

describe("revealEditor", () => {
  it("reveals the workspace from the AI-only layout, keeping the view mode", () => {
    useSettingsStore.setState({ workspaceHidden: true, viewMode: "editor" });
    useSettingsStore.getState().revealEditor();
    expect(useSettingsStore.getState()).toMatchObject({
      workspaceHidden: false,
      viewMode: "editor",
    });
  });

  it("switches a preview-only view to a split so the editor is on screen", () => {
    useSettingsStore.setState({ workspaceHidden: false, viewMode: "pdf" });
    useSettingsStore.getState().revealEditor();
    expect(useSettingsStore.getState()).toMatchObject({
      workspaceHidden: false,
      viewMode: "split",
    });
  });

  it("is a no-op when the editor already shows", () => {
    useSettingsStore.setState({ workspaceHidden: false, viewMode: "split" });
    useSettingsStore.getState().revealEditor();
    expect(useSettingsStore.getState()).toMatchObject({
      workspaceHidden: false,
      viewMode: "split",
    });
  });
});

describe("terminal color themes", () => {
  it("gives every palette a full set of ANSI colors and the appearance it is designed for", () => {
    const keys = [
      "background", "foreground", "cursor", "cursorAccent",
      "selectionBackground", "selectionForeground", "selectionInactiveBackground",
      "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
      "brightBlack", "brightRed", "brightGreen", "brightYellow",
      "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
    ];
    for (const theme of Object.values(TERMINAL_COLOR_THEMES)) {
      expect(theme.id).toBeTruthy();
      expect(["dark", "light", "system"]).toContain(theme.appearance);
      for (const key of keys) {
        expect(theme.colors[key as keyof typeof theme.colors]).toMatch(/^#[\da-f]{6}$/iu);
      }
    }
  });

  it("falls back to following the app theme for unknown stored ids", () => {
    localStorage.setItem("oleafly.terminal.colorTheme", "no-such-theme");
    useSettingsStore.setState({ terminalColorTheme: "dracula" });
    useSettingsStore.getState().setTerminalColorTheme("no-such-theme" as never);
    expect(useSettingsStore.getState().terminalColorTheme).toBe("system");
  });
});

describe("terminal font glyph fallbacks", () => {
  it("adds Nerd Font symbol fallbacks ahead of the generic family", () => {
    const stack = withTerminalGlyphFallbacks('"JetBrains Mono", ui-monospace, monospace');
    expect(stack.startsWith('"JetBrains Mono", ui-monospace, ')).toBe(true);
    expect(stack).toContain('"Symbols Nerd Font Mono"');
    expect(stack.endsWith(", monospace")).toBe(true);
    expect(stack.match(/monospace/gu)).toHaveLength(2);
  });

  it("uses the default stack for an empty family and does not double up", () => {
    const stack = withTerminalGlyphFallbacks("");
    expect(stack.startsWith(DEFAULT_TERMINAL_FONT_FAMILY.replace(/,\s*monospace$/u, ""))).toBe(true);
    expect(withTerminalGlyphFallbacks(stack)).toBe(stack);
  });
});

describe("harper rule preferences", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      clear: () => lsValues.clear(),
      getItem: (key: string) => lsValues.get(key) ?? null,
      setItem: (key: string, value: string) => lsValues.set(key, value),
      removeItem: (key: string) => lsValues.delete(key),
    });
    lsValues.clear();
    useSettingsStore.setState({
      harperDisabledRules: [],
      harperEnabledRules: [],
    });
  });

  it("starts with no rule turned off or back on", () => {
    expect(useSettingsStore.getState().harperDisabledRules).toEqual([]);
    expect(useSettingsStore.getState().harperEnabledRules).toEqual([]);
  });

  it("persists a rule turned off from a proofreading card", () => {
    useSettingsStore.getState().disableHarperRule("RepeatedWords");

    expect(useSettingsStore.getState().harperDisabledRules).toEqual([
      "RepeatedWords",
    ]);
    expect(localStorage.getItem("oleafly.harper.disabledRules")).toBe(
      JSON.stringify(["RepeatedWords"]),
    );
  });

  it("persists a profile rule turned back on", () => {
    useSettingsStore.getState().setHarperEnabledRules(["LongSentences"]);

    expect(useSettingsStore.getState().harperEnabledRules).toEqual([
      "LongSentences",
    ]);
    expect(localStorage.getItem("oleafly.harper.enabledRules")).toBe(
      JSON.stringify(["LongSentences"]),
    );
  });

  it("de-duplicates and drops anything that is not a rule name", () => {
    useSettingsStore
      .getState()
      .setHarperDisabledRules(["AnA", "AnA", "not a rule", ""]);

    expect(useSettingsStore.getState().harperDisabledRules).toEqual(["AnA"]);
  });

  it("turns a rule back on again", () => {
    useSettingsStore.getState().setHarperDisabledRules(["AnA", "Hedging"]);
    useSettingsStore.getState().enableHarperRule("AnA");

    expect(useSettingsStore.getState().harperDisabledRules).toEqual([
      "Hedging",
    ]);
  });

  it("announces the change so the editor re-lints immediately", () => {
    const events: string[] = [];
    const target = new EventTarget();
    target.addEventListener(
      "oleafly:proofreading-settings-changed",
      (event) =>
        void events.push(
          (event as CustomEvent<{ setting: string }>).detail.setting,
        ),
    );
    vi.stubGlobal("window", target);
    try {
      useSettingsStore.getState().disableHarperRule("AnA");
    } finally {
      vi.stubGlobal("window", undefined);
    }

    expect(events).toContain("harperDisabledRules");
  });

  it("restores the defaults on a general reset", () => {
    useSettingsStore.getState().setHarperDisabledRules(["AnA"]);
    useSettingsStore.getState().setHarperEnabledRules(["Hedging"]);

    useSettingsStore.getState().resetGeneralPreferences();

    expect(useSettingsStore.getState().harperDisabledRules).toEqual([]);
    expect(useSettingsStore.getState().harperEnabledRules).toEqual([]);
    expect(localStorage.getItem("oleafly.harper.disabledRules")).toBe("[]");
    expect(localStorage.getItem("oleafly.harper.enabledRules")).toBe("[]");
  });

  it("forgets the session dismissals behind a rule it turns back on", () => {
    suppressFindingHere("p", "main.tex", "AnA:abcd1234");
    suppressFindingHere("q", "intro.tex", "AnA:99887766");
    suppressFindingHere("p", "main.tex", "Hedging:abcd1234");
    useSettingsStore.getState().setHarperDisabledRules(["AnA", "Hedging"]);

    useSettingsStore.getState().enableHarperRule("AnA");

    expect(isFindingSuppressedHere("p", "main.tex", "AnA:abcd1234")).toBe(
      false,
    );
    expect(isFindingSuppressedHere("q", "intro.tex", "AnA:99887766")).toBe(
      false,
    );
    expect(
      isFindingSuppressedHere("p", "main.tex", "Hedging:abcd1234"),
    ).toBe(true);

    useSettingsStore.getState().resetGeneralPreferences();
    expect(
      isFindingSuppressedHere("p", "main.tex", "Hedging:abcd1234"),
    ).toBe(false);
    clearWordsIgnoredHere();
  });
});

describe("section reset checks", () => {
  type Settings = ReturnType<typeof useSettingsStore.getState>;
  type SectionReset =
    | "resetGeneralPreferences"
    | "resetAppearancePreferences"
    | "resetExperimentationPreferences"
    | "resetEnginePreferences";
  const cases: [SettingsSection, Partial<Settings>, SectionReset][] = [
    ["general", { uiLocalePreference: "de" }, "resetGeneralPreferences"],
    ["general", { harperDisabledRules: ["AnA"] }, "resetGeneralPreferences"],
    ["appearance", { editorMathPreview: false }, "resetAppearancePreferences"],
    ["appearance", { hiddenFilePatterns: [] }, "resetAppearancePreferences"],
    ["experimentation", { latexTools: true }, "resetExperimentationPreferences"],
    ["experimentation", { notes: true }, "resetExperimentationPreferences"],
    ["engine", { defaultLatexEngine: "latexmk" }, "resetEnginePreferences"],
  ];

  it("starts a new install with every section at its defaults", async () => {
    localStorage.clear();
    vi.resetModules();
    const fresh = await import("./settings");
    const state = fresh.useSettingsStore.getState();
    for (const section of ["general", "appearance", "experimentation", "engine"] as const) {
      expect(fresh.sectionDiffersFromDefaults(section, state)).toBe(false);
    }
  });

  it("reads what a reset saved back as the defaults after a restart", async () => {
    const settings = useSettingsStore.getState();
    settings.setEditorMathPreview(false);
    settings.setLatexTools(true);
    settings.setDefaultLatexEngine("latexmk");
    settings.resetToDefaults();
    vi.resetModules();
    const restarted = await import("./settings");
    const state = restarted.useSettingsStore.getState();
    for (const section of ["general", "appearance", "experimentation", "engine"] as const) {
      expect(restarted.sectionDiffersFromDefaults(section, state)).toBe(false);
    }
  });

  it.each(cases)("%s differs after %o until its reset", (section, change, reset) => {
    useSettingsStore.getState().resetToDefaults();
    const differs = () => sectionDiffersFromDefaults(section, useSettingsStore.getState());
    expect(differs()).toBe(false);

    useSettingsStore.setState(change);
    expect(differs()).toBe(true);

    useSettingsStore.getState()[reset]();
    expect(differs()).toBe(false);
  });

  it("treats a reordered list as unchanged", () => {
    useSettingsStore.getState().resetToDefaults();
    const patterns = useSettingsStore.getState().hiddenFilePatterns;
    useSettingsStore.setState({ hiddenFilePatterns: [...patterns].reverse() });
    expect(sectionDiffersFromDefaults("appearance", useSettingsStore.getState())).toBe(false);
  });

  it("restores the math preview in the live store on an appearance reset", () => {
    useSettingsStore.getState().setEditorMathPreview(false);

    useSettingsStore.getState().resetAppearancePreferences();

    expect(useSettingsStore.getState().editorMathPreview).toBe(true);
    expect(localStorage.getItem("oleafly.editor.mathPreview")).toBe("1");
  });
});
