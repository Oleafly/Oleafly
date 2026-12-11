import { useEffect } from "react";
import { GIT_CHANGED_EVENT } from "@/components/git/use-branch-switcher";
import { acpSessionPage } from "@/lib/acp";
import { logError } from "@/lib/log";
import { savedChatIds } from "@/store/chats";
import { loadChatTrees, loadWorktreeSupport, useChatTreesStore } from "@/store/chat-trees";
import { type AgentConversationRef, conversationKey, useAgentTabs } from "../tabs/agent-tabs";
import { syncTabTrees, type TreeSight } from "./tab-trees";

const SESSION_PAGE = 200;

export function useChatTreeSync(projectId: string | null): void {
  useEffect(() => {
    if (!projectId) return;
    const seen = new Map<string, TreeSight>();
    let syncing = false;
    let again = false;
    const sync = () => {
      if (syncing) {
        again = true;
        return;
      }
      syncing = true;
      try {
        do {
          again = false;
          syncTabTrees(projectId, seen);
        } while (again);
      } finally {
        syncing = false;
      }
    };
    const refreshGit = () => void loadWorktreeSupport(projectId);
    void loadChatTrees(projectId).catch((error: unknown) => logError("list chat workspaces", error));
    refreshGit();
    sync();
    const stops = [useAgentTabs.subscribe(sync), useChatTreesStore.subscribe(sync)];
    window.addEventListener(GIT_CHANGED_EVENT, refreshGit);
    return () => {
      for (const stop of stops) stop();
      window.removeEventListener(GIT_CHANGED_EVENT, refreshGit);
    };
  }, [projectId]);
}

async function liveSessions(projectId: string): Promise<((sessionId: string) => boolean) | null> {
  try {
    const page = await acpSessionPage(projectId, { limit: SESSION_PAGE });
    if (page.hasMore) return () => true;
    const ids = new Set(page.sessions.map((session) => session.id));
    return (sessionId) => ids.has(sessionId);
  } catch {
    return null;
  }
}

export function usePruneAgentTabs(projectId: string | null): void {
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    const open = useAgentTabs.getState().tabs(projectId);
    const known = new Set(open.flatMap(({ conversation }) => (conversation ? [conversationKey(conversation)] : [])));
    void Promise.all([savedChatIds(projectId), liveSessions(projectId)]).then(([chats, sessions]) => {
      if (!live) return;
      const saved = (ref: AgentConversationRef) =>
        ref.kind === "builtin" ? (chats?.has(ref.chatId) ?? true) : (sessions?.(ref.sessionId) ?? true);
      const alive = (ref: AgentConversationRef) => !known.has(conversationKey(ref)) || saved(ref);
      useAgentTabs.getState().pruneTabs(projectId, alive);
    });
    return () => {
      live = false;
    };
  }, [projectId]);
}
