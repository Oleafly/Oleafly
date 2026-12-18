import { activeViews } from "@oleafly/workspace/groups";
import type { TabGroups } from "@oleafly/workspace/tab-groups";
import { create } from "zustand";
import { readString, writeJson } from "@/lib/local-storage";
import { useAssistantRuntimeStore } from "@/store/assistant-runtime";
import { loadAgentTabGroups } from "./load-agent-tab-groups";

export type AgentRuntime = "builtin" | "acp";
export type AgentConversationRef =
  | { kind: "builtin"; chatId: string }
  | { kind: "acp"; sessionId: string; agentId: string };
export type AgentTreeRef = { mode: "checkout" } | { mode: "worktree" | "copy"; treeId: string | null };
export interface AgentTab {
  id: string;
  projectId: string | null;
  runtime: AgentRuntime;
  agentId: string | null;
  conversation: AgentConversationRef | null;
  title: string | null;
  view: "chat" | "diff";
  tree: AgentTreeRef;
}

export type AgentTabPatch = Partial<Omit<AgentTab, "id" | "projectId">>;

export interface AgentTabLayout {
  readonly tabs: readonly AgentTab[];
  readonly activeId: string;
  readonly groups: TabGroups | null;
  readonly parked?: unknown;
}

export interface AgentTabGroupEngine {
  adopt(layout: AgentTabLayout): AgentTabLayout;
  open(layout: AgentTabLayout, tab: AgentTab): AgentTabLayout;
  close(layout: AgentTabLayout, id: string): AgentTabLayout;
  activate(layout: AgentTabLayout, id: string): AgentTabLayout;
  move(layout: AgentTabLayout, id: string, toIndex: number): AgentTabLayout;
  prune(layout: AgentTabLayout, rest: readonly AgentTab[]): AgentTabLayout;
  focus(layout: AgentTabLayout, groupId: string): AgentTabLayout;
}

type ProjectTabs = AgentTabLayout;

interface AgentTabsState {
  layouts: Readonly<Record<string, ProjectTabs>>;
  tabs: (projectId: string | null) => readonly AgentTab[];
  activeTabId: (projectId: string | null) => string;
  openTab: (projectId: string | null, init?: AgentTabPatch) => AgentTab;
  closeTab: (projectId: string | null, id: string) => void;
  activateTab: (projectId: string | null, id: string) => void;
  moveTab: (projectId: string | null, id: string, toIndex: number) => void;
  focusGroup: (projectId: string | null, groupId: string) => void;
  updateTab: (projectId: string | null, id: string, patch: AgentTabPatch) => void;
  showConversation: (
    projectId: string | null,
    ref: AgentConversationRef,
    opts?: { newTab?: boolean },
  ) => AgentTab;
  showDiff: (projectId: string | null, tabId: string) => void;
  tabForConversation: (projectId: string | null, ref: AgentConversationRef) => AgentTab | null;
  pruneTabs: (projectId: string | null, alive: (ref: AgentConversationRef) => boolean) => void;
  forgetConversation: (projectId: string | null, ref: AgentConversationRef) => void;
}

const AGENT_LAYOUT_PREFIX = "oleafly.assistant.layout.";
const LAYOUT_VERSION = 2;
const NO_PROJECT = "";
const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/;

const layoutKey = (projectId: string | null): string => projectId ?? NO_PROJECT;

export function agentLayoutStorageKey(projectId: string): string {
  return `${AGENT_LAYOUT_PREFIX}${projectId}`;
}

function newTabId(): string {
  return `t${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

export function conversationKey(ref: AgentConversationRef): string {
  return ref.kind === "builtin" ? `chat:${ref.chatId}` : `acp:${ref.sessionId}`;
}

const runtimeOf = (ref: AgentConversationRef): AgentRuntime => (ref.kind === "acp" ? "acp" : "builtin");
const keyOf = (ref: AgentConversationRef | null): string | null => (ref ? conversationKey(ref) : null);

export function sameConversation(a: AgentConversationRef | null, b: AgentConversationRef | null): boolean {
  return a !== null && b !== null && conversationKey(a) === conversationKey(b);
}

function createTab(projectId: string | null, init: AgentTabPatch = {}): AgentTab {
  const conversation = init.conversation ?? null;
  const runtime = conversation ? runtimeOf(conversation) : (init.runtime ?? "builtin");
  return {
    id: newTabId(),
    projectId,
    runtime,
    agentId: conversation?.kind === "acp" ? conversation.agentId : runtime === "acp" ? (init.agentId ?? null) : null,
    conversation,
    title: init.title ?? null,
    view: init.view ?? "chat",
    tree: init.tree ?? { mode: "checkout" },
  };
}

function freshLayout(projectId: string | null): ProjectTabs {
  const tab = createTab(projectId, projectId && useAssistantRuntimeStore.getState().runtime === "acp" ? { runtime: "acp" } : {});
  return { tabs: [tab], activeId: tab.id, groups: null };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseConversation(value: unknown): AgentConversationRef | null {
  if (!value || typeof value !== "object") return null;
  const ref = value as Record<string, unknown>;
  const chatId = text(ref.chatId);
  if (ref.kind === "builtin" && chatId) return { kind: "builtin", chatId };
  const sessionId = text(ref.sessionId);
  const agentId = text(ref.agentId);
  if (ref.kind === "acp" && sessionId && agentId) return { kind: "acp", sessionId, agentId };
  return null;
}

function parseTree(value: unknown): AgentTreeRef {
  if (!value || typeof value !== "object") return { mode: "checkout" };
  const tree = value as Record<string, unknown>;
  if (tree.mode === "worktree" || tree.mode === "copy") return { mode: tree.mode, treeId: text(tree.treeId) };
  return { mode: "checkout" };
}

function parseTab(value: unknown, projectId: string): AgentTab | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !TAB_ID.test(raw.id)) return null;
  const conversation = parseConversation(raw.conversation);
  const runtime: AgentRuntime = conversation ? runtimeOf(conversation) : raw.runtime === "acp" ? "acp" : "builtin";
  return {
    id: raw.id,
    projectId,
    runtime,
    agentId: conversation?.kind === "acp" ? conversation.agentId : runtime === "acp" ? text(raw.agentId) : null,
    conversation,
    title: text(raw.title),
    view: raw.view === "diff" ? "diff" : "chat",
    tree: parseTree(raw.tree),
  };
}

function parseLayout(value: unknown, projectId: string): ProjectTabs | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if ((raw.v !== 1 && raw.v !== LAYOUT_VERSION) || !Array.isArray(raw.tabs)) return null;
  const seen = new Set<string>();
  const tabs: AgentTab[] = [];
  for (const entry of raw.tabs) {
    const tab = parseTab(entry, projectId);
    if (!tab || seen.has(tab.id)) continue;
    seen.add(tab.id);
    tabs.push(tab);
  }
  if (tabs.length === 0) return null;
  const activeId = typeof raw.active === "string" && seen.has(raw.active) ? raw.active : tabs[0].id;
  return raw.groups === undefined ? { tabs, activeId, groups: null } : { tabs, activeId, groups: null, parked: raw.groups };
}

function writeLayout(projectId: string | null, layout: ProjectTabs): string | null {
  if (projectId === null) return null;
  const stored = {
    v: LAYOUT_VERSION,
    active: layout.activeId,
    tabs: layout.tabs.map(({ projectId: _project, ...tab }) => tab),
    groups: layout.groups ?? layout.parked,
  };
  writeJson(agentLayoutStorageKey(projectId), stored);
  return readString(agentLayoutStorageKey(projectId));
}

let libraryLayout: ProjectTabs | null = null;
const restored = new Map<string, { raw: string | null; layout: ProjectTabs }>();
let groupEngine: AgentTabGroupEngine | null = null;

function grouped(layout: ProjectTabs): AgentTabGroupEngine | null {
  return layout.groups ? groupEngine : null;
}

function restoredLayout(projectId: string | null): ProjectTabs {
  if (projectId === null) {
    libraryLayout ??= freshLayout(null);
    return libraryLayout;
  }
  const raw = readString(agentLayoutStorageKey(projectId));
  const cached = restored.get(projectId);
  if (cached && cached.raw === raw) return cached.layout;
  let layout: ProjectTabs | null = null;
  if (raw) {
    try {
      layout = parseLayout(JSON.parse(raw), projectId);
    } catch {
      layout = null;
    }
  }
  if (layout) {
    if (layout.parked !== undefined && groupEngine) layout = groupEngine.adopt(layout);
    else if (layout.parked !== undefined) void loadAgentTabGroups().catch(() => undefined);
    restored.set(projectId, { raw, layout });
    return layout;
  }
  const fresh = freshLayout(projectId);
  restored.set(projectId, { raw: writeLayout(projectId, fresh), layout: fresh });
  return fresh;
}

function layoutOf(state: Pick<AgentTabsState, "layouts">, projectId: string | null): ProjectTabs {
  return state.layouts[layoutKey(projectId)] ?? restoredLayout(projectId);
}

export function selectAgentTabs(projectId: string | null) {
  return (state: Pick<AgentTabsState, "layouts">): readonly AgentTab[] => layoutOf(state, projectId).tabs;
}

export function selectActiveAgentTabId(projectId: string | null) {
  return (state: Pick<AgentTabsState, "layouts">): string => layoutOf(state, projectId).activeId;
}

export function selectAgentTabGroups(projectId: string | null) {
  return (state: Pick<AgentTabsState, "layouts">): TabGroups | null => layoutOf(state, projectId).groups;
}

const shownCache = new WeakMap<ProjectTabs, readonly string[]>();

export function selectShownAgentTabIds(projectId: string | null) {
  return (state: Pick<AgentTabsState, "layouts">): readonly string[] => {
    const layout = layoutOf(state, projectId);
    let shown = shownCache.get(layout);
    if (!shown) {
      shown = layout.groups ? activeViews(layout.groups.layout.root) : [layout.activeId];
      shownCache.set(layout, shown);
    }
    return shown;
  };
}

export function selectActiveAgentTab(projectId: string | null) {
  return (state: Pick<AgentTabsState, "layouts">): AgentTab => {
    const layout = layoutOf(state, projectId);
    return layout.tabs.find((tab) => tab.id === layout.activeId) ?? layout.tabs[0];
  };
}

type TabClosedListener = (tab: AgentTab, last: boolean) => void;
const closedListeners = new Set<TabClosedListener>();

export function onAgentTabClosed(listener: TabClosedListener): () => void {
  closedListeners.add(listener);
  return () => {
    closedListeners.delete(listener);
  };
}

function announceClosed(tabs: readonly AgentTab[], last = false): void {
  for (const tab of tabs) {
    useAgentTabStatus.getState().clear(tab.id);
    for (const listener of [...closedListeners]) listener(tab, last);
  }
}

function samePatch(tab: AgentTab, patch: AgentTabPatch): boolean {
  return (Object.keys(patch) as (keyof AgentTabPatch)[]).every((key) => {
    const next = patch[key];
    const current = tab[key];
    if (key === "conversation") {
      return (next ?? null) === null ? current === null : sameConversation(current as AgentConversationRef | null, next as AgentConversationRef);
    }
    if (key === "tree") return JSON.stringify(current) === JSON.stringify(next);
    return Object.is(current, next);
  });
}

function patched(tab: AgentTab, patch: AgentTabPatch): AgentTab {
  const next = { ...tab, ...patch, id: tab.id, projectId: tab.projectId };
  if (patch.conversation === undefined && patch.runtime && next.conversation && runtimeOf(next.conversation) !== patch.runtime) {
    next.conversation = null;
  }
  if (next.conversation) {
    next.runtime = runtimeOf(next.conversation);
    if (next.conversation.kind === "acp") next.agentId = next.conversation.agentId;
  }
  if (next.runtime === "builtin") next.agentId = null;
  if (keyOf(tab.conversation) !== keyOf(next.conversation)) {
    if (patch.title === undefined) next.title = null;
    if (patch.view === undefined) next.view = "chat";
  }
  return next;
}

function commit(projectId: string | null, layout: ProjectTabs): void {
  writeLayout(projectId, layout);
  useAgentTabs.setState((state) => ({ layouts: { ...state.layouts, [layoutKey(projectId)]: layout } }));
}

export function changeAgentTabs(projectId: string | null, change: (layout: AgentTabLayout) => AgentTabLayout): void {
  const layout = layoutOf(useAgentTabs.getState(), projectId);
  const next = change(layout);
  if (next !== layout) commit(projectId, next);
}

export function installAgentTabGroups(engine: AgentTabGroupEngine): void {
  groupEngine = engine;
  const layouts: Record<string, ProjectTabs> = { ...useAgentTabs.getState().layouts };
  for (const [projectId, entry] of restored) if (entry.layout.parked !== undefined) layouts[projectId] ??= entry.layout;
  const parked = Object.entries(layouts).filter(([, layout]) => layout.parked !== undefined);
  for (const [key, layout] of parked) layouts[key] = engine.adopt(layout);
  if (parked.length > 0) useAgentTabs.setState({ layouts });
}

export const useAgentTabs = create<AgentTabsState>()((_set, get) => {
  return {
    layouts: {},
    tabs: (projectId) => layoutOf(get(), projectId).tabs,
    activeTabId: (projectId) => layoutOf(get(), projectId).activeId,
    openTab: (projectId, init) => {
      const layout = layoutOf(get(), projectId);
      const active = layout.tabs.find((tab) => tab.id === layout.activeId);
      const inherited: AgentTabPatch = init?.conversation || init?.runtime
        ? {}
        : { runtime: active?.runtime ?? "builtin", agentId: active?.agentId ?? null };
      const tab = createTab(projectId, { ...inherited, ...init });
      commit(projectId, grouped(layout)?.open(layout, tab) ?? { ...layout, tabs: [...layout.tabs, tab], activeId: tab.id });
      return tab;
    },
    closeTab: (projectId, id) => {
      const layout = layoutOf(get(), projectId);
      const index = layout.tabs.findIndex((tab) => tab.id === id);
      if (index < 0) return;
      const closed = layout.tabs[index];
      const rest = layout.tabs.filter((tab) => tab.id !== id);
      if (rest.length === 0) {
        const fresh = createTab(projectId, { runtime: closed.runtime, agentId: closed.agentId });
        commit(projectId, { tabs: [fresh], activeId: fresh.id, groups: null });
      } else {
        const activeId = layout.activeId === id ? rest[Math.min(index, rest.length - 1)].id : layout.activeId;
        commit(projectId, grouped(layout)?.close(layout, id) ?? { ...layout, tabs: rest, activeId });
      }
      announceClosed([closed], rest.length === 0);
    },
    activateTab: (projectId, id) => {
      const layout = layoutOf(get(), projectId);
      if (layout.activeId === id || !layout.tabs.some((tab) => tab.id === id)) return;
      commit(projectId, grouped(layout)?.activate(layout, id) ?? { ...layout, activeId: id });
    },
    moveTab: (projectId, id, toIndex) => {
      const layout = layoutOf(get(), projectId);
      const group = grouped(layout);
      if (group) return changeAgentTabs(projectId, (current) => group.move(current, id, toIndex));
      const from = layout.tabs.findIndex((tab) => tab.id === id);
      if (from < 0) return;
      const target = Math.max(0, Math.min(layout.tabs.length - 1, Math.trunc(toIndex)));
      if (target === from) return;
      const tabs = layout.tabs.filter((tab) => tab.id !== id);
      tabs.splice(target, 0, layout.tabs[from]);
      commit(projectId, { ...layout, tabs });
    },
    focusGroup: (projectId, groupId) => {
      const group = grouped(layoutOf(get(), projectId));
      if (group) changeAgentTabs(projectId, (current) => group.focus(current, groupId));
    },
    updateTab: (projectId, id, patch) => {
      const layout = layoutOf(get(), projectId);
      const tab = layout.tabs.find((entry) => entry.id === id);
      if (!tab || samePatch(tab, patch)) return;
      const next = patched(tab, patch);
      commit(projectId, { ...layout, tabs: layout.tabs.map((entry) => (entry.id === id ? next : entry)) });
    },
    showConversation: (projectId, ref, opts) => {
      const shown = get().tabForConversation(projectId, ref);
      if (shown) {
        get().activateTab(projectId, shown.id);
        return shown;
      }
      const layout = layoutOf(get(), projectId);
      const active = layout.tabs.find((tab) => tab.id === layout.activeId) ?? layout.tabs[0];
      const blank = active.conversation === null && !agentTabHeld(useAgentTabStatus.getState(), active.id);
      if (opts?.newTab || !blank) return get().openTab(projectId, { conversation: ref, view: "chat" });
      const next = patched(active, { conversation: ref, title: null, view: "chat" });
      commit(projectId, { ...layout, tabs: layout.tabs.map((tab) => (tab.id === active.id ? next : tab)), activeId: active.id });
      return next;
    },
    showDiff: (projectId, tabId) => {
      const layout = layoutOf(get(), projectId);
      const tab = layout.tabs.find((entry) => entry.id === tabId);
      if (!tab) return;
      const next = patched(tab, { view: "diff" });
      if (layout.activeId === tabId && tab.view === "diff") return;
      const updated = { ...layout, tabs: layout.tabs.map((entry) => (entry.id === tabId ? next : entry)) };
      commit(projectId, grouped(updated)?.activate(updated, tabId) ?? { ...updated, activeId: tabId });
    },
    tabForConversation: (projectId, ref) =>
      layoutOf(get(), projectId).tabs.find((tab) => sameConversation(tab.conversation, ref)) ?? null,
    pruneTabs: (projectId, alive) => {
      const layout = layoutOf(get(), projectId);
      const gone = layout.tabs.filter((tab) => tab.conversation !== null && !alive(tab.conversation));
      if (gone.length === 0) return;
      const rest = layout.tabs.filter((tab) => !gone.includes(tab));
      if (rest.length === 0) {
        const fresh = createTab(projectId);
        commit(projectId, { tabs: [fresh], activeId: fresh.id, groups: null });
      } else {
        commit(
          projectId,
          grouped(layout)?.prune(layout, rest) ?? {
            ...layout,
            tabs: rest,
            activeId: rest.some((tab) => tab.id === layout.activeId) ? layout.activeId : rest[0].id,
          },
        );
      }
      announceClosed(gone);
    },
    forgetConversation: (projectId, ref) => {
      const layout = layoutOf(get(), projectId);
      const showing = layout.tabs.filter((tab) => sameConversation(tab.conversation, ref));
      if (showing.length === 0) return;
      if (showing.length < layout.tabs.length) {
        for (const tab of showing) get().closeTab(projectId, tab.id);
        return;
      }
      commit(projectId, {
        ...layout,
        tabs: layout.tabs.map((tab) => (showing.includes(tab) ? { ...tab, conversation: null, title: null, view: "chat" } : tab)),
      });
    },
  };
});

interface AgentTabStatus {
  running: boolean;
  approval: boolean;
  queued: boolean;
  providerId: string | null;
  chatHidden?: boolean;
  starting?: number;
}

export const IDLE_AGENT_TAB: AgentTabStatus = { running: false, approval: false, queued: false, providerId: null };

interface AgentTabStatusState {
  byTab: Readonly<Record<string, AgentTabStatus>>;
  report: (tabId: string, patch: Partial<AgentTabStatus>) => void;
  clear: (tabId: string) => void;
}

export const useAgentTabStatus = create<AgentTabStatusState>()((set, get) => ({
  byTab: {},
  report: (tabId, patch) => {
    const current = get().byTab[tabId] ?? IDLE_AGENT_TAB;
    const keys = Object.keys(patch) as (keyof AgentTabStatus)[];
    if (keys.every((key) => patch[key] === undefined || Object.is(current[key], patch[key]))) return;
    const next = { ...current };
    for (const key of keys) {
      const value = patch[key];
      if (value !== undefined) Object.assign(next, { [key]: value });
    }
    set((state) => ({ byTab: { ...state.byTab, [tabId]: next } }));
  },
  clear: (tabId) => {
    if (!(tabId in get().byTab)) return;
    set((state) => {
      const { [tabId]: _gone, ...rest } = state.byTab;
      return { byTab: rest };
    });
  },
}));

export function agentTabStatus(state: Pick<AgentTabStatusState, "byTab">, tabId: string): AgentTabStatus {
  return state.byTab[tabId] ?? IDLE_AGENT_TAB;
}

export function agentTabActive(state: Pick<AgentTabStatusState, "byTab">, tabId: string): boolean {
  const status = agentTabStatus(state, tabId);
  return status.running || (status.starting ?? 0) > 0;
}

export function agentTabHeld(state: Pick<AgentTabStatusState, "byTab">, tabId: string): boolean {
  const status = agentTabStatus(state, tabId);
  return agentTabActive(state, tabId) || status.approval || status.queued;
}

export function holdAgentTab(tabId: string): () => void {
  const change = (by: number) => {
    const starting = agentTabStatus(useAgentTabStatus.getState(), tabId).starting ?? 0;
    useAgentTabStatus.getState().report(tabId, { starting: Math.max(0, starting + by) });
  };
  change(1);
  let held = true;
  return () => {
    if (held && tabId in useAgentTabStatus.getState().byTab) change(-1);
    held = false;
  };
}
