import { create } from "zustand";
import {
  type ChatTree,
  type ChatTreeApplyResult,
  type ChatTreeChanges,
  type ChatTreeMode,
  chatTreeChanges,
  chatTreeCreate,
  chatTreeDiscard,
  chatTreeList,
  chatTreeSetConversation,
} from "@/lib/chat-trees";
import { gitHeadOid } from "@/lib/tauri";

export interface ChatTreeFailure {
  readonly mode: ChatTreeMode;
  readonly message: string;
}

interface ChatTreesState {
  readonly trees: Readonly<Record<string, readonly ChatTree[]>>;
  readonly worktrees: Readonly<Record<string, boolean>>;
  readonly changes: Readonly<Record<string, ChatTreeChanges>>;
  readonly applied: Readonly<Record<string, ChatTreeApplyResult>>;
  readonly busy: Readonly<Record<string, "apply" | "discard">>;
  readonly creating: Readonly<Record<string, ChatTreeMode>>;
  readonly failures: Readonly<Record<string, ChatTreeFailure>>;
}

export const useChatTreesStore = create<ChatTreesState>()(() => ({
  trees: {},
  worktrees: {},
  changes: {},
  applied: {},
  busy: {},
  creating: {},
  failures: {},
}));

type Slice = "worktrees" | "changes" | "applied" | "busy" | "creating" | "failures";

function setEntry<K extends Slice>(slice: K, key: string, value: ChatTreesState[K][string] | undefined): void {
  const current = useChatTreesStore.getState()[slice] as Readonly<Record<string, unknown>>;
  if (value === undefined ? !(key in current) : Object.is(current[key], value)) return;
  useChatTreesStore.setState((state) => {
    const { [key]: _gone, ...rest } = state[slice] as Readonly<Record<string, unknown>>;
    return { [slice]: value === undefined ? rest : { ...rest, [key]: value } };
  });
}

const flights = new Map<string, Promise<unknown>>();

function shared<T>(key: string, task: () => Promise<T>): Promise<T> {
  const running = flights.get(key);
  if (running) return running as Promise<T>;
  const flight: Promise<T> = task().finally(() => {
    if (flights.get(key) === flight) flights.delete(key);
  });
  flights.set(key, flight);
  return flight;
}

function withTree(list: readonly ChatTree[] | undefined, tree: ChatTree): readonly ChatTree[] {
  return [tree, ...(list ?? []).filter((entry) => entry.id !== tree.id)];
}

function remember(tree: ChatTree): void {
  useChatTreesStore.setState((state) => ({
    trees: { ...state.trees, [tree.projectId]: withTree(state.trees[tree.projectId], tree) },
  }));
}

export function chatTreeById(state: Pick<ChatTreesState, "trees">, projectId: string, treeId: string): ChatTree | null {
  return state.trees[projectId]?.find((tree) => tree.id === treeId) ?? null;
}

const unbound = new Map<string, string>();

export function chatTreeForKey(state: Pick<ChatTreesState, "trees">, projectId: string, key: string): ChatTree | null {
  const bound = state.trees[projectId]?.find((tree) => tree.conversationKey === key);
  return bound ?? chatTreeById(state, projectId, unbound.get(key) ?? "");
}

export function loadChatTrees(projectId: string): Promise<readonly ChatTree[]> {
  return shared(`list:${projectId}`, async () => {
    const list = await chatTreeList(projectId);
    useChatTreesStore.setState((state) => ({ trees: { ...state.trees, [projectId]: list } }));
    return list;
  });
}

export function loadWorktreeSupport(projectId: string): Promise<boolean> {
  return shared(`git:${projectId}`, async () => {
    const head = await gitHeadOid(projectId).catch(() => null);
    const supported = head !== null;
    setEntry("worktrees", projectId, supported);
    return supported;
  });
}

export function loadChatTreeChanges(treeId: string): Promise<ChatTreeChanges> {
  return shared(`changes:${treeId}`, async () => {
    const changes = await chatTreeChanges(treeId);
    const current = useChatTreesStore.getState().changes[treeId];
    if (!current || JSON.stringify(current) !== JSON.stringify(changes)) setEntry("changes", treeId, changes);
    return changes;
  });
}

export async function createChatTree(
  projectId: string,
  conversationKey: string,
  mode: ChatTreeMode,
  title: string | null,
): Promise<ChatTree> {
  const tree = await chatTreeCreate(projectId, conversationKey, mode, title);
  remember(tree);
  return tree;
}

export function bindChatTree(tree: ChatTree, conversationKey: string): Promise<ChatTree> {
  return shared(`bind:${tree.id}:${conversationKey}`, async () => {
    unbound.set(conversationKey, tree.id);
    const bound = await chatTreeSetConversation(tree.id, conversationKey);
    unbound.delete(conversationKey);
    remember(bound);
    return bound;
  });
}

export function forgetChatTree(tree: Pick<ChatTree, "id" | "projectId">): void {
  useChatTreesStore.setState((state) => {
    const list = state.trees[tree.projectId];
    const { [tree.id]: _changes, ...changes } = state.changes;
    const { [tree.id]: _applied, ...applied } = state.applied;
    return {
      trees: list ? { ...state.trees, [tree.projectId]: list.filter((entry) => entry.id !== tree.id) } : state.trees,
      changes,
      applied,
    };
  });
}

export async function discardChatTree(tree: Pick<ChatTree, "id" | "projectId">): Promise<void> {
  await chatTreeDiscard(tree.id);
  forgetChatTree(tree);
}

export function setChatTreeBusy(treeId: string, busy: "apply" | "discard" | null): void {
  setEntry("busy", treeId, busy ?? undefined);
}

export function rememberChatTreeApply(treeId: string, result: ChatTreeApplyResult | null): void {
  setEntry("applied", treeId, result ?? undefined);
}

export function settleChatTreeConflict(treeId: string, path: string): void {
  const result = useChatTreesStore.getState().applied[treeId];
  if (!result?.conflicts.some((conflict) => conflict.path === path)) return;
  rememberChatTreeApply(treeId, { ...result, conflicts: result.conflicts.filter((conflict) => conflict.path !== path) });
}

export function setTabTreeCreating(tabId: string, mode: ChatTreeMode | null): void {
  setEntry("creating", tabId, mode ?? undefined);
}

export function setTabTreeFailure(tabId: string, failure: ChatTreeFailure | null): void {
  setEntry("failures", tabId, failure ?? undefined);
}
