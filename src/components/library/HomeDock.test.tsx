// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useDiagramComposerStore } from "@/store/diagram-composer";
import { useHomeViewStore } from "@/store/home-view";
import { useNotesViewStore } from "@/store/notes-view";
import { useSettingsStore } from "@/store/settings";
import { useFilesStore } from "@/store/files";
import enLibrary from "@/i18n/locales/en/library.json" with { type: "json" };

const themeMocks = vi.hoisted(() => ({
  preference: "system" as "system" | "light" | "dark",
  setPreference: vi.fn(),
}));

vi.mock("@/lib/theme", () => ({
  useTheme: () => ({
    preference: themeMocks.preference,
    theme: "light",
    setPreference: themeMocks.setPreference,
    toggleTheme: vi.fn(),
  }),
}));

vi.mock("@/lib/use-fullscreen", () => ({
  useFullscreen: vi.fn(() => false),
}));

import { HomeDock } from "./HomeDock";

beforeEach(() => {
  themeMocks.preference = "system";
  themeMocks.setPreference.mockClear();
  useHomeViewStore.setState({ page: "library", activeConverter: null });
  useSettingsStore.setState({ dockPlacement: "left", latexTools: true, notes: false });
  useDiagramComposerStore.setState({ chooserOpen: false, requestId: 0 });
  useNotesViewStore.setState({ requestedNoteId: null });
});

function openThemeMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
}

describe("HomeDock", () => {
  it("renders the dock actions including LaTeX tools when enabled", () => {
    render(<HomeDock />);
    expect(screen.getByTestId("new-project")).toBeInTheDocument();
    expect(screen.getByTestId("open-latex-tools")).toBeInTheDocument();
    expect(screen.getByTestId("home-theme-menu")).toBeInTheDocument();
    expect(screen.getByTestId("open-settings")).toBeInTheDocument();
  });

  it("shows the settings shortcut in the tooltip but keeps the button name plain", async () => {
    render(<HomeDock />);
    const button = screen.getByRole("button", { name: enLibrary.dock.settings });
    expect(button).toHaveAttribute("aria-keyshortcuts", "Control+,");
    fireEvent.mouseEnter(button.parentElement ?? button);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(enLibrary.dock.settings);
    expect(tooltip).toHaveTextContent("Ctrl,");
  });

  it("hides the LaTeX tools action when the experimental setting is off", () => {
    useSettingsStore.setState({ latexTools: false });
    render(<HomeDock />);
    expect(screen.queryByTestId("open-latex-tools")).not.toBeInTheDocument();
  });

  it("clicking Tools opens the tools page", () => {
    render(<HomeDock />);
    fireEvent.click(screen.getByTestId("open-latex-tools"));
    expect(useHomeViewStore.getState().page).toBe("tools");
  });

  it("asks which diagram composer to open before opening one", () => {
    render(<HomeDock />);
    fireEvent.click(screen.getByTestId("open-diagram-composer"));
    expect(useDiagramComposerStore.getState()).toMatchObject({ chooserOpen: true, requestId: 0 });
    expect(useHomeViewStore.getState().page).toBe("library");
  });

  it("renders bottom orientation when dockPlacement is bottom", () => {
    useSettingsStore.setState({ dockPlacement: "bottom" });
    render(<HomeDock />);
    expect(screen.getByTestId("home-dock")).toHaveAttribute("data-placement", "bottom");
  });

  it("puts New project first in the dock", () => {
    render(<HomeDock />);
    const dock = screen.getByTestId("home-dock");
    const first = dock.querySelector("button[data-testid]");
    expect(first).toHaveAttribute("data-testid", "new-project");
  });

  it("names the current appearance on the theme menu and styles it like its neighbours", () => {
    themeMocks.preference = "dark";
    render(<HomeDock />);
    const trigger = screen.getByTestId("home-theme-menu");
    const settings = screen.getByTestId("open-settings");
    expect(trigger).toHaveAttribute("aria-label", "Appearance: Dark");
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger.className).toContain("rounded-full");
    expect(trigger.className).toContain("hover:scale-[1.2]");
    expect(trigger.className).toContain("h-9");
    expect(settings.className).toContain("rounded-full");
    expect(settings).toHaveAttribute("aria-describedby", "cloud-attention");
  });

  it("opens the dock theme menu from a click that sends no pointer events", () => {
    render(<HomeDock />);
    const trigger = screen.getByTestId("home-theme-menu");

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
  });

  it("offers system, light, and dark from the dock menu and applies the choice", () => {
    render(<HomeDock />);
    openThemeMenu(screen.getByTestId("home-theme-menu"));

    const options = screen.getAllByRole("menuitemradio");
    expect(options.map((option) => option.textContent)).toEqual(["System", "Light", "Dark"]);
    expect(screen.getByTestId("theme-option-system")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("theme-option-dark")).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByTestId("theme-option-dark"));
    expect(themeMocks.setPreference).toHaveBeenCalledWith("dark");
    expect(screen.getByTestId("home-theme-menu")).toHaveAttribute("aria-expanded", "false");
  });

  it("opens new project, the command palette and settings from the dock", () => {
    useFilesStore.setState({ projects: [{ id: "p1" }] as never });
    useSettingsStore.setState({ newProjectOpen: false, paletteOpen: false, settingsOpen: false });
    render(<HomeDock />);

    fireEvent.click(screen.getByTestId("new-project"));
    fireEvent.click(screen.getByTestId("open-search"));
    fireEvent.click(screen.getByTestId("open-settings"));

    expect(useSettingsStore.getState()).toMatchObject({ newProjectOpen: true, paletteOpen: true, settingsOpen: true });
    expect(screen.getByTestId("open-search")).toHaveAttribute("aria-keyshortcuts", "Control+K");
  });

  it("offers search only once there are projects", () => {
    useFilesStore.setState({ projects: [] });
    render(<HomeDock />);

    expect(screen.queryByTestId("open-search")).toBeNull();
  });

  it("does not count notes as projects while Notes is on", () => {
    useFilesStore.setState({ projects: [{ id: "n1", kind: "note" }] as never });
    useSettingsStore.setState({ notes: true });
    const { unmount } = render(<HomeDock />);
    expect(screen.queryByTestId("open-search")).toBeNull();
    unmount();

    useSettingsStore.setState({ notes: false });
    render(<HomeDock />);
    expect(screen.getByTestId("open-search")).toBeInTheDocument();
  });

  it("docks on the right edge", () => {
    useSettingsStore.setState({ dockPlacement: "right" });
    render(<HomeDock />);

    const dock = screen.getByTestId("home-dock");
    expect(dock).toHaveAttribute("data-placement", "right");
    expect(dock.parentElement?.className).toContain("right-0");
  });

  it("hides Notes while the experimental setting is off", () => {
    render(<HomeDock />);
    expect(screen.queryByTestId("open-notes")).toBeNull();
  });

  it("shows Notes when the experimental setting is on and opens its home", async () => {
    useSettingsStore.setState({ notes: true });
    useNotesViewStore.setState({ requestedNoteId: "stale" });
    render(<HomeDock />);
    const button = screen.getByRole("button", { name: enLibrary.dock.notes });
    expect(button).toHaveAttribute("data-testid", "open-notes");
    expect(button).toHaveAttribute("data-active", "false");
    fireEvent.click(button);
    await waitFor(() => expect(useHomeViewStore.getState().page).toBe("notes"));
    expect(useNotesViewStore.getState().requestedNoteId).toBeNull();
    expect(screen.getByTestId("open-notes")).toHaveAttribute("data-active", "true");
  });

  it("marks Notes active while Notes is open", () => {
    useSettingsStore.setState({ notes: true });
    useHomeViewStore.setState({ page: "notes" });
    render(<HomeDock />);
    expect(screen.getByTestId("open-notes")).toHaveAttribute("data-active", "true");
  });
});
