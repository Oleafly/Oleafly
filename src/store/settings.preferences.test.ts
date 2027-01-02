import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_HIDDEN_FILE_PATTERNS,
  DEFAULT_TERMINAL_FONT_FAMILY,
  fileTreePathIsHidden,
  layoutPresetViewMode,
  readDictionaryLocale,
  useSettingsStore,
  withTerminalGlyphFallbacks,
} from "./settings";

async function reload(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  vi.resetModules();
  return (await import("./settings")).useSettingsStore.getState();
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("on/off preferences", () => {
  type Settings = ReturnType<typeof useSettingsStore.getState>;
  const toggles: Array<[keyof Settings, keyof Settings, string]> = [
    ["setEditorLineWrap", "editorLineWrap", "oleafly.editor.lineWrap"],
    ["setEditorAutocomplete", "editorAutocomplete", "oleafly.editor.autocomplete"],
    ["setEditorAutoCloseBrackets", "editorAutoCloseBrackets", "oleafly.editor.closeBrackets"],
    ["setEditorGhostCompletion", "editorGhostCompletion", "oleafly.editor.ghostCompletion"],
    ["setTypstFormatOnSave", "typstFormatOnSave", "oleafly.typst.formatOnSave"],
    ["setHarper", "harper", "oleafly.harper"],
    ["setScrollSync", "scrollSync", "oleafly.scrollSync"],
    ["setEditorMathTabOut", "editorMathTabOut", "oleafly.editor.mathTabOut"],
    ["setEditorMathCells", "editorMathCells", "oleafly.editor.mathCells"],
    ["setEditorGrowBrackets", "editorGrowBrackets", "oleafly.editor.growBrackets"],
    ["setLatexFormatOnSave", "latexFormatOnSave", "oleafly.latex.formatOnSave"],
    ["setPdfViewerForGoToPdf", "pdfViewerForGoToPdf", "oleafly.pdfViewer.goToPdf"],
    ["setLanguageTool", "languageTool", "oleafly.languageTool"],
    ["setLanguageToolForEnglish", "languageToolForEnglish", "oleafly.languageTool.english"],
    ["setShowRegionalism", "showRegionalism", "oleafly.harper.regionalism"],
    ["setShowWordChoice", "showWordChoice", "oleafly.harper.wordchoice"],
    ["setShowPreflightHints", "showPreflightHints", "oleafly.preflight.editorHints"],
    ["setChatFloating", "chatFloating", "oleafly.ai.floating"],
    ["setLatexTools", "latexTools", "oleafly.latexTools"],
    ["setLivePages", "livePages", "oleafly.livePages"],
    ["setNotes", "notes", "oleafly.notes"],
    ["setPdfReview", "pdfReview", "oleafly.pdfReview"],
    ["setAiCompletion", "aiCompletion", "oleafly.aiCompletion"],
    ["setEditorAutoCloseMath", "editorAutoCloseMath", "oleafly.editor.closeMath"],
    ["setEditorGroupScripts", "editorGroupScripts", "oleafly.editor.groupScripts"],
    ["setEditorScriptOperators", "editorScriptOperators", "oleafly.editor.scriptOperators"],
    ["setEditorAutoCloseEnvironments", "editorAutoCloseEnvironments", "oleafly.editor.closeEnvironments"],
    ["setEditorStickyScroll", "editorStickyScroll", "oleafly.editor.stickyScroll"],
    ["setEditorChangeMarks", "editorChangeMarks", "oleafly.editor.changeMarks"],
    ["setEditorIndentGuides", "editorIndentGuides", "oleafly.editor.indentGuides"],
    ["setEditorBracketColors", "editorBracketColors", "oleafly.editor.bracketColors"],
    ["setEditorMinimap", "editorMinimap", "oleafly.editor.minimap"],
    ["setEditorMathPreview", "editorMathPreview", "oleafly.editor.mathPreview"],
    ["setTypstInlayHints", "typstInlayHints", "oleafly.typst.inlayHints"],
    ["setTypstLint", "typstLint", "oleafly.typst.lint"],
    ["setHoverPreview", "hoverPreview", "oleafly.hoverPreview"],
    ["setPdfSyncByDefault", "pdfSyncByDefault", "oleafly.pdfSyncByDefault"],
    ["setTerminalCursorBlink", "terminalCursorBlink", "oleafly.terminal.cursorBlink"],
    ["setTerminalStartWithProject", "terminalStartWithProject", "oleafly.terminal.startWithProject"],
    ["setOpenInTree", "openInTree", "oleafly.openInTree"],
    ["setEditorUsesAppFont", "editorUsesAppFont", "oleafly.editor.useAppFont"],
    ["setAlwaysShowScrollbars", "alwaysShowScrollbars", "oleafly.alwaysShowScrollbars"],
  ];

  it.each(toggles)("%s saves both states", (setter, field, key) => {
    const set = useSettingsStore.getState()[setter] as (value: boolean) => void;

    set(true);
    expect(useSettingsStore.getState()[field]).toBe(true);
    expect(localStorage.getItem(key)).toBe("1");

    set(false);
    expect(useSettingsStore.getState()[field]).toBe(false);
    expect(localStorage.getItem(key)).toBe("0");
  });

  it("reads the saved Notes switch after a restart", async () => {
    expect((await reload({})).notes).toBe(false);
    expect((await reload({ "oleafly.notes": "1" })).notes).toBe(true);
    expect((await reload({ "oleafly.notes": "0" })).notes).toBe(false);
  });

  it("starts with every visual aid of the editor off and reads saved choices after a restart", async () => {
    const aids = (settings: Settings) => [
      settings.editorBlockRail,
      settings.editorChangeMarks,
      settings.editorIndentGuides,
      settings.editorBracketColors,
      settings.editorMinimap,
    ];
    expect(aids(await reload({}))).toEqual(["off", false, false, false, false]);
    const saved = await reload({
      "oleafly.editor.blockRail": "blockAndParent",
      "oleafly.editor.changeMarks": "1",
      "oleafly.editor.indentGuides": "1",
      "oleafly.editor.bracketColors": "1",
      "oleafly.editor.minimap": "1",
    });
    expect(aids(saved)).toEqual(["blockAndParent", true, true, true, true]);
    expect((await reload({ "oleafly.editor.blockRail": "everything" })).editorBlockRail).toBe("off");
  });

  it("starts with PDF review on and reads a saved choice after a restart", async () => {
    expect((await reload({})).pdfReview).toBe(true);
    expect((await reload({ "oleafly.pdfReview": "0" })).pdfReview).toBe(false);
    expect((await reload({ "oleafly.pdfReview": "1" })).pdfReview).toBe(true);
  });

  it("hides idle scrollbars until a saved choice says otherwise", async () => {
    expect((await reload({})).alwaysShowScrollbars).toBe(false);
    expect((await reload({ "oleafly.alwaysShowScrollbars": "1" })).alwaysShowScrollbars).toBe(true);
  });

  it("leaves PDF sync off in new projects until a saved choice says otherwise", async () => {
    expect((await reload({})).pdfSyncByDefault).toBe(false);
    expect((await reload({ "oleafly.pdfSyncByDefault": "0" })).pdfSyncByDefault).toBe(false);
    expect((await reload({ "oleafly.pdfSyncByDefault": "1" })).pdfSyncByDefault).toBe(true);
  });

  it("keeps AI completions off and on the default model until chosen", async () => {
    const fresh = await reload({});
    expect(fresh.aiCompletion).toBe(false);
    expect([fresh.aiCompletionProvider, fresh.aiCompletionModel]).toEqual(["", ""]);

    useSettingsStore.getState().setAiCompletionModel("ollama", "qwen3:4b");
    expect(localStorage.getItem("oleafly.aiCompletion.provider")).toBe("ollama");
    expect(localStorage.getItem("oleafly.aiCompletion.model")).toBe("qwen3:4b");

    const saved = await reload({
      "oleafly.aiCompletion": "1",
      "oleafly.aiCompletion.provider": "ollama",
      "oleafly.aiCompletion.model": "qwen3:4b",
    });
    expect([saved.aiCompletion, saved.aiCompletionProvider, saved.aiCompletionModel]).toEqual([
      true,
      "ollama",
      "qwen3:4b",
    ]);
  });

  it("toggles spellcheck both ways", () => {
    const initial = useSettingsStore.getState().spellcheck;

    useSettingsStore.getState().toggleSpellcheck();
    expect(localStorage.getItem("oleafly.spellcheck")).toBe(initial ? "0" : "1");

    useSettingsStore.getState().toggleSpellcheck();
    expect(localStorage.getItem("oleafly.spellcheck")).toBe(initial ? "1" : "0");
    expect(useSettingsStore.getState().spellcheck).toBe(initial);
  });

  it("has no setting that hides this person from collaborators, even with an old choice saved", async () => {
    const settings = await reload({ "oleafly.collab.presence": "hidden" });
    expect("collabPresence" in settings).toBe(false);
  });

  it("has no live collaboration switch and forgets an old saved one on load", async () => {
    const settings = await reload({ "oleafly.liveCollaboration": "1" });
    expect("liveCollaboration" in settings).toBe(false);
    expect(localStorage.getItem("oleafly.liveCollaboration")).toBeNull();
  });
});

describe("value preferences", () => {
  it("accepts Typst formatter widths in steps of 10 and whole indents up to 8", () => {
    const settings = useSettingsStore.getState();

    settings.setTypstFormatterLineWidth(80);
    settings.setTypstFormatterIndent(4);
    expect(useSettingsStore.getState()).toMatchObject({ typstFormatterLineWidth: 80, typstFormatterIndent: 4 });
    expect(localStorage.getItem("oleafly.typst.formatterLineWidth")).toBe("80");

    settings.setTypstFormatterLineWidth(75);
    settings.setTypstFormatterIndent(9);
    expect(useSettingsStore.getState()).toMatchObject({ typstFormatterLineWidth: 120, typstFormatterIndent: 2 });
    expect(localStorage.getItem("oleafly.typst.formatterIndent")).toBe("2");
  });

  it("saves fonts, sizes and the default layout", () => {
    const settings = useSettingsStore.getState();

    settings.setEditorFontSize(15);
    settings.setAppFontSize(18);
    settings.setAppFontFamily("Inter");
    settings.setEditorFontFamily("Fira Code");
    settings.setDefaultView("editor-preview-ai");
    settings.setDefaultLatexEngine("latexmk");

    expect(useSettingsStore.getState()).toMatchObject({
      editorFontSize: 15,
      appFontSize: 18,
      appFontFamily: "Inter",
      editorFontFamily: "Fira Code",
      defaultView: "editor-preview-ai",
      defaultLatexEngine: "latexmk",
    });
    expect(localStorage.getItem("oleafly.fontSize")).toBe("15");
    expect(localStorage.getItem("oleafly.appFontSize")).toBe("18");
    expect(localStorage.getItem("oleafly.appFont")).toBe("Inter");
    expect(localStorage.getItem("oleafly.editorFont")).toBe("Fira Code");
    expect(localStorage.getItem("oleafly.defaultView")).toBe("editor-preview-ai");
  });

  it("saves the dictionary language and appearance choices", () => {
    const settings = useSettingsStore.getState();

    settings.setDictionaryLocale("en-GB");
    settings.setEditorTheme("dark", "dracula");
    settings.setEditorTheme("light", "paper");
    settings.setAccentColor("#db2777");
    settings.setBgPattern("grid");
    settings.setHomeProjectLayout("list");
    settings.setFileMarkers("badges");

    expect(useSettingsStore.getState()).toMatchObject({
      dictionaryLocale: "en_GB",
      editorThemeDark: "dracula",
      editorThemeLight: "paper",
      accentColor: "#db2777",
      bgPattern: "grid",
      homeProjectLayout: "list",
      fileMarkers: "badges",
    });
    expect(localStorage.getItem("oleafly.dictionary.locale")).toBe("en_GB");
    expect(localStorage.getItem("oleafly.editorTheme.dark")).toBe("dracula");
    expect(localStorage.getItem("oleafly.editorTheme.light")).toBe("paper");
    expect(localStorage.getItem("oleafly.accent")).toBe("#db2777");
    expect(localStorage.getItem("oleafly.bgPattern")).toBe("grid");
    expect(localStorage.getItem("oleafly.library.projectLayout")).toBe("list");
    expect(localStorage.getItem("oleafly.fileTree.markers")).toBe("badges");
  });

  it("opens settings at a section and tab", () => {
    useSettingsStore.getState().openSettingsAt("appearance", "terminal");

    expect(useSettingsStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsInitialSection: "appearance",
      settingsInitialAppearanceTab: "terminal",
    });
    useSettingsStore.getState().setSettingsOpen(false);
  });

  it("uses the default terminal font for a blank family", () => {
    useSettingsStore.getState().setTerminalFontFamily("   ");

    expect(useSettingsStore.getState().terminalFontFamily).toBe(DEFAULT_TERMINAL_FONT_FAMILY);
  });

  it("normalizes grammar dialects", () => {
    const settings = useSettingsStore.getState();

    settings.setGrammarDialect("klingon" as never);
    expect(useSettingsStore.getState().grammarDialect).toBe("american");
    settings.setGrammarDialect("british");
    expect(localStorage.getItem("oleafly.harper.dialect")).toBe("british");
  });

  it("ignores blank or repeated hidden-file patterns", () => {
    const before = useSettingsStore.getState().hiddenFilePatterns;

    useSettingsStore.getState().addHiddenFilePattern("   ");
    useSettingsStore.getState().addHiddenFilePattern(before[0]);

    expect(useSettingsStore.getState().hiddenFilePatterns).toBe(before);
  });

  it("keeps simple view toggles in memory", () => {
    const settings = useSettingsStore.getState();

    settings.setSettingsInitialAppearanceTab("editor");
    settings.setShowTree(false);

    expect(useSettingsStore.getState()).toMatchObject({ settingsInitialAppearanceTab: "editor", showTree: false });
    settings.setShowTree(true);
  });
});

describe("loading saved preferences", () => {
  it("maps legacy view modes onto layout presets", async () => {
    expect((await reload({ "oleafly.defaultView": "split" })).defaultView).toBe("editor-preview");
    expect((await reload({ "oleafly.defaultView": "pdf" })).defaultView).toBe("preview-only");
    expect((await reload({ "oleafly.defaultView": "mystery" })).defaultView).toBe("editor-only");
    expect((await reload({ "oleafly.defaultView": "preview-ai" })).defaultView).toBe("preview-ai");
  });

  it("falls back to defaults for unusable stored values", async () => {
    const state = await reload({
      "oleafly.fontSize": "big",
      "oleafly.appFontSize": "0",
      "oleafly.editorTheme": "neon",
      "oleafly.editor.colors": "{\"nord\":{\"heading\":\"#FF0000\",\"math\":\"#12345\",\"title\":\"#123456\"},\"neon\":{\"math\":\"#123456\"}}",
      "oleafly.dockPlacement": "",
      "oleafly.bgPattern": "",
      "oleafly.defaultLatexEngine": "pdflatex",
      "oleafly.typst.formatterLineWidth": "75",
    });

    expect(state).toMatchObject({
      editorFontSize: 13,
      appFontSize: 16,
      editorThemeLight: "system",
      editorThemeDark: "system",
      editorColors: { nord: { heading: "#ff0000" } },
      dockPlacement: "left",
      bgPattern: "dots",
      defaultLatexEngine: "tectonic",
      typstFormatterLineWidth: 120,
    });
  });

  it("restores valid stored choices", async () => {
    const state = await reload({
      "oleafly.editorTheme": "nord",
      "oleafly.editorTheme.light": "one-light",
      "oleafly.editor.colors": "{\"system-dark\":{\"comment\":\"#AABBCC\"}}",
      "oleafly.library.projectLayout": "list",
      "oleafly.defaultLatexEngine": "latexmk",
      "oleafly.typst.formatterIndent": "8",
      "oleafly.terminal.colorTheme": "dark",
    });

    expect(state).toMatchObject({
      editorThemeLight: "one-light",
      editorThemeDark: "nord",
      editorColors: { "system-dark": { comment: "#aabbcc" } },
      homeProjectLayout: "list",
      defaultLatexEngine: "latexmk",
      typstFormatterIndent: 8,
      terminalColorTheme: "dark",
    });
  });

  it("restores hidden-file patterns, cleaning up blanks and repeats", async () => {
    expect(
      (await reload({ "oleafly.fileTree.hiddenPatterns": JSON.stringify([" *.log ", "*.log", "", 4, "build"]) }))
        .hiddenFilePatterns,
    ).toEqual(["*.log", "build"]);
    expect(
      (await reload({ "oleafly.fileTree.hiddenPatterns": JSON.stringify({ not: "a list" }) })).hiddenFilePatterns,
    ).toEqual([...DEFAULT_HIDDEN_FILE_PATTERNS]);
    expect((await reload({ "oleafly.fileTree.hiddenPatterns": "{broken" })).hiddenFilePatterns).toEqual([
      ...DEFAULT_HIDDEN_FILE_PATTERNS,
    ]);
  });

  it("starts from defaults when local storage cannot be read", async () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("storage disabled");
    });

    const state = await reload({});

    expect(state).toMatchObject({ editorFontSize: 13, dockPlacement: "left", defaultView: "editor-only" });
  });
});

describe("preference helpers", () => {
  it("maps every layout preset to the view mode it shows", () => {
    expect(layoutPresetViewMode("editor-preview-ai")).toBe("split");
    expect(layoutPresetViewMode("editor-preview")).toBe("split");
    expect(layoutPresetViewMode("editor-ai")).toBe("editor");
    expect(layoutPresetViewMode("editor-only")).toBe("editor");
    expect(layoutPresetViewMode("ai-only")).toBe("editor");
    expect(layoutPresetViewMode("preview-ai")).toBe("pdf");
    expect(layoutPresetViewMode("preview-only")).toBe("pdf");
  });

  it("normalizes dictionary locale ids", () => {
    expect(readDictionaryLocale(" de-DE ")).toBe("de_DE");
    expect(readDictionaryLocale("fr")).toBe("fr");
    expect(readDictionaryLocale("not a locale")).toBe("en_US");
  });

  it("adds glyph fallbacks after a family that has no generic fallback", () => {
    expect(withTerminalGlyphFallbacks("Menlo")).toMatch(/^Menlo, .*Nerd Font.*, monospace$/u);
  });

  it("ignores blank hidden-file patterns when matching", () => {
    expect(fileTreePathIsHidden("notes/todo.txt", ["  ", "*.txt"])).toBe(true);
    expect(fileTreePathIsHidden("notes/todo.md", ["  "])).toBe(false);
  });
});

describe("terminal behavior preferences", () => {
  it("starts with the defaults on a new install", async () => {
    const fresh = await reload({});
    expect(fresh).toMatchObject({
      terminalShell: "auto",
      terminalShellPath: "",
      terminalShiftEnter: "newline",
      terminalCopyOnSelect: false,
      terminalOptionIsMeta: false,
      terminalScrollback: 5000,
      terminalConfirmClose: true,
    });
  });

  it("reads saved values and replaces values it does not know", async () => {
    const saved = await reload({
      "oleafly.terminal.shell": "wsl",
      "oleafly.terminal.shellPath": "  C:\\Tools\\nu.exe ",
      "oleafly.terminal.shiftEnter": "enter",
      "oleafly.terminal.copyOnSelect": "1",
      "oleafly.terminal.optionIsMeta": "1",
      "oleafly.terminal.scrollback": "25000",
      "oleafly.terminal.confirmClose": "0",
    });
    expect(saved).toMatchObject({
      terminalShell: "wsl",
      terminalShellPath: "C:\\Tools\\nu.exe",
      terminalShiftEnter: "enter",
      terminalCopyOnSelect: true,
      terminalOptionIsMeta: true,
      terminalScrollback: 25000,
      terminalConfirmClose: false,
    });
    const odd = await reload({
      "oleafly.terminal.shell": "fish",
      "oleafly.terminal.shiftEnter": "tab",
      "oleafly.terminal.scrollback": "7000",
    });
    expect(odd).toMatchObject({ terminalShell: "auto", terminalShiftEnter: "newline", terminalScrollback: 5000 });
  });

  it("saves each terminal setting in the format a reset restores", () => {
    const settings = useSettingsStore.getState();
    settings.setTerminalShell("gitBash");
    settings.setTerminalShellPath(`  ${"x".repeat(2000)}`);
    settings.setTerminalShiftEnter("enter");
    settings.setTerminalScrollback(100000);
    settings.setTerminalConfirmClose(false);
    expect(localStorage.getItem("oleafly.terminal.shell")).toBe("gitBash");
    expect(useSettingsStore.getState().terminalShellPath).toHaveLength(1024);
    expect(localStorage.getItem("oleafly.terminal.shiftEnter")).toBe("enter");
    expect(localStorage.getItem("oleafly.terminal.scrollback")).toBe("100000");
    expect(localStorage.getItem("oleafly.terminal.confirmClose")).toBe("0");

    settings.setTerminalScrollback(123);
    expect(useSettingsStore.getState().terminalScrollback).toBe(5000);
    settings.setTerminalShell("bogus" as never);
    expect(useSettingsStore.getState().terminalShell).toBe("auto");
  });
});
