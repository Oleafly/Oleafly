import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { AssistantScopeWork } from "@/components/ai/assistant-scope";
import type { WorkspaceMenuProps } from "@/components/ai/composer/WorkspaceMenu";
import type { AttachedNoticeItem } from "@/components/ui/attached-notice";
import { describeError } from "@/lib/app-error";
import { type ChatTree, type ChatTreeChanges, chatTreeProjectId } from "@/lib/chat-trees";
import { toast } from "@/lib/toast";
import { chatTreeById, loadChatTreeChanges, setTabTreeFailure, useChatTreesStore } from "@/store/chat-trees";
import { useGitStatusStore } from "@/store/git-status";
import {
  agentTabActive, agentTabStatus, type AgentTab, holdAgentTab, useAgentTabs, useAgentTabStatus,
} from "../tabs/agent-tabs";
import { applyChatTree, chooseTabTree, otherTreeMode, prepareTabTree, tabTreeId } from "./tab-trees";

type Translate = ReturnType<typeof useTranslation<["ai"]>>["t"];

function lineTotals(changes: ChatTreeChanges): { added: number; removed: number } {
  return changes.files.reduce(
    (total, file) => ({ added: total.added + (file.added ?? 0), removed: total.removed + (file.removed ?? 0) }),
    { added: 0, removed: 0 },
  );
}

export function useChatTreeChanges(treeId: string | null, paused: boolean): ChatTreeChanges | null {
  const changes = useChatTreesStore((state) => (treeId ? (state.changes[treeId] ?? null) : null));
  useEffect(() => {
    if (treeId && !paused) void loadChatTreeChanges(treeId).catch(() => {});
  }, [paused, treeId]);
  return changes;
}

export async function applyTabChanges(projectId: string, tab: Pick<AgentTab, "id">, tree: ChatTree, t: Translate) {
  try {
    const result = await applyChatTree(projectId, tree);
    if (result.conflicts.length > 0) useAgentTabs.getState().showDiff(projectId, tab.id);
    else if (result.applied.length > 0) toast.success(t(($) => $.ai.trees.applied, { count: result.applied.length }));
    return result;
  } catch (error) {
    toast.error(t(($) => $.ai.trees.applyFailed, { error: describeError(error) }));
    return null;
  }
}

function creatingNotice(mode: string, t: Translate): AttachedNoticeItem {
  return {
    id: "chat-tree",
    group: "environment",
    tone: "neutral",
    busy: true,
    title: mode === "worktree" ? t(($) => $.ai.trees.creating.worktree) : t(($) => $.ai.trees.creating.copy),
    testId: "chat-tree-notice",
  };
}

function switchLabel(mode: AgentTab["tree"]["mode"], t: Translate): string {
  if (mode === "worktree") return t(($) => $.ai.trees.switchTo.worktree);
  if (mode === "copy") return t(($) => $.ai.trees.switchTo.copy);
  return t(($) => $.ai.trees.switchTo.checkout);
}

export function useTabWork(tab: AgentTab): AssistantScopeWork | undefined {
  const { t } = useTranslation(["ai"]);
  const { id, projectId, conversation } = tab;
  const mode = tab.tree.mode;
  const treeId = tabTreeId(tab);
  const tree = useChatTreesStore((state) => (projectId && treeId ? chatTreeById(state, projectId, treeId) : null));
  const worktrees = useChatTreesStore((state) => (projectId ? state.worktrees[projectId] === true : false));
  const creating = useChatTreesStore((state) => state.creating[id] ?? null);
  const failure = useChatTreesStore((state) => state.failures[id] ?? null);
  const busy = useChatTreesStore((state) => (treeId ? (state.busy[treeId] ?? null) : null));
  const running = useAgentTabStatus((state) => agentTabStatus(state, id).running);
  const active = useAgentTabStatus((state) => agentTabActive(state, id));
  const changes = useChatTreeChanges(tree ? tree.id : null, running);
  const started = conversation !== null;
  const locked = started || active;
  const uncommitted = useGitStatusStore((state) => projectId !== null && state.projectId === projectId && state.count > 0);

  const prepare = useCallback(
    (title: string | null, fresh?: boolean) => (projectId ? prepareTabTree(projectId, id, title, fresh) : Promise.resolve(null)),
    [id, projectId],
  );
  const hold = useCallback(() => holdAgentTab(id), [id]);
  const onChange = useCallback(
    (next: WorkspaceMenuProps["mode"]) => {
      if (projectId) chooseTabTree(projectId, id, next);
    },
    [id, projectId],
  );
  const detail = started && tree?.mode === "worktree" ? tree.branch : null;
  const menu = useMemo<WorkspaceMenuProps | undefined>(
    () =>
      projectId
        ? { mode, git: worktrees, disabled: locked || creating !== null, detail, uncommitted, onChange }
        : undefined,
    [creating, detail, locked, mode, onChange, projectId, uncommitted, worktrees],
  );

  const notice = useMemo<AttachedNoticeItem | null>(() => {
    if (!projectId) return null;
    if (creating) return creatingNotice(creating, t);
    if (failure) {
      const other = otherTreeMode(failure.mode, worktrees);
      return {
        id: "chat-tree",
        group: "environment",
        tone: "error",
        title: failure.mode === "worktree" ? t(($) => $.ai.trees.failed.worktree) : t(($) => $.ai.trees.failed.copy),
        description: failure.message,
        actions: [
          {
            id: "switch",
            label: switchLabel(other, t),
            variant: "primary",
            disabled: locked,
            onSelect: () => chooseTabTree(projectId, id, other),
            testId: "chat-tree-switch",
          },
        ],
        onDismiss: () => setTabTreeFailure(id, null),
        testId: "chat-tree-notice",
      };
    }
    const count = changes?.files.length ?? 0;
    if (!tree || !changes || count === 0) return null;
    const title =
      tree.mode === "worktree"
        ? t(($) => $.ai.trees.status.worktree, { count })
        : t(($) => $.ai.trees.status.copy, { count });
    return {
      id: "chat-tree",
      group: "attention",
      tone: "neutral",
      title,
      stat: lineTotals(changes),
      busy: busy !== null,
      actions: [
        {
          id: "apply",
          label: t(($) => $.ai.trees.apply),
          disabled: busy !== null || running,
          onSelect: () => void applyTabChanges(projectId, { id }, tree, t),
          testId: "chat-tree-apply",
        },
        {
          id: "diff",
          label: t(($) => $.ai.trees.diff),
          onSelect: () => useAgentTabs.getState().showDiff(projectId, id),
          testId: "chat-tree-diff",
        },
      ],
      testId: "chat-tree-notice",
    };
  }, [busy, changes, creating, failure, id, locked, projectId, running, t, tree, worktrees]);

  const workProjectId = projectId && treeId ? chatTreeProjectId(projectId, treeId) : null;
  return useMemo(
    () => (projectId ? { projectId: workProjectId, prepare, hold, menu, notice } : undefined),
    [hold, menu, notice, prepare, projectId, workProjectId],
  );
}
