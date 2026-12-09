import { invoke } from "@tauri-apps/api/core";
import type { ProjectStateChanged } from "@/lib/tauri";

export type ChatTreeMode = "worktree" | "copy";
export interface ChatTree {
  id: string;
  projectId: string;
  conversationKey: string;
  mode: ChatTreeMode;
  root: string;
  branch: string | null;
  baseRef: string | null;
  createdAt: number;
  virtualProjectId: string;
}
export type ChatTreeFileStatus = "added" | "modified" | "deleted";
export interface ChatTreeFileChange {
  path: string;
  status: ChatTreeFileStatus;
  added: number | null;
  removed: number | null;
}
export interface ChatTreeChanges { files: ChatTreeFileChange[] }
export interface ChatTreeFile {
  path: string;
  status: ChatTreeFileStatus | null;
  base: string | null;
  tree: string | null;
  project: string | null;
  binary: boolean;
  tooLarge: boolean;
}
export type ChatTreeConflictReason =
  | "both_changed"
  | "added_in_both"
  | "deleted_in_project"
  | "changed_in_project"
  | "binary"
  | "failed";
export interface ChatTreeConflict { path: string; reason: ChatTreeConflictReason; detail: string | null }
export interface ChatTreeApplyResult {
  applied: string[];
  conflicts: ChatTreeConflict[];
  commit: string | null;
  projectState: ProjectStateChanged | null;
}

const TREE_SEPARATOR = "~";
const TREE_ID = /^[0-9a-f]{12}$/;
const PLAIN_PROJECT_ID = /^[A-Za-z0-9_-]+$/;

export function chatTreeProjectId(projectId: string, treeId: string): string {
  return `${projectId}${TREE_SEPARATOR}${treeId}`;
}

export function chatTreeBaseProjectId(projectId: string): string {
  const at = projectId.indexOf(TREE_SEPARATOR);
  if (at < 0) return projectId;
  const base = projectId.slice(0, at);
  return PLAIN_PROJECT_ID.test(base) && TREE_ID.test(projectId.slice(at + 1)) ? base : projectId;
}

export const chatTreeCreate = (projectId: string, conversationKey: string, mode: ChatTreeMode, title: string | null = null) =>
  invoke<ChatTree>("chat_tree_create", { projectId, conversationKey, mode, title });
export const chatTreeList = (projectId: string) => invoke<ChatTree[]>("chat_tree_list", { projectId });
export const chatTreeSetConversation = (treeId: string, conversationKey: string) =>
  invoke<ChatTree>("chat_tree_set_conversation", { treeId, conversationKey });
export const chatTreeChanges = (treeId: string) => invoke<ChatTreeChanges>("chat_tree_changes", { treeId });
export const chatTreeFile = (treeId: string, path: string) => invoke<ChatTreeFile>("chat_tree_file", { treeId, path });
export const chatTreeApply = (treeId: string, paths: string[] | null = null) =>
  invoke<ChatTreeApplyResult>("chat_tree_apply", { treeId, paths });
export const chatTreeResolve = (treeId: string, path: string) => invoke<void>("chat_tree_resolve", { treeId, path });
export const chatTreeDiscard = (treeId: string) => invoke<void>("chat_tree_discard", { treeId });
