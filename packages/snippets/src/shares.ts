import { inLanguage } from "./applies";
import { namesEnvironment } from "./match";
import type { SnippetLanguage, SnippetRecord } from "./types";

/** Whether both could be meant by one shortcut in the same document. */
export function sharesDocuments(a: SnippetRecord, b: SnippetRecord): boolean {
  if (a.place !== b.place && a.place !== "any" && b.place !== "any" && !bothMath(a, b)) return false;
  if (inDifferentEnvironments(a, b)) return false;
  const languages: readonly SnippetLanguage[] = ["latex", "typst", "markdown", "bibtex"];
  return languages.some((language) => inLanguage(a, language) && inLanguage(b, language));
}

function inDifferentEnvironments(a: SnippetRecord, b: SnippetRecord): boolean {
  const onlyA = a.inEnvironments ?? [];
  const onlyB = b.inEnvironments ?? [];
  if (onlyA.length > 0 && onlyB.length > 0) {
    return !onlyA.some((name) => namesEnvironment(onlyB, name)) && !onlyB.some((name) => namesEnvironment(onlyA, name));
  }
  return keptOut(onlyA, b.notInEnvironments) || keptOut(onlyB, a.notInEnvironments);
}

function keptOut(only: readonly string[], never: readonly string[] = []): boolean {
  return only.length > 0 && only.every((name) => namesEnvironment(never, name));
}

function bothMath(a: SnippetRecord, b: SnippetRecord): boolean {
  const places = [a.place, b.place];
  return places.includes("math") && places.every((place) => place.includes("math"));
}
