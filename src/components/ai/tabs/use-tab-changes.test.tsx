// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { AcpEvent } from "@/lib/acp";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { type ChatMessage, type ChatTurnChanges, useChatsStore } from "@/store/chats";
import type { AgentTab } from "./agent-tabs";
import { useTabHasChanges } from "./use-tab-changes";

type Probe = Pick<AgentTab, "conversation" | "tree">;

const CHECKOUT = { mode: "checkout" } as const;

function turn(files: number, snapshotId: string | null = "s1"): ChatTurnChanges {
  const changed = Array.from({ length: files }, (_, index) => ({
    index,
    path: `file-${index}.tex`,
    change: "modified" as const,
    beforeSize: 1,
    afterSize: 2,
    added: 1,
    removed: 0,
    alsoEditedHere: false,
    build: false,
  }));
  return { snapshotId, files: changed, moreFiles: 0, skipped: [], overlapped: false, unavailable: null };
}

function reply(turnChanges?: ChatTurnChanges): ChatMessage {
  return { id: "m2", role: "assistant", content: "Done", ...(turnChanges ? { turnChanges } : {}) } as ChatMessage;
}

function event(kind: string, data: Record<string, unknown>): AcpEvent {
  return {
    sessionId: "s-1",
    projectId: "paper",
    agentId: "codex",
    modelId: null,
    taskId: null,
    turnId: "t1",
    sequence: 1,
    timestamp: 0,
    kind,
    data,
  };
}

beforeEach(() => {
  useChatsStore.setState({ live: {}, chats: [], shownByScope: {} });
  useAcpSessionsStore.setState({ events: {} });
});

describe("useTabHasChanges", () => {
  it("has nothing to show for a new chat", () => {
    const tab: Probe = { conversation: null, tree: CHECKOUT };
    expect(renderHook(() => useTabHasChanges(tab)).result.current).toBe(false);
  });

  it("has nothing to show for a chat whose turns changed no files", () => {
    useChatsStore.setState({ live: { c1: [reply(turn(0)), reply()] } });
    const tab: Probe = { conversation: { kind: "builtin", chatId: "c1" }, tree: CHECKOUT };

    expect(renderHook(() => useTabHasChanges(tab)).result.current).toBe(false);
  });

  it("shows the diff once a turn of the chat changed a file", () => {
    const tab: Probe = { conversation: { kind: "builtin", chatId: "c1" }, tree: CHECKOUT };
    const probe = renderHook(() => useTabHasChanges(tab));
    expect(probe.result.current).toBe(false);

    act(() => useChatsStore.setState({ live: { c1: [reply(turn(2))] } }));

    expect(probe.result.current).toBe(true);
  });

  it("reads the saved messages of a chat that is not live", () => {
    useChatsStore.setState({
      chats: [{ id: "c1", messages: [reply(turn(1))] } as never],
    });
    const tab: Probe = { conversation: { kind: "builtin", chatId: "c1" }, tree: CHECKOUT };

    expect(renderHook(() => useTabHasChanges(tab)).result.current).toBe(true);
  });

  it("follows the turn changes a CLI agent session reported", () => {
    const tab: Probe = { conversation: { kind: "acp", sessionId: "s-1", agentId: "codex" }, tree: CHECKOUT };
    const probe = renderHook(() => useTabHasChanges(tab));
    expect(probe.result.current).toBe(false);

    act(() => useAcpSessionsStore.setState({ events: { "s-1": [event("notice", {})] } }));
    expect(probe.result.current).toBe(false);

    act(() => useAcpSessionsStore.setState({ events: { "s-1": [event("turn_changes", { ...turn(0) })] } }));
    expect(probe.result.current).toBe(false);

    act(() => useAcpSessionsStore.setState({ events: { "s-1": [event("turn_changes", { ...turn(1) })] } }));
    expect(probe.result.current).toBe(true);
  });

  it("shows a tree tab's diff only once its tree exists", () => {
    const before: Probe = { conversation: null, tree: { mode: "worktree", treeId: null } };
    const after: Probe = { conversation: null, tree: { mode: "worktree", treeId: "tree-1" } };

    expect(renderHook(() => useTabHasChanges(before)).result.current).toBe(false);
    expect(renderHook(() => useTabHasChanges(after)).result.current).toBe(true);
  });
});
