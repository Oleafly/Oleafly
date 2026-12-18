// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useSettingsStore } from "@/store/settings";
import { ChatPanel } from "./ChatPanel";
import { useAgentTabs } from "./tabs/agent-tabs";

vi.mock("@/components/ai/tabs/AgentTabsHost", () => ({
  AgentTabsHost: ({ sidebarToggle }: { sidebarToggle?: boolean }) => (
    <div data-testid="research-assistant" data-sidebar-toggle={String(sidebarToggle === true)} />
  ),
}));

const PROJECT = "chat-panel-project";

function closeEveryChat() {
  const tabs = useAgentTabs.getState();
  for (const tab of tabs.tabs(PROJECT)) act(() => tabs.closeTab(PROJECT, tab.id));
}

beforeEach(() => {
  useSettingsStore.setState({ chatFloating: false, assistantOpen: true });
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

  it("closes the pane when its last chat is closed, and not before", () => {
    const tabs = useAgentTabs.getState();
    const [first] = tabs.tabs(PROJECT);
    const second = tabs.openTab(PROJECT);
    render(<ChatPanel />);

    act(() => tabs.closeTab(PROJECT, first.id));
    expect(useSettingsStore.getState().assistantOpen).toBe(true);

    act(() => tabs.closeTab(PROJECT, second.id));
    expect(useSettingsStore.getState().assistantOpen).toBe(false);
    expect(tabs.tabs(PROJECT)).toHaveLength(1);
  });

  it("leaves the pane setting alone while the assistant floats, and after the pane is gone", () => {
    useSettingsStore.setState({ chatFloating: true });
    const { unmount } = render(<ChatPanel />);
    closeEveryChat();
    expect(useSettingsStore.getState().assistantOpen).toBe(true);

    unmount();
    useSettingsStore.setState({ chatFloating: false });
    closeEveryChat();
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
  });
});
