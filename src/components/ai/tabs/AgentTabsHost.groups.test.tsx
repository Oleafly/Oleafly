// @vitest-environment jsdom
import { FIRST_GROUP, groupsOf, type DropZone } from "@oleafly/workspace/layout";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { History, Settings2 } from "lucide-react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { DEFAULT_PANE_LAYOUT, usePaneLayoutStore } from "@/store/pane-layout";
import { useSettingsStore } from "@/store/settings";
import { useAgentTabChrome } from "./agent-tab-frame";
import { type AgentTab, selectAgentTabGroups, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { AgentTabsHost } from "./AgentTabsHost";
import { loadAgentTabGroups } from "./load-agent-tab-groups";

const mounts = vi.hoisted(() => new Map<string, number>());

vi.mock("./AgentTabContent", async () => {
  const { useEffect } = await import("react");
  return {
    AgentTabContent: ({ tab }: { tab: AgentTab }) => {
      useEffect(() => {
        mounts.set(tab.id, (mounts.get(tab.id) ?? 0) + 1);
      }, [tab.id]);
      return <div data-testid={`content-${tab.id}`} />;
    },
  };
});
vi.mock("./AgentTabDiff", () => ({ AgentTabDiff: () => null }));

const PROJECT = "paper";
const original = HTMLElement.prototype.getBoundingClientRect;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

let pane: Box = { left: 0, top: 0, width: 1000, height: 700 };
let boxes: Record<string, Box> = {};

function domRect({ left, top, width, height }: Box): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function single(width = 1000, height = 700) {
  pane = { left: 0, top: 0, width, height };
  boxes = { "strip:g1": { left: 0, top: 0, width, height: 36 }, "body:g1": { left: 0, top: 36, width, height: height - 36 } };
}

function row(right: string) {
  single();
  boxes = {
    "strip:g1": { left: 0, top: 0, width: 500, height: 36 },
    "body:g1": { left: 0, top: 36, width: 500, height: 664 },
    [`strip:${right}`]: { left: 501, top: 0, width: 499, height: 36 },
    [`body:${right}`]: { left: 501, top: 36, width: 499, height: 664 },
  };
}

function rectOf(element: HTMLElement): Box {
  if (element.hasAttribute("data-agent-tabs-host") || element.hasAttribute("data-group-frame") || element.dataset.split) return pane;
  const strip = element.closest<HTMLElement>("[data-dock-strip]");
  if (element.dataset.dockStrip || element.hasAttribute("data-reorder-strip")) return boxes[`strip:${strip?.dataset.dockStrip}`] ?? pane;
  if (element.dataset.dockBody) return boxes[`body:${element.dataset.dockBody}`] ?? pane;
  if (element.dataset.reorderItem && strip) {
    const own = boxes[`strip:${strip.dataset.dockStrip}`] ?? pane;
    const index = [...strip.querySelectorAll("[data-reorder-item]")].indexOf(element);
    return { left: own.left + 8 + index * 132, top: own.top + 4, width: 128, height: 28 };
  }
  return { left: 0, top: 0, width: 0, height: 0 };
}

function store() {
  return useAgentTabs.getState();
}

function shape(): string[][] {
  const groups = selectAgentTabGroups(PROJECT)(useAgentTabs.getState());
  return groups ? groupsOf(groups.layout.root).map((group) => group.views) : [store().tabs(PROJECT).map((tab) => tab.id)];
}

function direction(): string | null {
  const root = selectAgentTabGroups(PROJECT)(useAgentTabs.getState())?.layout.root;
  return root?.kind === "split" ? root.direction : null;
}

function rightGroup(): string {
  return selectAgentTabGroups(PROJECT)(useAgentTabs.getState())?.focused ?? "";
}

function pill(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-reorder-item="${id}"]`);
  if (!element) throw new Error(`no tab ${id}`);
  return element;
}

function drag(id: string, x: number, y: number) {
  const from = pill(id).getBoundingClientRect();
  fireEvent.pointerDown(pill(id), { button: 0, clientX: from.left + 10, clientY: from.top + 10 });
  fireEvent.pointerMove(window, { clientX: x, clientY: y });
}

function landing(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-dock-landing]");
}

function bars(): HTMLElement[] {
  return screen.getAllByTestId("agent-tabs-bar");
}

function panel(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-agent-tab-panel="${id}"]`);
  if (!element) throw new Error(`no panel ${id}`);
  return element;
}

function twoTabs(): [string, string] {
  const [a] = store().tabs(PROJECT).map((tab) => tab.id);
  return [a, store().openTab(PROJECT).id];
}

async function splitThree(): Promise<{ a: string; b: string; c: string; right: string }> {
  const [a, b] = twoTabs();
  const c = store().openTab(PROJECT).id;
  (await loadAgentTabGroups()).dockAgentTab(PROJECT, c, { groupId: FIRST_GROUP, zone: "right" });
  const right = rightGroup();
  row(right);
  return { a, b, c, right };
}

beforeAll(async () => {
  await loadAgentTabGroups();
});

beforeEach(() => {
  localStorage.clear();
  mounts.clear();
  single();
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    return domRect(rectOf(this));
  };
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

afterEach(async () => {
  HTMLElement.prototype.getBoundingClientRect = original;
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe("agent tab groups in the assistant pane", () => {
  const zones: [DropZone, number, number, string, string[][], Box][] = [
    ["right", 990, 400, "row", [["a"], ["b"]], { left: 504, top: 40, width: 492, height: 656 }],
    ["left", 10, 400, "row", [["b"], ["a"]], { left: 4, top: 40, width: 492, height: 656 }],
    ["bottom", 500, 690, "column", [["a"], ["b"]], { left: 4, top: 372, width: 992, height: 324 }],
    ["top", 500, 45, "column", [["b"], ["a"]], { left: 4, top: 40, width: 992, height: 324 }],
  ];

  it.each(zones)("splits the pane when a tab is dropped on the %s of the chat, and shows where it lands first", (_zone, x, y, way, expected, mark) => {
    const [a, b] = twoTabs();
    render(<AgentTabsHost />);

    drag(b, x, y);
    const shown = landing();
    expect(shown).toHaveClass("border-2", "border-primary", "bg-primary/15");
    expect(document.querySelector('[data-drag-mark="origin"]')).toHaveClass("border-2", "border-dashed");
    expect(shown?.className).not.toMatch(/\b(outline|ring)\b|\b(outline|ring)-/u);
    expect(shown?.style.left).toBe(`${mark.left}px`);
    expect(shown?.style.top).toBe(`${mark.top}px`);
    expect(shown?.style.width).toBe(`${mark.width}px`);
    expect(shown?.style.height).toBe(`${mark.height}px`);
    fireEvent.pointerUp(window);

    expect(landing()).toBeNull();
    expect(direction()).toBe(way);
    expect(shape()).toEqual(expected.map((group) => group.map((id) => (id === "a" ? a : b))));
    expect(bars()).toHaveLength(2);
    expect(store().activeTabId(PROJECT)).toBe(b);
    expect(mounts.get(b)).toBe(1);
  });

  it("offers nothing in the middle of the tab's own chat, outside the pane, or where a half would be too small", () => {
    const [, b] = twoTabs();
    const { unmount } = render(<AgentTabsHost />);

    drag(b, 500, 400);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);
    drag(b, 1400, 400);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();
    unmount();

    single(500, 300);
    render(<AgentTabsHost />);
    drag(b, 495, 150);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);
    drag(b, 250, 295);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();
  });

  it("keeps a lone tab where it is, since it has nothing to split from", () => {
    render(<AgentTabsHost />);
    const [only] = store().tabs(PROJECT).map((tab) => tab.id);

    drag(only, 990, 400);
    expect(landing()).toBeNull();
    fireEvent.pointerUp(window);
    expect(bars()).toHaveLength(1);
  });

  it("shows each group's tab over its group and keeps the assistant test id on the focused one", async () => {
    const { b, c } = await splitThree();
    render(<AgentTabsHost />);

    expect(bars()).toHaveLength(2);
    expect(panel(b).style.left).toBe("0px");
    expect(panel(b).style.width).toBe("500px");
    expect(panel(c).style.left).toBe("501px");
    expect(panel(c).style.top).toBe("36px");
    expect(panel(b)).not.toHaveAttribute("inert");
    expect(panel(c)).not.toHaveAttribute("inert");
    expect(screen.getByTestId("research-assistant")).toBe(panel(c));
    expect(screen.getByTestId(`content-${b}`)).toBeInTheDocument();
  });

  it("moves a tab onto another group's strip at the place it is dropped, and reorders along its own strip", async () => {
    const { a, b, c, right } = await splitThree();
    render(<AgentTabsHost />);

    drag(a, 900, 18);
    expect(landing()?.style).toMatchObject({ left: "641px", top: "4px", width: "128px", height: "28px" });
    fireEvent.pointerUp(window);
    expect(shape()).toEqual([[b], [c, a]]);
    expect(store().activeTabId(PROJECT)).toBe(a);

    drag(a, 505, 18);
    expect(landing()).toBeNull();
    expect(document.querySelector("[data-reorder-drop]")).not.toBeNull();
    fireEvent.pointerUp(window);
    expect(shape()).toEqual([[b], [a, c]]);

    drag(b, 750, 400);
    expect(landing()?.style.left).toBe("505px");
    fireEvent.pointerUp(window);
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();
    expect(shape()).toEqual([[a, c, b]]);
    expect(right).not.toBe(FIRST_GROUP);
    expect([mounts.get(a), mounts.get(b), mounts.get(c)]).toEqual([1, 1, 1]);
  });

  it("removes a group when its last tab closes and gives its room to the other group", async () => {
    const { a, b, right } = await splitThree();
    render(<AgentTabsHost />);

    const strip = document.querySelector<HTMLElement>(`[data-dock-strip="${right}"]`);
    fireEvent.click(within(strip as HTMLElement).getByTestId("agent-tab-close"));

    expect(bars()).toHaveLength(1);
    expect(shape()).toEqual([[a, b]]);
    expect(screen.getByTestId("research-assistant")).toBe(panel(b));
    expect(panel(b).style.left).toBe("");
  });

  it("sends New chat and conversations opened from History to the group the user last clicked", async () => {
    const { a, b, c, right } = await splitThree();
    render(<AgentTabsHost />);

    fireEvent.pointerDown(screen.getByTestId(`content-${b}`));
    expect(store().activeTabId(PROJECT)).toBe(b);
    act(() => {
      store().showConversation(PROJECT, { kind: "builtin", chatId: "chat_9" });
    });
    expect(store().tabs(PROJECT).find((tab) => tab.id === b)?.conversation).toEqual({ kind: "builtin", chatId: "chat_9" });
    expect(shape()).toEqual([[a, b], [c]]);

    const strip = document.querySelector<HTMLElement>(`[data-dock-strip="${right}"]`) as HTMLElement;
    fireEvent.click(within(strip).getByRole("button", { name: enAi.tabs.newTab }));
    const opened = store().activeTabId(PROJECT);
    expect(shape()).toEqual([[a, b], [c, opened]]);

    fireEvent.focus(screen.getByTestId(`content-${b}`));
    expect(store().activeTabId(PROJECT)).toBe(b);
  });

  it("puts the sidebar toggle on the top left strip and the pane's actions once, on the top right strip", async () => {
    const { b, c, right } = await splitThree();
    useSettingsStore.setState({ workspaceHidden: true });
    const actions = [
      { id: "history", label: enAi.header.chatHistory, icon: History, onSelect: vi.fn() },
      { id: "settings", label: enAi.header.settings, icon: Settings2, onSelect: vi.fn() },
    ];
    act(() => {
      useAgentTabChrome.setState({
        byTab: {
          [c]: { header: { title: "Right", untitledLabel: "", menu: [], actions }, logo: null, working: false, owner: {} },
          [b]: { header: { title: "Left", untitledLabel: "", menu: [], actions: [] }, logo: null, working: false, owner: {} },
        },
      });
    });
    render(<AgentTabsHost sidebarToggle />);

    const [left, rightBar] = bars();
    expect(rightBar).toHaveAttribute("data-dock-strip", right);
    expect(within(left).getByRole("button", { name: /sidebar/i })).toBeInTheDocument();
    expect(within(rightBar).queryByRole("button", { name: /sidebar/i })).toBeNull();
    expect(screen.getAllByTestId("assistant-header-actions")).toHaveLength(1);
    expect(within(rightBar).getByTestId("assistant-header-actions")).toBeInTheDocument();
  });

  it("splits a tab right or down from its menu when its group has another tab and the room", async () => {
    const [a, b] = twoTabs();
    render(<AgentTabsHost />);

    fireEvent.contextMenu(screen.getByRole("tab", { name: new RegExp(enAi.tabs.untitled), selected: true }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: enAi.tabs.splitDown })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: enAi.tabs.splitRight }));

    await waitFor(() => expect(bars()).toHaveLength(2));
    expect(direction()).toBe("row");
    expect(shape()).toEqual([[a], [b]]);
  });

  it("greys out Split right with its reason when the pane is too narrow, and still splits down", async () => {
    const [c, d] = twoTabs();
    single(500, 700);
    render(<AgentTabsHost />);

    fireEvent.contextMenu(screen.getByRole("tab", { selected: true }));
    const narrow = await screen.findByRole("menu");
    const right = within(narrow).getByTestId("agent-tab-split-right");
    expect(right).toHaveAttribute("aria-disabled", "true");
    expect(right).toHaveTextContent(enAi.tabs.splitRight);
    expect(right).toHaveTextContent(enCommon.paneSplit.needsWidth);
    fireEvent.click(right);
    expect(bars()).toHaveLength(1);

    const down = within(narrow).getByTestId("agent-tab-split-down");
    expect(down).not.toHaveAttribute("aria-disabled");
    expect(down).not.toHaveTextContent(enCommon.paneSplit.needsHeight);
    fireEvent.click(down);
    await waitFor(() => expect(bars()).toHaveLength(2));
    expect(direction()).toBe("column");
    expect(shape()).toEqual([[c], [d]]);
  });

  it("greys out Split down with its reason when the pane is too short", async () => {
    twoTabs();
    single(1000, 300);
    render(<AgentTabsHost />);

    fireEvent.contextMenu(screen.getByRole("tab", { selected: true }));
    const menu = await screen.findByRole("menu");
    const down = within(menu).getByTestId("agent-tab-split-down");
    expect(down).toHaveAttribute("aria-disabled", "true");
    expect(down).toHaveTextContent(enCommon.paneSplit.needsHeight);
    expect(within(menu).getByTestId("agent-tab-split-right")).not.toHaveAttribute("aria-disabled");
    fireEvent.click(down);
    expect(bars()).toHaveLength(1);
  });

  it("offers no split for a group's only tab", async () => {
    render(<AgentTabsHost />);

    fireEvent.contextMenu(screen.getByRole("tab", { selected: true }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: enAi.tabs.splitRight })).toBeNull();
    expect(within(menu).queryByRole("menuitem", { name: enAi.tabs.splitDown })).toBeNull();
  });
});
