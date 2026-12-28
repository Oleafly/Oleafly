// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TOUR_STORAGE_KEY, useTourStore } from "@/store/tours";
import { useSettingsStore } from "@/store/settings";
import { getKindModes } from "@/lib/wysiwyg-mode";
import { fileMode, useVisualModeStore } from "@/store/visual-mode";

const mocks = vi.hoisted(() => ({
  libraryRoot: vi.fn(),
  setPreference: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  appVersion: () => Promise.resolve("0.4.3"),
  libraryRoot: mocks.libraryRoot,
}));
vi.mock("@/components/layout/UpdateChecker", () => ({
  UpdateChecker: () => null,
}));
vi.mock("@/lib/theme", () => ({
  useTheme: () => ({
    preference: "dark",
    theme: "dark",
    setPreference: mocks.setPreference,
    toggleTheme: vi.fn(),
  }),
}));

import { SettingsModal } from "./SettingsModal";

function setSpellcheck(value: boolean) {
  if (useSettingsStore.getState().spellcheck !== value) {
    useSettingsStore.getState().toggleSpellcheck();
  }
}

function restoreTestDefaults() {
  const settings = useSettingsStore.getState();
  setSpellcheck(true);
  settings.setHarper(true);
  settings.setGrammarDialect("american");
  settings.setDictionaryLocale("en_US");
  settings.setShowRegionalism(true);
  settings.setShowWordChoice(true);
  settings.setOffline(false);
  settings.setAccentColor("#2563eb");
  settings.setEditorTheme("light", "system");
  settings.setEditorTheme("dark", "system");
  settings.setLatexTools(false);
  settings.setDefaultLatexEngine("tectonic");
  settings.setSettingsOpen(true);
  settings.setSettingsInitialSection("general");
  useTourStore.getState().resetAll();
}

describe("Settings section resets", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useVisualModeStore.getState().loadProject(null);
    mocks.libraryRoot.mockResolvedValue("");
    restoreTestDefaults();
  });

  it("resets only General preferences after confirmation and preserves tour progress", async () => {
    const settings = useSettingsStore.getState();
    settings.toggleSpellcheck();
    settings.setHarper(false);
    settings.setGrammarDialect("british");
    settings.setDictionaryLocale("en_GB");
    settings.setShowRegionalism(false);
    settings.setShowWordChoice(false);
    settings.setShowPreflightHints(false);
    settings.setOffline(true);

    settings.setAccentColor("#db2777");
    settings.setEditorTheme("dark", "dracula");
    settings.setLatexTools(true);
    settings.setDefaultLatexEngine("latexmk");

    useTourStore.getState().complete("home");
    useTourStore.getState().dismiss("workspace");
    const tourEnabled = useTourStore.getState().enabled;
    const tourProgress = structuredClone(useTourStore.getState().tours);
    const persistedTourProgress = localStorage.getItem(TOUR_STORAGE_KEY);

    render(<SettingsModal />);

    const reset = screen.getByRole("button", { name: "Reset to defaults" });
    expect(reset).toHaveAccessibleDescription(
      "Some settings here differ from their defaults.",
    );
    fireEvent.click(reset);

    const confirmation = screen.getByRole("alertdialog", {
      name: /Reset General settings/u,
    });
    expect(confirmation).toHaveTextContent(
      "Restore General preferences to their defaults.",
    );
    expect(useSettingsStore.getState()).toMatchObject({
      spellcheck: false,
      harper: false,
      grammarDialect: "british",
      dictionaryLocale: "en_GB",
      showRegionalism: false,
      showWordChoice: false,
      showPreflightHints: false,
      offline: true,
    });

    fireEvent.click(
      within(confirmation).getByRole("button", { name: "Reset to defaults" }),
    );

    expect(reset).not.toHaveAccessibleDescription();
    expect(useSettingsStore.getState()).toMatchObject({
      spellcheck: true,
      harper: true,
      grammarDialect: "american",
      dictionaryLocale: "en_US",
      showRegionalism: true,
      showWordChoice: true,
      showPreflightHints: true,
      offline: false,
      accentColor: "#db2777",
      editorThemeDark: "dracula",
      latexTools: true,
      defaultLatexEngine: "latexmk",
    });
    expect(localStorage.getItem("oleafly.spellcheck")).toBe("1");
    expect(localStorage.getItem("oleafly.harper")).toBe("1");
    expect(localStorage.getItem("oleafly.harper.dialect")).toBe("american");
    expect(localStorage.getItem("oleafly.dictionary.locale")).toBe("en_US");
    expect(localStorage.getItem("oleafly.harper.regionalism")).toBe("1");
    expect(localStorage.getItem("oleafly.harper.wordchoice")).toBe("1");
    expect(localStorage.getItem("oleafly.preflight.editorHints")).toBe("1");
    expect(localStorage.getItem("oleafly.accent")).toBe("#db2777");
    expect(localStorage.getItem("oleafly.editorTheme.dark")).toBe("dracula");
    expect(localStorage.getItem("oleafly.latexTools")).toBe("1");
    expect(localStorage.getItem("oleafly.defaultLatexEngine")).toBe("latexmk");
    expect(useTourStore.getState().enabled).toBe(tourEnabled);
    expect(useTourStore.getState().tours).toEqual(tourProgress);
    expect(localStorage.getItem(TOUR_STORAGE_KEY)).toBe(persistedTourProgress);
    expect(mocks.setPreference).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", { name: /Reset General settings/u }),
      ).not.toBeInTheDocument(),
    );
  });

  it("resets only Experimentation preferences after confirmation", async () => {
    const settings = useSettingsStore.getState();
    settings.setLatexTools(true);
    settings.setLivePages(true);
    settings.setAiCompletion(true);
    settings.setAiCompletionModel("openai", "gpt-fast");
    useVisualModeStore.getState().loadProject("visual-project");
    useVisualModeStore.getState().setMode("main.tex", "visual");

    settings.setGrammarDialect("british");
    settings.setAccentColor("#db2777");
    settings.setEditorTheme("dark", "dracula");
    settings.setDefaultLatexEngine("latexmk");
    settings.setSettingsInitialSection("experimentation");

    render(<SettingsModal />);
    await screen.findByRole("heading", { name: "Experimentation" });
    expect(screen.queryByRole("switch", { name: "Visual editor" })).not.toBeInTheDocument();

    const reset = screen.getByRole("button", { name: "Reset to defaults" });
    expect(reset).toHaveAccessibleDescription(
      "Some settings here differ from their defaults.",
    );
    fireEvent.click(reset);

    const confirmation = screen.getByRole("alertdialog", {
      name: /Reset Experimentation settings/u,
    });
    expect(confirmation).toHaveTextContent(
      "Restore Experimentation preferences to their defaults.",
    );
    expect(useSettingsStore.getState()).toMatchObject({
      latexTools: true,
    });

    fireEvent.click(
      within(confirmation).getByRole("button", { name: "Reset to defaults" }),
    );

    expect(reset).not.toHaveAccessibleDescription();
    expect(useSettingsStore.getState()).toMatchObject({
      latexTools: false,
      livePages: false,
      aiCompletion: false,
      aiCompletionProvider: "",
      aiCompletionModel: "",
      grammarDialect: "british",
      accentColor: "#db2777",
      editorThemeDark: "dracula",
      defaultLatexEngine: "latexmk",
    });
    expect(localStorage.getItem("oleafly.latexTools")).toBe("0");
    expect(localStorage.getItem("oleafly.aiCompletion")).toBe("0");
    expect(localStorage.getItem("oleafly.aiCompletion.model")).toBe("");
    expect(fileMode(useVisualModeStore.getState(), "main.tex")).toBe("visual");
    expect(getKindModes("visual-project")).toEqual({ source: "visual" });
    expect(localStorage.getItem("oleafly.harper.dialect")).toBe("british");
    expect(localStorage.getItem("oleafly.accent")).toBe("#db2777");
    expect(localStorage.getItem("oleafly.editorTheme.dark")).toBe("dracula");
    expect(localStorage.getItem("oleafly.defaultLatexEngine")).toBe("latexmk");
    expect(mocks.setPreference).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", {
          name: /Reset Experimentation settings/u,
        }),
      ).not.toBeInTheDocument(),
    );
  });
});
