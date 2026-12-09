import { selectActiveAgentTab, useAgentTabs, type AgentConversationRef, type AgentTab } from "@/components/ai/tabs/agent-tabs";
import { revealAssistant } from "@/features/assistant-handoff";
import type { ReviewConversation } from "@/features/pdf-review/model";
import { chatTreeBaseProjectId } from "@/lib/chat-trees";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import type { ChatTurnChanges } from "@/store/chats";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { changesKey, useChangesSession } from "./changes/changes-session";

export interface TurnChangesRequest {
  projectId: string;
  conversation: ReviewConversation | null;
  turn: ChatTurnChanges & { snapshotId: string };
  path?: string;
}

function conversationTab(projectId: string, conversation: ReviewConversation): AgentTab | null {
  const tabs = useAgentTabs.getState();
  if (conversation.kind === "chat") {
    return tabs.showConversation(projectId, { kind: "builtin", chatId: conversation.chatId }, { newTab: true });
  }
  const { sessionId } = conversation;
  const agentId = useAcpSessionsStore.getState().sessions[sessionId]?.agentId ?? "";
  const ref: AgentConversationRef = { kind: "acp", sessionId, agentId };
  if (agentId) return tabs.showConversation(projectId, ref, { newTab: true });
  const shown = tabs.tabForConversation(projectId, ref);
  if (shown) tabs.activateTab(projectId, shown.id);
  return shown;
}

export function openTurnChanges({ projectId, conversation, turn, path }: TurnChangesRequest): void {
  if (!conversation) return;
  const project = chatTreeBaseProjectId(projectId);
  const tab = conversationTab(project, conversation);
  if (!tab) return;
  useChangesSession.getState().request(changesKey(conversation), turn.snapshotId, path ?? null);
  useAgentTabs.getState().showDiff(project, tab.id);
  revealAssistant();
}

export function showDiffPanel(): void {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return;
  const tabs = useAgentTabs.getState();
  tabs.showDiff(projectId, tabs.activeTabId(projectId));
  revealAssistant();
}

export function toggleDiffPanel(): void {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return;
  const tab = selectActiveAgentTab(projectId)(useAgentTabs.getState());
  if (tab.view === "diff" && useSettingsStore.getState().assistantOpen) {
    useAgentTabs.getState().updateTab(projectId, tab.id, { view: "chat" });
    return;
  }
  showDiffPanel();
}
