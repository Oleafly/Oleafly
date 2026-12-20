import { create } from "zustand";

export const PROJECT_INFO_OPENER = "[data-project-info-opener]";

interface ProjectInfoPanelState {
  open: boolean;
  show: (opener?: HTMLElement | null) => void;
  close: () => void;
}

let opener: HTMLElement | null = null;

export const useProjectInfoPanelStore = create<ProjectInfoPanelState>((set) => ({
  open: false,
  show: (from = null) => {
    opener = from;
    set({ open: true });
  },
  close: () => set({ open: false }),
}));

export function takeProjectInfoOpener(): HTMLElement | null {
  const element = opener;
  opener = null;
  return element?.isConnected ? element : null;
}
