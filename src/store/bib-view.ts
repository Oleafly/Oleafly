import { create } from "zustand";

interface BibViewState {
  searches: Readonly<Record<string, string>>;
  setSearch: (view: string, search: string) => void;
}

export const useBibViewStore = create<BibViewState>((set) => ({
  searches: {},
  setSearch: (view, search) => set((state) => ({ searches: { ...state.searches, [view]: search } })),
}));

const searchFields = new Map<string, HTMLInputElement>();

export function registerBibSearch(view: string, field: HTMLInputElement | null): void {
  if (field) searchFields.set(view, field);
  else searchFields.delete(view);
}

export function clearBibSearch(view: string): void {
  useBibViewStore.getState().setSearch(view, "");
  searchFields.get(view)?.focus();
}

export function bibViewKey(projectId: string | null, path: string): string {
  return `${projectId ?? ""}\n${path}`;
}
