// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { event } from "@/components/ai/acp/tests/ui-fixtures";
import type { TurnChange } from "@/lib/agent-turns";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { type ChatMessage, type ChatTurnChanges, useChatsStore } from "@/store/chats";
import { turnsFromMessages, useConversationTurns, useConversationTurnsLoading, watchConversationTurns } from "./conversation-turns";

function file(index: number, path: string, build = false): TurnChange {
  return { index, path, change: "modified", beforeSize: 1, afterSize: 1, added: 1, removed: 0, alsoEditedHere: false, build };
}

function changes(snapshotId: string | null, files: TurnChange[] = [file(0, "main.tex")]): ChatTurnChanges {
  return { snapshotId, files, moreFiles: 0, skipped: [], overlapped: false, unavailable: null };
}

const user = (content: string): ChatMessage => ({ role: "user", content });
const reply = (turnChanges?: ChatTurnChanges, createdAt?: number): ChatMessage => ({
  role: "assistant",
  content: "done",
  turnChanges,
  createdAt,
});

const realLoadChatBody = useChatsStore.getState().loadChatBody;

afterEach(() => {
  useChatsStore.setState({ chats: [], live: {}, shownByScope: {}, loadChatBody: realLoadChatBody });
  useAcpSessionsStore.setState({ events: {}, sessions: {}, watched: {} });
});

describe("turnsFromMessages", () => {
  it("numbers turns by the prompt that started them, newest first, and skips turns without files", () => {
    const turns = turnsFromMessages([
      user("one"),
      reply(changes("s1"), 10),
      user("two"),
      reply(changes("s2", [])),
      user("three"),
      reply(changes(null)),
      user("four"),
      reply(changes("s4", [file(0, "main.aux", true)]), 40),
    ]);
    expect(turns.map((turn) => [turn.snapshotId, turn.number, turn.createdAt])).toEqual([
      ["s4", 4, 40],
      ["s1", 1, 10],
    ]);
  });

  it("lists a turn once even when two replies carry it", () => {
    expect(turnsFromMessages([user("a"), reply(changes("s1")), reply(changes("s1"))])).toHaveLength(1);
  });
});

describe("useConversationTurns", () => {
  it("reads a built-in chat's live messages before its saved ones", () => {
    useChatsStore.setState({
      chats: [{ id: "c1", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [user("a"), reply(changes("s1"))], headOid: null }],
    });
    const { result, rerender } = renderHook(() =>
      useConversationTurns({ projectId: "paper", conversation: { kind: "chat", chatId: "c1" } }),
    );
    expect(result.current.map((turn) => turn.snapshotId)).toEqual(["s1"]);
    useChatsStore.setState({ live: { c1: [user("a"), reply(changes("s1")), user("b"), reply(changes("s2"))] } });
    rerender();
    expect(result.current.map((turn) => [turn.snapshotId, turn.number])).toEqual([
      ["s2", 2],
      ["s1", 1],
    ]);
  });

  it("finds a chat shown in another scope and loads the body of a chat that is only listed", async () => {
    const loadChatBody = vi.fn(async () => null);
    const listed = { id: "c2", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [], headOid: null, stub: true };
    useChatsStore.setState({
      loadChatBody,
      shownByScope: {
        note: {
          projectId: "paper",
          activeId: "c1",
          skippedOnLoad: 0,
          chats: [
            { id: "c1", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [user("a"), reply(changes("s1"))], headOid: null },
            listed,
          ],
        },
      },
    });
    const shown = renderHook(() => useConversationTurns({ projectId: "paper", conversation: { kind: "chat", chatId: "c1" } }));
    expect(shown.result.current.map((turn) => turn.snapshotId)).toEqual(["s1"]);
    expect(loadChatBody).not.toHaveBeenCalled();
    const stub = renderHook(() => useConversationTurns({ projectId: "paper", conversation: { kind: "chat", chatId: "c2" } }));
    expect(stub.result.current).toEqual([]);
    await waitFor(() => expect(loadChatBody).toHaveBeenCalledWith("c2"));
  });

  it("says the turns are still loading until a listed chat's body or an agent conversation's history arrives", () => {
    const listed = { id: "c2", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [], headOid: null, stub: true };
    useChatsStore.setState({ loadChatBody: vi.fn(async () => null), chats: [listed] });
    const chat = renderHook(() => useConversationTurnsLoading({ projectId: "paper", conversation: { kind: "chat", chatId: "c2" } }));
    expect(chat.result.current).toBe(true);
    useChatsStore.setState({ chats: [{ ...listed, stub: false, messages: [user("a")] }] });
    chat.rerender();
    expect(chat.result.current).toBe(false);

    const acp = renderHook(() => useConversationTurnsLoading({ projectId: "paper", conversation: { kind: "acp", sessionId: "saved" } }));
    expect(acp.result.current).toBe(true);
    useAcpSessionsStore.setState({ events: { saved: [] } });
    acp.rerender();
    expect(acp.result.current).toBe(false);

    const none = renderHook(() => useConversationTurnsLoading({ projectId: "paper", conversation: null }));
    expect(none.result.current).toBe(false);
  });

  it("has no turns for a tab that shows no conversation yet", () => {
    const { result } = renderHook(() => useConversationTurns({ projectId: "paper", conversation: null }));
    expect(result.current).toEqual([]);
  });

  it("reads a CLI session's turns from its projected messages and watches the session while open", () => {
    useAcpSessionsStore.setState({
      events: {
        saved: [
          event(1, "user_message", { text: "edit it" }),
          event(2, "agent_message_chunk", { content: { type: "text", text: "Edited." } }),
          event(3, "turn_changes", { turnId: "turn", ...changes("acp-1") }),
          event(4, "turn_complete", { stopReason: "end_turn" }),
        ],
      },
    });
    const { result, unmount } = renderHook(() =>
      useConversationTurns({ projectId: "paper", conversation: { kind: "acp", sessionId: "saved" } }),
    );
    expect(result.current.map((turn) => [turn.snapshotId, turn.number])).toEqual([["acp-1", 1]]);
    expect(useAcpSessionsStore.getState().watched.saved).toBe(1);
    unmount();
    expect(useAcpSessionsStore.getState().watched.saved).toBeUndefined();
  });
});

describe("watchConversationTurns", () => {
  const acpTurn = (start: number, snapshotId: string, turnId: string) => [
    event(start, "user_message", { text: "edit it" }, "saved"),
    event(start + 1, "turn_changes", { turnId, ...changes(snapshotId) }, "saved"),
    event(start + 2, "turn_complete", { stopReason: "end_turn" }, "saved"),
  ].map((item) => ({ ...item, turnId }));

  it("follows a built-in chat's messages until it is stopped, and loads a chat that is only listed", async () => {
    const loadChatBody = vi.fn(async () => null);
    useChatsStore.setState({
      loadChatBody,
      chats: [
        { id: "c1", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [user("a"), reply(changes("s1"))], headOid: null },
        { id: "c2", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [], headOid: null, stub: true },
      ],
    });
    const onChange = vi.fn();
    const watched = watchConversationTurns({ projectId: "paper", conversation: { kind: "chat", chatId: "c1" } }, onChange);
    expect(watched.turns().map((turn) => turn.snapshotId)).toEqual(["s1"]);

    useChatsStore.setState({ live: { c1: [user("a"), reply(changes("s1")), user("b"), reply(changes("s2"))] } });
    expect(onChange).toHaveBeenCalledOnce();
    expect(watched.turns().map((turn) => [turn.snapshotId, turn.number])).toEqual([["s2", 2], ["s1", 1]]);
    useChatsStore.setState({ shownByScope: {} });
    expect(onChange).toHaveBeenCalledOnce();

    watched.stop();
    useChatsStore.setState({ live: {} });
    expect(onChange).toHaveBeenCalledOnce();

    const listed = watchConversationTurns({ projectId: "paper", conversation: { kind: "chat", chatId: "c2" } }, vi.fn());
    expect(listed.turns()).toEqual([]);
    await waitFor(() => expect(loadChatBody).toHaveBeenCalledWith("c2"));
    listed.stop();
  });

  it("follows a CLI session's turns and stops watching the session when stopped", () => {
    useAcpSessionsStore.setState({ events: { saved: acpTurn(1, "acp-1", "turn-1") } });
    const onChange = vi.fn();
    const watched = watchConversationTurns({ projectId: "paper", conversation: { kind: "acp", sessionId: "saved" } }, onChange);
    expect(watched.turns().map((turn) => [turn.snapshotId, turn.number])).toEqual([["acp-1", 1]]);
    expect(useAcpSessionsStore.getState().watched.saved).toBe(1);

    useAcpSessionsStore.setState({ events: { saved: [...acpTurn(1, "acp-1", "turn-1"), ...acpTurn(4, "acp-2", "turn-2")] } });
    expect(onChange).toHaveBeenCalled();
    expect(watched.turns().map((turn) => turn.snapshotId)).toEqual(["acp-2", "acp-1"]);

    watched.stop();
    expect(useAcpSessionsStore.getState().watched.saved).toBeUndefined();
  });

  it("has no turns to follow without a conversation", () => {
    const watched = watchConversationTurns({ projectId: "paper", conversation: null }, vi.fn());
    expect(watched.turns()).toEqual([]);
    watched.stop();
  });
});
