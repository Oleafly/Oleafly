export type Expand = "list" | "tab" | "auto";
export type Place = "any" | "text" | "math" | "inline-math" | "display-math" | "code";
export type ResolvedPlace = "text" | "inline-math" | "display-math" | "code";
export type SnippetLanguage = "latex" | "typst" | "markdown" | "bibtex";
/** A document of a language that also runs code. */
export type SnippetDialect = "quarto" | "calepin";
export type LayerId = "builtin" | "pack" | "user" | "project";
export type ProjectFieldKind = "image" | "label" | "cite" | "ref" | "file";
export type Helper = "slug" | "lower" | "upper" | "title" | "initials";

export const EXPANDS: readonly Expand[] = ["list", "tab", "auto"];
export const PLACES: readonly Place[] = ["any", "text", "math", "inline-math", "display-math", "code"];
export const SNIPPET_LANGUAGES: readonly SnippetLanguage[] = ["latex", "typst", "markdown", "bibtex"];
export const SNIPPET_DIALECTS: readonly SnippetDialect[] = ["quarto", "calepin"];
export const DIALECT_LANGUAGE: Readonly<Record<SnippetDialect, SnippetLanguage>> = { quarto: "markdown", calepin: "typst" };
export const LAYERS: readonly LayerId[] = ["builtin", "pack", "user", "project"];
export const PROJECT_FIELD_KINDS: readonly ProjectFieldKind[] = ["image", "label", "cite", "ref", "file"];

export interface RegexTransform {
  source: string;
  format: string;
  flags: string;
}

export type BodyNode =
  | { kind: "text"; text: string }
  | { kind: "field"; index: number; placeholder: BodyNode[] }
  | { kind: "choice"; index: number; options: string[] }
  | { kind: "project"; index: number; field: ProjectFieldKind; placeholder: string }
  | { kind: "mirror"; index: number; helper?: Helper; regex?: RegexTransform }
  | { kind: "variable"; name: string; format?: string; regex?: RegexTransform; fallback: BodyNode[] }
  | { kind: "capture"; group: number }
  | { kind: "formula"; source: string };

export type BodyErrorCode = "bad-formula" | "unclosed" | "bad-field" | "unknown-helper" | "unknown-project-field" | "bad-transform";

export interface BodyError {
  offset: number;
  code: BodyErrorCode;
  message: string;
}

export interface BodyParseResult {
  nodes: BodyNode[];
  errors: BodyError[];
}

export interface SnippetRecord {
  id: string;
  name: string;
  nameKey?: string;
  description?: string;
  trigger: string | null;
  aliases: string[];
  regex: RegExp | null;
  expand: Expand;
  languages: SnippetLanguage[] | "any";
  /** Keeps a language to its documents that run code: Quarto for Markdown, Calepin for Typst. */
  dialects?: SnippetDialect[];
  /** A shortcut such as `Shift-F1` or `Mod-Alt-h`. */
  keys?: string;
  place: Place;
  inWord: boolean;
  lineStart: boolean;
  priority: number;
  bodies: Partial<Record<SnippetLanguage | "default", BodyNode[]>>;
  wraps: boolean;
  visual?: boolean;
  typstSince?: [number, number];
  inEnvironments?: string[];
  notInEnvironments?: string[];
  collection: string;
  layer: LayerId;
}

export type SnippetProblemCode =
  | BodyErrorCode
  | "json"
  | "not-object"
  | "entry-not-object"
  | "bad-value"
  | "no-body"
  | "bad-regex"
  | "no-language"
  | "ordinary-words"
  | "regex-every-key"
  | "regex-aliases"
  | "visual-trigger"
  | "bad-keys"
  | "header"
  | "unreadable";

export interface SnippetProblem {
  collection: string;
  line: number;
  id?: string;
  code: SnippetProblemCode;
  message: string;
  severity: "error" | "warning";
}

export interface PackHeader {
  name?: string;
  nameKey?: string;
  source?: string;
  licence?: string;
}

export interface ParsedSnippetFile {
  collection: string;
  records: SnippetRecord[];
  problems: SnippetProblem[];
  header?: PackHeader;
}

export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}
