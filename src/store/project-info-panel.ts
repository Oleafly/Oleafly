import { create } from "zustand";
import { createScreenAnchors } from "@/lib/screen-anchors";

export type ProjectInfoPlace = "toolbar" | "status";

export const PROJECT_INFO_OPENER = "[data-project-info-opener]";

interface ProjectInfoPanelState {
  place: ProjectInfoPlace | null;
  shows: number;
  show: (place: ProjectInfoPlace, opener?: HTMLElement | null) => void;
  close: (place?: ProjectInfoPlace) => void;
}

const anchors = createScreenAnchors();
let opener: HTMLElement | null = null;

export const useProjectInfoPanelStore = create<ProjectInfoPanelState>((set, get) => ({
  place: null,
  shows: 0,
  show: (place, from = null) => {
    opener = from;
    set((state) => ({ place, shows: state.shows + 1 }));
  },
  close: (place) => {
    if (place && get().place !== place) return;
    set({ place: null });
  },
}));

export const anchorProjectInfo = anchors.register;

export function projectInfoAnchorShown(): boolean {
  return anchors.shown() !== null;
}

export function takeProjectInfoOpener(): HTMLElement | null {
  const element = opener;
  opener = null;
  return element?.isConnected ? element : null;
}
