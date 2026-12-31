// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({
  getConfig: vi.fn(),
  setConfig: vi.fn(),
  setAiModelFavorites: vi.fn(),
  changeLocalePreference: vi.fn(async () => undefined),
}));

vi.mock("@/lib/tauri", () => ({
  getConfig: mocks.getConfig,
  setConfig: mocks.setConfig,
  setAiModelFavorites: mocks.setAiModelFavorites,
  setCompilerOptions: vi.fn(async (lines) => lines),
}));

vi.mock("@/i18n/desktop", () => ({
  changeLocalePreference: mocks.changeLocalePreference,
}));

import { useDictionary } from "@/lib/dictionary";
import { readThemeCustomization } from "@/lib/theme-customization";
import { useCompileStore } from "@/store/compile";
import { useCompileRootStore } from "@/store/compile-root";
import { DEFAULT_DICTATION, useDictationStore } from "@/store/dictation";
import { useEditorKeymapStore } from "@/store/editor-keymap";
import { TERMINAL_COLOR_THEMES, useSettingsStore } from "@/store/settings";
import { useKeymapProfileStore } from "@/store/keymap-profiles";
import { originalBindings, useShortcutStore } from "@/store/shortcuts";
import { SETTINGS_FIELDS, formatShortcut, parseShortcut, type ConfigPreferences } from "./schema";
import {
  applySettingsPlan,
  buildSettingsDocument,
  captureSettingsSnapshot,
  readLocalSnapshot,
  readSettingsFile,
  serializeSettingsDocument,
  watchSettingsSources,
} from "./transfer";
import { bool } from "./values";

const initial = {
  settings: useSettingsStore.getState(),
  shortcuts: useShortcutStore.getState(),
  editorKeys: useEditorKeymapStore.getState(),
  dictionary: useDictionary.getState(),
  compile: useCompileStore.getState(),
};

const THEME = { preference: "system" as const, setPreference: vi.fn() };

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    github_token: "",
    github_user: "",
    github_connected: false,
    ai_api_key: "secret-should-never-leave",
    ai_provider: "openai",
    ai_model: "gpt-4o-mini",
    ai_keys: { openai: "sk-never" },
    ai_system_prompt: "Be brief.",
    ai_pdf_capture: true,
    ai_provider_models: {},
    ai_custom_providers: [],
    ai_personas: [{ id: "editor", name: "Editor", color: "ocean", prompt: "Edit for clarity." }],
    ai_starter_personas_seeded: true,
    checkpoints_enabled: true,
    checkpoint_notifications: true,
    git_auto_init: true,
    mcp_enabled: false,
    mcp_port: 5323,
    mcp_read_only: false,
    mcp_approval_policy: "ask",
    mcp_servers: [],
    ...overrides,
  };
}

function configPreferences(config: AppConfig): ConfigPreferences {
  return {
    ai_system_prompt: config.ai_system_prompt,
    ai_pdf_capture: config.ai_pdf_capture,
    ai_reasoning_summaries: config.ai_reasoning_summaries === true,
    ai_personas: config.ai_personas,
    ai_saved_instructions: config.ai_saved_instructions ?? [],
    ai_model_favorites: config.ai_model_favorites ?? [],
    checkpoints_enabled: config.checkpoints_enabled,
    checkpoint_notifications: config.checkpoint_notifications,
    research_keep_awake: config.research_keep_awake !== false,
    research_notifications: config.research_notifications !== false,
    research_command_network: config.research_command_network === true,
    research_time_budget_minutes: config.research_time_budget_minutes ?? 120,
    compiler_options: config.compiler_options ?? {},
  };
}

function fileWith(body: Record<string, unknown>): string {
  return JSON.stringify(body);
}

function snapshot() {
  return readLocalSnapshot(configPreferences(baseConfig()), "system");
}

beforeEach(() => {
  localStorage.clear();
  useSettingsStore.setState(initial.settings, true);
  useShortcutStore.setState(initial.shortcuts, true);
  useEditorKeymapStore.setState(initial.editorKeys, true);
  useDictionary.setState(initial.dictionary, true);
  useCompileStore.setState(initial.compile, true);
  mocks.getConfig.mockResolvedValue(baseConfig());
  mocks.setConfig.mockResolvedValue(undefined);
  mocks.setAiModelFavorites.mockImplementation(async (changes: { provider: string; model: string; favorite: boolean }[]) =>
    baseConfig({
      ai_model_favorites: changes
        .filter((change) => change.favorite)
        .map(({ provider, model }) => ({ provider, model })),
    }),
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("dictation", () => {
  beforeEach(() => useDictationStore.getState().setPreference({ ...DEFAULT_DICTATION, device: "usb-mic" }));

  it("goes into the file without the microphone, and comes back from it", async () => {
    useDictationStore.getState().setPreference({ model: "small", language: "de", enter: "send" });
    const document = buildSettingsDocument(snapshot());
    expect(document.ai).toMatchObject({ dictation: { model: "small", language: "de", enter: "send" } });
    expect(JSON.stringify(document)).not.toContain("usb-mic");

    useDictationStore.getState().setPreference({ ...DEFAULT_DICTATION, device: "usb-mic" });
    const read = readSettingsFile(serializeSettingsDocument(document), snapshot());
    if (!read.ok) throw new Error("expected a plan");
    expect(read.changed).toEqual(["ai.dictation.model", "ai.dictation.language", "ai.dictation.enter"]);
    await applySettingsPlan(read.plan, THEME);
    expect(useDictationStore.getState()).toMatchObject({ model: "small", language: "de", enter: "send", device: "usb-mic" });
    expect(JSON.parse(localStorage.getItem("oleafly.dictation") ?? "{}")).toMatchObject({ model: "small", device: "usb-mic" });
  });

  it("ignores what it does not know, and still takes the rest of the file", async () => {
    const file = fileWith({ ai: { dictation: { model: "huge", language: "klingon", enter: 3, device: "other" } }, snippets: { tab: false } });
    const read = readSettingsFile(file, snapshot());
    if (!read.ok) throw new Error("expected a plan");
    expect(read.changed).toEqual(["snippets.tab"]);
    expect(read.ignored).toEqual(["ai.dictation.device"]);
    await applySettingsPlan(read.plan, THEME);
    expect(useDictationStore.getState()).toMatchObject({ ...DEFAULT_DICTATION, device: "usb-mic" });
  });

  it("counts as a change to save, unless only the microphone changed", () => {
    const listener = vi.fn();
    const stop = watchSettingsSources(listener);
    useDictationStore.getState().setPreference({ device: "desk-mic" });
    expect(listener).not.toHaveBeenCalled();
    useDictationStore.getState().setPreference({ enter: "send" });
    expect(listener).toHaveBeenCalledOnce();
    stop();
  });
});

describe("toggle values", () => {
  it.each([true, 1, "on"])("reads %j as on", (raw) => {
    expect(bool.parse(raw)).toEqual({ ok: true, value: true });
  });

  it.each([false, 0, "off"])("reads %j as off", (raw) => {
    expect(bool.parse(raw)).toEqual({ ok: true, value: false });
  });

  it.each(["true", "yes", 2, -1, null, "", [], {}])("refuses %j", (raw) => {
    expect(bool.parse(raw).ok).toBe(false);
  });
});

describe("settings document", () => {
  it("nests every setting under its settings section and never carries secrets", () => {
    const document = buildSettingsDocument(snapshot());
    expect(Object.keys(document)).toEqual([
      "general",
      "appearance",
      "dictionary",
      "snippets",
      "actions",
      "data",
      "ai",
      "research",
      "engine",
      "shortcuts",
      "experimentation",
    ]);
    expect(Object.keys(document.appearance as object)).toEqual(["app", "folders", "editor", "visual", "terminal", "pdf", "files", "notes"]);
    const text = serializeSettingsDocument(document);
    expect(text).toContain('\n  "general": {\n    "language": "system",');
    expect(text).toContain('"fontSize": 16');
    expect(text).toContain('"fontSize": 13');
    expect(text).toContain('"fontSize": 12');
    expect(text).not.toContain("secret-should-never-leave");
    expect(text).not.toContain("sk-never");
    expect(text).not.toContain("gpt-4o-mini");
    expect(text).not.toContain("mcp");
  });

  it("writes a file that imports back with nothing to change", () => {
    const text = serializeSettingsDocument(buildSettingsDocument(snapshot()));
    const read = readSettingsFile(text, snapshot());
    expect(read).toMatchObject({ ok: true, changed: [], ignored: [] });
  });

  it("keeps customized values the Settings window can set, and they import back unchanged", () => {
    useSettingsStore.getState().setEditorFontSize(13.5);
    useSettingsStore.getState().setHarperEnabledRules(["SpellCheck", "LongSentences"]);
    useShortcutStore.getState().setBinding("commandPalette", { key: " ", mod: true, shift: true });
    useEditorKeymapStore.getState().setKey("titleCase", "Mod-Alt-t");
    const text = serializeSettingsDocument(buildSettingsDocument(snapshot()));
    expect(JSON.parse(text)).toMatchObject({
      appearance: { editor: { fontSize: 13.5 } },
      dictionary: { enabledGrammarRules: ["LongSentences", "SpellCheck"] },
      shortcuts: { app: { commandPalette: "Mod-Shift-Space" }, editor: { titleCase: "Mod-Alt-t" } },
    });
    expect(readSettingsFile(text, snapshot())).toMatchObject({ ok: true, changed: [], ignored: [] });
  });

  it("carries the text replacement pairs out and back, and refuses a pair it can't use", () => {
    useSettingsStore.getState().setNotesAppearance("notesTextReplace", false);
    useSettingsStore.getState().setNotesAppearance("notesTextReplacements", { "->": "→", "(c)": "©" });
    const text = serializeSettingsDocument(buildSettingsDocument(snapshot()));
    expect(JSON.parse(text)).toMatchObject({ appearance: { notes: { textReplace: false, textReplacements: { "->": "→", "(c)": "©" } } } });
    expect(readSettingsFile(text, snapshot())).toMatchObject({ ok: true, changed: [], ignored: [] });
    const read = readSettingsFile(fileWith({ appearance: { notes: { textReplacements: { "->": "" } } } }), snapshot());
    if (read.ok || read.reason !== "invalid") throw new Error("expected problems");
    expect(read.problems).toMatchObject([{ path: 'appearance.notes.textReplacements."->"', issue: { kind: "listItem" } }]);
  });

  it("carries the periodic note settings out and back, and refuses ones it can't use", async () => {
    useSettingsStore.getState().setNotesPeriodic("daily", { format: "DD.MM.YYYY", tag: "journal", template: "note:tpl" });
    useSettingsStore.getState().setNotesPeriodic("weekly", { enabled: false });
    useSettingsStore.getState().setNotesWeekStart("monday");
    const saved = useSettingsStore.getState().notesPeriodic;
    const text = serializeSettingsDocument(buildSettingsDocument(snapshot()));
    expect(JSON.parse(text)).toMatchObject({ appearance: { notes: { periodic: saved } } });
    expect(readSettingsFile(text, snapshot())).toMatchObject({ ok: true, changed: [], ignored: [] });

    useSettingsStore.setState(initial.settings, true);
    const read = readSettingsFile(text, snapshot());
    if (!read.ok) throw new Error(read.reason);
    expect(read.changed).toEqual(["appearance.notes.periodic"]);
    await applySettingsPlan(read.plan, THEME);
    expect(useSettingsStore.getState().notesPeriodic).toEqual(saved);
    expect(JSON.parse(localStorage.getItem("oleafly.notes.periodic") ?? "null")).toEqual(saved);

    const partial = readSettingsFile(fileWith({ appearance: { notes: { periodic: { daily: { tag: "#Log" }, weekStart: "sunday" } } } }), snapshot());
    if (!partial.ok) throw new Error(partial.reason);
    expect(partial.plan.preferences.notesPeriodic).toMatchObject({ daily: { tag: "Log", format: "YYYY-MM-DD" }, weekStart: "sunday" });

    const bad = (periodic: unknown) => {
      const result = readSettingsFile(fileWith({ appearance: { notes: { periodic } } }), snapshot());
      return result.ok || result.reason !== "invalid" ? null : result.problems;
    };
    expect(bad({ daily: { format: "[no date]" } })).toMatchObject([{ path: "appearance.notes.periodic.daily.format", issue: { kind: "listItem" } }]);
    expect(bad({ daily: { tag: "two words" } })).toMatchObject([{ path: "appearance.notes.periodic.daily.tag", issue: { kind: "listItem" } }]);
    expect(bad({ daily: { enabled: "yes" } })).toMatchObject([{ path: "appearance.notes.periodic.daily.enabled", issue: { kind: "boolean" } }]);
    expect(bad({ daily: { colour: "red" } })).toMatchObject([{ path: "appearance.notes.periodic.daily.colour", issue: { kind: "unknownKey" } }]);
    expect(bad({ yearly: {} })).toMatchObject([{ path: "appearance.notes.periodic.yearly", issue: { kind: "unknownKey" } }]);
    expect(bad({ weekly: "off" })).toMatchObject([{ path: "appearance.notes.periodic.weekly", issue: { kind: "object" } }]);
    expect(bad({ weekStart: "friday" })).toMatchObject([{ path: "appearance.notes.periodic.weekStart", issue: { kind: "oneOf" } }]);
    expect(bad("daily")).toMatchObject([{ path: "appearance.notes.periodic", issue: { kind: "object" } }]);
  });

  it("reads a file saved with a byte order mark", () => {
    const text = String.fromCodePoint(0xfeff) + fileWith({ appearance: { editor: { fontSize: 18 } } });
    expect(readSettingsFile(text, snapshot())).toMatchObject({ ok: true, changed: ["appearance.editor.fontSize"] });
  });

  it("wakes the live view only when a value the file holds changes", () => {
    const listener = vi.fn();
    const stop = watchSettingsSources(listener);
    useCompileStore.setState({});
    useSettingsStore.getState().setPaletteOpen(true);
    useShortcutStore.setState({});
    expect(listener).not.toHaveBeenCalled();
    useCompileStore.setState({ stopOnFirstError: !useCompileStore.getState().stopOnFirstError });
    useSettingsStore.getState().setEditorFontSize(18);
    useCompileRootStore.setState({ latexUnits: null });
    expect(listener).toHaveBeenCalledTimes(2);
    useCompileRootStore.setState({ followOpenFile: !useCompileRootStore.getState().followOpenFile });
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    useSettingsStore.getState().setEditorFontSize(19);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("covers every field in the export", () => {
    const text = serializeSettingsDocument(buildSettingsDocument(snapshot()));
    const read = readSettingsFile(text, snapshot());
    if (!read.ok) throw new Error(read.reason);
    const exported = new Set<string>();
    const visit = (node: Record<string, unknown>, prefix: string) => {
      for (const [key, value] of Object.entries(node)) {
        const path = prefix ? `${prefix}.${key}` : key;
        if (SETTINGS_FIELDS.some((setting) => setting.path === path)) exported.add(path);
        else if (value && typeof value === "object" && !Array.isArray(value)) visit(value as Record<string, unknown>, path);
      }
    };
    visit(JSON.parse(text) as Record<string, unknown>, "");
    expect([...exported].sort()).toEqual(SETTINGS_FIELDS.map((setting) => setting.path).sort());
  });

  it("leaves AI and checkpoint settings out when the config can't be read", () => {
    const document = buildSettingsDocument(readLocalSnapshot(null, "system"));
    expect(Object.keys(document.ai ?? {})).toEqual(["dictation"]);
    expect(document.data).toBeUndefined();
  });

  it("captures the config through the bridge", async () => {
    const captured = await captureSettingsSnapshot("dark");
    expect(captured.theme).toBe("dark");
    expect(captured.config?.ai_system_prompt).toBe("Be brief.");
    mocks.getConfig.mockRejectedValueOnce(new Error("no bridge"));
    expect((await captureSettingsSnapshot("system")).config).toBeNull();
  });
});

describe("reading a settings file", () => {
  it("refuses text that isn't JSON or isn't a settings file", () => {
    expect(readSettingsFile("{", snapshot())).toEqual({ ok: false, reason: "notJson" });
    expect(readSettingsFile("[]", snapshot())).toEqual({ ok: false, reason: "notSettings" });
    expect(readSettingsFile("{}", snapshot())).toEqual({ ok: false, reason: "notSettings" });
    expect(readSettingsFile('"general"', snapshot())).toEqual({ ok: false, reason: "notSettings" });
    expect(readSettingsFile('{"name":"thesis","version":2}', snapshot())).toEqual({
      ok: false,
      reason: "notSettings",
    });
    expect(readSettingsFile('{"general":{}}', snapshot())).toMatchObject({ ok: true, changed: [] });
  });

  it("lists every value outside its schema and applies nothing", () => {
    const read = readSettingsFile(
      fileWith({
        general: { spellcheck: "yes", language: "klingon" },
        appearance: {
          app: { fontSize: 15, zoom: 133, accentColor: "blue" },
          editor: { fontSize: 1000, tabSize: 9, colors: { dracula: { background: "red", sparkle: "#000000" } } },
          terminal: { fontWeight: 450 },
          files: "grid",
        },
        dictionary: { words: ["ok", "ok"] },
        ai: { personas: [{ name: "Tutor", color: "neon", prompt: "Help." }] },
        shortcuts: { app: { recompile: "Shift-a" }, editor: { uppercase: "Hyper-u" } },
      }),
      snapshot(),
    );
    expect(read.ok).toBe(false);
    if (read.ok || read.reason !== "invalid") throw new Error("expected problems");
    expect(read.problems).toEqual([
      { path: "general.spellcheck", issue: { kind: "boolean" } },
      { path: "general.language", issue: expect.objectContaining({ kind: "oneOf" }) },
      { path: "appearance.app.zoom", issue: { kind: "wholeRange", min: 80, max: 200, step: 5 } },
      { path: "appearance.app.accentColor", issue: { kind: "hexColorOrEmpty" } },
      { path: "appearance.editor.fontSize", issue: { kind: "range", min: 6, max: 100 } },
      { path: "appearance.editor.tabSize", issue: { kind: "wholeRange", min: 1, max: 8, step: 1 } },
      { path: "appearance.editor.colors.dracula.background", issue: { kind: "hexColor" } },
      { path: "appearance.terminal.fontWeight", issue: { kind: "wholeRange", min: 100, max: 900, step: 100 } },
      { path: "appearance.files", issue: { kind: "object" } },
      { path: "dictionary.words[1]", issue: { kind: "duplicate" } },
      { path: "ai.personas[0].color", issue: expect.objectContaining({ kind: "oneOf" }) },
      { path: "shortcuts.app.recompile", issue: { kind: "shortcut" } },
      { path: "shortcuts.editor.uppercase", issue: { kind: "editorKey" } },
    ]);
  });

  it("keeps the composer height, a panel size, out of the settings file", () => {
    useSettingsStore.getState().setAiComposerHeight(300);
    expect(JSON.stringify(buildSettingsDocument(snapshot()))).not.toMatch(/composerHeight|"assistant"/);
    const read = readSettingsFile(fileWith({ appearance: { assistant: { composerHeight: 400 } } }), snapshot());
    expect(read).toMatchObject({ ok: true, changed: [], ignored: ["appearance.assistant"] });
    expect(useSettingsStore.getState().aiComposerHeight).toBe(300);
  });

  it("round-trips the reasoning summaries setting in a settings file", () => {
    const read = readSettingsFile(fileWith({ ai: { reasoningSummaries: true } }), snapshot());
    expect(read).toMatchObject({ ok: true, changed: ["ai.reasoningSummaries"] });
  });

  it("imports a settings file without the composer height", () => {
    const read = readSettingsFile(fileWith({ appearance: { editor: { fontSize: 18 } } }), snapshot());
    expect(read).toMatchObject({ ok: true, changed: ["appearance.editor.fontSize"] });
    expect(useSettingsStore.getState().aiComposerHeight).toBe(56);
  });

  it("imports a 0.4.7 file without the new keys", () => {
    const read = readSettingsFile(fileWith({ appearance: { terminal: { fontSize: 15 } } }), snapshot());
    expect(read).toMatchObject({ ok: true, changed: ["appearance.terminal.fontSize"] });
    expect(useSettingsStore.getState()).toMatchObject({
      terminalShell: "auto",
      terminalShiftEnter: "newline",
      terminalScrollback: 5000,
      terminalConfirmClose: true,
    });
  });

  it("reads the terminal Oleafly opens and refuses an unknown one", () => {
    const read = readSettingsFile(fileWith({ appearance: { terminal: { openWith: "iterm" } } }), snapshot());
    expect(read).toMatchObject({ ok: true, changed: ["appearance.terminal.openWith"] });

    const refused = readSettingsFile(fileWith({ appearance: { terminal: { openWith: "fish" } } }), snapshot());
    expect(refused.ok).toBe(false);

    useSettingsStore.getState().setTerminalOpenWith("mystery" as never);
    expect(useSettingsStore.getState().terminalOpenWith).toBe("builtin");
    useSettingsStore.getState().setTerminalOpenWith("konsole");
    expect(useSettingsStore.getState().terminalOpenWith).toBe("konsole");
  });

  it("round-trips the terminal behavior settings", () => {
    const read = readSettingsFile(
      fileWith({
        appearance: {
          terminal: {
            shell: "gitBash",
            shellPath: "C:\\msys64\\usr\\bin\\zsh.exe",
            shiftEnter: "enter",
            copyOnSelect: true,
            optionIsMeta: true,
            scrollback: 25000,
            confirmClose: false,
          },
        },
      }),
      snapshot(),
    );
    expect(read).toMatchObject({
      ok: true,
      changed: [
        "appearance.terminal.shell",
        "appearance.terminal.shellPath",
        "appearance.terminal.shiftEnter",
        "appearance.terminal.copyOnSelect",
        "appearance.terminal.optionIsMeta",
        "appearance.terminal.scrollback",
        "appearance.terminal.confirmClose",
      ],
    });
  });

  it("refuses an unknown shell id and a scrollback outside the list", () => {
    const read = readSettingsFile(
      fileWith({ appearance: { terminal: { shell: "fish", scrollback: 7000, shiftEnter: "newline" } } }),
      snapshot(),
    );
    expect(read.ok).toBe(false);
    if (read.ok || read.reason !== "invalid") throw new Error("expected problems");
    expect(read.problems).toEqual([
      { path: "appearance.terminal.shell", issue: expect.objectContaining({ kind: "oneOf" }) },
      { path: "appearance.terminal.scrollback", issue: expect.objectContaining({ kind: "oneOf" }) },
    ]);
  });

  it("reads a 0.4.7 settings file that still has the browser settings", () => {
    const read = readSettingsFile(
      fileWith({
        appearance: { browser: { homePage: "https://example.org/", searchEngine: "bing" }, pdf: { darkMode: true } },
        experimentation: { webBrowser: true, latexTools: true },
        shortcuts: { app: { toggleBrowser: "Ctrl-Shift-b", commandPalette: "Mod-p" } },
      }),
      snapshot(),
    );
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.ignored).toEqual([]);
    expect(read.changed).toEqual(
      expect.arrayContaining(["appearance.pdf.darkMode", "experimentation.latexTools", "shortcuts.app.commandPalette"]),
    );
  });

  it("reads PDF dark mode as off, on or match app theme, old switch values included", () => {
    const modes = [true, "on", false, "off", "follow"].map((darkMode) => {
      const read = readSettingsFile(fileWith({ appearance: { pdf: { darkMode } } }), snapshot());
      return read.ok ? read.plan.preferences.pdfDarkMode : read;
    });
    expect(modes).toEqual(["on", "on", "off", "off", "follow"]);

    const read = readSettingsFile(fileWith({ appearance: { pdf: { darkMode: "night" } } }), snapshot());
    if (read.ok || read.reason !== "invalid") throw new Error("expected problems");
    expect(read.problems).toEqual([
      { path: "appearance.pdf.darkMode", issue: { kind: "oneOf", values: ["off", "on", "follow"] } },
    ]);
  });

  it("still reports keys it doesn't know", () => {
    const read = readSettingsFile(fileWith({ appearance: { pdf: { darkMode: true }, whatever: 1 } }), snapshot());
    expect(read.ok && read.ignored).toEqual(["appearance.whatever"]);
  });

  it("writes no browser settings", () => {
    const document = buildSettingsDocument(snapshot());
    expect(JSON.stringify(document)).not.toMatch(/webBrowser|browser\.homePage|searchEngine|toggleBrowser/);
  });

  it("skips entries it doesn't know and reports them", () => {
    const read = readSettingsFile(
      fileWith({
        appearance: { editor: { fontSize: 18, fontSzie: 20 }, sidebar: {} },
        integrations: { github: { token: "x" } },
      }),
      snapshot(),
    );
    expect(read).toMatchObject({
      ok: true,
      changed: ["appearance.editor.fontSize"],
      ignored: ["appearance.editor.fontSzie", "appearance.sidebar", "integrations"],
    });
  });

  it("checks persona fields one by one", () => {
    const personas = (value: unknown) =>
      readSettingsFile(fileWith({ ai: { personas: value } }), snapshot());
    expect(personas([{ id: "a", name: " ", color: "ocean", prompt: "x" }])).toMatchObject({
      problems: [{ path: "ai.personas[0].name" }],
    });
    expect(personas([{ id: "a", name: "A", color: "ocean", prompt: "x", extra: 1 }])).toMatchObject({
      problems: [{ path: "ai.personas[0].extra", issue: { kind: "unknownKey" } }],
    });
    expect(
      personas([
        { id: "a", name: "A", color: "ocean", prompt: "x" },
        { id: "a", name: "B", color: "grape", prompt: "y" },
      ]),
    ).toMatchObject({ problems: [{ path: "ai.personas[1].id", issue: { kind: "duplicate" } }] });
    expect(personas([{ id: "p", name: "Pasted", color: "slate", prompt: "From Word\vwith a vertical tab" }])).toMatchObject({
      ok: true,
    });
    expect(personas([{ id: "p", name: "Nul", color: "slate", prompt: "a\u0000b" }])).toMatchObject({
      problems: [{ path: "ai.personas[0].prompt", issue: { kind: "text" } }],
    });
    const read = personas([{ name: "Tutor", color: "forest", prompt: "Line one\nLine two" }]);
    if (!read.ok) throw new Error("expected a valid persona");
    expect(read.plan.config.ai_personas?.[0]).toMatchObject({ name: "Tutor", prompt: "Line one\nLine two" });
  });

  it("checks saved instructions one by one and keeps their use counts off the file", () => {
    const saved = (value: unknown) =>
      readSettingsFile(fileWith({ ai: { savedInstructions: value } }), snapshot());
    expect(saved([{ id: "a", name: "Keep", text: " " }])).toMatchObject({
      problems: [{ path: "ai.savedInstructions[0].text" }],
    });
    expect(saved([{ id: "a", name: "Keep", text: "Keep it", uses: 4 }])).toMatchObject({
      problems: [{ path: "ai.savedInstructions[0].uses", issue: { kind: "unknownKey" } }],
    });
    expect(
      saved([
        { id: "a", name: "A", text: "x" },
        { id: "a", name: "B", text: "y" },
      ]),
    ).toMatchObject({ problems: [{ path: "ai.savedInstructions[1].id", issue: { kind: "duplicate" } }] });
    expect(saved([{ id: "a", name: "x".repeat(61), text: "y" }])).toMatchObject({
      problems: [{ path: "ai.savedInstructions[0].name", issue: { kind: "text" } }],
    });
    expect(saved(Array.from({ length: 51 }, (_, index) => ({ name: `n${index}`, text: "t" })))).toMatchObject({
      problems: [{ path: "ai.savedInstructions", issue: { kind: "list", max: 50 } }],
    });
    const read = saved([{ name: " Quotes ", text: "Don't change quoted text.\nKeep the format.\n" }]);
    if (!read.ok) throw new Error("expected a valid saved instruction");
    expect(read.plan.config.ai_saved_instructions).toEqual([
      { id: expect.stringMatching(/^instruction-/), name: "Quotes", text: "Don't change quoted text.\nKeep the format." },
    ]);
  });

  it("refuses shortcuts the operating system keeps for itself", () => {
    const read = readSettingsFile(
      fileWith({ shortcuts: { app: { recompile: "Ctrl-v" }, editor: { uppercase: "Mod-a" } } }),
      snapshot(),
    );
    expect(read).toMatchObject({
      ok: false,
      problems: [
        { path: "shortcuts.app.recompile", issue: { kind: "reservedShortcut", action: "paste" } },
        { path: "shortcuts.editor.uppercase", issue: { kind: "reservedShortcut", action: "selectAll" } },
      ],
    });
  });

  it("counts grammar rules listed in another order as unchanged", () => {
    useSettingsStore.getState().setHarperEnabledRules(["LongSentences", "SpellCheck"]);
    const read = readSettingsFile(
      fileWith({ dictionary: { enabledGrammarRules: ["SpellCheck", "LongSentences"] } }),
      snapshot(),
    );
    expect(read).toMatchObject({ ok: true, changed: [] });
  });

  it("treats words that differ only in case as duplicates", () => {
    expect(readSettingsFile(fileWith({ dictionary: { words: ["Oleafly", "oleafly"] } }), snapshot())).toMatchObject({
      problems: [{ path: "dictionary.words[1]", issue: { kind: "duplicate" } }],
    });
  });

  it("refuses a custom theme with unsafe CSS", () => {
    const read = readSettingsFile(
      fileWith({ appearance: { app: { customTheme: { light: {}, dark: {}, customCss: "background: url(x)" } } } }),
      snapshot(),
    );
    expect(read).toMatchObject({ ok: false, problems: [{ path: "appearance.app.customTheme", issue: { kind: "detail" } }] });
  });
});

describe("shortcut text", () => {
  it.each([
    [{ key: "Enter", mod: true }, "Mod-Enter"],
    [{ key: "f", mod: true, shift: true }, "Mod-Shift-f"],
    [{ key: "-", mod: true }, "Mod--"],
    [{ key: "`", ctrl: true }, "Ctrl-`"],
    [{ key: "F11", shift: true }, "Shift-F11"],
    [{ key: "b", ctrl: true, alt: true }, "Ctrl-Alt-b"],
    [{ key: " ", mod: true, shift: true }, "Mod-Shift-Space"],
  ])("writes %j as %s and reads it back", (binding, text) => {
    expect(formatShortcut(binding)).toBe(text);
    expect(parseShortcut(text)).toEqual(binding);
  });

  it.each(["Shift-a", "a", "Hyper-k", "Mod-Mod-k", "Ctrl-", "", "Mod-constructor-k", "__proto__-Mod-k"])("refuses %j", (text) => {
    expect(parseShortcut(text)).toBeNull();
  });
});

describe("applying a settings file", () => {
  it("updates the settings store once and persists each value", async () => {
    const changes = vi.fn();
    const stop = useSettingsStore.subscribe(changes);
    const read = readSettingsFile(
      fileWith({
        general: { spellcheck: "off", grammar: 0, grammarDialect: "british" },
        appearance: {
          app: { fontSize: 18, zoom: 125, accentColor: "#0B8842" },
          editor: { fontSize: 16, keymap: "vim", lineHeight: "custom", customLineHeight: 1.8 },
          files: { hiddenFiles: [".DS_Store", "*.aux"] },
        },
        experimentation: { latexTools: true },
      }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    const proofreading = vi.fn();
    window.addEventListener("oleafly:proofreading-settings-changed", proofreading);
    await applySettingsPlan(read.plan, THEME);
    window.removeEventListener("oleafly:proofreading-settings-changed", proofreading);
    stop();

    expect(changes).toHaveBeenCalledTimes(1);
    expect(proofreading).toHaveBeenCalledTimes(1);
    const state = useSettingsStore.getState();
    expect(state).toMatchObject({
      spellcheck: false,
      harper: false,
      grammarDialect: "british",
      appFontSize: 18,
      appZoom: 125,
      accentColor: "#0b8842",
      editorFontSize: 16,
      editorKeymap: "vim",
      vim: true,
      editorLineHeight: "custom",
      editorCustomLineHeight: 1.8,
      hiddenFilePatterns: [".DS_Store", "*.aux"],
    });
    expect(localStorage.getItem("oleafly.appFontSize")).toBe("18");
    expect(localStorage.getItem("oleafly.fontSize")).toBe("16");
    expect(localStorage.getItem("oleafly.vim")).toBe("1");
    expect(localStorage.getItem("oleafly.spellcheck")).toBe("0");
    expect(localStorage.getItem("oleafly.fileTree.hiddenPatterns")).toBe('[".DS_Store","*.aux"]');
    expect(mocks.setConfig).not.toHaveBeenCalled();
  });

  it("does nothing to a store whose values already match", async () => {
    const changes = vi.fn();
    const stop = useSettingsStore.subscribe(changes);
    const read = readSettingsFile(fileWith({ appearance: { editor: { fontSize: 13 } } }), snapshot());
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual([]);
    await applySettingsPlan(read.plan, THEME);
    stop();
    expect(changes).not.toHaveBeenCalled();
  });

  it("takes terminal colors from the theme unless the file sets them", async () => {
    const themed = readSettingsFile(fileWith({ appearance: { terminal: { colorTheme: "nord" } } }), snapshot());
    if (!themed.ok) throw new Error("expected a valid file");
    await applySettingsPlan(themed.plan, THEME);
    expect(useSettingsStore.getState().terminalBackground).toBe(TERMINAL_COLOR_THEMES.nord.colors.background);

    const custom = readSettingsFile(
      fileWith({ appearance: { terminal: { colorTheme: "dracula", background: "#101010" } } }),
      snapshot(),
    );
    if (!custom.ok) throw new Error("expected a valid file");
    await applySettingsPlan(custom.plan, THEME);
    expect(useSettingsStore.getState()).toMatchObject({
      terminalColorTheme: "dracula",
      terminalBackground: "#101010",
      terminalForeground: TERMINAL_COLOR_THEMES.dracula.colors.foreground,
    });
  });

  it("keeps custom terminal colors when the file names the color theme already in use", async () => {
    useSettingsStore.getState().setTerminalColorTheme("dracula");
    useSettingsStore.getState().setTerminalBackground("#101010");
    const read = readSettingsFile(
      fileWith({ appearance: { terminal: { colorTheme: "dracula", fontSize: 16 } } }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual(["appearance.terminal.fontSize"]);
    await applySettingsPlan(read.plan, THEME);
    expect(useSettingsStore.getState()).toMatchObject({ terminalFontSize: 16, terminalBackground: "#101010" });
  });

  it("announces one proofreading change when grammar rules change with other proofreading settings", async () => {
    const read = readSettingsFile(
      fileWith({ general: { spellcheck: false }, dictionary: { disabledGrammarRules: ["LongSentences"] } }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    const proofreading = vi.fn();
    window.addEventListener("oleafly:proofreading-settings-changed", proofreading);
    await applySettingsPlan(read.plan, THEME);
    window.removeEventListener("oleafly:proofreading-settings-changed", proofreading);
    expect(proofreading).toHaveBeenCalledTimes(1);
    expect(useSettingsStore.getState()).toMatchObject({ spellcheck: false, harperDisabledRules: ["LongSentences"] });
  });

  it("switches the language once", async () => {
    const read = readSettingsFile(fileWith({ general: { language: "fr" } }), snapshot());
    if (!read.ok) throw new Error("expected a valid file");
    await applySettingsPlan(read.plan, THEME);
    expect(mocks.changeLocalePreference).toHaveBeenCalledTimes(1);
    expect(mocks.changeLocalePreference).toHaveBeenCalledWith("fr");
  });

  it("applies shortcuts, editor keys, words, compile options and the theme", async () => {
    useShortcutStore.getState().setBinding("recompile", { key: "r", mod: true });
    const setPreference = vi.fn();
    const read = readSettingsFile(
      fileWith({
        appearance: { app: { theme: "dark", customTheme: { light: { primary: "#112233" }, dark: {}, radius: "4px" } } },
        dictionary: { words: ["Oleafly", "Tectonic"] },
        engine: { compile: { autoCompile: true, mode: "fast" } },
        shortcuts: {
          app: { recompile: "default", commandPalette: "Mod-Shift-p" },
          editor: { uppercase: "", deleteLine: "Mod-Shift-k" },
        },
      }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    await applySettingsPlan(read.plan, { preference: "system", setPreference });

    const bindings = useShortcutStore.getState().bindings;
    expect(bindings.recompile).toEqual(originalBindings().recompile);
    expect(bindings.commandPalette).toEqual({ key: "p", mod: true, shift: true });
    expect(useEditorKeymapStore.getState().keys).toMatchObject({ uppercase: "", deleteLine: "Mod-Shift-k" });
    expect(useDictionary.getState().global).toEqual(["Oleafly", "Tectonic"]);
    expect(useCompileStore.getState()).toMatchObject({ autoCompile: true, compileMode: "fast" });
    expect(setPreference).toHaveBeenCalledExactlyOnceWith("dark");
    expect(readThemeCustomization()).toMatchObject({ light: { primary: "#112233" }, radius: "4px" });
  });

  it("applies Live, and goes back to how the file says it compiles without it", async () => {
    const apply = async (compile: object) => {
      const read = readSettingsFile(fileWith({ engine: { compile } }), snapshot());
      if (!read.ok) throw new Error("expected a valid file");
      await applySettingsPlan(read.plan, THEME);
      const { live, autoCompile } = useCompileStore.getState();
      return { live, autoCompile };
    };
    expect(await apply({ live: true })).toMatchObject({ live: true });
    expect(await apply({ autoCompile: true, live: false })).toEqual({ live: false, autoCompile: true });
    expect(await apply({ autoCompile: false })).toEqual({ live: false, autoCompile: false });
  });

  it("merges AI and checkpoint settings into the latest config", async () => {
    mocks.getConfig.mockResolvedValue(baseConfig({ ai_starter_personas_seeded: false }));
    const read = readSettingsFile(
      fileWith({
        data: { checkpoints: { afterCompile: false } },
        ai: {
          customInstructions: "Cite sources.",
          includePdfPreview: "off",
          personas: [{ id: "tutor", name: "Tutor", color: "grape", prompt: "Explain." }],
        },
      }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    const aiConfigChanged = vi.fn();
    window.addEventListener("oleafly:ai-config-changed", aiConfigChanged);
    await applySettingsPlan(read.plan, THEME);
    window.removeEventListener("oleafly:ai-config-changed", aiConfigChanged);
    expect(aiConfigChanged).toHaveBeenCalledTimes(1);
    expect((aiConfigChanged.mock.calls[0][0] as CustomEvent<AppConfig>).detail).toMatchObject({
      ai_system_prompt: "Cite sources.",
      ai_personas: [{ id: "tutor" }],
    });
    expect(mocks.setConfig).toHaveBeenCalledTimes(1);
    expect(mocks.setConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        ai_api_key: "secret-should-never-leave",
        ai_system_prompt: "Cite sources.",
        ai_pdf_capture: false,
        checkpoints_enabled: false,
        ai_personas: [{ id: "tutor", name: "Tutor", color: "grape", prompt: "Explain." }],
        ai_starter_personas_seeded: true,
      }),
    );
    expect(localStorage.getItem("oleafly:ai_pdf_capture")).toBe("0");
  });
});

describe("favorite models in a settings file", () => {
  const luna = { provider: "openai", model: "gpt-6-luna" };
  const opus = { provider: "anthropic", model: "claude-opus-5-5" };
  const sol = { provider: "acp:codex", model: "gpt-6.1-sol" };

  function heardConfigs(): { configs: AppConfig[]; stop: () => void } {
    const configs: AppConfig[] = [];
    const listener = (event: Event) => configs.push((event as CustomEvent<AppConfig>).detail);
    window.addEventListener("oleafly:ai-config-changed", listener);
    return { configs, stop: () => window.removeEventListener("oleafly:ai-config-changed", listener) };
  }

  it("writes the favorites under AI and reads them back unchanged", async () => {
    mocks.getConfig.mockResolvedValue(baseConfig({ ai_model_favorites: [luna, sol] }));
    const captured = await captureSettingsSnapshot("system");
    const text = serializeSettingsDocument(buildSettingsDocument(captured));
    expect(JSON.parse(text).ai.modelFavorites).toEqual([luna, sol]);
    expect(readSettingsFile(text, captured)).toMatchObject({ ok: true, changed: [], ignored: [] });
    expect(buildSettingsDocument(snapshot())).toMatchObject({ ai: { modelFavorites: [] } });
  });

  it("imports favorites in one call that drops the missing ones and adds the rest", async () => {
    mocks.getConfig.mockResolvedValue(baseConfig({ ai_model_favorites: [luna, opus] }));
    const captured = await captureSettingsSnapshot("system");
    const read = readSettingsFile(
      fileWith({ ai: { modelFavorites: [sol, { provider: " openai ", model: "gpt-6-luna " }] } }),
      captured,
    );
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual(["ai.modelFavorites"]);
    expect(read.plan.config.ai_model_favorites).toEqual([sol, luna]);
    const heard = heardConfigs();
    try {
      await applySettingsPlan(read.plan, THEME);
    } finally {
      heard.stop();
    }
    expect(mocks.setAiModelFavorites).toHaveBeenCalledExactlyOnceWith([
      { ...opus, favorite: false },
      { ...sol, favorite: true },
      { ...luna, favorite: true },
    ]);
    expect(mocks.setConfig).not.toHaveBeenCalled();
    expect(heard.configs).toHaveLength(1);
    expect(heard.configs[0].ai_model_favorites).toEqual([sol, luna]);
  });

  it("leaves the favorites alone when the file lists the same ones in another order", async () => {
    mocks.getConfig.mockResolvedValue(baseConfig({ ai_model_favorites: [luna, opus] }));
    const captured = await captureSettingsSnapshot("system");
    const read = readSettingsFile(fileWith({ ai: { modelFavorites: [opus, luna] } }), captured);
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual([]);
    const fewer = readSettingsFile(fileWith({ ai: { modelFavorites: [opus] } }), captured);
    expect(fewer).toMatchObject({ ok: true, changed: ["ai.modelFavorites"] });
    const heard = heardConfigs();
    try {
      await applySettingsPlan(read.plan, THEME);
    } finally {
      heard.stop();
    }
    expect(mocks.setAiModelFavorites).not.toHaveBeenCalled();
    expect(heard.configs).toEqual([]);
  });

  it("swaps a full list of favorites for another full list in one call", async () => {
    const full = (provider: string) => Array.from({ length: 256 }, (_, index) => ({ provider, model: `model-${index}` }));
    mocks.getConfig.mockResolvedValue(baseConfig({ ai_model_favorites: full("openrouter") }));
    const read = readSettingsFile(fileWith({ ai: { modelFavorites: full("lab") } }), snapshot());
    if (!read.ok) throw new Error("expected a valid file");
    await applySettingsPlan(read.plan, THEME);
    expect(mocks.setAiModelFavorites).toHaveBeenCalledOnce();
    const changes = mocks.setAiModelFavorites.mock.calls[0][0] as { provider: string; favorite: boolean }[];
    expect(changes).toHaveLength(512);
    expect(changes.slice(0, 256).every((change) => change.provider === "openrouter" && !change.favorite)).toBe(true);
    expect(changes.slice(256).every((change) => change.provider === "lab" && change.favorite)).toBe(true);
  });

  it("refuses a favorites list it can't store and says where", () => {
    const problems = (modelFavorites: unknown) => {
      const read = readSettingsFile(fileWith({ ai: { modelFavorites } }), snapshot());
      return read.ok || read.reason !== "invalid" ? null : read.problems;
    };
    const tooMany = Array.from({ length: 257 }, (_, index) => ({ provider: "lab", model: `model-${index}` }));
    expect(problems(tooMany)).toEqual([{ path: "ai.modelFavorites", issue: { kind: "list", max: 256 } }]);
    expect(problems([{ ...luna, note: "fast" }])).toEqual([
      { path: "ai.modelFavorites[0].note", issue: { kind: "unknownKey" } },
    ]);
    expect(problems([{ provider: "openai", model: " " }])).toEqual([
      { path: "ai.modelFavorites[0].model", issue: { kind: "text", max: 512 } },
    ]);
    expect(problems([{ provider: "x".repeat(129), model: "m" }])).toEqual([
      { path: "ai.modelFavorites[0].provider", issue: { kind: "text", max: 128 } },
    ]);
    expect(problems([luna, { provider: "openai ", model: " gpt-6-luna" }])).toEqual([
      { path: "ai.modelFavorites[1]", issue: { kind: "duplicate" } },
    ]);
    expect(problems(["openai/gpt-6-luna"])).toEqual([{ path: "ai.modelFavorites[0]", issue: { kind: "object" } }]);
  });

  it("reports a refused favorites save after keeping the other AI settings it saved", async () => {
    mocks.setAiModelFavorites.mockRejectedValueOnce(
      new Error("You can have up to 256 favorite models. Remove one to add another."),
    );
    const read = readSettingsFile(
      fileWith({ ai: { customInstructions: "Cite sources.", modelFavorites: [sol] } }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    const heard = heardConfigs();
    try {
      await expect(applySettingsPlan(read.plan, THEME)).rejects.toThrow("up to 256 favorite models");
    } finally {
      heard.stop();
    }
    expect(mocks.setConfig).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ ai_system_prompt: "Cite sources." }),
    );
    expect(heard.configs).toHaveLength(1);
    expect(heard.configs[0].ai_system_prompt).toBe("Cite sources.");
  });
});

describe("Notes switch in a settings file", () => {
  it("writes the Notes switch under Experimentation", () => {
    useSettingsStore.getState().setNotes(true);
    const document = buildSettingsDocument(snapshot());
    expect(document.experimentation).toMatchObject({ notes: true });
  });

  it("reads the Notes switch and turns Notes on", async () => {
    const read = readSettingsFile(fileWith({ experimentation: { notes: true } }), snapshot());
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual(["experimentation.notes"]);
    await applySettingsPlan(read.plan, THEME);
    expect(useSettingsStore.getState().notes).toBe(true);
  });

  it("refuses a Notes switch that is not on or off", () => {
    const read = readSettingsFile(fileWith({ experimentation: { notes: "maybe" } }), snapshot());
    expect(read.ok).toBe(false);
  });
});

describe("Notes appearance in a settings file", () => {
  it("writes the Notes look under Appearance and reads it back unchanged", () => {
    const store = useSettingsStore.getState();
    store.setNotesAppearance("notesTypeface", "serif");
    store.setNotesAppearance("notesFontSize", 17.5);
    store.setNotesAppearance("notesWidth", "wide");
    store.setNotesAppearance("notesAccentColor", "#0d9488");
    store.setNotesAppearance("notesSpellcheck", false);
    const document = buildSettingsDocument(snapshot());
    expect((document.appearance as Record<string, unknown>).notes).toMatchObject({
      typeface: "serif",
      fontSize: 17.5,
      width: "wide",
      accentColor: "#0d9488",
      spellcheck: false,
      codeTheme: "system",
      calloutStyle: "tinted",
      taskBox: "round",
      fieldStyle: "tint",
    });
    const text = serializeSettingsDocument(document);
    expect(readSettingsFile(text, snapshot())).toMatchObject({ ok: true, changed: [], ignored: [] });
  });

  it("applies a Notes look from a file, width included", async () => {
    const read = readSettingsFile(
      fileWith({
        appearance: {
          notes: {
            headingTypeface: "mono",
            lineHeight: "custom",
            customLineHeight: 2.2,
            width: "full",
            wordCount: "off",
            codeTheme: "editor",
          },
        },
      }),
      snapshot(),
    );
    if (!read.ok) throw new Error(read.reason);
    expect([...read.changed].sort()).toEqual([
      "appearance.notes.codeTheme",
      "appearance.notes.customLineHeight",
      "appearance.notes.headingTypeface",
      "appearance.notes.lineHeight",
      "appearance.notes.width",
      "appearance.notes.wordCount",
    ]);
    await applySettingsPlan(read.plan, THEME);
    expect(useSettingsStore.getState()).toMatchObject({
      notesHeadingTypeface: "mono",
      notesLineHeight: "custom",
      notesCustomLineHeight: 2.2,
      notesWidth: "full",
      notesShowWordCount: false,
      notesCodeTheme: "editor",
    });
    expect(localStorage.getItem("oleafly.notes.width")).toBe("full");
    expect(localStorage.getItem("oleafly.notes.wordCount")).toBe("0");
  });

  it.each([
    ["typeface", "comic"],
    ["fontSize", 200],
    ["titleSize", 25],
    ["accentColor", "teal"],
    ["calloutStyle", "neon"],
    ["taskBox", "oval"],
    ["fieldStyle", "ghost"],
    ["width", "narrow"],
  ])("refuses a %s of %j", (key, value) => {
    const read = readSettingsFile(fileWith({ appearance: { notes: { [key]: value } } }), snapshot());
    expect(read.ok).toBe(false);
  });
});

describe("keyboard profiles in the settings file", () => {
  const profile = { id: "keys-1", name: "Thesis", base: "texmaker", app: { recompile: "F9" }, editor: { fraction: "Mod-Alt-f" } };

  afterEach(() => {
    useKeymapProfileStore.getState().adopt([], "oleafly");
    useKeymapProfileStore.setState({ edits: {} });
    useKeymapProfileStore.getState().reset();
  });

  it("carries the profile in use, the saved ones and only the keys that differ", () => {
    useKeymapProfileStore.getState().select("texstudio");
    useShortcutStore.getState().setBinding("recompile", { key: "F9" });
    const document = buildSettingsDocument(snapshot()) as {
      shortcuts: { profile: string; profiles: unknown[]; app: Record<string, string>; editor: Record<string, string> };
    };
    expect(document.shortcuts).toMatchObject({ profile: "texstudio", profiles: [] });
    expect(document.shortcuts.app).toMatchObject({ recompile: "F9", forwardSync: "default" });
    expect(document.shortcuts.editor.inlineMath).toBe("default");
  });

  it("switches to the profile in the file and puts its changes on top", async () => {
    const read = readSettingsFile(
      fileWith({ shortcuts: { profile: "keys-1", profiles: [profile], app: { forwardSync: "F8", compileOnly: "default" }, editor: { smallCaps: "" } } }),
      snapshot(),
    );
    if (!read.ok) throw new Error("expected a valid file");
    expect(read.changed).toEqual(expect.arrayContaining(["shortcuts.profile", "shortcuts.profiles", "shortcuts.app.forwardSync"]));
    await applySettingsPlan(read.plan, THEME);

    expect(useKeymapProfileStore.getState()).toMatchObject({ active: "keys-1", base: "texmaker" });
    const { bindings } = useShortcutStore.getState();
    expect([bindings.recompile.key, bindings.forwardSync.key, bindings.compileOnly.key]).toEqual(["F9", "F8", "F6"]);
    expect(useEditorKeymapStore.getState().keys).toMatchObject({ fraction: "Mod-Alt-f", smallCaps: "", commentLine: "Mod-t" });
    const again = readSettingsFile(JSON.stringify(buildSettingsDocument(snapshot())), snapshot());
    expect(again.ok && again.changed).toEqual([]);
  });

  it("leaves the profile alone for a file from before there were any", async () => {
    useKeymapProfileStore.getState().select("texstudio");
    const read = readSettingsFile(fileWith({ shortcuts: { app: { zoomIn: "Mod-Alt-=" } } }), snapshot());
    if (!read.ok) throw new Error("expected a valid file");
    await applySettingsPlan(read.plan, THEME);
    expect(useKeymapProfileStore.getState().active).toBe("texstudio");
    expect(useShortcutStore.getState().bindings.recompile.key).toBe("F5");
  });

  it("names a list it can't use, and falls back when the profile in use is missing", async () => {
    const bad = readSettingsFile(fileWith({ shortcuts: { profiles: [{ id: "x" }] } }), snapshot());
    expect(bad).toMatchObject({ ok: false, reason: "invalid", problems: [{ path: "shortcuts.profiles" }] });
    const read = readSettingsFile(fileWith({ shortcuts: { profile: "gone" } }), snapshot());
    if (!read.ok) throw new Error("expected a valid file");
    await applySettingsPlan(read.plan, THEME);
    expect(useKeymapProfileStore.getState().active).toBe("oleafly");
  });
});
