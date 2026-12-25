import type { CommandContribution } from "@oleafly/registry";
import { defaultFilter } from "cmdk";
import type { ReactNode } from "react";

/** Lists that stay live while they are open: they follow their store. */
export type PalettePageId = "actions" | "snippets" | "runs" | "files";

export interface PaletteAction {
  id: string;
  label: string;
  run: () => void;
  /** Leads away from the palette, which closes first. */
  closes?: boolean;
}

export interface PaletteEntry {
  command: Pick<CommandContribution, "id" | "run" | "choices" | "page">;
  label: string;
  /** Lowercase text a search looks through. */
  search: string;
  group: string;
  keys?: string;
  hint?: string;
  icon: ReactNode;
  alias?: string;
  primary?: "open" | "insert" | "run";
  /** Commands of the app have a shortcut to change. The rest bring actions of their own. */
  kind: "command" | "document" | "action" | "snippet" | "run" | "file" | "once";
  actions?: () => readonly PaletteAction[];
  preview?: () => ReactNode;
}

/** Long lists show their best matches only. The rest is one more word away. */
export const SEARCH_LIMIT = 6;
export const PAGE_LIMIT = 100;
export const MATCH_LIMIT = 50;

export interface Scored<T> {
  item: T;
  score: number;
}

export function scored<T>(items: readonly T[], query: string, text: (item: T) => string): Scored<T>[] {
  return items
    .map((item) => ({ item, score: defaultFilter(text(item), query) }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score);
}

/** A command is found by its keywords too, but its own name counts as much as the names in the other lists. */
export function scoredCommands(commands: readonly PaletteEntry[], query: string): Scored<PaletteEntry>[] {
  return commands
    .map((item) => ({ item, score: Math.max(defaultFilter(item.label, query), defaultFilter(item.search, query)) }))
    .filter(({ score }) => score > 0);
}

/** Above a loose match of scattered letters, below any real match in a name. */
const OUTSIDE_NAME = 0.15;

/**
 * For lists with thousands of entries: keeps those that hold every word, and
 * ranks them by their name. A match in a command or a path comes after those.
 */
export function scoredByWords(entries: readonly PaletteEntry[], query: string, limit: number): Scored<PaletteEntry>[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  return entries
    .filter((entry) => words.every((word) => entry.search.includes(word)))
    .map((entry) => ({ item: entry, score: Math.max(OUTSIDE_NAME, defaultFilter(entry.label, query)) }))
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);
}

/** The first rows of the sections, for a list that has to show at once. */
export function firstRows<T extends readonly [string, string, readonly PaletteEntry[]]>(sections: readonly T[], limit: number): [string, string, readonly PaletteEntry[]][] {
  let left = limit;
  return sections.flatMap(([heading, prefix, entries]) => {
    const shown = entries.slice(0, Math.max(0, left));
    left -= shown.length;
    return shown.length > 0 ? [[heading, prefix, shown]] : [];
  });
}

const ROW_REM = 2.5;
const HEADING_REM = 2.375;

/**
 * How much room the rows that aren't there yet will take. WebKitGTK stretches what it has drawn over a list that grows
 * until it draws again, so the list has its full height from the start.
 */
export function roomLeft<T extends readonly [string, string, readonly PaletteEntry[]]>(sections: readonly T[], shown: readonly T[]): number {
  const height = (list: readonly T[]) => list.reduce((sum, [, , entries]) => sum + HEADING_REM + entries.length * ROW_REM, 0);
  return height(sections) - height(shown);
}

export function grouped(entries: readonly PaletteEntry[]): [string, PaletteEntry[]][] {
  const groups = new Map<string, PaletteEntry[]>();
  for (const entry of entries) {
    const list = groups.get(entry.group);
    if (list) list.push(entry);
    else groups.set(entry.group, [entry]);
  }
  return [...groups.entries()];
}
