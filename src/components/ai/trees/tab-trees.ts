import { describeError } from "@/lib/app-error";
import {
  type ChatTree,
  type ChatTreeApplyResult,
  type ChatTreeMode,
  chatTreeApply,
  chatTreeFile,
  chatTreeProjectId,
  chatTreeResolve,
} from "@/lib/chat-trees";
import { flushOpenFilesToDisk } from "@/lib/external-file-changes";
import { logError } from "@/lib/log";
import { sharedWriteRefusal } from "@/lib/shared-document-writes";
import { announceGitChange } from "@/components/git/use-branch-switcher";
import { stopAcpSession, useAcpSessionsStore } from "@/store/acp-sessions";
import {
  bindChatTree,
  chatTreeById,
  createChatTree,
  discardChatTree,
  loadChatTreeChanges,
  loadWorktreeSupport,
  rememberChatTreeApply,
  setChatTreeBusy,
  setTabTreeCreating,
  settleChatTreeConflict,
  setTabTreeFailure,
  useChatTreesStore,
} from "@/store/chat-trees";
import { useFilesStore } from "@/store/files";
import { projectFolderIsReadOnly, readOnlyFolderMessage } from "@/store/folder-access";
import { closeTreeTerminals, treeConversationKey } from "./conversation-tree";
import { stopAgentTab } from "../tabs/agent-tab-frame";
import { agentTabKeys } from "../tabs/agent-tab-keys";
import {
  type AgentTab,
  agentTabActive,
  type AgentTreeRef,
  onAgentTabClosed,
  useAgentTabs,
  useAgentTabStatus,
} from "../tabs/agent-tabs";

const TAB_KEY_PREFIX = "tab:";
const TITLE_CHARS = 80;
const CHECKOUT: AgentTreeRef = { mode: "checkout" };

function tabTreeKey(tabId: string): string {
  return `${TAB_KEY_PREFIX}${tabId}`;
}

export function tabTreeId(tab: Pick<AgentTab, "tree">): string | null {
  return tab.tree.mode === "checkout" ? null : tab.tree.treeId;
}

function usesCheckout(tab: AgentTab): boolean {
  return tab.tree.mode === "checkout" && tab.conversation !== null;
}

function ownTree(worktrees: boolean): AgentTreeRef {
  return { mode: worktrees ? "worktree" : "copy", treeId: null };
}

export function defaultTabTree(
  projectId: string | null,
  tabs: readonly AgentTab[],
  worktrees: boolean,
): AgentTreeRef {
  if (!projectId || !tabs.some(usesCheckout)) return CHECKOUT;
  return ownTree(worktrees);
}

function findTab(projectId: string, tabId: string): AgentTab | null {
  return useAgentTabs.getState().tabs(projectId).find((tab) => tab.id === tabId) ?? null;
}

export function newTabTree(projectId: string | null): AgentTreeRef {
  if (!projectId) return CHECKOUT;
  const tabs = useAgentTabs.getState().tabs(projectId);
  const known = useChatTreesStore.getState().worktrees[projectId];
  return defaultTabTree(projectId, tabs, known === true);
}

export function settleNewTabTree(projectId: string | null, tabId: string): void {
  if (!projectId || useChatTreesStore.getState().worktrees[projectId] !== undefined) return;
  void loadWorktreeSupport(projectId).then((worktrees) => {
    const tab = findTab(projectId, tabId);
    if (!tab || tab.conversation || tab.tree.mode === "checkout" || tab.tree.treeId) return;
    useAgentTabs.getState().updateTab(projectId, tabId, { tree: ownTree(worktrees) });
  });
}

export interface TreeSight {
  readonly key: string | null;
}

type TreeVerdict =
  | { readonly kind: "keep" }
  | { readonly kind: "set"; readonly tree: AgentTreeRef }
  | { readonly kind: "bind"; readonly tree: ChatTree; readonly key: string }
  | { readonly kind: "reset" };

export function treeVerdict(
  tab: AgentTab,
  trees: readonly ChatTree[],
  previous: TreeSight | undefined,
): TreeVerdict {
  const key = tab.conversation ? treeConversationKey(tab.conversation) : null;
  const treeId = tabTreeId(tab);
  const own = treeId ? trees.find((tree) => tree.id === treeId) : undefined;
  const provisional = trees.find((tree) => tree.conversationKey === tabTreeKey(tab.id));
  const gone: TreeVerdict =
    treeId && !own && tab.tree.mode !== "checkout"
      ? { kind: "set", tree: { mode: tab.tree.mode, treeId: null } }
      : { kind: "keep" };
  if (key) {
    const bound = trees.find((tree) => tree.conversationKey === key);
    if (bound) return { kind: "set", tree: { mode: bound.mode, treeId: bound.id } };
    if (own && own.conversationKey === tabTreeKey(tab.id)) return { kind: "bind", tree: own, key };
    if (previous && previous.key !== key) return { kind: "set", tree: CHECKOUT };
    return gone;
  }
  if (previous?.key) return { kind: "reset" };
  if (provisional) return { kind: "set", tree: { mode: provisional.mode, treeId: provisional.id } };
  return gone;
}

function bindTree(tree: ChatTree, key: string): void {
  void bindChatTree(tree, key).catch((error: unknown) => logError("bind a chat workspace", error));
}

const freshStarts = new Map<string, string | null>();

export function syncTabTrees(projectId: string, seen: Map<string, TreeSight>): void {
  const trees = useChatTreesStore.getState().trees[projectId];
  if (!trees) return;
  const tabs = useAgentTabs.getState().tabs(projectId);
  for (const tab of tabs) {
    const previous = seen.get(tab.id);
    const key = tab.conversation ? treeConversationKey(tab.conversation) : null;
    if (freshStarts.has(tab.id)) {
      if (freshStarts.get(tab.id) === key) continue;
      freshStarts.delete(tab.id);
    }
    seen.set(tab.id, { key });
    const verdict = treeVerdict(tab, trees, previous);
    if (verdict.kind === "set") useAgentTabs.getState().updateTab(projectId, tab.id, { tree: verdict.tree });
    else if (verdict.kind === "bind") bindTree(verdict.tree, verdict.key);
    else if (verdict.kind === "reset") {
      const others = useAgentTabs.getState().tabs(projectId).filter((entry) => entry.id !== tab.id);
      const worktrees = useChatTreesStore.getState().worktrees[projectId] === true;
      useAgentTabs.getState().updateTab(projectId, tab.id, { tree: defaultTabTree(projectId, others, worktrees) });
    }
  }
  for (const id of [...seen.keys()]) if (!tabs.some((tab) => tab.id === id)) seen.delete(id);
}

const preparing = new Map<string, Promise<string | null>>();

async function createTabTree(projectId: string, tabId: string, mode: ChatTreeMode, title: string | null) {
  setTabTreeFailure(tabId, null);
  setTabTreeCreating(tabId, mode);
  try {
    if (mode === "copy") await flushOpenFilesToDisk(projectId, "save before a chat workspace");
    const name = title?.trim().slice(0, TITLE_CHARS) || null;
    const tree = await createChatTree(projectId, tabTreeKey(tabId), mode, name);
    if (!findTab(projectId, tabId)) {
      await discardChatTree(tree).catch((error: unknown) => logError("discard a chat workspace", error));
      return null;
    }
    useAgentTabs.getState().updateTab(projectId, tabId, { tree: { mode, treeId: tree.id } });
    return tree.virtualProjectId;
  } catch (error) {
    freshStarts.delete(tabId);
    setTabTreeFailure(tabId, { mode, message: describeError(error) });
    return null;
  } finally {
    setTabTreeCreating(tabId, null);
  }
}

function freshTab(projectId: string, tab: AgentTab): AgentTab {
  freshStarts.set(tab.id, tab.conversation ? treeConversationKey(tab.conversation) : null);
  const others = useAgentTabs.getState().tabs(projectId).filter((entry) => entry.id !== tab.id);
  const worktrees = useChatTreesStore.getState().worktrees[projectId] === true;
  useAgentTabs.getState().updateTab(projectId, tab.id, { tree: defaultTabTree(projectId, others, worktrees) });
  return findTab(projectId, tab.id) ?? tab;
}

export function prepareTabTree(
  projectId: string,
  tabId: string,
  title: string | null,
  fresh = false,
): Promise<string | null> {
  const found = findTab(projectId, tabId);
  if (!found) return Promise.resolve(null);
  const tab = fresh && found.conversation && !preparing.has(tabId) ? freshTab(projectId, found) : found;
  if (tab.tree.mode === "checkout") return Promise.resolve(projectId);
  if (tab.tree.treeId) return Promise.resolve(chatTreeProjectId(projectId, tab.tree.treeId));
  const running = preparing.get(tabId);
  if (running) return running;
  const mode = tab.tree.mode;
  const flight = createTabTree(projectId, tabId, mode, title).finally(() => {
    if (preparing.get(tabId) === flight) preparing.delete(tabId);
  });
  preparing.set(tabId, flight);
  return flight;
}

function provisionalTree(projectId: string, tab: AgentTab): ChatTree | null {
  const treeId = tabTreeId(tab);
  const tree = treeId ? chatTreeById(useChatTreesStore.getState(), projectId, treeId) : null;
  return tree && tree.conversationKey === tabTreeKey(tab.id) ? tree : null;
}

const chosenTrees = new Set<string>();

export function chooseTabTree(projectId: string, tabId: string, mode: AgentTreeRef["mode"]): void {
  const tab = findTab(projectId, tabId);
  if (!tab || tab.conversation || preparing.has(tabId) || agentTabActive(useAgentTabStatus.getState(), tabId)) return;
  chosenTrees.add(tabId);
  setTabTreeFailure(tabId, null);
  if (tab.tree.mode === mode) return;
  const unused = provisionalTree(projectId, tab);
  useAgentTabs.getState().updateTab(projectId, tabId, { tree: mode === "checkout" ? CHECKOUT : { mode, treeId: null } });
  if (unused) void discardChatTree(unused).catch((error: unknown) => logError("discard a chat workspace", error));
}

export function otherTreeMode(mode: ChatTreeMode, worktrees: boolean): AgentTreeRef["mode"] {
  if (mode === "worktree") return "copy";
  return worktrees ? "worktree" : "checkout";
}

export async function applyChatTree(projectId: string, tree: ChatTree, paths?: readonly string[]): Promise<ChatTreeApplyResult> {
  if (projectFolderIsReadOnly(projectId)) throw new Error(readOnlyFolderMessage());
  const refusal = sharedWriteRefusal(projectId);
  if (refusal) throw refusal;
  setChatTreeBusy(tree.id, "apply");
  try {
    const files = useFilesStore.getState();
    if (files.projectId === projectId) await files.prepareExternalMutation(projectId);
    const result = await chatTreeApply(tree.id, paths ? [...paths] : null);
    rememberChatTreeApply(tree.id, result);
    const shown = useFilesStore.getState();
    if (result.projectState && shown.projectId === projectId) await shown.applyProjectStateChanged(result.projectState);
    if (result.applied.length > 0) announceGitChange();
    return result;
  } finally {
    setChatTreeBusy(tree.id, null);
    void loadChatTreeChanges(tree.id).catch(() => {});
  }
}

async function takeTreeVersion(projectId: string, tree: ChatTree, path: string): Promise<boolean> {
  const file = await chatTreeFile(tree.id, path);
  const files = useFilesStore.getState();
  if (file.tree !== null) {
    await files.writeProjectFile(projectId, path, file.tree);
    return true;
  }
  if (file.status !== "deleted") return false;
  if (file.project === null) return true;
  if (files.projectId !== projectId) return false;
  await files.deleteEntry(path);
  return true;
}

export async function resolveTreeConflict(
  projectId: string,
  tree: ChatTree,
  path: string,
  useChat: boolean,
): Promise<boolean> {
  setChatTreeBusy(tree.id, "apply");
  try {
    if (useChat && !(await takeTreeVersion(projectId, tree, path))) return false;
    await chatTreeResolve(tree.id, path);
    settleChatTreeConflict(tree.id, path);
    return true;
  } finally {
    setChatTreeBusy(tree.id, null);
    void loadChatTreeChanges(tree.id).catch(() => {});
  }
}

async function closeTabSession(tab: AgentTab): Promise<void> {
  if (tab.runtime !== "acp") return;
  const { acpSlot } = agentTabKeys(tab);
  const id = useAcpSessionsStore.getState().activeByProject[acpSlot];
  if (id) await stopAcpSession(acpSlot, id);
}

export async function discardTabTree(projectId: string, tab: AgentTab, tree: ChatTree): Promise<void> {
  setChatTreeBusy(tree.id, "discard");
  try {
    stopAgentTab(tab.id);
    await closeTabSession(tab);
    await closeTreeTerminals(tree);
    await discardChatTree(tree);
  } finally {
    setChatTreeBusy(tree.id, null);
  }
  const current = findTab(projectId, tab.id);
  if (current && tabTreeId(current) === tree.id) {
    useAgentTabs.getState().updateTab(projectId, tab.id, { tree: { mode: tree.mode, treeId: null } });
  }
}

function waitsForOwnTree(tab: AgentTab): boolean {
  return !tab.conversation && tab.tree.mode !== "checkout" && tab.tree.treeId === null && !chosenTrees.has(tab.id) && !preparing.has(tab.id);
}

function handBackCheckout(projectId: string): void {
  const store = useAgentTabs.getState();
  const tabs = store.tabs(projectId);
  if (tabs.some((tab) => tab.tree.mode === "checkout")) return;
  const active = store.activeTabId(projectId);
  const tab = tabs.find((entry) => entry.id === active && waitsForOwnTree(entry)) ?? tabs.find(waitsForOwnTree);
  if (tab) store.updateTab(projectId, tab.id, { tree: CHECKOUT });
}

onAgentTabClosed((tab) => {
  freshStarts.delete(tab.id);
  chosenTrees.delete(tab.id);
  setTabTreeFailure(tab.id, null);
  if (!tab.projectId) return;
  const own = provisionalTree(tab.projectId, tab);
  if (own && tab.conversation) bindTree(own, treeConversationKey(tab.conversation));
  else if (own) void discardChatTree(own).catch((error: unknown) => logError("discard a chat workspace", error));
  handBackCheckout(tab.projectId);
});
