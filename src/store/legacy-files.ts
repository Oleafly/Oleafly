import { create } from "zustand";

export interface LegacyFileRequest {
  readonly projectId: string;
  readonly path: string;
}

interface LegacyFilesState {
  request: LegacyFileRequest | null;
  open: (request: LegacyFileRequest) => void;
  close: () => void;
}

export const useLegacyFilesStore = create<LegacyFilesState>((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));
