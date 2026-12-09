import type { ChatTree } from "@/lib/chat-trees";
import type { AgentTab } from "../../tabs/agent-tabs";

export function chatTree(overrides: Partial<ChatTree> = {}): ChatTree {
  const id = overrides.id ?? "0123456789ab";
  const projectId = overrides.projectId ?? "paper";
  return {
    id,
    projectId,
    conversationKey: "tab:t1",
    mode: "worktree",
    root: `/data/chat-trees/${id}/tree`,
    branch: "oleafly/intro-1a2b3c",
    baseRef: "abc",
    createdAt: 1,
    virtualProjectId: `${projectId}~${id}`,
    ...overrides,
  };
}

export function agentTab(overrides: Partial<AgentTab> = {}): AgentTab {
  return {
    id: "t1",
    projectId: "paper",
    runtime: "builtin",
    agentId: null,
    conversation: null,
    title: null,
    view: "chat",
    split: false,
    tree: { mode: "checkout" },
    ...overrides,
  };
}
