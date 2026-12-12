// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useSettingsStore } from "@/store/settings";
import { ChatPanel } from "./ChatPanel";

vi.mock("@/components/ai/tabs/AgentTabsHost", () => ({
  AgentTabsHost: ({ sidebarToggle }: { sidebarToggle?: boolean }) => (
    <div data-testid="research-assistant" data-sidebar-toggle={String(sidebarToggle === true)} />
  ),
}));

beforeEach(() => {
  useSettingsStore.setState({ chatFloating: false });
});

describe("ChatPanel", () => {
  it("shows the tabbed assistant while it is docked, with the sidebar toggle allowed", () => {
    render(<ChatPanel />);

    expect(screen.getByTestId("research-assistant")).toHaveAttribute("data-sidebar-toggle", "true");
  });

  it("leaves a notice on the assistant's canvas while it floats and docks it back", () => {
    useSettingsStore.setState({ chatFloating: true });
    render(<ChatPanel />);

    const notice = screen.getByText(enAi.shell.floatingNotice).parentElement;
    expect(notice).toHaveClass("bg-background");
    expect(screen.queryByTestId("research-assistant")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: enAi.shell.dockBack }));

    expect(useSettingsStore.getState().chatFloating).toBe(false);
    expect(screen.getByTestId("research-assistant")).toBeInTheDocument();
  });
});
