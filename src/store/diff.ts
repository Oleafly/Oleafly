import { create } from "zustand";
import { clearActiveLinkedTab } from "@/store/linked-tabs";
import { nextTabSeq } from "@/store/tab-order";
import { readString, writeString } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";

export type DiffSide = "working" | "staged" | "disk";
export type DiffMode = "split" | "unified";

export interface OpenDiff {
  path: string;
  side: DiffSide;
  order: number;
}

export interface DiffMaximized {
  key: string;
  restore: () => void;
}

export function diffKey(d: Pick<OpenDiff, "path" | "side">): string {
  return `${d.side}:${d.path}`;
}

interface DiffState {
  diffs: OpenDiff[];
  activeKey: string | null;
  mode: DiffMode;
  maximized: DiffMaximized | null;
  openDiff: (path: string, side: DiffSide) => void;
  closeDiff: (key: string) => void;
  closeDiffs: (keys: readonly string[]) => void;
  setActiveDiff: (key: string) => void;
  clearActiveDiff: () => void;
  setMode: (mode: DiffMode) => void;
  setMaximized: (maximized: DiffMaximized | null) => void;
}

const MODE_KEY = "oleafly.diffMode";

function loadMode(): DiffMode {
  return readString(MODE_KEY) === "split" ? "split" : "unified";
}

function opened(s: DiffState, entry: Omit<OpenDiff, "order">): Partial<DiffState> {
  const key = diffKey(entry);
  if (s.diffs.some((d) => diffKey(d) === key)) return { activeKey: key };
  return { diffs: [...s.diffs, { ...entry, order: nextTabSeq() }], activeKey: key };
}

export const useDiffStore = create<DiffState>((set) => ({
  diffs: [],
  activeKey: null,
  mode: loadMode(),
  maximized: null,
  openDiff: (path, side) => {
    clearActiveLinkedTab();
    set((s) => opened(s, { path, side }));
  },
  closeDiff: (key) =>
    set((s) => ({
      diffs: s.diffs.filter((d) => diffKey(d) !== key),
      activeKey: s.activeKey === key ? null : s.activeKey,
    })),
  closeDiffs: (keys) => {
    if (keys.length === 0) return;
    const closing = new Set(keys);
    set((s) => ({
      diffs: s.diffs.filter((d) => !closing.has(diffKey(d))),
      activeKey: s.activeKey !== null && closing.has(s.activeKey) ? null : s.activeKey,
    }));
  },
  setActiveDiff: (key) => {
    clearActiveLinkedTab();
    set({ activeKey: key });
  },
  clearActiveDiff: () => set({ activeKey: null }),
  setMode: (mode) => {
    writeString(MODE_KEY, mode);
    set({ mode });
  },
  setMaximized: (maximized) => set({ maximized }),
}));

followStorage([MODE_KEY], () => useDiffStore.setState({ mode: loadMode() }));

export function activeDiff(s: Pick<DiffState, "diffs" | "activeKey">): OpenDiff | null {
  return s.diffs.find((d) => diffKey(d) === s.activeKey) ?? null;
}
