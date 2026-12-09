import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { describeError } from "@/lib/app-error";
import {
  pdfAnnotationsAdd,
  pdfAnnotationsDelete,
  pdfAnnotationsList,
  pdfAnnotationsUpdate,
  type NewPdfAnnotation,
  type PdfAnnotation,
  type PdfAnnotationUpdate,
} from "@/lib/tauri";
import { logError } from "@/lib/log";
import { toast } from "@/lib/toast";

interface PdfAnnotationsState {
  projectId: string | null;
  items: PdfAnnotation[];
  loaded: boolean;
  readOnly: boolean;
  setAside: boolean;
  activeId: string | null;
  error: string | null;
  load: (projectId: string | null) => Promise<void>;
  add: (input: NewPdfAnnotation) => Promise<PdfAnnotation | null>;
  update: (updates: readonly PdfAnnotationUpdate[], options?: { quiet?: boolean }) => Promise<boolean>;
  remove: (ids: readonly string[]) => Promise<boolean>;
  setActive: (id: string | null) => void;
}

const CHANGED_EVENT = "pdf-annotations-changed";
let following = false;
let request = 0;

export const usePdfAnnotationsStore = create<PdfAnnotationsState>((set, get) => {
  const fail = (action: string, error: unknown, quiet = false) => {
    void logError(action, error);
    const text = describeError(error);
    set({ error: text });
    if (!quiet) toast.errorUnique("pdf-annotations", text);
  };
  const current = (projectId: string) => get().projectId === projectId;
  const reload = async (projectId: string) => {
    const mine = ++request;
    try {
      const listed = await pdfAnnotationsList(projectId);
      if (mine !== request || !current(projectId)) return;
      const ids = new Set(listed.items.map((item) => item.id));
      set((state) => ({
        items: listed.items,
        readOnly: listed.readOnly,
        setAside: listed.setAside,
        activeId: state.activeId && ids.has(state.activeId) ? state.activeId : null,
      }));
    } catch (error) {
      void logError("reload PDF annotations", error);
    }
  };
  const follow = () => {
    if (following || !isTauri()) return;
    following = true;
    void listen<{ projectId?: string }>(CHANGED_EVENT, ({ payload }) => {
      const { projectId, loaded } = get();
      if (projectId && loaded && payload?.projectId === projectId) void reload(projectId);
    }).catch((error: unknown) => {
      following = false;
      void logError("follow PDF annotation changes", error);
    });
  };
  const written = () => {
    request += 1;
  };
  const writable = () => {
    const { projectId, loaded, readOnly } = get();
    return projectId && loaded && !readOnly ? projectId : null;
  };

  return {
    projectId: null,
    items: [],
    loaded: false,
    readOnly: false,
    setAside: false,
    activeId: null,
    error: null,
    load: async (projectId) => {
      if (get().projectId === projectId && (get().loaded || !projectId)) return;
      set({ projectId, items: [], loaded: false, readOnly: false, setAside: false, activeId: null, error: null });
      if (!projectId) return;
      follow();
      written();
      try {
        const listed = await pdfAnnotationsList(projectId);
        if (current(projectId)) {
          set({ items: listed.items, readOnly: listed.readOnly, setAside: listed.setAside, loaded: true });
        }
      } catch (error) {
        if (current(projectId)) fail("load PDF annotations", error, true);
      }
    },
    add: async (input) => {
      const projectId = writable();
      if (!projectId) return null;
      try {
        const added = await pdfAnnotationsAdd(projectId, input);
        if (!current(projectId)) return null;
        written();
        set((state) => ({ items: [...state.items, added], activeId: added.id, error: null }));
        return added;
      } catch (error) {
        if (current(projectId)) fail("save a PDF annotation", error);
        return null;
      }
    },
    update: async (updates, options) => {
      const projectId = writable();
      if (!projectId || updates.length === 0) return false;
      try {
        const items = await pdfAnnotationsUpdate(projectId, [...updates]);
        written();
        if (current(projectId)) set({ items, error: null });
        return true;
      } catch (error) {
        if (current(projectId)) fail("update PDF annotations", error, options?.quiet);
        return false;
      }
    },
    remove: async (ids) => {
      const projectId = writable();
      if (!projectId || ids.length === 0) return false;
      try {
        const items = await pdfAnnotationsDelete(projectId, [...ids]);
        written();
        if (!current(projectId)) return false;
        set((state) => ({
          items,
          error: null,
          activeId: state.activeId && ids.includes(state.activeId) ? null : state.activeId,
        }));
        return true;
      } catch (error) {
        if (current(projectId)) fail("delete PDF annotations", error);
        return false;
      }
    },
    setActive: (activeId) => set({ activeId }),
  };
});
