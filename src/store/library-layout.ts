import type { LibraryLayout, LibraryLayoutState, LibraryPlace } from "@oleafly/backend-port";
import { create } from "zustand";
import { i18n } from "@/i18n";
import {
  EMPTY_LAYOUT,
  type LayoutChange,
  placeOf,
  placeProject,
  revertOf,
  samePlace,
  settledPlace,
  topOf,
} from "@/lib/library-layout";
import { readJson, sessionStorageArea, writeJson } from "@/lib/local-storage";
import { logError } from "@/lib/log";
import { onProjectCreated } from "@/lib/project-created";
import { libraryLayoutLoad, libraryLayoutSave } from "@/lib/tauri";
import { notifyError, toast } from "@/lib/toast";

const PLACE_KEY = "oleafly.library.place";
const UNDO_LIMIT = 50;
const STALE_LIMIT = 8;

interface SavedPlace {
  workspace?: string;
  folders: Record<string, string | null>;
}

type LayoutLock = "newer" | "unreadable";
type LayoutNotice = LayoutLock | NonNullable<LibraryLayoutState["recovery"]>;

interface LibraryLayoutStore {
  layout: LibraryLayout;
  locked: LayoutLock | null;
  notice: LayoutNotice | null;
  place: LibraryPlace;
  undoable: number;
  adopt: (state: LibraryLayoutState | null | undefined) => void;
  noteRevision: (revision: number) => void;
  placeCreated: (projectId: string, sourceId: string | null) => void;
  change: (change: LayoutChange) => (() => void) | null;
  undo: () => boolean;
  open: (place: LibraryPlace) => void;
  openWorkspace: (id: string) => void;
}

function parsePlace(value: unknown): SavedPlace {
  if (typeof value !== "object" || value === null) return { folders: {} };
  const { workspace, folders } = value as Partial<SavedPlace>;
  return {
    workspace: typeof workspace === "string" ? workspace : undefined,
    folders: typeof folders === "object" && folders !== null ? folders : {},
  };
}

const lastAnywhere = readJson<SavedPlace>(PLACE_KEY, { folders: {} }, parsePlace);
let saved = readJson<SavedPlace>(PLACE_KEY, lastAnywhere, parsePlace, sessionStorageArea());
let confirmed: LibraryLayout = EMPTY_LAYOUT;
let newestRevision = 0;
let pending: LayoutChange[] = [];
let undoStack: LayoutChange[] = [];
let syncing = false;

function lockOf(state: LibraryLayoutState | null): LayoutLock | null {
  if (!state) return "unreadable";
  return state.writable ? null : "newer";
}

function rememberedPlace(workspace: string | undefined): LibraryPlace | undefined {
  if (workspace === undefined) return undefined;
  return { workspace, folder: saved.folders[workspace] ?? null };
}

function replay(changes: readonly LayoutChange[]): LibraryLayout {
  return changes.reduce((next, change) => change(next), confirmed);
}

export function mayOrganize(): boolean {
  const { locked } = useLibraryLayoutStore.getState();
  if (locked) toast.infoUnique("library-layout-locked", i18n.t(($) => $.library.organize.locked[locked]));
  return locked === null;
}

export const useLibraryLayoutStore = create<LibraryLayoutStore>((set, get) => {
  const show = (layout: LibraryLayout) => {
    const { place } = get();
    const settled = settledPlace(layout, place);
    set({ layout, place: samePlace(settled, place) ? place : settled });
  };

  const setUndo = (stack: LayoutChange[]) => {
    undoStack = stack;
    set({ undoable: stack.length });
  };

  const save = async () => {
    let stale = 0;
    while (pending.length > 0) {
      const sent = pending.length;
      const next = replay(pending);
      const outcome = next === confirmed ? null : await libraryLayoutSave(confirmed.revision, next);
      confirmed = outcome?.layout ?? confirmed;
      if (outcome?.saved === false) {
        stale += 1;
        if (stale > STALE_LIMIT) throw new Error("the library layout kept changing in another window");
      } else {
        pending = pending.slice(sent);
      }
      show(replay(pending));
    }
  };

  const settleRevision = (seen: number) => {
    if (newestRevision === seen) newestRevision = confirmed.revision;
  };

  const reload = async () => {
    const seen = newestRevision;
    const state = await libraryLayoutLoad();
    confirmed = state.layout;
    settleRevision(seen);
    const locked = lockOf(state);
    set({ locked, notice: (locked === get().locked ? null : locked) ?? state.recovery ?? get().notice });
    show(replay(pending));
  };

  const sync = async () => {
    while (pending.length > 0 || newestRevision > confirmed.revision) {
      const seen = newestRevision;
      try {
        await save();
        if (newestRevision > confirmed.revision) await reload();
      } catch (error) {
        const lost = pending.length > 0;
        pending = [];
        settleRevision(seen);
        setUndo([]);
        show(confirmed);
        if (!lost) {
          void logError("reload the library layout", error);
          continue;
        }
        notifyError("save the library layout", error, i18n.t(($) => $.library.organize.saveFailed));
        await reload().catch((error_) => void logError("reload the library layout", error_));
      }
    }
    syncing = false;
  };

  const flush = () => {
    if (syncing) return;
    syncing = true;
    void sync();
  };

  const apply = (change: LayoutChange): LayoutChange | null => {
    const { layout } = get();
    const next = change(layout);
    if (next === layout || !mayOrganize()) return null;
    pending.push(change);
    show(next);
    flush();
    return revertOf(layout, next);
  };

  return {
    layout: EMPTY_LAYOUT,
    locked: null,
    notice: null,
    place: settledPlace(EMPTY_LAYOUT, undefined),
    undoable: 0,

    adopt(state) {
      if (state === undefined) return;
      confirmed = state?.layout ?? EMPTY_LAYOUT;
      newestRevision = confirmed.revision;
      const place = settledPlace(confirmed, rememberedPlace(saved.workspace));
      const locked = lockOf(state);
      set({ layout: confirmed, locked, notice: locked ?? state?.recovery ?? null, place });
    },

    noteRevision(revision) {
      newestRevision = Math.max(newestRevision, revision);
      if (newestRevision > confirmed.revision) flush();
    },

    placeCreated(projectId, sourceId) {
      const { layout, place } = get();
      apply(placeProject(projectId, sourceId === null ? place : placeOf(layout, sourceId)));
    },

    change(change) {
      const revert = apply(change);
      if (!revert) return null;
      setUndo([...undoStack, revert].slice(-UNDO_LIMIT));
      return () => {
        if (!undoStack.includes(revert) || !mayOrganize()) return;
        setUndo(undoStack.filter((entry) => entry !== revert));
        apply(revert);
      };
    },

    undo() {
      const revert = undoStack.at(-1);
      if (!revert) return false;
      if (!mayOrganize()) return true;
      setUndo(undoStack.slice(0, -1));
      apply(revert);
      return true;
    },

    open(wanted) {
      const place = settledPlace(get().layout, wanted);
      saved = { workspace: place.workspace, folders: { ...saved.folders, [place.workspace]: place.folder } };
      writeJson(PLACE_KEY, saved);
      writeJson(PLACE_KEY, saved, sessionStorageArea());
      if (!samePlace(place, get().place)) set({ place });
    },

    openWorkspace(id) {
      const wanted = settledPlace(get().layout, rememberedPlace(id));
      get().open(wanted.workspace === id ? wanted : topOf(id));
    },
  };
});

onProjectCreated((projectId, sourceId) => useLibraryLayoutStore.getState().placeCreated(projectId, sourceId));
