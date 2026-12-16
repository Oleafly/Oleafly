// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLocale } from "@/i18n";
import { loadLocaleResources } from "@/i18n/resources";
import { useSettingsStore } from "@/store/settings";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import zhHansSettings from "@/i18n/locales/zh-Hans/settings.json" with { type: "json" };

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  libraryRoot: vi.fn(async () => "/tmp/library"),
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@/i18n/desktop", () => ({ changeLocalePreference: vi.fn(async () => {}) }));
vi.mock("@/components/layout/UpdateChecker", () => ({ UpdateChecker: () => null }));
vi.mock("@/lib/theme", () => ({
  useTheme: () => ({ preference: "dark", theme: "dark", setPreference: vi.fn(), toggleTheme: vi.fn() }),
}));

import { SettingsModal } from "./SettingsModal";

beforeAll(() => loadLocaleResources("zh-Hans"), 30_000);

describe("Settings language picker", () => {
  beforeEach(async () => {
    await applyLocale("en");
    const settings = useSettingsStore.getState();
    settings.setUiLocalePreference("system");
    settings.setSettingsOpen(true);
    settings.setSettingsInitialSection("general");
  });

  it("renders the language row in the General section, with its note behind an info icon", () => {
    render(<SettingsModal />);
    expect(screen.getByTestId("settings-language")).toBeInTheDocument();
    expect(screen.getByText(enSettings.language.label)).toBeInTheDocument();
    expect(screen.queryByText(enSettings.language.note)).toBeNull();
    expect(screen.getByRole("button", { name: `About ${enSettings.language.label}` })).toHaveAttribute("data-testid", "info-hint");
  });

  it("keeps the everyday options on the General tab and the system integration on its own", () => {
    render(<SettingsModal />);
    expect(screen.getByTestId("general-tab-general")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("settings-system-integration")).toBeNull();

    fireEvent.mouseDown(screen.getByTestId("general-tab-system"), { button: 0 });
    expect(screen.getByTestId("settings-system-integration")).toBeInTheDocument();
    expect(screen.queryByTestId("settings-language")).toBeNull();
  });

  it("re-renders in the active language without a reload", async () => {
    render(<SettingsModal />);
    await applyLocale("zh-Hans");
    expect(await screen.findByText(zhHansSettings.language.label)).toBeInTheDocument();
    await applyLocale("en");
    expect(await screen.findByText(enSettings.language.label)).toBeInTheDocument();
  });

  it("says grammar checking is paused for a non-English dictionary", () => {
    useSettingsStore.setState({ harper: true, dictionaryLocale: "cs_CZ" });
    render(<SettingsModal />);
    expect(screen.getByTestId("settings-grammar-english-only")).toHaveTextContent(
      "Grammar checking only works for English. It is paused while the spelling dictionary is Czech (Czechia).",
    );
  });

  it("turns Preflight hints in the editor off and back on", () => {
    useSettingsStore.setState({ showPreflightHints: true });
    render(<SettingsModal />);
    const row = screen.getByRole("switch", { name: "Preflight hints in the editor" });
    expect(row).toHaveAttribute("aria-checked", "true");
    fireEvent.click(row);
    expect(useSettingsStore.getState().showPreflightHints).toBe(false);
    expect(row).toHaveAttribute("aria-checked", "false");
    fireEvent.click(row);
    expect(useSettingsStore.getState().showPreflightHints).toBe(true);
  });

  it("hides the grammar notice for an English dictionary", () => {
    useSettingsStore.setState({ harper: true, dictionaryLocale: "en_GB" });
    render(<SettingsModal />);
    expect(screen.queryByTestId("settings-grammar-english-only")).toBeNull();
  });
});
