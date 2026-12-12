import { useEffect, useMemo } from "react";
import { createAcpConversation, useAcpConversation, useAcpMessages } from "@/components/ai/acp/conversation";
import type { TurnChange, TurnSkipped, TurnUnavailable } from "@/lib/agent-turns";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { type ChatMessage, type ChatTurnChanges, useChatsStore } from "@/store/chats";
import type { ChangesTarget } from "./changes-session";
import { shownTurn, storedChat } from "./shown-turn";

export interface ConversationTurn {
  snapshotId: string;
  number: number;
  createdAt: number | null;
  files: readonly TurnChange[];
  moreFiles: number;
  skipped: readonly TurnSkipped[];
  unavailable: TurnUnavailable | null;
  overlapped: boolean;
  committed: Readonly<Record<string, string>>;
}

type TurnMessage = Pick<ChatMessage, "role" | "turnChanges" | "createdAt">;

const NO_COMMITS: Readonly<Record<string, string>> = {};

function turnOf(changes: ChatTurnChanges & { snapshotId: string }, number: number, createdAt: number | null): ConversationTurn {
  return {
    snapshotId: changes.snapshotId,
    number,
    createdAt,
    files: changes.files,
    moreFiles: changes.moreFiles,
    skipped: changes.skipped,
    unavailable: changes.unavailable,
    overlapped: changes.overlapped,
    committed: changes.committed ?? NO_COMMITS,
  };
}

export function turnsFromMessages(messages: readonly TurnMessage[]): ConversationTurn[] {
  const turns: ConversationTurn[] = [];
  const seen = new Set<string>();
  let prompts = 0;
  for (const message of messages) {
    if (message.role === "user") {
      prompts += 1;
      continue;
    }
    const changes = message.turnChanges;
    if (!shownTurn(changes) || seen.has(changes.snapshotId)) continue;
    seen.add(changes.snapshotId);
    turns.push(turnOf(changes, Math.max(prompts, 1), message.createdAt ?? null));
  }
  return turns.reverse();
}

export function useConversationTurns({ conversation }: ChangesTarget): ConversationTurn[] {
  const chatId = conversation?.kind === "chat" ? conversation.chatId : null;
  const sessionId = conversation?.kind === "acp" ? conversation.sessionId : null;
  const chatMessages = useChatsStore((state) => (chatId ? state.live[chatId] ?? storedChat(state, chatId)?.messages : undefined));
  const stub = useChatsStore((state) => (chatId ? storedChat(state, chatId)?.stub === true : false));
  const acp = useAcpConversation(sessionId, false);
  const rows = useAcpMessages(acp);
  useEffect(() => {
    if (chatId && stub) void useChatsStore.getState().loadChatBody(chatId);
  }, [chatId, stub]);
  useEffect(() => (sessionId ? useAcpSessionsStore.getState().watch(sessionId) : undefined), [sessionId]);
  return useMemo(() => {
    if (chatId) return turnsFromMessages(chatMessages ?? []);
    if (sessionId) return turnsFromMessages(rows.map((row) => row.msg));
    return [];
  }, [chatId, chatMessages, rows, sessionId]);
}

export function useConversationTurnsLoading({ conversation }: ChangesTarget): boolean {
  const chatId = conversation?.kind === "chat" ? conversation.chatId : null;
  const sessionId = conversation?.kind === "acp" ? conversation.sessionId : null;
  const chatLoading = useChatsStore((state) => (chatId ? storedChat(state, chatId)?.stub === true && !state.live[chatId] : false));
  const acpLoading = useAcpSessionsStore((state) => (sessionId ? state.events[sessionId] === undefined : false));
  return chatLoading || acpLoading;
}

export interface WatchedTurns {
  turns: () => readonly ConversationTurn[];
  stop: () => void;
}

export function watchConversationTurns({ conversation }: ChangesTarget, onChange: () => void): WatchedTurns {
  if (conversation?.kind === "chat") {
    const { chatId } = conversation;
    const messages = () => {
      const state = useChatsStore.getState();
      return state.live[chatId] ?? storedChat(state, chatId)?.messages;
    };
    if (storedChat(useChatsStore.getState(), chatId)?.stub) void useChatsStore.getState().loadChatBody(chatId);
    let seen = messages();
    let turns = turnsFromMessages(seen ?? []);
    const stop = useChatsStore.subscribe(() => {
      const next = messages();
      if (next === seen) return;
      seen = next;
      turns = turnsFromMessages(next ?? []);
      onChange();
    });
    return { turns: () => turns, stop };
  }
  if (conversation?.kind === "acp") {
    const acp = createAcpConversation(conversation.sessionId);
    const disconnect = acp.connect();
    const release = useAcpSessionsStore.getState().watch(conversation.sessionId);
    const read = () => turnsFromMessages(acp.getMessages().map((row) => row.msg));
    let turns = read();
    const off = acp.subscribe(() => {
      turns = read();
      onChange();
    });
    return {
      turns: () => turns,
      stop: () => {
        off();
        disconnect();
        release();
      },
    };
  }
  return { turns: () => [], stop: () => {} };
}
