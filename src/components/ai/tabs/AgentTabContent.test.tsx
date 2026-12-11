// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpSession } from "@/lib/acp";

const seen = vi.hoisted(() => ({
  scopes: [] as import("@/components/ai/assistant-scope").AssistantScopeValue[],
  cli: [] as Record<string, unknown>[],
}));
const acp = vi.hoisted(() => ({
  acpSnapshot: vi.fn(),
  acpEvents: vi.fn(),
  acpDisconnect: vi.fn(),
  acpCancel: vi.fn(),
}));

vi.mock("@/lib/acp", async (original) => ({ ...(await original<typeof import("@/lib/acp")>()), ...acp }));
vi.mock("@/components/ai/ChatCore", async () => {
  const { useProvidedAssistantScope } = await import("@/components/ai/assistant-scope");
  return {
    ChatCore: () => {
      const scope = useProvidedAssistantScope();
      if (scope) seen.scopes.push(scope);
      return <div data-testid="chat-core" />;
    },
  };
});
vi.mock("@/components/ai/acp/AcpWorkspaceAssistant", () => ({
  AcpWorkspaceAssistant: (props: Record<string, unknown>) => {
    seen.cli.push(props);
    return <div data-testid="acp-assistant" />;
  },
}));

import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { beginChatRun, endChatRun, focusedAssistantScope, updateChatRun } from "@/components/ai/chat-run-registry";
import { useAcpAgentMemory } from "@/store/acp-agent-memory";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useAgentHandoffStore } from "@/store/agent-handoff";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { useChatsStore } from "@/store/chats";
import { useComposerDrafts } from "@/store/composer-drafts";
import { useFilesStore } from "@/store/files";
import { useAgentTabChrome } from "./agent-tab-frame";
import { agentTabKeys } from "./agent-tab-keys";
import { type AgentTab, useAgentTabs, useAgentTabStatus } from "./agent-tabs";
import { AgentTabContent } from "./AgentTabContent";

const PROJECT = "paper";

function tabs() {
  return useAgentTabs.getState();
}

function tabOf(id: string, projectId: string | null = PROJECT): AgentTab {
  const tab = tabs().tabs(projectId).find((entry) => entry.id === id);
  if (!tab) throw new Error(`no tab ${id}`);
  return tab;
}

function StoredTab({ id, projectId = PROJECT, visible = true }: Readonly<{ id: string; projectId?: string | null; visible?: boolean }>) {
  const tab = useAgentTabs((state) => state.tabs(projectId).find((entry) => entry.id === id));
  return tab ? <AgentTabContent tab={tab} visible={visible} /> : null;
}

function lastScope() {
  const scope = seen.scopes.at(-1);
  if (!scope) throw new Error("ChatCore has not rendered");
  return scope;
}

function lastCli() {
  const props = seen.cli.at(-1);
  if (!props) throw new Error("The CLI panel has not rendered");
  return props;
}

function session(id: string, agentId: string, status: AcpSession["status"] = "ready"): AcpSession {
  return { id, agentId, projectId: PROJECT, title: "", status, lastSequence: 0 } as AcpSession;
}

beforeAll(async () => {
  await initTestI18n();
});

beforeEach(() => {
  useAcpAgentMemory.setState({ controls: {}, chosen: {} });
  localStorage.clear();
  seen.scopes.length = 0;
  seen.cli.length = 0;
  for (const mock of Object.values(acp)) mock.mockReset();
  acp.acpDisconnect.mockResolvedValue(undefined);
  acp.acpCancel.mockResolvedValue(undefined);
  acp.acpEvents.mockResolvedValue({ events: [], hasMore: false });
  useAgentTabs.setState({ layouts: {} });
  useAgentTabStatus.setState({ byTab: {} });
  useAgentTabChrome.setState({ byTab: {} });
  useFilesStore.setState({ projectId: PROJECT, projectName: "Paper" });
  useChatsStore.setState({ shownByScope: {} });
  useComposerDrafts.setState({ drafts: {} });
  useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
  useAgentHandoffStore.setState({ pendingPrompt: null, autoSend: false, pendingImages: [], target: "built-in", tab: null });
  useAcpSessionsStore.setState({
    sessions: {}, activeByProject: {}, composers: {}, permissions: {}, elicitations: {}, queues: {}, sending: {}, errors: {},
  });
});

afterEach(() => {
  cleanup();
});

describe("a built-in agent tab", () => {
  it("gives Oleafly's assistant the tab's own scope, CLI slot, draft and model memory", () => {
    const [tab] = tabs().tabs(PROJECT);
    const keys = agentTabKeys(tab);
    render(<StoredTab id={tab.id} />);

    expect(screen.getByTestId("chat-core")).toBeTruthy();
    expect(lastScope()).toMatchObject({
      key: keys.scopeKey,
      kind: "workspace",
      projectId: PROJECT,
      draftId: keys.draftId,
      composer: { acpSlot: keys.acpSlot },
      features: { handoff: false, turnChanges: true },
      conversation: { chatId: null },
    });
    lastScope().modelMemory?.save({ providerId: "openai", modelId: "gpt-sol" });
    expect(lastScope().modelMemory?.read()).toEqual({ providerId: "openai", modelId: "gpt-sol" });
  });

  it("asks its assistant to show the tab's chat, and keeps what the assistant shows in the tab", () => {
    const tab = tabs().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "chat-1" } });
    render(<StoredTab id={tab.id} />);
    expect(lastScope().conversation?.chatId).toBe("chat-1");

    act(() => lastScope().conversation?.onChange("chat-2"));
    expect(tabOf(tab.id).conversation).toEqual({ kind: "builtin", chatId: "chat-2" });
    expect(lastScope().conversation?.chatId).toBe("chat-2");

    act(() => lastScope().conversation?.onChange(null));
    expect(tabOf(tab.id)).toMatchObject({ conversation: null, title: null });

    act(() => lastScope().conversation?.onProvider("anthropic"));
    expect(useAgentTabStatus.getState().byTab[tab.id]?.providerId).toBe("anthropic");
  });

  it("refuses a chat another tab shows and brings that tab forward instead", () => {
    const [first] = tabs().tabs(PROJECT);
    tabs().updateTab(PROJECT, first.id, { conversation: { kind: "builtin", chatId: "chat-1" } });
    const second = tabs().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "chat-2" } });
    render(<StoredTab id={second.id} />);

    let taken: boolean | undefined;
    act(() => {
      taken = lastScope().conversation?.onChange("chat-1");
    });

    expect(taken).toBe(false);
    expect(tabs().activeTabId(PROJECT)).toBe(first.id);
    expect(tabOf(second.id).conversation).toEqual({ kind: "builtin", chatId: "chat-2" });
    act(() => {
      taken = lastScope().conversation?.onChange("chat-2");
    });
    expect(taken).toBe(true);
  });

  it("keeps the shown chat's title in the tab, so a tab that is not mounted shows renames and late titles", () => {
    const tab = tabs().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "chat-1" } });
    render(<StoredTab id={tab.id} />);
    const chrome = (title: string | null) => ({
      header: { title, untitledLabel: "", menu: [], actions: [] },
      logo: null,
      working: false,
      owner: {},
    });

    act(() => useAgentTabChrome.setState({ byTab: { [tab.id]: chrome("Methods pass") } }));
    expect(tabOf(tab.id).title).toBe("Methods pass");
    act(() => useAgentTabChrome.setState({ byTab: { [tab.id]: chrome("Methods, second pass") } }));
    expect(tabOf(tab.id).title).toBe("Methods, second pass");

    act(() => tabs().updateTab(PROJECT, tab.id, { conversation: null }));
    act(() => useAgentTabChrome.setState({ byTab: { [tab.id]: chrome("New chat") } }));
    expect(tabOf(tab.id).title).toBeNull();
  });

  it("moves the project's plan mode and goal from before agent tabs to the first tab that opens", () => {
    localStorage.setItem(`oleafly.plan-mode.${PROJECT}`, "1");
    localStorage.setItem(`oleafly.chat-goal.${PROJECT}`, "Ship the paper");
    const [tab] = tabs().tabs(PROJECT);
    const { planKey } = agentTabKeys(tab);
    render(<StoredTab id={tab.id} />);

    expect(localStorage.getItem(`oleafly.plan-mode.${planKey}`)).toBe("1");
    expect(localStorage.getItem(`oleafly.chat-goal.${planKey}`)).toBe("Ship the paper");
    expect(localStorage.getItem(`oleafly.plan-mode.${PROJECT}`)).toBeNull();
    expect(localStorage.getItem(`oleafly.chat-goal.${PROJECT}`)).toBeNull();

    const second = tabs().openTab(PROJECT);
    render(<StoredTab id={second.id} />);
    expect(localStorage.getItem(`oleafly.plan-mode.${agentTabKeys(second).planKey}`)).toBeNull();
  });

  it("takes a hand-off only in the tab it targets", () => {
    const [first] = tabs().tabs(PROJECT);
    const second = tabs().openTab(PROJECT);
    render(
      <>
        <StoredTab id={first.id} />
        <StoredTab id={second.id} />
      </>,
    );
    act(() => useAgentHandoffStore.getState().handoff("Explain the error"));

    const latest = (key: string) => seen.scopes.filter((scope) => scope.key === key).at(-1);
    expect(latest(agentTabKeys(second).scopeKey)?.features.handoff).toBe(true);
    expect(latest(agentTabKeys(first).scopeKey)?.features.handoff).toBe(false);
  });

  it("waits for its project before drawing the assistant", () => {
    const [tab] = tabs().tabs(PROJECT);
    useFilesStore.setState({ projectId: "other" });
    render(<StoredTab id={tab.id} />);
    expect(screen.queryByTestId("chat-core")).toBeNull();
  });
});

describe("an agent tab's runtime", () => {
  it("switches from its picker to the CLI agent in the tab's own slot", async () => {
    const [tab] = tabs().tabs(PROJECT);
    const keys = agentTabKeys(tab);
    render(<StoredTab id={tab.id} />);
    useAcpSessionsStore.setState({ composers: { [keys.acpSlot]: { agentId: "codex" } } });

    act(() => useAssistantRuntimeStore.getState().setScopeRuntime(keys.scopeKey, "acp"));

    expect(tabOf(tab.id)).toMatchObject({ runtime: "acp", agentId: "codex" });
    expect(await screen.findByTestId("acp-assistant")).toBeTruthy();
    expect(lastCli()).toMatchObject({
      projectId: PROJECT,
      slot: keys.acpSlot,
      runtimeScope: keys.scopeKey,
      builtInComposerId: keys.draftId,
      acceptsHandoff: false,
    });

    act(() => lastScope().setRuntime("built-in"));
    expect(tabOf(tab.id)).toMatchObject({ runtime: "builtin", agentId: null });
    expect(screen.getByTestId("chat-core")).toBeTruthy();
  });

  it("asks for a project before offering a CLI agent, and offers Oleafly's assistant instead", () => {
    useFilesStore.setState({ projectId: null });
    const [tab] = tabs().tabs(null);
    tabs().updateTab(null, tab.id, { runtime: "acp" });
    render(<StoredTab id={tab.id} projectId={null} />);

    expect(screen.getByText("Open a project to work with a CLI agent.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use Oleafly Agent" }));

    expect(tabOf(tab.id, null).runtime).toBe("builtin");
    expect(screen.getByTestId("chat-core")).toBeTruthy();
  });
});

describe("a CLI agent tab", () => {
  it("opens the session it shows in its own slot with that session's agent", async () => {
    const tab = tabs().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    const { acpSlot } = agentTabKeys(tab);
    acp.acpSnapshot.mockResolvedValue({ session: session("s1", "codex"), permissions: [] });

    render(<StoredTab id={tab.id} />);

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject[acpSlot]).toBe("s1"));
    expect(useAcpSessionsStore.getState().composers[acpSlot]?.agentId).toBe("codex");
    expect(acp.acpSnapshot).toHaveBeenCalledWith(PROJECT, "s1");
    expect(tabOf(tab.id).conversation).toEqual({ kind: "acp", sessionId: "s1", agentId: "codex" });
  });

  it("drops a session it can't open and says why", async () => {
    const tab = tabs().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "gone", agentId: "codex" } });
    acp.acpSnapshot.mockRejectedValue(new Error("Conversation missing"));

    render(<StoredTab id={tab.id} />);

    await waitFor(() => expect(tabOf(tab.id).conversation).toBeNull());
    expect(useAcpSessionsStore.getState().errors[agentTabKeys(tab).acpSlot]).toContain("Conversation missing");
  });

  it("keeps the session its panel starts, and the agent picked before one starts", async () => {
    const tab = tabs().openTab(PROJECT, { runtime: "acp", agentId: "codex" });
    const { acpSlot } = agentTabKeys(tab);
    render(<StoredTab id={tab.id} />);
    expect(useAcpSessionsStore.getState().composers[acpSlot]?.agentId).toBe("codex");

    act(() => useAcpSessionsStore.setState({ composers: { [acpSlot]: { agentId: "claude" } } }));
    expect(tabOf(tab.id).agentId).toBe("claude");

    act(() => useAcpSessionsStore.setState({ sessions: { s2: session("s2", "claude") }, activeByProject: { [acpSlot]: "s2" } }));
    await waitFor(() => expect(tabOf(tab.id).conversation).toEqual({ kind: "acp", sessionId: "s2", agentId: "claude" }));
  });

  it("starts a new conversation in its slot once its session is forgotten", async () => {
    const [only] = tabs().tabs(PROJECT);
    tabs().updateTab(PROJECT, only.id, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    const tab = tabOf(only.id);
    const { acpSlot } = agentTabKeys(tab);
    useAcpSessionsStore.setState({
      sessions: { s1: session("s1", "codex") },
      activeByProject: { [acpSlot]: "s1" },
      composers: { [acpSlot]: { agentId: "codex" } },
    });
    render(<StoredTab id={tab.id} />);

    act(() => tabs().forgetConversation(PROJECT, { kind: "acp", sessionId: "s1", agentId: "codex" }));

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject[acpSlot]).toBeNull());
    expect(tabOf(tab.id)).toMatchObject({ runtime: "acp", conversation: null });
  });

  it("disconnects the idle session it leaves for one the tab asks for", async () => {
    const tab = tabs().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "old", agentId: "codex" } });
    const { acpSlot } = agentTabKeys(tab);
    useAcpSessionsStore.setState({
      sessions: { old: session("old", "codex") },
      activeByProject: { [acpSlot]: "old" },
      composers: { [acpSlot]: { agentId: "codex" } },
    });
    acp.acpSnapshot.mockResolvedValue({ session: session("new", "claude"), permissions: [] });
    render(<StoredTab id={tab.id} />);

    act(() => tabs().updateTab(PROJECT, tab.id, { conversation: { kind: "acp", sessionId: "new", agentId: "claude" } }));

    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject[acpSlot]).toBe("new"));
    expect(acp.acpDisconnect).toHaveBeenCalledWith(PROJECT, "old");
  });
});

describe("an agent tab's status", () => {
  it("reports its built-in run and a waiting approval, and goes quiet when the run ends", () => {
    const [tab] = tabs().tabs(PROJECT);
    const { scopeKey } = agentTabKeys(tab);
    render(<StoredTab id={tab.id} />);
    const runs: ReturnType<typeof beginChatRun>[] = [];
    act(() => {
      runs.push(beginChatRun(new AbortController(), PROJECT, scopeKey));
    });
    const [run] = runs;

    expect(useAgentTabStatus.getState().byTab[tab.id]).toMatchObject({ running: true, approval: false });
    act(() => updateChatRun(run, { pendingApproval: { req: {} as never, resolve: () => {}, mode: "approve-for-me" } }));
    expect(useAgentTabStatus.getState().byTab[tab.id]).toMatchObject({ running: true, approval: true });
    act(() => endChatRun(run));
    expect(useAgentTabStatus.getState().byTab[tab.id]).toMatchObject({ running: false, approval: false, queued: false });
  });

  it("reports its CLI session's run, approval and queued prompts", () => {
    const tab = tabs().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    const { acpSlot } = agentTabKeys(tab);
    useAcpSessionsStore.setState({
      sessions: { s1: session("s1", "codex", "running") },
      activeByProject: { [acpSlot]: "s1" },
      composers: { [acpSlot]: { agentId: "codex" } },
      permissions: { s1: [{ id: "p1" } as never] },
      queues: { s1: [{ id: "q1", failed: false } as never] },
    });

    render(<StoredTab id={tab.id} />);

    expect(useAgentTabStatus.getState().byTab[tab.id]).toMatchObject({ running: true, approval: true, queued: true });
  });

  it("points the test hooks at the tab while it is shown", () => {
    const [tab] = tabs().tabs(PROJECT);
    const { rerender } = render(<StoredTab id={tab.id} visible />);
    expect(focusedAssistantScope()).toBe(agentTabKeys(tab).scopeKey);
    rerender(<StoredTab id={tab.id} visible={false} />);
    expect(focusedAssistantScope()).toBe("workspace");
  });
});

describe("closing an agent tab", () => {
  it("forgets every draft of the tab, and no other tab's", () => {
    const [first] = tabs().tabs(PROJECT);
    const tab = tabs().openTab(PROJECT);
    const { acpSlot, draftId } = agentTabKeys(tab);
    const kept = agentTabKeys(first).draftId;
    const drafts = useComposerDrafts.getState();
    for (const id of [draftId, `${acpSlot}:acp:codex`, `${acpSlot}:acp:codex:s1`, kept]) {
      drafts.setText(id, "Unsent");
      drafts.addAttachments(id, [{ id: "a" } as never]);
      drafts.addContext(id, [{ id: "n", kind: "note", refId: "n", label: "Note" }]);
    }

    act(() => tabs().closeTab(PROJECT, tab.id));

    expect(Object.keys(useComposerDrafts.getState().drafts)).toEqual([kept]);
  });

  it("stops its run, then forgets its chats and clears its draft and CLI slot", async () => {
    const [first] = tabs().tabs(PROJECT);
    const tab = tabs().openTab(PROJECT);
    const keys = agentTabKeys(tab);
    render(<StoredTab id={tab.id} />);
    useChatsStore.setState({
      shownByScope: { [keys.scopeKey]: { projectId: PROJECT, chats: [], activeId: null, skippedOnLoad: 0 } },
    });
    useComposerDrafts.getState().setText(keys.draftId, "Unsent");
    useAcpSessionsStore.setState({
      sessions: { s1: session("s1", "codex", "running") },
      activeByProject: { [keys.acpSlot]: "s1" },
    });
    const controller = new AbortController();
    const run = beginChatRun(controller, PROJECT, keys.scopeKey);

    act(() => tabs().closeTab(PROJECT, tab.id));

    expect(controller.signal.aborted).toBe(true);
    expect(useComposerDrafts.getState().drafts[keys.draftId]).toBeUndefined();
    expect(useChatsStore.getState().shownByScope[keys.scopeKey]).toBeDefined();
    act(() => endChatRun(run));
    expect(useChatsStore.getState().shownByScope[keys.scopeKey]).toBeUndefined();
    await waitFor(() => expect(useAcpSessionsStore.getState().activeByProject[keys.acpSlot]).toBeNull());
    expect(acp.acpCancel).toHaveBeenCalledWith(PROJECT, "s1");
    expect(tabs().tabs(PROJECT).map((entry) => entry.id)).toEqual([first.id]);
  });
});
