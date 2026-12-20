// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AppContext, commandLabel, commandKeys, registry } from "@oleafly/registry";
import { SUPPORTED_LOCALES } from "@oleafly/i18n-contract";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useResearchTasksFlagStore } from "@/store/research-tasks-flag";
import { EDITOR_THEMES, useSettingsStore } from "@/store/settings";
import { currentTheme } from "@/lib/theme";
import { themePresets } from "@/lib/theme-presets";

const mocks = vi.hoisted(() => ({ zoomApp: vi.fn() }));
vi.mock("@/lib/app-zoom", () => ({ zoomApp: mocks.zoomApp }));

import { registerQuickCommands } from "./quick-commands";

const quick = enShell.commands.quick;
const settings = {
  setAppTheme: vi.fn(),
  setEditorTheme: vi.fn(),
  setAccentColor: vi.fn(),
  setUiLocalePreference: vi.fn(),
  setViewMode: vi.fn(),
  setAssistantOpen: vi.fn(),
  setEditorLineWrap: vi.fn(),
  setEditorFontSize: vi.fn(),
  openSettingsAt: vi.fn(),
  setSettingsOpen: vi.fn(),
};
const files = { openProject: vi.fn(async () => {}), closeProject: vi.fn(async () => {}) };

function ctx(projectId: string | null = "p1"): AppContext {
  return {
    projectId,
    projectKind: "latex",
    theme: "light",
    documentEngineId: "latex",
    documentEngineLoaded: true,
    activeDocumentPath: "main.tex",
    latexToolsEnabled: true,
  } as AppContext;
}

function command(id: string) {
  const found = registry.commands.find((entry) => entry.id === id);
  if (!found) throw new Error(`${id} is not registered`);
  return found;
}

const project = (id: string, name: string, updated: number) => ({
  id,
  name,
  kind: "latex",
  main_doc: "main.tex",
  created_at: 1,
  updated_at: updated,
  has_preview: false,
  exports: [],
  forked_from: null,
  recovery_pending: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  registry.commands.length = 0;
  document.documentElement.classList.remove("dark");
  useSettingsStore.setState({
    ...settings,
    appThemeLight: themePresets("light")[0].id,
    appThemeDark: themePresets("dark")[0].id,
    editorThemeLight: "system",
    editorThemeDark: "system",
    accentColor: "",
    uiLocalePreference: "system",
    viewMode: "split",
    assistantOpen: false,
    editorLineWrap: true,
    editorFontSize: 14,
    notes: false,
  } as never);
  useFilesStore.setState({
    ...files,
    projects: [project("p1", "Current", 9), project("p2", "Older", 2), project("p3", "Newer", 7)],
  } as never);
  useResearchTasksFlagStore.setState({ enabled: false });
  registerQuickCommands();
});

afterEach(() => {
  registry.commands.length = 0;
});

describe("quick palette commands", () => {
  it("offers the app themes of the current mode, marks the one in use, and cycles to the next", () => {
    const mode = currentTheme();
    const presets = themePresets(mode);
    const choices = command("palette.app-theme").choices?.(ctx()) ?? [];
    expect(choices.map((choice) => choice.id)).toEqual(presets.map((preset) => preset.id));
    expect(choices.filter((choice) => choice.current).map((choice) => choice.id)).toEqual([presets[0].id]);
    choices[1]?.run();
    expect(settings.setAppTheme).toHaveBeenCalledWith(mode, presets[1]?.id);

    command("palette.app-theme-next").run(ctx());
    expect(settings.setAppTheme).toHaveBeenLastCalledWith(mode, presets[1 % presets.length].id);
  });

  it("offers every editor theme and cycles from the last one back to the first", () => {
    const choices = command("palette.editor-theme").choices?.(ctx()) ?? [];
    expect(choices).toHaveLength(EDITOR_THEMES.length);
    expect(choices.find((choice) => choice.current)?.id).toBe("system");
    const mode = currentTheme();
    useSettingsStore.setState({ editorThemeLight: EDITOR_THEMES.at(-1)?.id, editorThemeDark: EDITOR_THEMES.at(-1)?.id } as never);
    command("palette.editor-theme-next").run(ctx());
    expect(settings.setEditorTheme).toHaveBeenCalledWith(mode, EDITOR_THEMES[0].id);
  });

  it("picks an accent color and a language, with the system language first", () => {
    const accents = command("palette.accent").choices?.(ctx()) ?? [];
    accents[2]?.run();
    expect(settings.setAccentColor).toHaveBeenCalledOnce();

    const languages = command("palette.language").choices?.(ctx()) ?? [];
    expect(languages).toHaveLength(SUPPORTED_LOCALES.length + 1);
    expect(languages[0]).toMatchObject({ id: "system", label: quick.languageSystem, current: true });
    languages.find((choice) => choice.id === "de")?.run();
    expect(settings.setUiLocalePreference).toHaveBeenCalledWith("de");
  });

  it("zooms, changes the font size and switches the layout", () => {
    command("palette.zoom-in").run(ctx());
    command("palette.zoom-out").run(ctx());
    command("palette.zoom-reset").run(ctx());
    expect(mocks.zoomApp.mock.calls).toEqual([[1], [-1], [0]]);
    expect(commandKeys(command("palette.zoom-in"), ctx())).not.toBe("");

    command("palette.font-bigger").run(ctx());
    expect(settings.setEditorFontSize).toHaveBeenLastCalledWith(15);
    command("palette.font-smaller").run(ctx());
    expect(settings.setEditorFontSize).toHaveBeenLastCalledWith(13);

    const layouts = command("palette.layout").choices?.(ctx()) ?? [];
    expect(layouts.map((choice) => [choice.id, choice.current])).toEqual([
      ["editor", false],
      ["split", true],
      ["pdf", false],
    ]);
    layouts[2]?.run();
    expect(settings.setViewMode).toHaveBeenCalledWith("pdf");
  });

  it("names the assistant and line wrap toggles after what they will do", () => {
    expect(commandLabel(command("palette.assistant"), ctx())).toBe(quick.showAssistant);
    command("palette.assistant").run(ctx());
    expect(settings.setAssistantOpen).toHaveBeenCalledWith(true);
    useSettingsStore.setState({ assistantOpen: true } as never);
    expect(commandLabel(command("palette.assistant"), ctx())).toBe(quick.hideAssistant);

    expect(commandLabel(command("palette.line-wrap"), ctx())).toBe(quick.wrapOff);
    command("palette.line-wrap").run(ctx());
    expect(settings.setEditorLineWrap).toHaveBeenCalledWith(false);
  });

  it("opens a settings section, hiding research while it is off", () => {
    const sections = command("palette.settings-section").choices?.(ctx()) ?? [];
    expect(sections.some((choice) => choice.id === "research")).toBe(false);
    sections.find((choice) => choice.id === "shortcuts")?.run();
    expect(settings.openSettingsAt).toHaveBeenCalledWith("shortcuts");

    useResearchTasksFlagStore.setState({ enabled: true });
    const withResearch = command("palette.settings-section").choices?.(ctx()) ?? [];
    expect(withResearch.some((choice) => choice.id === "research")).toBe(true);
  });

  it("lists other projects, newest first, and goes back to the library", () => {
    const recent = command("palette.recent-project").choices?.(ctx()) ?? [];
    expect(recent.map((choice) => choice.label)).toEqual(["Newer", "Older"]);
    recent[0]?.run();
    expect(files.openProject).toHaveBeenCalledWith("p3");

    command("palette.library").run(ctx());
    expect(files.closeProject).toHaveBeenCalledOnce();
  });

  it("hides the project-only commands outside a project and keeps a fallback run for each list", () => {
    const outside = ctx(null);
    for (const id of ["palette.font-bigger", "palette.layout", "palette.assistant", "palette.line-wrap", "palette.library"]) {
      expect(command(id).when?.(outside)).toBe(false);
    }
    command("palette.app-theme").run(outside);
    command("palette.language").run(outside);
    command("palette.settings-section").run(outside);
    expect(settings.openSettingsAt).toHaveBeenCalledWith("appearance");
    expect(settings.openSettingsAt).toHaveBeenCalledWith("general");
    expect(settings.setSettingsOpen).toHaveBeenCalledWith(true);
  });
});
