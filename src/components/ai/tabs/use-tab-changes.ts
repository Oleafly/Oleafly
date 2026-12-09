import { shownTurn, storedChat } from "@/components/editor/diff/changes/shown-turn";
import { tabTreeId } from "@/components/ai/trees/tab-trees";
import { turnChangesFrom } from "@/lib/agent-turns";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useChatsStore } from "@/store/chats";
import type { AgentTab } from "./agent-tabs";

export function useTabHasChanges(tab: Pick<AgentTab, "conversation" | "tree">): boolean {
  const treeId = tabTreeId(tab);
  const ownTree = tab.tree.mode !== "checkout";
  const chatId = !ownTree && tab.conversation?.kind === "builtin" ? tab.conversation.chatId : null;
  const sessionId = !ownTree && tab.conversation?.kind === "acp" ? tab.conversation.sessionId : null;
  const inChat = useChatsStore((state) =>
    chatId ? (state.live[chatId] ?? storedChat(state, chatId)?.messages)?.some((message) => shownTurn(message.turnChanges)) === true : false,
  );
  const inSession = useAcpSessionsStore((state) =>
    sessionId
      ? state.events[sessionId]?.some((event) => event.kind === "turn_changes" && shownTurn(turnChangesFrom(event.data) ?? undefined)) === true
      : false,
  );
  if (ownTree) return treeId !== null;
  return inChat || inSession;
}
