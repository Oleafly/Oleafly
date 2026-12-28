import { create } from "zustand";

export interface LibraryDrag {
  keys: ReadonlySet<string>;
  over: string | null;
  making: string | null;
  hint: string | null;
}

export const NO_DRAG: LibraryDrag = { keys: new Set(), over: null, making: null, hint: null };

export const useLibraryDragStore = create<LibraryDrag>(() => NO_DRAG);

export const useIsLifted = (key: string) => useLibraryDragStore((state) => state.keys.has(key));
export const useIsDropTarget = (key: string) => useLibraryDragStore((state) => state.over === key);
export const useIsMakingFolder = (key: string) => useLibraryDragStore((state) => state.making === key);
