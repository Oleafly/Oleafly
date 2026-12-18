// @vitest-environment jsdom
import { FIRST_GROUP, groupsOf } from "@oleafly/workspace/layout";
import { moveTab, tabGroups } from "@oleafly/workspace/tab-groups";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AgentConversationRef,
  type AgentTab,
  agentLayoutStorageKey,
  agentTabStatus,
  agentTabHeld,
  conversationKey,
  holdAgentTab,
  IDLE_AGENT_TAB,
  onAgentTabClosed,
  sameConversation,
  selectActiveAgentTab,
  selectActiveAgentTabId,
  selectAgentTabGroups,
  selectAgentTabs,
  selectShownAgentTabIds,
  useAgentTabs,
  useAgentTabStatus,
} from "./agent-tabs";
import { loadAgentTabGroups } from "./load-agent-tab-groups";

const PROJECT = "paper";
const CHAT: AgentConversationRef = { kind: "builtin", chatId: "chat_1" };
const SESSION: AgentConversationRef = { kind: "acp", sessionId: "s-1", agentId: "codex" };

function store() {
  return useAgentTabs.getState();
}

function saved(projectId = PROJECT): { v: number; active: string; tabs: Record<string, unknown>[]; groups?: unknown } {
  return JSON.parse(localStorage.getItem(agentLayoutStorageKey(projectId)) ?? "null");
}

function ids(projectId: string | null = PROJECT): string[] {
  return store().tabs(projectId).map((tab) => tab.id);
}

beforeEach(() => {
  localStorage.clear();
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a project's agent tabs", () => {
  it("starts with one built-in tab in the checkout and saves it, so its id survives a reload", () => {
    const [tab] = store().tabs(PROJECT);

    expect(tab).toMatchObject({
      projectId: PROJECT,
      runtime: "builtin",
      agentId: null,
      conversation: null,
      title: null,
      view: "chat",
      tree: { mode: "checkout" },
    });
    expect(store().activeTabId(PROJECT)).toBe(tab.id);
    expect(saved()).toMatchObject({ v: 2, active: tab.id, tabs: [{ id: tab.id }] });
    expect(saved().tabs[0]).not.toHaveProperty("projectId");
    expect(saved()).not.toHaveProperty("groups");

    useAgentTabs.setState({ layouts: {} });
    expect(store().tabs(PROJECT)[0].id).toBe(tab.id);
    expect(store().tabs(PROJECT)).toBe(store().tabs(PROJECT));
  });

  it("keeps one built-in tab in memory with no project open", () => {
    const first = store().tabs(null);

    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ projectId: null, runtime: "builtin" });
    expect(store().tabs(null)).toBe(first);
    store().openTab(null);
    expect(ids(null)).toHaveLength(2);
    expect(Object.keys(localStorage).filter((key) => key.startsWith("oleafly.assistant.layout"))).toEqual([]);
  });

  it("opens a tab at the end, makes it active and carries the active tab's runtime", () => {
    const [first] = ids();
    store().updateTab(PROJECT, first, { runtime: "acp", agentId: "codex" });

    const opened = store().openTab(PROJECT);

    expect(ids()).toEqual([first, opened.id]);
    expect(store().activeTabId(PROJECT)).toBe(opened.id);
    expect(opened).toMatchObject({ runtime: "acp", agentId: "codex", conversation: null });
    expect(saved().active).toBe(opened.id);
    expect(store().openTab(PROJECT, { runtime: "builtin" })).toMatchObject({ runtime: "builtin", agentId: null });
    expect(store().openTab(PROJECT, { tree: { mode: "worktree", treeId: null } }).tree).toEqual({ mode: "worktree", treeId: null });
  });

  it("closes a tab, moves to its neighbour and tells listeners so they can release its scope", () => {
    const [first] = ids();
    const second = store().openTab(PROJECT).id;
    const third = store().openTab(PROJECT).id;
    const closed: AgentTab[] = [];
    const lasts: boolean[] = [];
    const stop = onAgentTabClosed((tab, last) => {
      closed.push(tab);
      lasts.push(last);
    });
    useAgentTabStatus.getState().report(second, { running: true });

    store().activateTab(PROJECT, second);
    store().closeTab(PROJECT, second);

    expect(ids()).toEqual([first, third]);
    expect(store().activeTabId(PROJECT)).toBe(third);
    expect(closed.map((tab) => tab.id)).toEqual([second]);
    expect(agentTabStatus(useAgentTabStatus.getState(), second)).toBe(IDLE_AGENT_TAB);

    store().closeTab(PROJECT, first);
    expect(store().activeTabId(PROJECT)).toBe(third);
    stop();
    store().closeTab(PROJECT, "missing");
    expect(closed).toHaveLength(2);
    expect(lasts).toEqual([false, false]);
  });

  it("replaces the last tab with a fresh one of the same runtime when it closes, and says it was the last", () => {
    const [only] = ids();
    store().updateTab(PROJECT, only, { conversation: SESSION });
    const lasts: boolean[] = [];
    const stop = onAgentTabClosed((_tab, last) => lasts.push(last));

    store().closeTab(PROJECT, only);
    stop();

    const [fresh] = store().tabs(PROJECT);
    expect(fresh.id).not.toBe(only);
    expect(fresh).toMatchObject({ runtime: "acp", agentId: "codex", conversation: null });
    expect(store().activeTabId(PROJECT)).toBe(fresh.id);
    expect(lasts).toEqual([true]);
  });

  it("moves a tab to a new place and clamps the index", () => {
    const [a] = ids();
    const b = store().openTab(PROJECT).id;
    const c = store().openTab(PROJECT).id;

    store().moveTab(PROJECT, c, 0);
    expect(ids()).toEqual([c, a, b]);
    store().moveTab(PROJECT, c, 99);
    expect(ids()).toEqual([a, b, c]);
    store().moveTab(PROJECT, a, -4);
    expect(ids()).toEqual([a, b, c]);
    store().moveTab(PROJECT, "missing", 1);
    expect(saved().tabs.map((tab) => tab.id)).toEqual([a, b, c]);
  });

  it("patches a tab, keeps the runtime in step with its conversation and skips no-op writes", () => {
    const [id] = ids();
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    store().updateTab(PROJECT, id, { title: "Abstract pass" });
    expect(store().tabs(PROJECT)[0].title).toBe("Abstract pass");
    store().updateTab(PROJECT, id, { title: "Abstract pass" });
    expect(setItem).toHaveBeenCalledTimes(1);

    store().updateTab(PROJECT, id, { conversation: SESSION });
    expect(store().tabs(PROJECT)[0]).toMatchObject({ runtime: "acp", agentId: "codex", title: null });

    store().updateTab(PROJECT, id, { runtime: "builtin" });
    expect(store().tabs(PROJECT)[0]).toMatchObject({ runtime: "builtin", agentId: null, conversation: null });

    store().updateTab(PROJECT, id, { conversation: CHAT, title: "Kept" });
    expect(store().tabs(PROJECT)[0]).toMatchObject({ conversation: CHAT, title: "Kept" });
    const before = useAgentTabs.getState().layouts;
    store().updateTab(PROJECT, id, { conversation: { kind: "builtin", chatId: "chat_1" }, tree: { mode: "checkout" } });
    expect(useAgentTabs.getState().layouts).toBe(before);
    store().updateTab(PROJECT, "missing", { title: "x" });
    expect(useAgentTabs.getState().layouts).toBe(before);
  });

  it("goes back to the chat when a tab's conversation changes, unless the change says which view to show", () => {
    const [id] = ids();
    store().updateTab(PROJECT, id, { conversation: CHAT });
    store().showDiff(PROJECT, id);
    store().updateTab(PROJECT, id, { title: "Renamed" });
    store().updateTab(PROJECT, id, { conversation: { ...CHAT } as AgentConversationRef, tree: { mode: "copy", treeId: null } });
    expect(store().tabs(PROJECT)[0].view).toBe("diff");

    store().updateTab(PROJECT, id, { conversation: null });
    expect(store().tabs(PROJECT)[0].view).toBe("chat");

    store().updateTab(PROJECT, id, { conversation: SESSION, view: "diff" });
    expect(store().tabs(PROJECT)[0].view).toBe("diff");
    store().updateTab(PROJECT, id, { runtime: "builtin" });
    expect(store().tabs(PROJECT)[0]).toMatchObject({ conversation: null, view: "chat" });
  });

  it("focuses the tab that already shows a conversation instead of opening it twice", () => {
    const [first] = ids();
    store().updateTab(PROJECT, first, { conversation: CHAT });
    const second = store().openTab(PROJECT).id;

    const shown = store().showConversation(PROJECT, { kind: "builtin", chatId: "chat_1" });

    expect(shown.id).toBe(first);
    expect(store().activeTabId(PROJECT)).toBe(first);
    expect(ids()).toEqual([first, second]);
    expect(store().tabForConversation(PROJECT, CHAT)?.id).toBe(first);
    expect(store().tabForConversation(PROJECT, SESSION)).toBeNull();
  });

  it("opens a conversation in the current tab, switching its runtime, or in a new tab when asked", () => {
    const [first] = ids();
    store().updateTab(PROJECT, first, { title: "Old", view: "diff" });

    const shown = store().showConversation(PROJECT, SESSION);
    expect(shown).toMatchObject({ id: first, runtime: "acp", agentId: "codex", conversation: SESSION, title: null, view: "chat" });

    const opened = store().showConversation(PROJECT, CHAT, { newTab: true });
    expect(opened.id).not.toBe(first);
    expect(opened).toMatchObject({ runtime: "builtin", conversation: CHAT });
    expect(store().activeTabId(PROJECT)).toBe(opened.id);
  });

  it("opens a conversation in a new tab when the current tab already shows another one", () => {
    const [first] = ids();
    store().updateTab(PROJECT, first, { conversation: CHAT, title: "GLM chat" });

    const shown = store().showConversation(PROJECT, SESSION);

    expect(shown.id).not.toBe(first);
    expect(shown).toMatchObject({ runtime: "acp", agentId: "codex", conversation: SESSION });
    expect(store().activeTabId(PROJECT)).toBe(shown.id);
    expect(store().tabs(PROJECT)[0]).toMatchObject({ id: first, runtime: "builtin", conversation: CHAT, title: "GLM chat" });
    expect(store().showConversation(PROJECT, CHAT).id).toBe(first);
    expect(ids()).toEqual([first, shown.id]);
  });

  it("opens a conversation in a new tab while a new chat in the current tab runs, waits for approval or holds a queued message", () => {
    for (const status of [{ running: true }, { approval: true }, { queued: true }]) {
      localStorage.clear();
      useAgentTabs.setState({ layouts: {} });
      const [busy] = ids();
      store().updateTab(PROJECT, busy, { title: "Running" });
      useAgentTabStatus.getState().report(busy, { running: true, approval: true, ...status });

      const shown = store().showConversation(PROJECT, SESSION);

      expect(shown.id).not.toBe(busy);
      expect(shown).toMatchObject({ runtime: "acp", conversation: SESSION, view: "chat" });
      expect(store().activeTabId(PROJECT)).toBe(shown.id);
      expect(store().tabs(PROJECT)[0]).toMatchObject({ id: busy, runtime: "builtin", conversation: null, title: "Running" });
      expect(agentTabStatus(useAgentTabStatus.getState(), busy).approval).toBe(true);
      useAgentTabStatus.setState({ byTab: {} });
    }
  });

  it("holds a tab while something starts in it, until every start let go", () => {
    const [id] = ids();
    const held = () => agentTabHeld(useAgentTabStatus.getState(), id);
    const first = holdAgentTab(id);
    const second = holdAgentTab(id);
    expect(held()).toBe(true);
    expect(store().showConversation(PROJECT, SESSION).id).not.toBe(id);
    first();
    first();
    expect(held()).toBe(true);
    second();
    expect(held()).toBe(false);

    const late = holdAgentTab(id);
    store().closeTab(PROJECT, id);
    late();
    expect(useAgentTabStatus.getState().byTab).not.toHaveProperty(id);
  });

  it("opens a tab's diff and activates the tab", () => {
    const [first] = ids();
    const second = store().openTab(PROJECT).id;

    store().showDiff(PROJECT, first);
    expect(store().tabs(PROJECT)[0]).toMatchObject({ view: "diff" });
    expect(store().activeTabId(PROJECT)).toBe(first);

    store().showDiff(PROJECT, second);
    expect(store().tabs(PROJECT)[1]).toMatchObject({ view: "diff" });
    const before = useAgentTabs.getState().layouts;
    store().showDiff(PROJECT, second);
    expect(useAgentTabs.getState().layouts).toBe(before);
    store().showDiff(PROJECT, "missing");
    expect(useAgentTabs.getState().layouts).toBe(before);
  });

  it("drops tabs whose conversation is gone and keeps the pane showing a tab", () => {
    const [first] = ids();
    store().updateTab(PROJECT, first, { conversation: CHAT });
    const second = store().openTab(PROJECT, { conversation: SESSION }).id;
    const empty = store().openTab(PROJECT).id;
    const closed: string[] = [];
    const stop = onAgentTabClosed((tab) => closed.push(tab.id));
    store().activateTab(PROJECT, second);

    store().pruneTabs(PROJECT, (ref) => ref.kind === "builtin");
    expect(ids()).toEqual([first, empty]);
    expect(store().activeTabId(PROJECT)).toBe(first);
    expect(closed).toEqual([second]);

    store().pruneTabs(PROJECT, () => true);
    expect(closed).toEqual([second]);

    store().closeTab(PROJECT, empty);
    store().pruneTabs(PROJECT, () => false);
    expect(store().tabs(PROJECT)).toHaveLength(1);
    expect(store().tabs(PROJECT)[0]).toMatchObject({ conversation: null, runtime: "builtin" });
    stop();
  });

  it("closes the tabs that showed a deleted conversation and empties the last one in place", () => {
    const [first] = ids();
    store().updateTab(PROJECT, first, { conversation: SESSION, title: "Codex chat" });
    const second = store().openTab(PROJECT, { conversation: CHAT, title: "GLM chat" }).id;
    store().activateTab(PROJECT, first);
    const closed: string[] = [];
    const stop = onAgentTabClosed((tab) => closed.push(tab.id));

    store().forgetConversation(PROJECT, SESSION);

    expect(ids()).toEqual([second]);
    expect(store().activeTabId(PROJECT)).toBe(second);
    expect(store().tabs(PROJECT)[0]).toMatchObject({ runtime: "builtin", conversation: CHAT, title: "GLM chat" });
    expect(closed).toEqual([first]);

    store().updateTab(PROJECT, second, { view: "diff" });
    store().forgetConversation(PROJECT, CHAT);
    expect(store().tabs(PROJECT)).toEqual([expect.objectContaining({ id: second, conversation: null, title: null, view: "chat" })]);
    const before = useAgentTabs.getState().layouts;
    store().forgetConversation(PROJECT, CHAT);
    expect(useAgentTabs.getState().layouts).toBe(before);
    stop();
  });

  it("restores a saved layout and repairs what it can", () => {
    localStorage.setItem(
      agentLayoutStorageKey(PROJECT),
      JSON.stringify({
        v: 1,
        active: "nope",
        tabs: [
          { id: "ta", runtime: "acp", agentId: "codex", conversation: { kind: "acp", sessionId: "s-9", agentId: "claude" }, title: "Kept", view: "diff", tree: { mode: "worktree", treeId: "tree-1" } },
          { id: "ta", runtime: "builtin" },
          { id: "bad id!" },
          { id: "tb", runtime: "nonsense", agentId: "x", conversation: { kind: "builtin" }, title: "", view: "other", tree: { mode: "copy" } },
          { id: "tc", runtime: "acp", agentId: "gemini", tree: "nope" },
          null,
        ],
      }),
    );

    const tabs = store().tabs(PROJECT);

    expect(tabs.map((tab) => tab.id)).toEqual(["ta", "tb", "tc"]);
    expect(tabs[0]).toMatchObject({
      projectId: PROJECT,
      runtime: "acp",
      agentId: "claude",
      conversation: { kind: "acp", sessionId: "s-9", agentId: "claude" },
      title: "Kept",
      view: "diff",
      tree: { mode: "worktree", treeId: "tree-1" },
    });
    expect(tabs[1]).toMatchObject({ runtime: "builtin", agentId: null, conversation: null, title: null, view: "chat", tree: { mode: "copy", treeId: null } });
    expect(tabs[2]).toMatchObject({ runtime: "acp", agentId: "gemini", tree: { mode: "checkout" } });
    expect(store().activeTabId(PROJECT)).toBe("ta");
  });

  it("starts over when the saved layout is unreadable or from another version", () => {
    localStorage.setItem(agentLayoutStorageKey(PROJECT), "{not json");
    expect(store().tabs(PROJECT)).toHaveLength(1);

    useAgentTabs.setState({ layouts: {} });
    localStorage.setItem(agentLayoutStorageKey("other"), JSON.stringify({ v: 3, active: "ta", tabs: [{ id: "ta" }] }));
    expect(store().tabs("other")[0].id).not.toBe("ta");

    localStorage.setItem(agentLayoutStorageKey("empty"), JSON.stringify({ v: 1, active: "ta", tabs: [] }));
    expect(store().tabs("empty")).toHaveLength(1);
  });

  it("reads a single-strip layout from before groups as one group and saves it in the new form", () => {
    localStorage.setItem(agentLayoutStorageKey(PROJECT), JSON.stringify({ v: 1, active: "tb", tabs: [{ id: "ta" }, { id: "tb" }] }));

    expect(ids()).toEqual(["ta", "tb"]);
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();
    expect(selectShownAgentTabIds(PROJECT)(useAgentTabs.getState())).toEqual(["tb"]);

    store().activateTab(PROJECT, "ta");
    expect(saved()).toMatchObject({ v: 2, active: "ta", tabs: [{ id: "ta" }, { id: "tb" }] });
    expect(saved()).not.toHaveProperty("groups");
  });

  it("offers selectors for the tabs, the active id and the active tab", () => {
    const opened = store().openTab(PROJECT);
    const state = useAgentTabs.getState();

    expect(selectAgentTabs(PROJECT)(state)).toBe(store().tabs(PROJECT));
    expect(selectActiveAgentTabId(PROJECT)(state)).toBe(opened.id);
    expect(selectActiveAgentTab(PROJECT)(state)).toBe(opened);
  });

  it("names conversations by kind and id", () => {
    expect(conversationKey(CHAT)).toBe("chat:chat_1");
    expect(conversationKey(SESSION)).toBe("acp:s-1");
    expect(sameConversation(SESSION, { kind: "acp", sessionId: "s-1", agentId: "other" })).toBe(true);
    expect(sameConversation(CHAT, null)).toBe(false);
    expect(sameConversation(null, null)).toBe(false);
  });
});

describe("agent tab status", () => {
  it("reports and clears what the bar shows, and ignores reports that change nothing", () => {
    const status = useAgentTabStatus.getState();
    status.report("t1", { running: true, providerId: "openai" });
    expect(agentTabStatus(useAgentTabStatus.getState(), "t1")).toEqual({
      running: true,
      approval: false,
      queued: false,
      providerId: "openai",
    });

    const before = useAgentTabStatus.getState().byTab;
    status.report("t1", { running: true, approval: undefined });
    expect(useAgentTabStatus.getState().byTab).toBe(before);

    status.clear("t1");
    expect(agentTabStatus(useAgentTabStatus.getState(), "t1")).toBe(IDLE_AGENT_TAB);
    const cleared = useAgentTabStatus.getState().byTab;
    status.clear("t1");
    expect(useAgentTabStatus.getState().byTab).toBe(cleared);
  });
});

describe("a project's agent tab groups", () => {
  let groups: Awaited<ReturnType<typeof loadAgentTabGroups>>;

  beforeAll(async () => {
    groups = await loadAgentTabGroups();
  });

  function shape(projectId: string | null = PROJECT): string[][] {
    const current = selectAgentTabGroups(projectId)(useAgentTabs.getState());
    return current ? groupsOf(current.layout.root).map((group) => group.views) : [ids(projectId)];
  }

  function shown(): readonly string[] {
    return selectShownAgentTabIds(PROJECT)(useAgentTabs.getState());
  }

  function splitThree(): { a: string; b: string; c: string; right: string } {
    const [a] = ids();
    const b = store().openTab(PROJECT).id;
    const c = store().openTab(PROJECT).id;
    groups.dockAgentTab(PROJECT, c, { groupId: FIRST_GROUP, zone: "right" });
    const right = selectAgentTabGroups(PROJECT)(useAgentTabs.getState())?.focused ?? "";
    return { a, b, c, right };
  }

  it("splits a group by moving a tab to its edge, focuses the tab there and saves the groups", () => {
    const { a, b, c, right } = splitThree();

    expect(shape()).toEqual([[a, b], [c]]);
    expect(right).not.toBe(FIRST_GROUP);
    expect(store().activeTabId(PROJECT)).toBe(c);
    expect(shown()).toEqual([b, c]);
    expect(shown()).toBe(shown());
    expect(saved()).toMatchObject({ v: 2, active: c, groups: { focused: right } });
  });

  it("splits right and down from the tab menu, only when the group keeps a tab", () => {
    const [a] = ids();
    groups.splitAgentTab(PROJECT, a, "right");
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();

    const b = store().openTab(PROJECT).id;
    groups.splitAgentTab(PROJECT, b, "bottom");
    const current = selectAgentTabGroups(PROJECT)(useAgentTabs.getState());
    expect(current?.layout.root).toMatchObject({ kind: "split", direction: "column" });
    expect(shape()).toEqual([[a], [b]]);
    expect(store().activeTabId(PROJECT)).toBe(b);
  });

  it("opens new chats and conversations in the focused group", () => {
    const { a, b, c } = splitThree();

    store().focusGroup(PROJECT, FIRST_GROUP);
    expect(store().activeTabId(PROJECT)).toBe(b);
    const d = store().openTab(PROJECT).id;
    expect(shape()).toEqual([[a, b, d], [c]]);
    expect(store().activeTabId(PROJECT)).toBe(d);

    store().showConversation(PROJECT, CHAT);
    expect(store().tabs(PROJECT).find((tab) => tab.id === d)?.conversation).toEqual(CHAT);
    expect(shape()).toEqual([[a, b, d], [c]]);

    store().focusGroup(PROJECT, "missing");
    expect(store().activeTabId(PROJECT)).toBe(d);
  });

  it("reveals a tab in whichever group holds it, and reorders inside a group", () => {
    const { a, b, c } = splitThree();

    store().activateTab(PROJECT, a);
    expect(store().activeTabId(PROJECT)).toBe(a);
    expect(shown()).toEqual([a, c]);
    store().showConversation(PROJECT, SESSION);
    store().activateTab(PROJECT, c);
    expect(store().showConversation(PROJECT, SESSION).id).toBe(a);
    expect(store().activeTabId(PROJECT)).toBe(a);

    store().moveTab(PROJECT, a, 1);
    expect(shape()).toEqual([[b, a], [c]]);
    store().showDiff(PROJECT, c);
    expect(store().activeTabId(PROJECT)).toBe(c);
  });

  it("closes the last tab of a group, gives its room back to the other group and shows one strip again", () => {
    const { a, b, c } = splitThree();

    store().closeTab(PROJECT, c);
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();
    expect(ids()).toEqual([a, b]);
    expect(store().activeTabId(PROJECT)).toBe(b);
    expect(saved()).not.toHaveProperty("groups");
  });

  it("drops gone conversations from every group", () => {
    const { a, b, c } = splitThree();
    store().updateTab(PROJECT, c, { conversation: SESSION });
    store().updateTab(PROJECT, a, { conversation: CHAT });

    store().pruneTabs(PROJECT, (ref) => ref.kind === "builtin");
    expect(ids()).toEqual([a, b]);
    expect(selectAgentTabGroups(PROJECT)(useAgentTabs.getState())).toBeNull();
  });

  it("restores saved groups, dropping tabs that no longer exist and adding ones it did not place", async () => {
    const saved = moveTab(tabGroups(["ta", "tb", "tgone"], "ta"), "tb", { groupId: FIRST_GROUP, zone: "bottom" });
    localStorage.setItem(
      agentLayoutStorageKey("restored"),
      JSON.stringify({ v: 2, active: "tb", tabs: [{ id: "ta" }, { id: "tb" }, { id: "tnew" }], groups: saved }),
    );

    store().tabs("restored");
    await loadAgentTabGroups();

    expect(shape("restored")).toEqual([["ta"], ["tb", "tnew"]]);
    expect(store().activeTabId("restored")).toBe("tb");
    expect(selectShownAgentTabIds("restored")(useAgentTabs.getState())).toEqual(["ta", "tb"]);
  });

  it("keeps saved groups while their code loads, and shows them once it has", async () => {
    vi.resetModules();
    const fresh = await import("./agent-tabs");
    const loader = await import("./load-agent-tab-groups");
    const parked = moveTab(tabGroups(["ta", "tb"], "ta"), "tb", { groupId: FIRST_GROUP, zone: "right" });
    const key = fresh.agentLayoutStorageKey("parked");
    localStorage.setItem(key, JSON.stringify({ v: 2, active: "ta", tabs: [{ id: "ta" }, { id: "tb" }], groups: parked }));

    const tabs = fresh.useAgentTabs.getState();
    expect(tabs.tabs("parked").map((tab) => tab.id)).toEqual(["ta", "tb"]);
    expect(fresh.selectAgentTabGroups("parked")(fresh.useAgentTabs.getState())).toBeNull();
    tabs.activateTab("parked", "tb");
    expect(JSON.parse(localStorage.getItem(key) ?? "{}")).toMatchObject({ active: "tb", groups: JSON.parse(JSON.stringify(parked)) });

    await loader.loadAgentTabGroups();
    const restored = fresh.selectAgentTabGroups("parked")(fresh.useAgentTabs.getState());
    expect(restored && groupsOf(restored.layout.root).map((group) => group.views)).toEqual([["ta"], ["tb"]]);
    expect(fresh.useAgentTabs.getState().activeTabId("parked")).toBe("tb");
  });

  it("starts from one strip when the saved groups cannot be read", async () => {
    localStorage.setItem(
      agentLayoutStorageKey("broken"),
      JSON.stringify({ v: 2, active: "ta", tabs: [{ id: "ta" }, { id: "tb" }], groups: { layout: "nope" } }),
    );

    store().tabs("broken");
    await loadAgentTabGroups();

    expect(selectAgentTabGroups("broken")(useAgentTabs.getState())).toBeNull();
    expect(ids("broken")).toEqual(["ta", "tb"]);
  });
});
