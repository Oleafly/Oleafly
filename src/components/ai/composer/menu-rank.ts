import { isSubsequence } from "./composer-input";

const BOUNDARY = /[^\p{L}\p{N}]/u;

function fieldRank(text: string, needle: string, fuzzy: boolean): number | null {
  const value = text.toLocaleLowerCase();
  if (value === needle) return 0;
  if (value.startsWith(needle)) return 1;
  let substring = false;
  for (let at = value.indexOf(needle); at > 0; at = value.indexOf(needle, at + 1)) {
    if (BOUNDARY.test(value.charAt(at - 1))) return 2;
    substring = true;
  }
  if (substring) return 3;
  return fuzzy && isSubsequence(value, needle) ? 4 : null;
}

interface RankedItem {
  readonly label: string;
  readonly description?: string;
  readonly keywords?: string;
}

function itemRank(item: RankedItem, needle: string): number | null {
  const ranks = [fieldRank(item.label, needle, true), fieldRank(item.keywords ?? "", needle, true)].filter(
    (rank): rank is number => rank !== null,
  );
  if (ranks.length > 0) return Math.min(...ranks);
  const described = fieldRank(item.description ?? "", needle, false);
  return described === null ? null : described + 5;
}

export function rankMenuItems<T extends RankedItem>(items: readonly T[], query: string): T[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...items];
  return items
    .map((item, order) => ({ item, order, rank: itemRank(item, needle) }))
    .filter((entry): entry is { item: T; order: number; rank: number } => entry.rank !== null)
    .sort((left, right) => left.rank - right.rank || left.order - right.order)
    .map((entry) => entry.item);
}
