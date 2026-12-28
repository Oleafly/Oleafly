import { create } from "zustand";

interface LibraryOrganizeState {
  renaming: string | null;
  moving: readonly string[] | null;
  expanded: ReadonlySet<string>;
  switching: boolean;
  naming: "new" | "rename" | null;
  importing: boolean;
  rename: (folderId: string | null) => void;
  move: (keys: readonly string[] | null) => void;
  setExpanded: (folderId: string, open: boolean) => void;
  setSwitching: (switching: boolean) => void;
  nameWorkspace: (naming: "new" | "rename" | null) => void;
  setImporting: (importing: boolean) => void;
}

export const useLibraryOrganizeStore = create<LibraryOrganizeState>((set, get) => ({
  renaming: null,
  moving: null,
  expanded: new Set(),
  switching: false,
  naming: null,
  importing: false,
  rename: (renaming) => set({ renaming }),
  move: (moving) => set({ moving }),
  setExpanded(folderId, open) {
    if (get().expanded.has(folderId) === open) return;
    const expanded = new Set(get().expanded);
    if (open) expanded.add(folderId);
    else expanded.delete(folderId);
    set({ expanded });
  },
  setSwitching: (switching) => set({ switching, naming: null }),
  nameWorkspace: (naming) => set(naming === null ? { naming } : { naming, switching: true }),
  setImporting: (importing) => set({ importing }),
}));
