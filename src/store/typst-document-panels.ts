import { create } from "zustand";

export type TypstDocumentPanel = "insights" | "settings";

interface TypstDocumentPanelState {
  panel: TypstDocumentPanel | null;
  anchors: Readonly<Record<TypstDocumentPanel, number>>;
  openPanel: (panel: TypstDocumentPanel) => void;
  closePanel: () => void;
  anchorPanel: (panel: TypstDocumentPanel) => () => void;
}

export const useTypstDocumentPanelStore = create<TypstDocumentPanelState>((set) => ({
  panel: null,
  anchors: { insights: 0, settings: 0 },
  openPanel: (panel) => set({ panel }),
  closePanel: () => set({ panel: null }),
  anchorPanel: (panel) => {
    set((state) => ({ anchors: { ...state.anchors, [panel]: state.anchors[panel] + 1 } }));
    return () => set((state) => ({ anchors: { ...state.anchors, [panel]: Math.max(0, state.anchors[panel] - 1) } }));
  },
}));
