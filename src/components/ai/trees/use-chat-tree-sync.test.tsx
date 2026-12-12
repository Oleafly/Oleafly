// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { useChatTreesStore } from "@/store/chat-trees";
import { type AgentTab, useAgentTabs } from "../tabs/agent-tabs";
import { chatTree } from "./tests/fixtures";
import { useChatTreeSync, usePruneAgentTabs } from "./use-chat-tree-sync";

const call = vi.mocked(invoke);
const PROJECT = "paper";

function tabs(): readonly AgentTab[] {
  return useAgentTabs.getState().tabs(PROJECT);
}

function backend(routes: Record<string, (args: Record<string, unknown>) => unknown>) {
  call.mockImplementation(async (command: string, args?: unknown) => {
    const route = routes[command];
    if (!route) throw new Error(`unexpected ${command}`);
    return route((args ?? {}) as Record<string, unknown>);
  });
}

beforeEach(() => {
  localStorage.clear();
  call.mockReset();
  useAgentTabs.setState({ layouts: {} });
  useChatTreesStore.setState({ trees: {}, worktrees: {}, changes: {}, applied: {}, busy: {}, creating: {}, failures: {} });
});

afterEach(() => cleanup());

describe("useChatTreeSync", () => {
  it("restores each tab's tree from the project's list on load and learns whether worktrees work", async () => {
    const [first] = tabs();
    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    const tree = chatTree({ conversationKey: "acp:s1", mode: "copy" });
    backend({ chat_tree_list: () => [tree], git_head_oid: () => "abc" });

    renderHook(() => useChatTreeSync(PROJECT));

    await vi.waitFor(() => expect(tabs()[0].tree).toEqual({ mode: "copy", treeId: tree.id }));
    expect(useChatTreesStore.getState().worktrees[PROJECT]).toBe(true);
    expect(call.mock.calls.filter(([command]) => command === "chat_tree_list")).toHaveLength(1);
  });

  it("starts a tab over in the default workspace on New chat, leaving the old tree with its conversation", async () => {
    const [first] = tabs();
    const other = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "c0" } });
    const tree = chatTree({ conversationKey: "builtin:c1" });
    useAgentTabs.getState().updateTab(PROJECT, first.id, {
      conversation: { kind: "builtin", chatId: "c1" },
      tree: { mode: "worktree", treeId: tree.id },
    });
    backend({ chat_tree_list: () => [tree], git_head_oid: () => "abc" });
    renderHook(() => useChatTreeSync(PROJECT));
    await vi.waitFor(() => expect(useChatTreesStore.getState().trees[PROJECT]).toHaveLength(1));

    useAgentTabs.getState().updateTab(PROJECT, first.id, { conversation: null });

    await vi.waitFor(() => expect(tabs().find((tab) => tab.id === first.id)?.tree).toEqual({ mode: "worktree", treeId: null }));
    expect(tabs().find((tab) => tab.id === other.id)?.tree).toEqual({ mode: "checkout" });
  });
});

describe("usePruneAgentTabs", () => {
  it("closes tabs whose conversation is gone once both lists loaded, keeping live and empty ones", async () => {
    const [empty] = tabs();
    const live = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "kept" } });
    const deleted = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "gone" } });
    const session = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "s1", agentId: "codex" } });
    const ended = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "s2", agentId: "codex" } });
    localStorage.setItem(`oleafly.chats.${PROJECT}`, JSON.stringify([{ id: "kept", updatedAt: 1, messages: [] }]));
    backend({ acp_sessions: () => ({ sessions: [{ id: "s1" }], hasMore: false }) });

    renderHook(() => usePruneAgentTabs(PROJECT));

    await vi.waitFor(() => expect(tabs().map((tab) => tab.id)).toEqual([empty.id, live.id, session.id]));
    expect(tabs().some((tab) => tab.id === deleted.id || tab.id === ended.id)).toBe(false);
  });

  it("keeps a tab whose conversation began while the lists loaded, in a new tab or in place of a gone one", async () => {
    const reused = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "gone", agentId: "codex" } });
    const ended = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "ended", agentId: "codex" } });
    let answer: (page: unknown) => void = () => {};
    backend({ acp_sessions: () => new Promise((resolve) => (answer = resolve)) });
    renderHook(() => usePruneAgentTabs(PROJECT));
    await vi.waitFor(() => expect(call).toHaveBeenCalled());

    const handed = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "just-made" } });
    useAgentTabs.getState().updateTab(PROJECT, reused.id, { conversation: { kind: "acp", sessionId: "new", agentId: "codex" } });
    answer({ sessions: [], hasMore: false });

    await vi.waitFor(() => expect(tabs().some((tab) => tab.id === ended.id)).toBe(false));
    expect(tabs().map((tab) => tab.id)).toEqual(expect.arrayContaining([handed.id, reused.id]));
  });

  it("keeps CLI tabs when the session list is cut short or cannot be read", async () => {
    const tab = useAgentTabs.getState().openTab(PROJECT, { conversation: { kind: "acp", sessionId: "older", agentId: "codex" } });
    backend({ acp_sessions: () => ({ sessions: [{ id: "s1" }], hasMore: true }) });
    renderHook(() => usePruneAgentTabs(PROJECT));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tabs().some((entry) => entry.id === tab.id)).toBe(true);

    backend({ acp_sessions: () => Promise.reject(new Error("offline")) });
    renderHook(() => usePruneAgentTabs(PROJECT));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(tabs().some((entry) => entry.id === tab.id)).toBe(true);
  });
});
