import { dialectAllows, inLanguage, layerRank } from "./applies";
import type { SnippetLibrary } from "./library";
import type { SnippetDialect, SnippetLanguage, SnippetRecord } from "./types";

/** The enabled snippets with a shortcut, by the shortcut as it is written. */
export function snippetsByKeys(library: SnippetLibrary): ReadonlyMap<string, readonly SnippetRecord[]> {
  const byKeys = new Map<string, SnippetRecord[]>();
  for (const record of library.records) {
    if (!record.keys) continue;
    const list = byKeys.get(record.keys);
    if (list) list.push(record);
    else byKeys.set(record.keys, [record]);
  }
  return byKeys;
}

/**
 * The snippet a shared shortcut means here. One limited to an environment around
 * the cursor beats one for the place it is in, which beats one that works
 * anywhere. A snippet for Quarto beats one for Markdown, and yours beat the ones
 * that came with the app. A single match always runs, wherever the cursor is,
 * because the shortcut was pressed on purpose.
 */
export function snippetForKeys(
  records: readonly SnippetRecord[],
  language: SnippetLanguage,
  dialect: SnippetDialect | null,
  fits: (record: SnippetRecord) => boolean,
): SnippetRecord | null {
  const usable = records.filter((record) => inLanguage(record, language) && dialectAllows(record, language, dialect));
  if (usable.length < 2) return usable[0] ?? null;
  const score = (record: SnippetRecord): number => {
    if (!fits(record)) return 0;
    return 1 + (record.place === "any" ? 0 : 1) + (record.inEnvironments?.length ? 2 : 0);
  };
  return usable
    .map((record) => ({ record, score: score(record) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.record.dialects !== undefined) - Number(a.record.dialects !== undefined) ||
        layerRank(b.record.layer) - layerRank(a.record.layer) ||
        b.record.priority - a.record.priority,
    )[0].record;
}
