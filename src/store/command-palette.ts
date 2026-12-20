import { create } from "zustand";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";

const FAVORITES_KEY = "oleafly.commandPalette.favorites";
const RECENT_KEY = "oleafly.commandPalette.recent";
const RECENT_LIMIT = 5;

function load(key: string): string[] {
  const value = readJson<unknown>(key, []);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

interface CommandPaletteState {
  favorites: string[];
  recent: string[];
  toggleFavorite: (id: string) => void;
  noteRun: (id: string) => void;
}

export const useCommandPaletteStore = create<CommandPaletteState>((set, get) => ({
  favorites: load(FAVORITES_KEY),
  recent: load(RECENT_KEY),
  toggleFavorite: (id) => {
    const current = get().favorites;
    const next = current.includes(id) ? current.filter((favorite) => favorite !== id) : [...current, id];
    writeJson(FAVORITES_KEY, next);
    set({ favorites: next });
  },
  noteRun: (id) => {
    const next = [id, ...get().recent.filter((recent) => recent !== id)].slice(0, RECENT_LIMIT);
    writeJson(RECENT_KEY, next);
    set({ recent: next });
  },
}));

followStorage([FAVORITES_KEY, RECENT_KEY], () =>
  useCommandPaletteStore.setState({ favorites: load(FAVORITES_KEY), recent: load(RECENT_KEY) }),
);
