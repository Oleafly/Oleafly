import { create } from "zustand";

interface BuildRecipesState {
  projectId: string | null;
  open: (projectId: string) => void;
  close: () => void;
}

export const useBuildRecipesStore = create<BuildRecipesState>((set) => ({
  projectId: null,
  open: (projectId) => set({ projectId }),
  close: () => set({ projectId: null }),
}));
