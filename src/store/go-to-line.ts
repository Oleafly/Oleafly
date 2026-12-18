import { create } from "zustand";
import { createScreenAnchors } from "@/lib/screen-anchors";

interface GoToLineState {
  open: boolean;
  show: () => void;
  close: () => void;
}

const anchors = createScreenAnchors();

export const useGoToLineStore = create<GoToLineState>((set) => ({
  open: false,
  show: () => set({ open: true }),
  close: () => set({ open: false }),
}));

export const anchorGoToLine = anchors.register;
export const goToLineAnchor = anchors.shown;

export function toggleGoToLine(): void {
  const store = useGoToLineStore.getState();
  if (store.open) store.close();
  else store.show();
}
