import { useCallback } from "react";
import { create } from "zustand";
import { DEFAULT_BOOK_COLOR } from "@/components/library/Book";
import { setProjectColor as setProjectColorCmd } from "@/lib/tauri";
import { logError } from "@/lib/log";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";
import { hexColorValue } from "@/lib/text-appearance";

const KEY = "oleafly.projectColors";

function load(): Record<string, string> {
  return readJson<Record<string, string>>(KEY, {});
}

function save(map: Record<string, string>) {
  writeJson(KEY, map);
}

interface ProjectColorsState {
  colors: Record<string, string>;
  setColor: (id: string, color: string) => void;
}

export const useProjectColorsStore = create<ProjectColorsState>((set, get) => ({
  colors: load(),
  setColor: (id, color) => {
    const hex = hexColorValue(color);
    if (!hex) return;
    const next = { ...get().colors, [id]: hex };
    save(next);
    set({ colors: next });
    void setProjectColorCmd(id, hex).catch((e) => void logError("persist project color", e));
  },
}));

followStorage([KEY], () => useProjectColorsStore.setState({ colors: load() }));

export interface ColoredProject {
  readonly id: string;
  readonly color?: string | null;
}

function resolveProjectColor(overrides: Readonly<Record<string, string>>, project: ColoredProject): string {
  return hexColorValue(overrides[project.id]) || hexColorValue(project.color) || DEFAULT_BOOK_COLOR;
}

export function projectColorOf(project: ColoredProject): string {
  return resolveProjectColor(useProjectColorsStore.getState().colors, project);
}

export function useProjectColorOf(): (project: ColoredProject) => string {
  const overrides = useProjectColorsStore((state) => state.colors);
  return useCallback((project) => resolveProjectColor(overrides, project), [overrides]);
}
