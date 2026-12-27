import { DIALECT_LANGUAGE, LAYERS, type LayerId, SNIPPET_DIALECTS, type SnippetDialect, type SnippetLanguage, type SnippetRecord } from "./types";

export function layerRank(layer: LayerId): number {
  return LAYERS.indexOf(layer);
}

export function inLanguage(record: SnippetRecord, language: SnippetLanguage): boolean {
  const listed = record.languages === "any" || record.languages.includes(language);
  return listed && (record.bodies[language] !== undefined || record.bodies.default !== undefined);
}

/** Whether a snippet kept to Quarto or Calepin documents can be used in this one. */
export function dialectAllows(record: Pick<SnippetRecord, "dialects">, language: SnippetLanguage, dialect: SnippetDialect | null | undefined): boolean {
  if (!record.dialects?.length) return true;
  const own = SNIPPET_DIALECTS.find((candidate) => DIALECT_LANGUAGE[candidate] === language);
  return own === undefined || own === dialect || !record.dialects.includes(own);
}
