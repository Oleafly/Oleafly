import { create } from "zustand";
import { nextTabSeq } from "@/store/tab-order";

export interface LinkedTab {
  readonly id: string;
  readonly projectId: string;
  readonly rootId: string;
  readonly relativePath: string;
  readonly order: number;
}

interface LinkedTabsState {
  tabs: LinkedTab[];
  active: string | null;
  open: (projectId: string, rootId: string, relativePath: string) => string;
  setActive: (id: string) => void;
  clearActive: () => void;
  close: (id: string) => void;
  closeMany: (ids: readonly string[]) => void;
}

export function linkedTabId(rootId: string, relativePath: string): string {
  return `${rootId}/${relativePath}`;
}

export const useLinkedTabsStore = create<LinkedTabsState>((set) => ({
  tabs: [],
  active: null,
  open: (projectId, rootId, relativePath) => {
    const id = linkedTabId(rootId, relativePath);
    set((state) => ({
      tabs: state.tabs.some((tab) => tab.id === id && tab.projectId === projectId)
        ? state.tabs
        : [...state.tabs, { id, projectId, rootId, relativePath, order: nextTabSeq() }],
      active: id,
    }));
    return id;
  },
  setActive: (id) => set({ active: id }),
  clearActive: () => set((state) => (state.active === null ? state : { active: null })),
  close: (id) =>
    set((state) => ({
      tabs: state.tabs.filter((tab) => tab.id !== id),
      active: state.active === id ? null : state.active,
    })),
  closeMany: (ids) => {
    if (ids.length === 0) return;
    const closing = new Set(ids);
    set((state) => ({
      tabs: state.tabs.filter((tab) => !closing.has(tab.id)),
      active: state.active !== null && closing.has(state.active) ? null : state.active,
    }));
  },
}));

export function linkedTabsFor(state: Pick<LinkedTabsState, "tabs">, projectId: string | null): LinkedTab[] {
  return projectId ? state.tabs.filter((tab) => tab.projectId === projectId) : [];
}

export function activeLinkedTab(state: Pick<LinkedTabsState, "tabs" | "active">, projectId: string | null): LinkedTab | null {
  if (state.active === null || !projectId) return null;
  return state.tabs.find((tab) => tab.id === state.active && tab.projectId === projectId) ?? null;
}

export function clearActiveLinkedTab(): void {
  useLinkedTabsStore.getState().clearActive();
}
