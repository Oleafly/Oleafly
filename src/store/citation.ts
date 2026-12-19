import { create } from "zustand";

interface CitationStore {
  open: boolean;
  target: string | null;
  setOpen: (v: boolean) => void;
  openFor: (bibliography: string) => void;
}

export const useCitationStore = create<CitationStore>((set) => ({
  open: false,
  target: null,
  setOpen: (open) => set({ open, target: null }),
  openFor: (target) => set({ open: true, target }),
}));
