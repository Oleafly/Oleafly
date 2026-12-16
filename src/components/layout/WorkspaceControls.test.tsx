// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SidebarCollapseToggle,
  SidebarViews,
  WorkspaceDockControls,
} from "@/components/layout/WorkspaceControls";
import { useSettingsStore } from "@/store/settings";
import { useFilesStore } from "@/store/files";
import { useGitStatusStore } from "@/store/git-status";
import { useShortcutStore } from "@/store/shortcuts";
import { useTerminalsStore, type TerminalTab } from "@/store/terminals";
import { i18n } from "@/i18n";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { ThemeProvider } from "@/lib/theme";
import { TOOLBAR_OVERFLOW } from "@/lib/use-toolbar-layout";
import { registerRailTabs } from "@/contributions/tabs";

registerRailTabs();

function openThemeMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
}

describe("WorkspaceControls", () => {
  beforeEach(() => {
    useSettingsStore.setState({
      terminalOpen: false,
      assistantOpen: false,
      showTree: true,
      railTab: "files",
    });
    useFilesStore.setState({ projectId: "proj-1" });
    useShortcutStore.getState().resetAll();
    localStorage.removeItem("oleafly.theme");
  });
  afterEach(() => {
    useFilesStore.setState({ projectId: null });
    useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null });
  });

  it("lists the sidebar view switchers", () => {
    render(
      <ThemeProvider>
        <SidebarViews />
      </ThemeProvider>,
    );
    expect(
      screen.getByLabelText(enShell.rail.files).querySelector("svg.lucide-folder"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(enShell.rail.search)).toBeInTheDocument();
    expect(screen.getByLabelText(enShell.rail.sourceControl)).toBeInTheDocument();
  });

  it("toggles the sidebar from the collapse control", () => {
    render(
      <ThemeProvider>
        <SidebarCollapseToggle />
      </ThemeProvider>,
    );
    const toggle = screen.getByLabelText(enShell.dock.sidebar.hide);
    expect(toggle).toHaveAttribute("aria-keyshortcuts", "Control+B");
    fireEvent.click(toggle);
    expect(useSettingsStore.getState().showTree).toBe(false);
  });

  it("switches the active sidebar view and keeps the sidebar open", () => {
    render(
      <ThemeProvider>
        <SidebarViews />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByLabelText(enShell.rail.search));
    expect(useSettingsStore.getState().railTab).toBe("search");
    expect(useSettingsStore.getState().showTree).toBe(true);
  });

  it("keeps the sidebar open when the active view is clicked again", () => {
    render(
      <ThemeProvider>
        <SidebarViews />
      </ThemeProvider>,
    );
    fireEvent.click(screen.getByLabelText(enShell.rail.files));
    expect(useSettingsStore.getState().railTab).toBe("files");
    expect(useSettingsStore.getState().showTree).toBe(true);
  });

  it("keeps terminal and assistant buttons visible and groups secondary actions", () => {
    const fork = vi.fn();
    render(<ThemeProvider><WorkspaceDockControls onFork={fork} /></ThemeProvider>);
    fireEvent.click(screen.getByTestId("rail-terminal-toggle"));
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
    fireEvent.click(screen.getByTestId("rail-assistant-toggle"));
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
    expect(screen.queryByTestId("open-settings")).not.toBeInTheDocument();
    expect(screen.queryByTestId("rail-browser-toggle")).toBeNull();
    openThemeMenu(screen.getByTestId("workspace-menu"));
    expect(screen.queryByTestId("rail-browser-toggle")).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: enShell.toolbar.forkProject }));
    expect(fork).toHaveBeenCalledOnce();
    openThemeMenu(screen.getByTestId("workspace-menu"));
    fireEvent.click(screen.getByTestId("open-settings"));
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
  });

  it("keeps terminal and AI visible at maximum overflow", () => {
    useSettingsStore.setState({ settingsOpen: false });
    render(<ThemeProvider><WorkspaceDockControls overflow={TOOLBAR_OVERFLOW.export} /></ThemeProvider>);
    expect(screen.getByTestId("rail-assistant-toggle")).toBeVisible();
    expect(screen.getByRole("button", { name: enShell.regions.terminal })).toBeVisible();
    expect(screen.getByTestId("rail-terminal-toggle").closest("[inert]")).toBeNull();
    fireEvent.click(screen.getByTestId("rail-terminal-toggle"));
    expect(useSettingsStore.getState().terminalOpen).toBe(true);
    openThemeMenu(screen.getByTestId("workspace-menu"));
    expect(screen.queryByRole("menuitem", { name: /terminal/ })).not.toBeInTheDocument();
  });

  it("opens More actions from a click without pointer events", () => {
    render(<ThemeProvider><WorkspaceDockControls /></ThemeProvider>);
    fireEvent.click(screen.getByTestId("workspace-menu"));
    expect(screen.getByTestId("workspace-menu")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("open-settings")).toBeVisible();
  });

  it("moves theme and settings between direct controls and the overflow menu", () => {
    useSettingsStore.setState({ settingsOpen: false });
    const { rerender } = render(<ThemeProvider><WorkspaceDockControls overflow={0} /></ThemeProvider>);
    expect(screen.getByRole("button", { name: enShell.dock.settings })).toBeVisible();
    expect(screen.getByRole("button", { name: enShell.dock.settings })).toHaveAttribute(
      "aria-describedby",
      "cloud-attention",
    );
    expect(screen.queryByRole("button", { name: enShell.toolbar.moreActions })).not.toBeInTheDocument();
    expect(screen.queryByTestId("rail-browser-toggle")).toBeNull();
    openThemeMenu(screen.getByRole("button", { name: "Appearance: System" }));
    fireEvent.click(screen.getByTestId("theme-option-dark"));
    expect(localStorage.getItem("oleafly.theme")).toBe("dark");

    rerender(<ThemeProvider><WorkspaceDockControls overflow={TOOLBAR_OVERFLOW.layout} /></ThemeProvider>);
    expect(screen.queryByRole("button", { name: enShell.dock.settings })).not.toBeInTheDocument();
    openThemeMenu(screen.getByTestId("workspace-menu"));
    expect(screen.getByRole("menuitem", { name: "Appearance: Dark" })).toBeVisible();
    const settingsItem = screen.getByRole("menuitem", { name: enShell.dock.settings });
    expect(settingsItem).toHaveAttribute("aria-keyshortcuts", "Control+,");
    fireEvent.click(settingsItem);
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
  });

  it("changes and retains the theme through the grouped menu", async () => {
    render(<ThemeProvider><WorkspaceDockControls /></ThemeProvider>);
    openThemeMenu(screen.getByTestId("workspace-menu"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Appearance: System" }));
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(3);
    fireEvent.click(screen.getByTestId("theme-option-dark"));
    expect(localStorage.getItem("oleafly.theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    openThemeMenu(screen.getByTestId("workspace-menu"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Appearance: Dark" }));
    expect(await screen.findByTestId("theme-option-dark")).toHaveAttribute("aria-checked", "true");
  });

  it("names the terminal toggle plainly and exposes its live key", () => {
    render(<ThemeProvider><WorkspaceDockControls /></ThemeProvider>);
    const toggle = screen.getByTestId("rail-terminal-toggle");
    expect(toggle).toHaveAttribute("aria-label", enShell.regions.terminal);
    expect(toggle).toHaveAttribute("aria-keyshortcuts", "Control+`");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it.each([
    ["terminal", "rail-terminal-toggle", "terminalOpen"],
    ["assistant", "rail-assistant-toggle", "assistantOpen"],
  ] as const)("underlines the %s toggle only while its pane is open, with no filled box", (_pane, testId, setting) => {
    useSettingsStore.setState({ terminalOpen: false, assistantOpen: false });
    render(<ThemeProvider><WorkspaceDockControls /></ThemeProvider>);
    const bars = () => document.querySelectorAll('[data-slot="tab-indicator"]');
    expect(bars()).toHaveLength(0);

    act(() => useSettingsStore.setState({ [setting]: true }));
    const toggle = screen.getByTestId(testId);
    expect(bars()).toHaveLength(1);
    expect(toggle).toContainElement(bars()[0] as HTMLElement);
    expect(toggle).toHaveClass("relative", "text-foreground");
    expect(toggle).not.toHaveClass("bg-primary/10");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  it("pulses the hidden terminal toggle while programs run and says how many", () => {
    const tab = (id: string, busy: boolean): TerminalTab => ({
      id,
      index: 1,
      title: "Terminal 1",
      color: null,
      autoStart: false,
      bell: false,
      oscTitle: null,
      busy,
      program: busy ? "npm" : null,
    });
    useTerminalsStore.setState({
      projectId: "proj-1",
      tabs: [tab("a", true), tab("b", true), tab("c", false)],
      activeId: "a",
    });
    render(<ThemeProvider><WorkspaceDockControls /></ThemeProvider>);
    const toggle = screen.getByTestId("rail-terminal-toggle");
    expect(toggle).toHaveAccessibleDescription("2 terminal programs are running");
    expect(toggle.querySelector("svg")).toHaveClass("motion-safe:animate-pulse");

    act(() => useSettingsStore.setState({ terminalOpen: true }));
    expect(screen.queryByTestId("rail-terminal-running")).toBeNull();
    expect(toggle.querySelector("svg")).not.toHaveClass("motion-safe:animate-pulse");

    act(() => {
      useSettingsStore.setState({ terminalOpen: false });
      useTerminalsStore.setState({ tabs: [tab("c", false)] });
    });
    expect(screen.queryByTestId("rail-terminal-running")).toBeNull();
    expect(toggle).not.toHaveAttribute("aria-describedby");
  });

  it("opens settings from the toolbar itself", () => {
    useSettingsStore.setState({ settingsOpen: false });
    render(<ThemeProvider><WorkspaceDockControls overflow={0} /></ThemeProvider>);
    expect(screen.queryByTestId("rail-browser-toggle")).toBeNull();
    fireEvent.click(screen.getByTestId("open-settings"));

    expect(useSettingsStore.getState().settingsOpen).toBe(true);
  });

  it("leaves the MCP view once the server stops and reopens a hidden sidebar on a switch", () => {
    useSettingsStore.setState({ railTab: "mcp", showTree: false });
    render(
      <ThemeProvider>
        <SidebarViews />
      </ThemeProvider>,
    );
    expect(useSettingsStore.getState().railTab).toBe("files");

    fireEvent.click(screen.getByLabelText(enShell.rail.search));

    expect(useSettingsStore.getState().railTab).toBe("search");
    expect(useSettingsStore.getState().showTree).toBe(true);
  });

  it("counts pending source control changes on its view switcher", () => {
    useGitStatusStore.setState({ count: 120 });
    const { rerender } = render(
      <ThemeProvider>
        <SidebarViews />
      </ThemeProvider>,
    );
    const badge = screen.getByLabelText(enShell.rail.sourceControl).querySelector("output");
    expect(badge?.textContent).toBe("99+");
    expect(badge?.getAttribute("aria-label")).toBe(i18n.t(($) => $.shell.rail.pendingBadge, { count: 120 }));

    useGitStatusStore.setState({ count: 3 });
    rerender(
      <ThemeProvider>
        <SidebarViews />
      </ThemeProvider>,
    );
    expect(screen.getByLabelText(enShell.rail.sourceControl).querySelector("output")?.textContent).toBe("3");
    useGitStatusStore.setState({ count: 0 });
  });
});

