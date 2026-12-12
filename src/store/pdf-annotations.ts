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

interface AddOptions {
  activate?: boolean;
}

interface PdfAnnotationsState {
  projectId: string | null;
  items: PdfAnnotation[];
  loaded: boolean;
  readOnly: boolean;
  setAside: boolean;
  activeId: string | null;
  error: string | null;
  load: (projectId: string | null) => Promise<void>;
  add: (input: NewPdfAnnotation, options?: AddOptions) => Promise<PdfAnnotation | null>;
  addMany: (inputs: readonly NewPdfAnnotation[], options?: AddOptions) => Promise<PdfAnnotation[] | null>;
  update: (updates: readonly PdfAnnotationUpdate[], options?: { quiet?: boolean }) => Promise<boolean>;
  remove: (ids: readonly string[]) => Promise<boolean>;
  restore: (items: readonly PdfAnnotation[]) => Promise<boolean>;
  setActive: (id: string | null) => void;
}

const CHANGED_EVENT = "pdf-annotations-changed";
let following = false;
let request = 0;
let held = -1;
let writing = 0;
let heard = -1;

function restored(item: PdfAnnotation): NewPdfAnnotation {
  const { id, number, status, placement, createdAt, updatedAt: _updatedAt, ...rest } = item;
  return { ...rest, restore: { id, number, status, placement, createdAt } };
}

function fresh(revision: unknown): boolean {
  if (typeof revision !== "number") return true;
  if (revision < held) return false;
  held = revision;
  return true;
}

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
      if (mine !== request || !current(projectId) || !fresh(listed.revision)) return;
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
    void listen<{ projectId?: string; revision?: number }>(CHANGED_EVENT, ({ payload }) => {
      const { projectId, loaded } = get();
      if (!projectId || !loaded || payload?.projectId !== projectId) return;
      const revision = payload.revision;
      if (typeof revision === "number") {
        if (revision <= held) return;
        if (writing > 0) {
          heard = Math.max(heard, revision);
          return;
        }
      }
      void reload(projectId);
    }).catch((error: unknown) => {
      following = false;
      void logError("follow PDF annotation changes", error);
    });
  };
  const writable = () => {
    const { projectId, loaded, readOnly } = get();
    return projectId && loaded && !readOnly ? projectId : null;
  };
  const write = async <T>(projectId: string, run: () => Promise<T>): Promise<T> => {
    writing += 1;
    try {
      const done = await run();
      request += 1;
      return done;
    } finally {
      writing -= 1;
      if (writing === 0) {
        const missed = heard > held;
        heard = -1;
        if (missed && current(projectId)) void reload(projectId);
      }
    }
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
      held = -1;
      heard = -1;
      if (!projectId) return;
      follow();
      request += 1;
      try {
        const listed = await pdfAnnotationsList(projectId);
        if (current(projectId)) {
          fresh(listed.revision);
          set({ items: listed.items, readOnly: listed.readOnly, setAside: listed.setAside, loaded: true });
        }
      } catch (error) {
        if (current(projectId)) fail("load PDF annotations", error, true);
      }
    },
    add: async (input, options) => (await get().addMany([input], options))?.[0] ?? null,
    addMany: async (inputs, options) => {
      const projectId = writable();
      if (!projectId || inputs.length === 0) return null;
      try {
        const reply = await write(projectId, () => pdfAnnotationsAdd(projectId, [...inputs]));
        if (!current(projectId)) return null;
        const last = reply.added.at(-1);
        const activate = options?.activate !== false && last;
        if (fresh(reply.revision)) set({ items: reply.items, error: null });
        if (activate) set({ activeId: last.id });
        return reply.added;
      } catch (error) {
        if (current(projectId)) fail("save a PDF annotation", error);
        return null;
      }
    },
    update: async (updates, options) => {
      const projectId = writable();
      if (!projectId || updates.length === 0) return false;
      try {
        const reply = await write(projectId, () => pdfAnnotationsUpdate(projectId, [...updates]));
        if (current(projectId) && fresh(reply.revision)) set({ items: reply.items, error: null });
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
        const reply = await write(projectId, () => pdfAnnotationsDelete(projectId, [...ids]));
        if (!current(projectId)) return false;
        if (fresh(reply.revision)) set({ items: reply.items, error: null });
        set((state) => ({ activeId: state.activeId && ids.includes(state.activeId) ? null : state.activeId }));
        return true;
      } catch (error) {
        if (current(projectId)) fail("delete PDF annotations", error);
        return false;
      }
    },
    restore: async (items) => (await get().addMany(items.map(restored), { activate: false })) !== null,
    setActive: (activeId) => set({ activeId }),
  };
});
