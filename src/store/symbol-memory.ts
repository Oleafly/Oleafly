import { create } from "zustand";
import { isRecord } from "@/lib/is-record";
import { readJson, writeJson } from "@/lib/local-storage";
import { followStorage } from "@/lib/storage-sync";

const KEY = "oleafly.symbols";
const MAX_FAVORITES = 200;
const MAX_TRACKED = 300;
export const MOST_USED = 24;

interface SymbolMemory {
  readonly favorites: readonly string[];
  readonly uses: Readonly<Record<string, number>>;
}

function parse(raw: unknown): SymbolMemory {
  if (!isRecord(raw)) return { favorites: [], uses: {} };
  const favorites = Array.isArray(raw.favorites) ? raw.favorites.filter((entry): entry is string => typeof entry === "string") : [];
  const uses = isRecord(raw.uses)
    ? Object.fromEntries(Object.entries(raw.uses).filter((entry): entry is [string, number] => Number.isInteger(entry[1]) && (entry[1] as number) > 0))
    : {};
  return { favorites: favorites.slice(0, MAX_FAVORITES), uses };
}

interface SymbolMemoryState extends SymbolMemory {
  toggleFavorite: (symbol: string) => void;
  recordUse: (symbol: string) => void;
}

const load = (): SymbolMemory => readJson<SymbolMemory>(KEY, { favorites: [], uses: {} }, parse);

export const useSymbolMemory = create<SymbolMemoryState>((set, get) => {
  const keep = (memory: SymbolMemory) => {
    writeJson(KEY, memory);
    set(memory);
  };
  return {
    ...load(),
    toggleFavorite: (symbol) => {
      const { favorites, uses } = get();
      const next = favorites.includes(symbol) ? favorites.filter((entry) => entry !== symbol) : [...favorites, symbol];
      keep({ favorites: next.slice(-MAX_FAVORITES), uses });
    },
    recordUse: (symbol) => {
      const { favorites, uses } = get();
      const counted = Object.entries({ ...uses, [symbol]: (uses[symbol] ?? 0) + 1 }).sort((left, right) => right[1] - left[1]);
      keep({ favorites, uses: Object.fromEntries(counted.slice(0, MAX_TRACKED)) });
    },
  };
});

export function mostUsed(uses: Readonly<Record<string, number>>): string[] {
  return Object.entries(uses)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, MOST_USED)
    .map(([symbol]) => symbol);
}

followStorage([KEY], () => useSymbolMemory.setState(load()));
