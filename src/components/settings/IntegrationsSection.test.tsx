// @vitest-environment jsdom

import { invoke } from "@tauri-apps/api/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enSettings from "@/i18n/locales/en/settings.json" with { type: "json" };
import type { AppConfig } from "@/lib/tauri";
import { useSettingsStore } from "@/store/settings";
import { IntegrationsSection } from "./IntegrationsSection";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/lib/mcp-bridge", () => ({
  refreshMcpRegistry: vi.fn(),
  revokeMcpBridgeCalls: vi.fn(),
}));
vi.mock("@/components/settings/git-hosting/GitHostingSection", () => ({
  GitHostingSection: () => <div data-testid="git-hosting-settings-stub" />,
}));
vi.mock("@/components/settings/AlphaXivSection", () => ({
  AlphaXivSection: () => <div data-testid="alphaxiv-settings-stub" />,
}));
vi.mock("@/components/settings/ZoteroSection", () => ({
  ZoteroSection: () => <div data-testid="zotero-settings-stub" />,
}));
vi.mock("@/components/settings/desktop-apps/DesktopAppsSection", () => ({
  default: () => <div data-testid="desktop-apps-settings-stub" />,
}));
vi.mock("@/components/settings/CitationSearchIntegrationSection", () => ({
  CitationSearchIntegrationSection: () => (
    <div data-testid="citation-search-settings-stub" />
  ),
}));
vi.mock("@/components/settings/WebSearchIntegrationSection", () => ({
  WebSearchIntegrationSection: () => <div data-testid="web-search-settings-stub" />,
}));

const mockInvoke = vi.mocked(invoke);

beforeEach(() => {
  useSettingsStore.setState({ settingsScrollTarget: null, settingsOpen: true });
  Element.prototype.scrollIntoView = vi.fn();
  mockInvoke.mockReset().mockImplementation(async (command) => {
    if (command === "get_config") {
      return {
        mcp_enabled: false,
        mcp_port: 5323,
        mcp_read_only: false,
        mcp_approval_policy: "ask",
      } as unknown as AppConfig;
    }
    if (command === "mcp_status") {
      return { running: false, port: null, url: null, enabled: false };
    }
    throw new Error(`Unexpected command: ${command}`);
  });
});

describe("IntegrationsSection", () => {
  it("switches between every integration", async () => {
    const user = userEvent.setup();
    render(<IntegrationsSection />);
    expect(screen.getByTestId("git-hosting-settings-stub")).toBeInTheDocument();
    expect(screen.getByTestId("integrations-tab-git-hosting")).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("tab", { name: enSettings.integrations.desktopApps.tab }));
    expect(await screen.findByTestId("desktop-apps-settings-stub")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "alphaXiv" }));
    expect(screen.getByTestId("alphaxiv-settings-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("desktop-apps-settings-stub")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Zotero" }));
    expect(screen.getByTestId("zotero-settings-stub")).toBeInTheDocument();
    await user.click(
      screen.getByRole("tab", { name: enSettings.citations.title }),
    );
    expect(
      screen.getByTestId("citation-search-settings-stub"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: enSettings.webSearch.title }));
    expect(screen.getByTestId("web-search-settings-stub")).toBeInTheDocument();
    expect(screen.queryByTestId("citation-search-settings-stub")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Oleafly MCP" }));
    expect(
      await screen.findByRole("heading", { name: enSettings.mcp.section.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: enSettings.mcp.section.enable.ariaLabel }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Git" }));
    await user.click(screen.getByRole("tab", { name: "Oleafly MCP" }));
    expect(
      mockInvoke.mock.calls.filter(([command]) => command === "get_config"),
    ).toHaveLength(1);
  });

  it("scrolls the integration tabs inside their own strip", () => {
    render(<IntegrationsSection />);
    const strip = screen.getByRole("tablist");
    expect(strip).toHaveClass("w-fit", "max-w-full", "overflow-x-auto", "no-scrollbar");
    expect(strip).not.toHaveClass("inline-flex");
  });

  it("honors and clears settings deep links", () => {
    useSettingsStore.setState({ settingsScrollTarget: "citation-search" });
    const { rerender } = render(<IntegrationsSection />);
    expect(
      screen.getByTestId("citation-search-settings-stub"),
    ).toBeInTheDocument();
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();

    useSettingsStore.setState({ settingsScrollTarget: "web-search" });
    rerender(<IntegrationsSection />);
    expect(screen.getByTestId("web-search-settings-stub")).toBeInTheDocument();
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();

    useSettingsStore.setState({ settingsScrollTarget: "git-hosting" });
    rerender(<IntegrationsSection />);
    expect(screen.getByTestId("git-hosting-settings-stub")).toBeInTheDocument();
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();

    useSettingsStore.setState({ settingsScrollTarget: "desktop-apps" });
    rerender(<IntegrationsSection />);
    expect(screen.getByTestId("integrations-tab-desktop-apps")).toHaveAttribute("aria-selected", "true");
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();

    useSettingsStore.setState({ settingsScrollTarget: "zotero" });
    rerender(<IntegrationsSection />);
    useSettingsStore.setState({ settingsScrollTarget: "github" });
    rerender(<IntegrationsSection />);
    expect(screen.getByTestId("git-hosting-settings-stub")).toBeInTheDocument();
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();

    useSettingsStore.setState({ settingsScrollTarget: "oleafly-mcp" });
    rerender(<IntegrationsSection />);
    expect(screen.getByRole("tab", { name: "Oleafly MCP" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
    return waitFor(() => {
      expect(
        screen.getByRole("heading", { name: enSettings.mcp.section.title }),
      ).toBeInTheDocument();
    });
  });

  it("leaves a link set while Settings closes for the next time it opens", () => {
    const { rerender } = render(<IntegrationsSection />);
    useSettingsStore.setState({ settingsOpen: false, settingsScrollTarget: "desktop-apps" });
    rerender(<IntegrationsSection />);
    expect(useSettingsStore.getState().settingsScrollTarget).toBe("desktop-apps");
    expect(screen.getByTestId("integrations-tab-desktop-apps")).toHaveAttribute("aria-selected", "false");

    useSettingsStore.setState({ settingsOpen: true });
    rerender(<IntegrationsSection />);
    expect(screen.getByTestId("integrations-tab-desktop-apps")).toHaveAttribute("aria-selected", "true");
    expect(useSettingsStore.getState().settingsScrollTarget).toBeNull();
  });
});
