import { create } from "zustand";
import { readString, writeString } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";

export type DiffToggle = "wrap" | "hideWhitespace" | "tree";

const TOGGLES: Readonly<Record<DiffToggle, { key: string; fallback: boolean }>> = {
  wrap: { key: "oleafly.diff.wrap", fallback: true },
  hideWhitespace: { key: "oleafly.diff.hideWhitespace", fallback: false },
  tree: { key: "oleafly.diff.tree", fallback: false },
};

function loadToggle(toggle: DiffToggle): boolean {
  const stored = readString(TOGGLES[toggle].key);
  return stored === null ? TOGGLES[toggle].fallback : stored === "1";
}

function loadToggles(): Record<DiffToggle, boolean> {
  return { wrap: loadToggle("wrap"), hideWhitespace: loadToggle("hideWhitespace"), tree: loadToggle("tree") };
}

interface DiffViewPrefs extends Record<DiffToggle, boolean> {
  setToggle: (toggle: DiffToggle, on: boolean) => void;
}

export const useDiffViewPrefs = create<DiffViewPrefs>((set) => ({
  ...loadToggles(),
  setToggle: (toggle, on) => {
    writeString(TOGGLES[toggle].key, on ? "1" : "0");
    set({ [toggle]: on });
  },
}));

followStorage(
  Object.values(TOGGLES).map((toggle) => toggle.key),
  () => useDiffViewPrefs.setState(loadToggles()),
);
