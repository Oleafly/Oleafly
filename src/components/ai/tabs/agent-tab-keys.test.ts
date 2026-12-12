// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpSession } from "@/lib/acp";

const acp = vi.hoisted(() => ({ acpSnapshot: vi.fn() }));
vi.mock("@/lib/acp", async (original) => ({ ...(await original<typeof import("@/lib/acp")>()), ...acp }));

import { isWorkspaceScope, tabIdOfScope } from "@/components/ai/chat-run-registry";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { composerHistoryKey } from "@/store/composer-drafts";
import { agentTabKeys, assistantRuntimeOf, setAgentTabRuntime, showAgentSession, tabRuntimeOf } from "./agent-tab-keys";
import { useAgentTabs } from "./agent-tabs";

const PROJECT = "paper";

function tabs() {
  return useAgentTabs.getState();
}

function session(id: string, agentId: string): AcpSession {
  return { id, agentId, projectId: PROJECT, title: "", status: "ready", lastSequence: 0 } as AcpSession;
}

beforeEach(() => {
  localStorage.clear();
  acp.acpSnapshot.mockReset();
  useAgentTabs.setState({ layouts: {} });
  useAcpSessionsStore.setState({ sessions: {}, composers: {}, activeByProject: {} });
  useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
});

describe("agentTabKeys", () => {
  it("gives each tab its own chat scope, CLI slot, new-chat draft and plan key inside its project", () => {
    expect(agentTabKeys({ id: "t1", projectId: PROJECT })).toEqual({
      scopeKey: "workspace:t1",
      acpSlot: "paper#tab-t1",
      draftId: "paper:builtin:tab-t1",
      planKey: "paper#tab-t1",
    });
    expect(agentTabKeys({ id: "t2", projectId: PROJECT })).toEqual({
      scopeKey: "workspace:t2",
      acpSlot: "paper#tab-t2",
      draftId: "paper:builtin:tab-t2",
      planKey: "paper#tab-t2",
    });
    expect(agentTabKeys({ id: "t3", projectId: null })).toEqual({
      scopeKey: "workspace:t3",
      acpSlot: "none#tab-t3",
      draftId: "none:builtin:tab-t3",
      planKey: "none#tab-t3",
    });
  });

  it("names a workspace-kind scope that leads back to its tab and shares the project's prompt history", () => {
    const keys = agentTabKeys({ id: "t1", projectId: PROJECT });
    expect(isWorkspaceScope(keys.scopeKey)).toBe(true);
    expect(isWorkspaceScope("workspace")).toBe(true);
    expect(isWorkspaceScope("note:n1")).toBe(false);
    expect(tabIdOfScope(keys.scopeKey)).toBe("t1");
    expect(tabIdOfScope("note:n1")).toBeNull();
    expect(composerHistoryKey(keys.draftId)).toBe(PROJECT);
  });

  it("maps the tab runtime names onto the assistant's", () => {
    expect(tabRuntimeOf("acp")).toBe("acp");
    expect(tabRuntimeOf("built-in")).toBe("builtin");
    expect(assistantRuntimeOf("acp")).toBe("acp");
    expect(assistantRuntimeOf("builtin")).toBe("built-in");
  });
});

describe("setAgentTabRuntime", () => {
  it("turns a tab to the CLI agent picked in its slot and back, and remembers the last pick", () => {
    const [tab] = tabs().tabs(PROJECT);
    useAcpSessionsStore.setState({ composers: { [agentTabKeys(tab).acpSlot]: { agentId: "codex" } } });

    setAgentTabRuntime(tab, "acp");
    expect(tabs().tabs(PROJECT)[0]).toMatchObject({ runtime: "acp", agentId: "codex", conversation: null });
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");

    tabs().updateTab(PROJECT, tab.id, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    setAgentTabRuntime(tab, "built-in");
    expect(tabs().tabs(PROJECT)[0]).toMatchObject({ runtime: "builtin", agentId: null, conversation: null });
    expect(useAssistantRuntimeStore.getState().runtime).toBe("built-in");
  });

  it("turns a tab to the CLI runtime before any agent is picked", () => {
    const [tab] = tabs().tabs(PROJECT);
    setAgentTabRuntime(tab, "acp");
    expect(tabs().tabs(PROJECT)[0]).toMatchObject({ runtime: "acp", agentId: null });
  });
});

describe("showAgentSession", () => {
  it("shows a session whose agent is known in the current tab", async () => {
    const [tab] = tabs().tabs(PROJECT);

    const shown = await showAgentSession(PROJECT, "s1", "codex");

    expect(shown?.id).toBe(tab.id);
    expect(tabs().tabs(PROJECT)[0]).toMatchObject({
      runtime: "acp",
      conversation: { kind: "acp", sessionId: "s1", agentId: "codex" },
    });
    expect(acp.acpSnapshot).not.toHaveBeenCalled();
  });

  it("reads the agent from the loaded session, then from the session itself", async () => {
    useAcpSessionsStore.setState({ sessions: { s1: session("s1", "claude") } });
    await showAgentSession(PROJECT, "s1");
    expect(tabs().tabs(PROJECT)[0].conversation).toEqual({ kind: "acp", sessionId: "s1", agentId: "claude" });

    acp.acpSnapshot.mockResolvedValue({ session: session("s2", "gemini"), permissions: [] });
    await showAgentSession(PROJECT, "s2", null);
    expect(acp.acpSnapshot).toHaveBeenCalledWith(PROJECT, "s2");
    expect(useAcpSessionsStore.getState().sessions.s2?.agentId).toBe("gemini");
    expect(tabs().tabs(PROJECT).map((tab) => tab.conversation)).toEqual([
      { kind: "acp", sessionId: "s1", agentId: "claude" },
      { kind: "acp", sessionId: "s2", agentId: "gemini" },
    ]);
  });

  it("focuses the tab that already shows the session", async () => {
    const [first] = tabs().tabs(PROJECT);
    const shows = tabs().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    tabs().activateTab(PROJECT, first.id);

    expect((await showAgentSession(PROJECT, "s1", "codex"))?.id).toBe(shows.id);
    expect(tabs().activeTabId(PROJECT)).toBe(shows.id);
    expect(tabs().tabs(PROJECT)[0].conversation).toBeNull();
  });
});
