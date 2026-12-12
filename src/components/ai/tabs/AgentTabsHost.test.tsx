// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { DEFAULT_PANE_LAYOUT, usePaneLayoutStore } from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";
import { useAgentTabChrome } from "./agent-tab-frame";
import { type AgentTab, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { AgentTabsHost } from "./AgentTabsHost";
import { loadAgentTabGroups, loadedAgentTabGroups } from "./load-agent-tab-groups";
import { KEPT_HIDDEN_AGENT_TABS, useAssistantRan } from "./use-kept-agent-tabs";

const mounts = vi.hoisted(() => ({ count: new Map<string, number>() }));

vi.mock("./AgentTabContent", async () => {
  const { useEffect } = await import("react");
  return {
    AgentTabContent: ({ tab }: { tab: AgentTab }) => {
      useEffect(() => {
        mounts.count.set(tab.id, (mounts.count.get(tab.id) ?? 0) + 1);
      }, [tab.id]);
      return <div data-testid={`content-${tab.id}`} />;
    },
  };
});
vi.mock("./AgentTabDiff", () => ({ AgentTabDiff: () => null }));
vi.mock("./load-agent-tab-groups", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./load-agent-tab-groups")>();
  return { ...actual, loadAgentTabGroups: vi.fn(actual.loadAgentTabGroups), loadedAgentTabGroups: vi.fn(actual.loadedAgentTabGroups) };
});

const PROJECT = "paper";

function store() {
  return useAgentTabs.getState();
}

function mounted(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-agent-tab-panel]")].map((node) => node.dataset.agentTabPanel ?? "");
}

function activate(id: string) {
  act(() => store().activateTab(PROJECT, id));
}

beforeEach(() => {
  localStorage.clear();
  mounts.count.clear();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  useAgentTabChrome.setState({ byTab: {} });
  useFilesStore.setState({ projectId: PROJECT });
  usePaneLayoutStore.setState({ layout: DEFAULT_PANE_LAYOUT });
  useSettingsStore.setState({
    chatFloating: false,
    assistantOpen: true,
    workspaceHidden: false,
    viewMode: "split",
    showTree: true,
    terminalOpen: false,
  });
});

describe("AgentTabsHost", () => {
  it("draws the tab bar over the active tab, each tab a panel named by its tab", () => {
    const [first] = store().tabs(PROJECT);
    render(<AgentTabsHost />);

    expect(screen.getByTestId("agent-tabs-bar")).toBeInTheDocument();
    const panel = document.getElementById(`agent-tab-panel-${first.id}`);
    expect(panel).toHaveAttribute("role", "tabpanel");
    expect(panel).toHaveAttribute("aria-labelledby", `agent-tab-${first.id}`);
    expect(panel).toHaveAttribute("data-testid", "research-assistant");
    expect(panel).toHaveAttribute("data-runtime", "built-in");
    expect(document.querySelectorAll('[data-testid="research-assistant"]')).toHaveLength(1);
    expect(panel).not.toHaveAttribute("inert");
    expect(screen.getByTestId("agent-tabs-host")).toHaveAttribute("data-runtime", "built-in");
  });

  it("draws one strip over the chat with one group and loads no group code for clicks, keys and new tabs", () => {
    vi.mocked(loadAgentTabGroups).mockClear();
    vi.mocked(loadedAgentTabGroups).mockClear();
    const [a] = store().tabs(PROJECT).map((tab) => tab.id);
    const b = store().openTab(PROJECT).id;
    render(<AgentTabsHost />);

    expect(screen.getAllByTestId("agent-tabs-bar")).toHaveLength(1);
    expect(screen.getByTestId("agent-tabs-bar")).toHaveAttribute("data-dock-strip", "g1");
    expect(document.querySelector("[data-group-frame]")).toBeNull();
    expect(document.querySelector("[data-dock-landing]")).toBeNull();
    expect(screen.getByTestId("research-assistant").getAttribute("style")).toBeNull();

    fireEvent.click(document.getElementById(`agent-tab-${a}`) as HTMLElement);
    fireEvent.keyDown(document.getElementById(`agent-tab-${a}`) as HTMLElement, { key: "ArrowRight" });
    fireEvent.keyDown(document.getElementById(`agent-tab-${b}`) as HTMLElement, { key: "ArrowLeft", altKey: true });
    fireEvent.click(screen.getByRole("button", { name: enAi.tabs.newTab }));

    expect(store().tabs(PROJECT)).toHaveLength(3);
    expect(loadAgentTabGroups).not.toHaveBeenCalled();
    expect(loadedAgentTabGroups).not.toHaveBeenCalled();
  });

  it("keeps the most recent hidden tabs mounted and hidden, and releases older ones", () => {
    const [a] = store().tabs(PROJECT).map((tab) => tab.id);
    const b = store().openTab(PROJECT).id;
    const c = store().openTab(PROJECT).id;
    const d = store().openTab(PROJECT).id;
    activate(a);
    render(<AgentTabsHost />);

    activate(b);
    activate(c);
    activate(d);

    expect(KEPT_HIDDEN_AGENT_TABS).toBe(2);
    expect(mounted().sort()).toEqual([b, c, d].sort());
    const hidden = document.querySelector(`[data-agent-tab-panel="${b}"]`);
    expect(hidden).toHaveAttribute("inert");
    expect(hidden).toHaveAttribute("aria-hidden", "true");
    expect(hidden).not.toHaveAttribute("data-testid");
    expect(screen.getByTestId("research-assistant")).toHaveAttribute("data-agent-tab-panel", d);
    expect(mounts.count.get(b)).toBe(1);

    activate(b);
    expect(mounts.count.get(b)).toBe(1);
    activate(a);
    expect(mounts.count.get(a)).toBe(2);
  });

  it("keeps a tab that runs, waits for approval or holds a queued message", () => {
    const [a] = store().tabs(PROJECT).map((tab) => tab.id);
    const b = store().openTab(PROJECT).id;
    const c = store().openTab(PROJECT).id;
    const d = store().openTab(PROJECT).id;
    const e = store().openTab(PROJECT).id;
    activate(a);
    act(() => useAgentTabStatus.getState().report(a, { approval: true }));
    render(<AgentTabsHost />);

    for (const id of [b, c, d, e]) activate(id);
    expect(mounted()).toContain(a);
    expect(mounted()).not.toContain(b);

    act(() => useAgentTabStatus.getState().report(a, { approval: false }));
    expect(mounted()).not.toContain(a);
  });

  it("mounts a tab that was never shown while its menu is open, so the menu can offer its conversation's items", async () => {
    const [a] = store().tabs(PROJECT).map((tab) => tab.id);
    const b = store().openTab(PROJECT).id;
    render(<AgentTabsHost />);
    expect(mounted()).toEqual([b]);

    fireEvent.contextMenu(screen.getAllByRole("tab")[0]);
    await screen.findByRole("menu");

    expect(mounted()).toContain(a);
    expect(document.querySelector(`[data-agent-tab-panel="${a}"]`)).toHaveAttribute("inert");
    expect(screen.getByTestId("research-assistant")).toHaveAttribute("data-agent-tab-panel", b);
  });

  it("keeps panels in the order they first mounted while tabs move", () => {
    const [a] = store().tabs(PROJECT).map((tab) => tab.id);
    const b = store().openTab(PROJECT).id;
    activate(a);
    render(<AgentTabsHost />);
    activate(b);
    expect(mounted()).toEqual([a, b]);

    act(() => store().moveTab(PROJECT, b, 0));
    expect(mounted()).toEqual([a, b]);
    const strip = screen.getByRole("tablist", { name: enAi.tabs.list });
    expect(within(strip).getAllByRole("tab").map((tab) => tab.id)).toEqual([`agent-tab-${b}`, `agent-tab-${a}`]);
  });

  it("draws the sidebar toggle only where the pane allows it and the assistant sits beside the sidebar", () => {
    const { rerender } = render(<AgentTabsHost sidebarToggle />);
    expect(screen.queryByRole("button", { name: /sidebar/i })).toBeNull();

    act(() => useSettingsStore.setState({ workspaceHidden: true }));
    expect(screen.getByRole("button", { name: /sidebar/i })).toBeInTheDocument();

    rerender(<AgentTabsHost />);
    expect(screen.queryByRole("button", { name: /sidebar/i })).toBeNull();
  });
});

describe("useAssistantRan", () => {
  it("turns on once a tab of the project has worked, and stays on", () => {
    const [first] = store().tabs(PROJECT);
    const { result, rerender } = renderHook(({ projectId }) => useAssistantRan(projectId), {
      initialProps: { projectId: PROJECT as string | null },
    });
    expect(result.current).toBe(false);

    act(() => useAgentTabStatus.getState().report(first.id, { running: true }));
    expect(result.current).toBe(true);
    act(() => useAgentTabStatus.getState().report(first.id, { running: false }));
    expect(result.current).toBe(true);

    rerender({ projectId: "other" });
    expect(result.current).toBe(false);
    rerender({ projectId: null });
    expect(result.current).toBe(false);
  });

  it("counts a panel that reports it is working", () => {
    const [first] = store().tabs(PROJECT);
    const { result } = renderHook(() => useAssistantRan(PROJECT));

    act(() =>
      useAgentTabChrome.setState({
        byTab: {
          [first.id]: {
            header: { title: null, untitledLabel: "", menu: [], actions: [] },
            logo: null,
            working: true,
            owner: {},
          },
        },
      }),
    );

    expect(result.current).toBe(true);
  });
});
