// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useHomeViewStore } from "@/store/home-view";
import { useSettingsStore } from "@/store/settings";
import { useZenStore } from "@/store/zen";
import { useAgentTabChrome } from "./agent-tab-frame";
import { useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { AgentTabApprovalNotice } from "./AgentTabApprovalNotice";
import { revealAgentTab } from "./reveal-agent-tab";

const zen = vi.hoisted(() => ({ exit: vi.fn() }));
vi.mock("@/lib/zen-mode", () => ({ exitZenMode: zen.exit }));

const PROJECT = "paper";

function waitOn(id: string) {
  act(() => useAgentTabStatus.getState().report(id, { approval: true }));
}

function store() {
  return useAgentTabs.getState();
}

beforeEach(() => {
  localStorage.clear();
  zen.exit.mockClear();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  useAgentTabChrome.setState({ byTab: {} });
  useFilesStore.setState({ projectId: PROJECT });
  useSettingsStore.setState({ chatFloating: false, assistantOpen: true });
  useZenStore.setState({ active: false });
  useHomeViewStore.setState({ page: "library" });
});

describe("AgentTabApprovalNotice", () => {
  it("stays out of the way while no hidden tab waits", () => {
    const [first] = store().tabs(PROJECT);
    const { container } = render(<AgentTabApprovalNotice />);
    expect(container).toBeEmptyDOMElement();

    waitOn(first.id);
    expect(container).toBeEmptyDOMElement();
  });

  it("names the hidden tab that waits, and Show brings its chat forward", () => {
    const [first] = store().tabs(PROJECT);
    store().updateTab(PROJECT, first.id, { title: "Methods pass", view: "diff" });
    store().openTab(PROJECT);
    render(<AgentTabApprovalNotice />);

    waitOn(first.id);
    act(() => useAgentTabStatus.getState().report(first.id, { chatHidden: true }));

    const notice = screen.getByTestId("agent-tab-approval-notice");
    expect(notice).toHaveTextContent(enAi.tabs.approvalNotice.replace("{{title}}", "Methods pass"));
    act(() => useSettingsStore.setState({ assistantOpen: false }));
    fireEvent.click(screen.getByTestId("agent-tab-approval-show"));

    expect(store().activeTabId(PROJECT)).toBe(first.id);
    expect(store().tabs(PROJECT)[0].view).toBe("chat");
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
    act(() => useAgentTabStatus.getState().report(first.id, { chatHidden: false }));
    expect(screen.queryByTestId("agent-tab-approval-notice")).toBeNull();
  });

  it("speaks up for the active tab when its chat is off screen", () => {
    const [first] = store().tabs(PROJECT);
    render(<AgentTabApprovalNotice />);
    waitOn(first.id);
    expect(screen.queryByTestId("agent-tab-approval-notice")).toBeNull();

    act(() => useAgentTabStatus.getState().report(first.id, { chatHidden: true }));
    expect(screen.getByTestId("agent-tab-approval-notice")).toHaveTextContent(enAi.tabs.untitled);

    act(() => useAgentTabStatus.getState().report(first.id, { chatHidden: false }));
    expect(screen.queryByTestId("agent-tab-approval-notice")).toBeNull();
    act(() => useAgentTabStatus.getState().report(first.id, { chatHidden: true }));

    act(() => useHomeViewStore.setState({ page: "notes" }));
    expect(screen.getByTestId("agent-tab-approval-notice")).toBeInTheDocument();
  });
});

describe("revealAgentTab", () => {
  it("leaves zen to show a floating assistant, and closes a page that covers the project", () => {
    const [first] = store().tabs(PROJECT);
    useSettingsStore.setState({ chatFloating: true });
    revealAgentTab(PROJECT, first.id);
    expect(zen.exit).toHaveBeenCalledOnce();

    useSettingsStore.setState({ chatFloating: false });
    useHomeViewStore.setState({ page: "notes" });
    revealAgentTab(PROJECT, first.id);
    expect(useHomeViewStore.getState().page).toBe("library");

    revealAgentTab(PROJECT, "missing");
    expect(zen.exit).toHaveBeenCalledOnce();
  });
});
