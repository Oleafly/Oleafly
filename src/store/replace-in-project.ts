import { create } from "zustand";
import { getEditorView } from "@/components/editor/cm/controller";
import { useFilesStore } from "@/store/files";

interface ReplaceInProjectState {
  request: { readonly projectId: string; readonly find: string } | null;
  open: () => void;
  close: () => void;
}

export const useReplaceInProject = create<ReplaceInProjectState>((set) => ({
  request: null,
  open: () => {
    const { projectId } = useFilesStore.getState();
    if (!projectId) return;
    const view = getEditorView();
    const { from, to } = view?.state.selection.main ?? { from: 0, to: 0 };
    const selected = view && to - from <= 300 ? view.state.sliceDoc(from, to) : "";
    set({ request: { projectId, find: selected.includes("\n") ? "" : selected } });
  },
  close: () => set({ request: null }),
}));
