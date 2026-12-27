import { editorMessageOr } from "@oleafly/editor/message-keys";
import {
  type BodyNode,
  dialectAllows,
  type Expand,
  type LanguageName,
  languageNames,
  type ParsedSnippetFile,
  type Place,
  type RenderEnv,
  renderBody,
  type SnippetDialect,
  type SnippetLanguage,
  type SnippetRecord,
  serializeBody,
} from "@oleafly/snippets";
import { i18n } from "@/i18n";
import { keyText } from "@/lib/keyboard";
import {
  collectionOf,
  PROJECT_COLLECTION,
  projectCollectionOf,
  projectFileOf,
  type ProjectSnippets,
  STATE_FILE,
} from "./store";

export const USER_COLLECTION = "my-snippets";

export function snippetName(record: SnippetRecord): string {
  return editorMessageOr(record.nameKey, record.name);
}

/** `dialect` left out counts every snippet of the language, also those for Quarto or Calepin only. */
export function snippetFits(record: SnippetRecord, language: SnippetLanguage | null, dialect?: SnippetDialect | null): boolean {
  if (language === null || (record.languages !== "any" && !record.languages.includes(language))) return false;
  return dialect === undefined || dialectAllows(record, language, dialect);
}

/** The languages as they are shown, with Quarto in place of Markdown when that is all it is for. */
export function shownLanguages(record: SnippetRecord): readonly (LanguageName | "any")[] {
  const names = languageNames(record);
  return names === "any" ? ["any"] : names;
}

export function snippetBody(record: SnippetRecord, language: SnippetLanguage | null): BodyNode[] | null {
  const bodies = record.bodies;
  return (language ? bodies[language] : undefined) ?? bodies.default ?? Object.values(bodies).find(Boolean) ?? null;
}

export function snippetSource(record: SnippetRecord, language: SnippetLanguage | null): string {
  const body = snippetBody(record, language);
  return body ? serializeBody(body) : "";
}

const PLAIN_ENV: RenderEnv = {
  selection: "",
  clipboard: "",
  now: new Date(0),
  fileName: null,
  projectName: null,
  lineComment: "%",
  captures: [],
  indent: "",
  indentUnit: "  ",
};

/** What a snippet knows about its document in the Visual editor, which has no lines of source. */
export function visualEnv(values: Pick<RenderEnv, "selection" | "clipboard" | "fileName" | "projectName">): RenderEnv {
  return { ...PLAIN_ENV, now: new Date(), lineComment: "//", ...values };
}

export function snippetText(record: SnippetRecord, language: SnippetLanguage | null, now = new Date()): string {
  const body = snippetBody(record, language);
  return body ? renderBody(body, { ...PLAIN_ENV, now, lineComment: language === "latex" || language === "bibtex" ? "%" : "//" }).text : "";
}

const MATH_MARKERS: Partial<Record<SnippetLanguage, string>> = { typst: "square" };
const LATEX_MARKER = String.raw`\square`;

function markedFields(nodes: readonly BodyNode[], marker: string): BodyNode[] {
  return nodes.map((node) => {
    if (node.kind === "field" && node.placeholder.length > 0) return { ...node, placeholder: markedFields(node.placeholder, marker) };
    if (node.kind === "field" && node.index > 0) return { ...node, placeholder: [{ kind: "text", text: marker }] };
    if (node.kind === "project" && !node.placeholder) return { ...node, placeholder: marker };
    return node;
  });
}

export function snippetMathSource(record: SnippetRecord, language: SnippetLanguage | null): string {
  const body = snippetBody(record, language);
  if (!body) return "";
  const marker = (language && MATH_MARKERS[language]) ?? LATEX_MARKER;
  return renderBody(markedFields(body, marker), PLAIN_ENV).text.trim();
}

const searchTexts = new WeakMap<SnippetRecord, { readonly language: string; readonly text: string }>();

export function snippetSearchText(record: SnippetRecord): string {
  const cached = searchTexts.get(record);
  if (cached?.language === i18n.language) return cached.text;
  const bodies = Object.values(record.bodies).map((nodes) => serializeBody(nodes as BodyNode[]));
  const keys = record.keys ? keyText(record.keys) : "";
  const text = [snippetName(record), record.name, record.trigger ?? "", ...record.aliases, keys, record.description ?? "", ...bodies]
    .join("\n")
    .toLowerCase();
  searchTexts.set(record, { language: i18n.language, text });
  return text;
}

export function searchTerms(query: string): readonly string[] {
  return query.toLowerCase().split(/\s+/u).filter(Boolean);
}

export function snippetMatchesTerms(record: SnippetRecord, terms: readonly string[]): boolean {
  if (terms.length === 0) return true;
  const text = snippetSearchText(record);
  return terms.every((term) => text.includes(term));
}

export function collectionName(collection: string, files: readonly ParsedSnippetFile[]): string {
  if (collection === USER_COLLECTION) return i18n.t(($) => $.shell.snippets.mySnippets);
  const header = files.find((file) => file.collection === collection)?.header;
  if (collection === PROJECT_COLLECTION && !header?.name) return i18n.t(($) => $.shell.snippets.thisProject);
  return editorMessageOr(header?.nameKey, header?.name ?? projectFileOf(collection) ?? collection);
}

export function expandLabel(expand: Expand): string {
  return i18n.t(($) => $.shell.snippets.expands[expand]);
}

export function languageLabel(language: LanguageName | "any"): string {
  return i18n.t(($) => $.shell.snippets.languages[language]);
}

export function placeLabel(place: Place): string {
  return i18n.t(($) => $.shell.snippets.places[place]);
}

export function isMathPlace(place: Place): boolean {
  return place === "math" || place === "inline-math" || place === "display-math";
}

export function writableCollections(
  disk: readonly { name: string }[],
  project: ProjectSnippets,
  projectOpen: boolean,
): string[] {
  const shared = project.files.map((file) => projectCollectionOf(file.name));
  const own = userCollections(disk);
  if (!projectOpen) return own;
  return [...own, PROJECT_COLLECTION, ...shared.filter((collection) => collection !== PROJECT_COLLECTION)];
}

export function userCollections(disk: readonly { name: string }[]): string[] {
  const names = disk.filter((file) => file.name !== STATE_FILE).map((file) => collectionOf(file.name));
  return [USER_COLLECTION, ...names.filter((name) => name !== USER_COLLECTION)];
}
