import type { ChatTree, ChatTreeMode } from "@/lib/chat-trees";
import { logError } from "@/lib/log";
import { chatTreeForKey, discardChatTree, loadChatTrees, useChatTreesStore } from "@/store/chat-trees";
import type { AgentConversationRef } from "../tabs/agent-tabs";

export function treeConversationKey(ref: AgentConversationRef): string {
  return ref.kind === "builtin" ? `builtin:${ref.chatId}` : `acp:${ref.sessionId}`;
}

export async function closeTreeTerminals(tree: Pick<ChatTree, "virtualProjectId">): Promise<void> {
  const { termKill, termList } = await import("@/lib/terminal-ipc");
  const sessions = await termList(tree.virtualProjectId).catch(() => []);
  await Promise.all(sessions.map((session) => termKill(tree.virtualProjectId, session.id).catch(() => {})));
}

async function conversationTree(projectId: string, ref: AgentConversationRef): Promise<ChatTree | null> {
  const key = treeConversationKey(ref);
  if (!useChatTreesStore.getState().trees[projectId]) await loadChatTrees(projectId).catch(() => {});
  return chatTreeForKey(useChatTreesStore.getState(), projectId, key);
}

export async function discardConversationTree(projectId: string, ref: AgentConversationRef): Promise<void> {
  const tree = await conversationTree(projectId, ref);
  if (!tree) return;
  await closeTreeTerminals(tree);
  await discardChatTree(tree).catch((error: unknown) => logError("discard a chat workspace", error));
}

export function useConversationTreeMode(projectId: string | null, ref: AgentConversationRef | null): ChatTreeMode | null {
  const key = ref ? treeConversationKey(ref) : null;
  return useChatTreesStore((state) => (projectId && key ? (chatTreeForKey(state, projectId, key)?.mode ?? null) : null));
}
