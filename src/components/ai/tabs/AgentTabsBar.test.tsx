// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BarChart3, Download, History, PictureInPicture2, Plus, Settings2, Trash2, Wrench } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantHeaderModel, HeaderAction } from "@/components/ai/assistant-contracts";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import type { DraftAttachment } from "@/components/ai/composer/types";
import { useChatTreesStore } from "@/store/chat-trees";
import { useComposerDrafts } from "@/store/composer-drafts";
import { type AgentTabChrome, stopAgentTab, takeAgentTabComposerFocus, useAgentTabChrome } from "./agent-tab-frame";
import { agentTabKeys, type AgentTabKeys } from "./agent-tab-keys";
import { holdAgentTab, selectActiveAgentTabId, selectAgentTabs, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { AgentTabsBar } from "./AgentTabsBar";

vi.mock("./agent-tab-frame", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agent-tab-frame")>()),
  stopAgentTab: vi.fn(),
}));

const PROJECT = "paper";
const MORE = enShell.toolbar.moreActions;
const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

function action(id: string, label: string, icon = Plus): HeaderAction {
  return { id, label, icon, onSelect: vi.fn() };
}

function header(over: Partial<AssistantHeaderModel> = {}): AssistantHeaderModel {
  return {
    title: "Draft review",
    untitledLabel: enAi.history.untitled,
    onRename: vi.fn(),
    menu: [
      { id: "export", label: enAi.conversation.exportChat, icon: Download, onSelect: vi.fn() },
      { id: "delete", label: enAi.history.deleteTitle, icon: Trash2, onSelect: vi.fn(), destructive: true },
    ],
    actions: [
      action("new-chat", enAi.header.newChat),
      action("history", enAi.header.chatHistory, History),
      action("float", enAi.shell.float, PictureInPicture2),
      action("tools", "Tools", Wrench),
      action("usage-report", enAi.header.usageReport, BarChart3),
      action("settings", enAi.header.settings, Settings2),
    ],
    ...over,
  };
}

function publish(tabId: string, chrome: Partial<AgentTabChrome> = {}) {
  act(() => {
    useAgentTabChrome.setState((state) => ({
      byTab: {
        ...state.byTab,
        [tabId]: { header: header(), logo: <span data-testid={`logo-${tabId}`} />, working: false, owner: {}, ...chrome },
      },
    }));
  });
}

function Bar({
  sidebarToggle = false,
  onHold,
}: Readonly<{ sidebarToggle?: boolean; onHold?: (tabId: string | null) => void }>) {
  const tabs = useAgentTabs(selectAgentTabs(PROJECT));
  const activeId = useAgentTabs(selectActiveAgentTabId(PROJECT));
  return <AgentTabsBar projectId={PROJECT} tabs={tabs} activeId={activeId} sidebarToggle={sidebarToggle} onHold={onHold} />;
}

function tabIds(): string[] {
  return useAgentTabs.getState().tabs(PROJECT).map((tab) => tab.id);
}

function tabNamed(name: string): HTMLElement {
  return screen.getByRole("tab", { name: new RegExp(name) });
}

beforeEach(() => {
  localStorage.clear();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  useAgentTabChrome.setState({ byTab: {} });
  useComposerDrafts.setState({ drafts: {} });
  vi.mocked(stopAgentTab).mockClear();
});

afterEach(() => {
  if (clientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
});

describe("AgentTabsBar", () => {
  it("draws each tab as a pill with its logo and title, and a bot and New chat for an empty one", () => {
    const [first] = tabIds();
    publish(first);
    const second = useAgentTabs.getState().openTab(PROJECT).id;

    render(<Bar />);

    const tablist = screen.getByRole("tablist", { name: enAi.tabs.list });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Draft review", enAi.tabs.untitled]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-controls", `agent-tab-panel-${second}`);
    expect(within(tabs[0]).getByTestId(`logo-${first}`)).toBeInTheDocument();
    expect(tabs[1].querySelector("svg.lucide-bot")).not.toBeNull();
    expect(tabs[0].parentElement).toHaveClass("rounded-full", "h-7");
    expect(tabs[1].parentElement).toHaveClass("bg-accent");
  });

  it("falls back to the saved title and the agent's logo for a tab that is not mounted", () => {
    const [first] = tabIds();
    useAgentTabs.getState().updateTab(PROJECT, first, {
      conversation: { kind: "acp", sessionId: "s-1", agentId: "codex" },
      title: "Saved title",
    });

    render(<Bar />);

    expect(screen.getByRole("tab", { name: /Saved title/ })).toBeInTheDocument();
    expect(screen.queryByTestId(`logo-${first}`)).toBeNull();
  });

  it("selects a tab on click and moves between tabs with the arrow keys, Home and End", async () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    const third = useAgentTabs.getState().openTab(PROJECT).id;
    render(<Bar />);

    fireEvent.click(screen.getAllByRole("tab")[0]);
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(first);

    fireEvent.keyDown(screen.getAllByRole("tab")[0], { key: "ArrowRight" });
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(second);
    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "End" });
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(third);
    fireEvent.keyDown(screen.getAllByRole("tab")[2], { key: "ArrowRight" });
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(first);
    fireEvent.keyDown(screen.getAllByRole("tab")[0], { key: "ArrowLeft" });
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(third);
    fireEvent.keyDown(screen.getAllByRole("tab")[2], { key: "Home" });
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(first);
    await waitFor(() => expect(screen.getAllByRole("tab")[0]).toHaveFocus());
    expect(screen.getAllByRole("tab")[0]).toHaveAttribute("tabindex", "0");
    expect(screen.getAllByRole("tab")[1]).toHaveAttribute("tabindex", "-1");
  });

  it("reorders tabs with Alt and the arrow keys", () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    render(<Bar />);

    fireEvent.keyDown(screen.getAllByRole("tab")[0], { key: "ArrowRight", altKey: true });

    expect(tabIds()).toEqual([second, first]);
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(second);
  });

  it("renames the conversation in place on double click and on F2", async () => {
    const [first] = tabIds();
    const rename = vi.fn();
    publish(first, { header: header({ onRename: rename }) });
    render(<Bar />);

    fireEvent.doubleClick(tabNamed("Draft review"));
    const field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.change(field, { target: { value: "  Methods pass  " } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(rename).toHaveBeenCalledWith("Methods pass");
    await waitFor(() => expect(tabNamed("Draft review")).toHaveFocus());

    fireEvent.keyDown(tabNamed("Draft review"), { key: "F2" });
    const again = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(rename).toHaveBeenCalledOnce();
  });

  it("does not rename a tab that has no conversation yet", () => {
    const [first] = tabIds();
    publish(first, { header: header({ title: null, onRename: undefined }) });
    render(<Bar />);

    fireEvent.doubleClick(screen.getByRole("tab"));
    fireEvent.keyDown(screen.getByRole("tab"), { key: "F2" });

    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("closes an idle tab at once, by its x, the Delete key or a middle click", () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    const third = useAgentTabs.getState().openTab(PROJECT).id;
    render(<Bar />);

    const closeLabel = enAi.tabs.close.replace("{{title}}", enAi.tabs.untitled);
    fireEvent.click(screen.getAllByRole("button", { name: closeLabel })[2]);
    expect(tabIds()).toEqual([first, second]);

    const remaining = tabIds();
    fireEvent.keyDown(screen.getAllByRole("tab")[0], { key: "Delete" });
    expect(tabIds()).toEqual(remaining.slice(1));

    fireEvent.mouseDown(screen.getAllByRole("tab")[0].parentElement as HTMLElement, { button: 1 });
    fireEvent(screen.getAllByRole("tab")[0].parentElement as HTMLElement, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(tabIds()).toHaveLength(1);
    expect([first, second, third]).not.toContain(tabIds()[0]);
  });

  it("asks before closing a running tab, and stopping closes it", async () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    act(() => useAgentTabStatus.getState().report(second, { running: true }));
    render(<Bar />);
    expect(screen.getAllByRole("tab")[1]).toHaveTextContent(enAi.tabs.running);

    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "Delete" });
    const dialog = await screen.findByRole("alertdialog", { name: enAi.tabs.closeRunning.title });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(tabIds()).toEqual([first, second]);
    expect(stopAgentTab).not.toHaveBeenCalled();

    publish(first, { working: true });
    fireEvent.keyDown(screen.getAllByRole("tab")[0], { key: "Delete" });
    const again = await screen.findByRole("alertdialog", { name: enAi.tabs.closeRunning.title });
    fireEvent.click(within(again).getByRole("button", { name: enAi.tabs.closeRunning.confirm }));

    expect(stopAgentTab).toHaveBeenCalledWith(first);
    expect(tabIds()).toEqual([second]);
  });

  it("asks before closing a tab whose agent is still starting, and stopping closes it", async () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    act(() => void holdAgentTab(second));
    render(<Bar />);

    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "Delete" });
    const dialog = await screen.findByRole("alertdialog", { name: enAi.tabs.closeRunning.title });
    fireEvent.click(within(dialog).getByRole("button", { name: enAi.tabs.closeRunning.confirm }));

    expect(stopAgentTab).toHaveBeenCalledWith(second);
    expect(tabIds()).toEqual([first]);
    await waitFor(() => expect(screen.getByRole("tab")).toHaveFocus());
  });

  it.each([
    ["typed text in Oleafly Agent", (keys: AgentTabKeys) => useComposerDrafts.getState().setText(keys.draftId, "Half a thought")],
    ["typed text for a CLI agent", (keys: AgentTabKeys) => useComposerDrafts.getState().setText(`${keys.acpSlot}:acp:codex`, "Half a thought")],
    ["an attachment", (keys: AgentTabKeys) => useComposerDrafts.getState().addAttachments(`${keys.acpSlot}:acp:codex:s1`, [{ id: "a" } as DraftAttachment])],
    ["added context", (keys: AgentTabKeys) => useComposerDrafts.getState().addContext(keys.draftId, [{ id: "n", kind: "note", refId: "n", label: "Note" }])],
  ])("asks before closing an idle tab with %s that was not sent", async (_what, write) => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT);
    write(agentTabKeys(second));
    render(<Bar />);

    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "Delete" });
    const dialog = await screen.findByRole("alertdialog", { name: enAi.tabs.closeDraft.title });
    expect(dialog).toHaveTextContent(enAi.tabs.closeDraft.description);
    fireEvent.click(within(dialog).getByRole("button", { name: enCommon.actions.cancel }));
    expect(tabIds()).toEqual([first, second.id]);

    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "Delete" });
    const again = await screen.findByRole("alertdialog", { name: enAi.tabs.closeDraft.title });
    fireEvent.click(within(again).getByRole("button", { name: enAi.tabs.closeTab }));
    expect(stopAgentTab).not.toHaveBeenCalled();
    expect(tabIds()).toEqual([first]);
  });

  it("closes a tab at once when its message box holds only spaces, or the draft is another tab's or a saved chat's", () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT);
    const drafts = useComposerDrafts.getState();
    drafts.setText(agentTabKeys(second).draftId, "  \n");
    drafts.setText(agentTabKeys({ id: first, projectId: PROJECT }).draftId, "In the first tab");
    drafts.setText(`${PROJECT}:builtin:chat-1`, "In a saved chat");
    render(<Bar />);

    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "Delete" });
    expect(tabIds()).toEqual([first]);
  });

  it("moves focus to the tab that is active after a close, from the keyboard, the x and the menu", async () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    const third = useAgentTabs.getState().openTab(PROJECT).id;
    publish(third, { header: header({ title: "Third" }) });
    render(<Bar />);

    fireEvent.keyDown(tabNamed("Third"), { key: "Delete" });
    expect(tabIds()).toEqual([first, second]);
    await waitFor(() => expect(screen.getAllByRole("tab")[1]).toHaveFocus());

    const closeLabel = enAi.tabs.close.replace("{{title}}", enAi.tabs.untitled);
    fireEvent.click(screen.getAllByRole("button", { name: closeLabel })[1]);
    expect(tabIds()).toEqual([first]);
    await waitFor(() => expect(screen.getByRole("tab")).toHaveFocus());

    let fourth = "";
    act(() => {
      fourth = useAgentTabs.getState().openTab(PROJECT).id;
    });
    fireEvent.contextMenu(screen.getAllByRole("tab")[1]);
    fireEvent.click(await screen.findByRole("menuitem", { name: enAi.tabs.closeTab }));
    expect(tabIds()).not.toContain(fourth);
    await waitFor(() => expect(screen.getByRole("tab")).toHaveFocus());
  });

  it("holds the tab whose menu or rename field is open, so its conversation can answer", async () => {
    const [first] = tabIds();
    const second = useAgentTabs.getState().openTab(PROJECT).id;
    publish(first);
    const onHold = vi.fn();
    render(<Bar onHold={onHold} />);
    expect(onHold).toHaveBeenLastCalledWith(null);

    fireEvent.contextMenu(screen.getAllByRole("tab")[1]);
    await screen.findByRole("menu");
    expect(onHold).toHaveBeenLastCalledWith(second);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(onHold).toHaveBeenLastCalledWith(null));

    fireEvent.doubleClick(tabNamed("Draft review"));
    const field = await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel });
    expect(onHold).toHaveBeenLastCalledWith(first);
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(onHold).toHaveBeenLastCalledWith(null));
  });

  it("shows an amber dot while a tab waits for approval", () => {
    const [first] = tabIds();
    render(<Bar />);
    expect(screen.queryByTestId("agent-tab-approval")).toBeNull();

    act(() => useAgentTabStatus.getState().report(first, { approval: true }));

    expect(screen.getByTestId("agent-tab-approval")).toHaveTextContent(enAi.approvalRow.waiting);
    expect(screen.getByTestId("agent-tab-approval").querySelector(".bg-amber-500")).not.toBeNull();
  });

  it("opens a menu on right click with Rename, the conversation's items and Close tab", async () => {
    const [first] = tabIds();
    const conversation = header();
    publish(first, { header: conversation });
    useAgentTabs.getState().openTab(PROJECT);
    render(<Bar />);

    fireEvent.contextMenu(tabNamed("Draft review"));
    const menu = await screen.findByRole("menu", { name: enAi.acp.header.menu });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Rename",
      enAi.conversation.exportChat,
      enAi.history.deleteTitle,
      `${enAi.tabs.splitRight}${enCommon.paneSplit.needsWidth}`,
      `${enAi.tabs.splitDown}${enCommon.paneSplit.needsHeight}`,
      enAi.tabs.closeTab,
    ]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: enAi.conversation.exportChat }));
    expect(conversation.menu[0].onSelect).toHaveBeenCalledOnce();

    fireEvent.contextMenu(tabNamed("Draft review"));
    fireEvent.click(await screen.findByRole("menuitem", { name: enAi.tabs.closeTab }));
    expect(tabIds()).not.toContain(first);
  });

  it("starts a rename from the menu", async () => {
    const [first] = tabIds();
    publish(first);
    render(<Bar />);

    fireEvent.contextMenu(tabNamed("Draft review"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));

    expect(await screen.findByRole("textbox", { name: enAi.acp.history.renameLabel })).toHaveValue("Draft review");
  });

  it("opens a new tab with + and asks its message box for focus", async () => {
    render(<Bar />);

    fireEvent.click(screen.getByRole("button", { name: enAi.tabs.newTab }));

    expect(tabIds()).toHaveLength(2);
    expect(useAgentTabs.getState().activeTabId(PROJECT)).toBe(tabIds()[1]);
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(screen.getAllByRole("tab")[1]).not.toHaveFocus();
    expect(takeAgentTabComposerFocus(tabIds()[0])).toBe(false);
    expect(takeAgentTabComposerFocus(tabIds()[1])).toBe(true);
    expect(takeAgentTabComposerFocus(tabIds()[1])).toBe(false);
  });

  it("gives a tab opened with + its own tree while another tab's conversation uses the checkout", () => {
    const [first] = useAgentTabs.getState().tabs(PROJECT);
    render(<Bar />);
    fireEvent.click(screen.getByRole("button", { name: enAi.tabs.newTab }));
    expect(useAgentTabs.getState().tabs(PROJECT)[1].tree).toEqual({ mode: "checkout" });

    act(() => useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "c1" } }));
    useChatTreesStore.setState({ worktrees: { [PROJECT]: true } });
    fireEvent.click(screen.getByRole("button", { name: enAi.tabs.newTab }));
    expect(useAgentTabs.getState().tabs(PROJECT)[2].tree).toEqual({ mode: "worktree", treeId: null });

    useChatTreesStore.setState({ worktrees: { [PROJECT]: false } });
    fireEvent.click(screen.getByRole("button", { name: enAi.tabs.newTab }));
    expect(useAgentTabs.getState().tabs(PROJECT)[3].tree).toEqual({ mode: "copy", treeId: null });
  });

  it("shows the active tab's pane actions without its own New chat", () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 800 });
    const [first] = tabIds();
    const conversation = header();
    publish(first, { header: conversation });
    render(<Bar />);

    const actions = screen.getByTestId("assistant-header-actions");
    expect(within(actions).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      enAi.header.chatHistory,
      enAi.shell.float,
      "Tools",
      enAi.header.usageReport,
      enAi.header.settings,
    ]);
    expect(screen.getAllByRole("button", { name: enAi.header.newChat })).toHaveLength(1);
    fireEvent.click(within(actions).getByRole("button", { name: enAi.header.chatHistory }));
    expect(conversation.actions[1].onSelect).toHaveBeenCalledOnce();
  });

  it("folds the pane actions into More when the row is short", () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.testid === "assistant-header-actions" ? 60 : 0;
      },
    });
    const [first] = tabIds();
    publish(first);
    render(<Bar />);

    fireEvent.click(screen.getByRole("button", { name: MORE }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").length).toBeGreaterThan(1);
    expect(screen.getByTestId("assistant-header-actions").style.minWidth).toContain("calc(100% - 10.25rem)");
  });

  it("folds every pane action into More before the strip loses room for one tab and the new tab button, however many tabs are open", () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.testid === "assistant-header-actions" ? 40 : 0;
      },
    });
    useAgentTabs.getState().openTab(PROJECT);
    useAgentTabs.getState().openTab(PROJECT);
    publish(useAgentTabs.getState().activeTabId(PROJECT));
    render(<Bar sidebarToggle />);

    const actions = screen.getByTestId("assistant-header-actions");
    expect(within(actions).getAllByRole("button")).toHaveLength(1);
    expect(actions.style.minWidth).toContain("max(1.75rem, calc(100% - 12.25rem))");
    fireEvent.click(within(actions).getByRole("button", { name: MORE }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      enAi.header.chatHistory,
      enAi.shell.float,
      "Tools",
      enAi.header.usageReport,
      enAi.header.settings,
    ]);
  });

  it("keeps every tab at a readable width, from 8rem to 12rem, whether it is active or not", () => {
    useAgentTabs.getState().openTab(PROJECT);
    useAgentTabs.getState().openTab(PROJECT);
    render(<Bar />);

    const strip = screen.getByRole("tablist");
    expect(strip.getAttribute("style")).toBeNull();
    const pills = screen.getAllByRole("tab").map((tab) => tab.parentElement as HTMLElement);
    expect(pills).toHaveLength(3);
    for (const pill of pills) expect(pill).toHaveClass("min-w-32", "max-w-48", "shrink-0");
    for (const tab of screen.getAllByRole("tab")) expect(tab).toHaveTextContent(enAi.tabs.untitled);
  });

  it("scrolls the strip sideways when the tabs do not fit and keeps the new tab button after it", () => {
    render(<Bar />);

    const strip = screen.getByRole("tablist");
    expect(strip).toHaveClass("overflow-x-auto", "min-w-0", "shrink", "sideways-fade");
    const plus = screen.getByRole("button", { name: enAi.tabs.newTab });
    expect(strip.compareDocumentPosition(plus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip).not.toContainElement(plus);
    expect(plus).toHaveClass("shrink-0");
  });

  it("brings the active tab into view when it is created and when another one becomes active", async () => {
    const reveal = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      reveal(this.hasAttribute("data-active-tab") ? this.querySelector("[role='tab']")?.id : null);
    };
    try {
      const [first] = tabIds();
      render(<Bar />);
      reveal.mockClear();

      fireEvent.click(screen.getByRole("button", { name: enAi.tabs.newTab }));
      const second = tabIds()[1];
      await waitFor(() => expect(reveal).toHaveBeenLastCalledWith(`agent-tab-${second}`));

      fireEvent.click(screen.getAllByRole("tab")[0]);
      await waitFor(() => expect(reveal).toHaveBeenLastCalledWith(`agent-tab-${first}`));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("puts the active tab's tour marks on the bar", () => {
    const [first] = tabIds();
    publish(first, { barData: { "data-tour": "ai-assistant-header", "data-tour-ready": "true" } });
    render(<Bar />);

    const bar = screen.getByTestId("agent-tabs-bar");
    expect(bar).toHaveAttribute("data-tour", "ai-assistant-header");
    expect(bar).toHaveAttribute("data-tour-ready", "true");
  });

  it("draws the sidebar toggle at the far left only when asked", () => {
    const { rerender } = render(<Bar />);
    expect(screen.queryByRole("button", { name: enShell.dock.sidebar.hide })).toBeNull();
    expect(screen.queryByRole("button", { name: enShell.dock.sidebar.show })).toBeNull();

    rerender(<Bar sidebarToggle />);

    const bar = screen.getByTestId("agent-tabs-bar");
    const toggle = within(bar).getByRole("button", { name: /sidebar/ });
    expect(bar.firstElementChild).toContainElement(toggle);
  });
});
