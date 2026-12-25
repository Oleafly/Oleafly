import { stexMath } from "@codemirror/legacy-modes/mode/stex";
import { LanguageSupport, StreamLanguage } from "@codemirror/language";
import { type EditorState, type Text } from "@codemirror/state";
import { getEditorDocumentPath } from "./controller";
import {
  closeCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  insertCompletionText,
} from "@codemirror/autocomplete";
import {
  inLatexIgnoredRegion,
  latexBalancedGroupEnd,
  latexIgnoredRangesField,
  maskLatexIgnoredRegions,
} from "./latex-lexical";
import { applyEnvironmentName, innermostOpenEnvironment } from "./latex-environments";
import { insertTemplate, templateApply } from "./snippets/template";
import { latexStreamParser } from "./latex-stream";
import { textDirection } from "./text-direction";
import {
  LATEX_DELIMITER_COMPLETIONS,
  latexDelimiterFamilySpecs,
  latexDelimiterPrefixBefore,
  type LatexDelimiterCompletionSpec,
} from "./latex-delimiters";
import { latexDelimiterCompletionApply } from "./latex-pairs";
import {
  completionRequestIsCurrent,
  createCompletionRequestGuard,
  type CompletionRequestGuard,
} from "./completion-request";
import { validateXparseArgumentSpecification } from "./latex-xparse";
import {
  bibliographyStyleDetailKey,
  bibliographyStyles,
} from "./bibliography-styles";
import { editorMessage, type EditorMessageKey } from "./messages";
import {
  boundedCompletionContext,
  latexCommandMatch,
  shouldRunCompletionSource,
} from "./completion-trigger";

let bibKeysProvider: () => string[] = () => [];
export function setBibKeysProvider(fn: () => string[]) {
  bibKeysProvider = fn;
}

export interface LatexCorpusProvider {
  coreCommands(): readonly Completion[] | null;
}

let corpusProvider: LatexCorpusProvider | null = null;
export function setLatexCorpusProvider(
  provider: LatexCorpusProvider | null,
) {
  corpusProvider = provider;
}

const latexLanguageData = {
  closeBrackets: {
    brackets: ["(", "[", "{"],
    before: ")]}:;>$",
  },
  commentTokens: { line: "%" },
};

export const latexLanguage = () =>
  new LanguageSupport(
    StreamLanguage.define({ ...latexStreamParser, languageData: latexLanguageData }),
    [latexIgnoredRangesField, textDirection("latex")],
  );

export const latexMathLanguage = () =>
  new LanguageSupport(StreamLanguage.define(stexMath));

function labelsInDocument(state: { doc: Text }): string[] {
  return latexCatalog(state).labels;
}


const commandNameCache = new WeakMap<LocalLatexCatalog, { corpus: LatexCorpusProvider | null; names: Set<string> }>();

const environmentNameCache = new WeakMap<LocalLatexCatalog, Set<string>>();

function bareName(label: string): string {
  const name = label.startsWith("\\") ? label.slice(1) : label;
  const signature = name.search(/[[{]/u);
  return signature < 0 ? name : name.slice(0, signature);
}

function withoutBareSignatureVariants(options: Completion[]): Completion[] {
  const plain = new Set(options.filter((option) => option.displayLabel === undefined).map((option) => option.label));
  return options.filter(
    (option) =>
      option.displayLabel === undefined ||
      !/^\\[A-Za-z@]+(?:\{\})+$/u.test(option.displayLabel) ||
      !plain.has(option.label),
  );
}

export function editorLatexCommandNames(state: { doc: Text }): ReadonlySet<string> {
  const catalog = latexCatalog(state);
  const cached = commandNameCache.get(catalog);
  if (cached?.corpus === corpusProvider) return cached.names;
  const table = packageCommands();
  const names = new Set(
    [
      ...latexCommands(),
      ...catalog.commands,
      ...catalog.packages.flatMap((name) => table[name] ?? []),
      ...(corpusProvider?.coreCommands() ?? []),
    ].map((option) => bareName(option.label)),
  );
  commandNameCache.set(catalog, { corpus: corpusProvider, names });
  return names;
}

export function editorLatexEnvironmentNames(state: { doc: Text }): ReadonlySet<string> {
  const catalog = latexCatalog(state);
  let names = environmentNameCache.get(catalog);
  if (!names) {
    names = new Set([...STANDARD_ENVIRONMENTS, ...catalog.environments]);
    environmentNameCache.set(catalog, names);
  }
  return names;
}

const BIBTEX_DIRECTIVES = new Set(["string", "comment", "preamble"]);

export function bibKeysFromSources(sources: Iterable<string>): string[] {
  const out: string[] = [];
  for (const content of sources) {
    const re =
      /@(\w+)\s*(?:\{\s*([^,\s}{@]+)\s*[,}]|\(\s*([^,\s)(@]+)\s*[,)])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content))) {
      if (!BIBTEX_DIRECTIVES.has(m[1].toLowerCase())) out.push(m[2] ?? m[3]);
    }
  }
  return out;
}

function cmd(
  label: string,
  detail: EditorMessageKey,
  template?: string,
): Completion {
  return {
    label,
    type: "function",
    detail: editorMessage(detail),
    boost: CURATED_COMMAND_BOOST,
    apply: template ? templateApply(template) : undefined,
  };
}

function latexCommands(): Completion[] {
  return [
    cmd(String.raw`\documentclass`, "latex.command.documentclass", "\\documentclass{${1}}"),
    cmd(String.raw`\begin`, "latex.command.begin", "\\begin{${1}}\n  ${2}\n\\end{${1}}"),
    cmd(String.raw`\end`, "latex.command.end", "\\end{${1}}"),
    cmd(String.raw`\textbf`, "latex.command.textbf", "\\textbf{${1}}"),
    cmd(String.raw`\textit`, "latex.command.textit", "\\textit{${1}}"),
    cmd(String.raw`\emph`, "latex.command.emph", "\\emph{${1}}"),
    cmd(String.raw`\underline`, "latex.command.underline", "\\underline{${1}}"),
    cmd(String.raw`\texttt`, "latex.command.texttt", "\\texttt{${1}}"),
    cmd(String.raw`\textsc`, "latex.command.textsc", "\\textsc{${1}}"),
    cmd(String.raw`\textsf`, "latex.command.textsf", "\\textsf{${1}}"),
    cmd(String.raw`\textrm`, "latex.command.textrm", "\\textrm{${1}}"),
    cmd(String.raw`\textcolor`, "latex.command.textcolor", "\\textcolor{${1}}{${2}}"),
    cmd(String.raw`\part`, "latex.command.part", "\\part{${1}}"),
    cmd(String.raw`\chapter`, "latex.command.chapter", "\\chapter{${1}}"),
    cmd(String.raw`\section`, "latex.command.section", "\\section{${1}}"),
    cmd(String.raw`\subsection`, "latex.command.subsection", "\\subsection{${1}}"),
    cmd(String.raw`\subsubsection`, "latex.command.subsubsection", "\\subsubsection{${1}}"),
    cmd(String.raw`\paragraph`, "latex.command.paragraph", "\\paragraph{${1}}"),
    cmd(String.raw`\subparagraph`, "latex.command.subparagraph", "\\subparagraph{${1}}"),
    cmd(String.raw`\item`, "latex.command.item", "\\item ${1}"),
    cmd(String.raw`\label`, "latex.command.label", "\\label{${1}}"),
    cmd(String.raw`\ref`, "latex.command.ref", "\\ref{${1}}"),
    cmd(String.raw`\eqref`, "latex.command.eqref", "\\eqref{${1}}"),
    cmd(String.raw`\pageref`, "latex.command.pageref", "\\pageref{${1}}"),
    cmd(String.raw`\autoref`, "latex.command.autoref", "\\autoref{${1}}"),
    cmd(String.raw`\cref`, "latex.command.cref", "\\cref{${1}}"),
    cmd(String.raw`\cite`, "latex.command.cite", "\\cite{${1}}"),
    cmd(String.raw`\parencite`, "latex.command.parencite", "\\parencite{${1}}"),
    cmd(String.raw`\textcite`, "latex.command.textcite", "\\textcite{${1}}"),
    cmd(String.raw`\footnote`, "latex.command.footnote", "\\footnote{${1}}"),
    cmd(String.raw`\usepackage`, "latex.command.usepackage", "\\usepackage{${1}}"),
    cmd(String.raw`\title`, "latex.command.title", "\\title{${1}}"),
    cmd(String.raw`\author`, "latex.command.author", "\\author{${1}}"),
    cmd(String.raw`\date`, "latex.command.date", "\\date{${1}}"),
    cmd(String.raw`\thanks`, "latex.command.thanks", "\\thanks{${1}}"),
    cmd(String.raw`\maketitle`, "latex.command.maketitle"),
    cmd(String.raw`\tableofcontents`, "latex.command.tableofcontents"),
    cmd(String.raw`\newpage`, "latex.command.newpage"),
    cmd(String.raw`\clearpage`, "latex.command.clearpage"),
    cmd(String.raw`\pagebreak`, "latex.command.pagebreak"),
    cmd(String.raw`\linebreak`, "latex.command.linebreak"),
    cmd(String.raw`\hspace`, "latex.command.hspace", "\\hspace{${1}}"),
    cmd(String.raw`\vspace`, "latex.command.vspace", "\\vspace{${1}}"),
    cmd(String.raw`\input`, "latex.command.input", "\\input{${1}}"),
    cmd(String.raw`\include`, "latex.command.include", "\\include{${1}}"),
    cmd(String.raw`\includegraphics`, "latex.command.includegraphics", "\\includegraphics[width=${1}\\textwidth]{${2}}"),
    cmd(String.raw`\caption`, "latex.command.caption", "\\caption{${1}}"),
    cmd(String.raw`\centering`, "latex.command.centering"),
    cmd(String.raw`\url`, "latex.command.url", "\\url{${1}}"),
    cmd(String.raw`\href`, "latex.command.href", "\\href{${1}}{${2}}"),
    cmd(String.raw`\addbibresource`, "latex.command.addbibresource", "\\addbibresource{${1}}"),
    cmd(String.raw`\bibliography`, "latex.command.bibliography", "\\bibliography{${1}}"),
    cmd(String.raw`\bibliographystyle`, "latex.command.bibliographystyle", "\\bibliographystyle{${1}}"),
    cmd(String.raw`\printbibliography`, "latex.command.printbibliography"),
    cmd(String.raw`\frac`, "latex.command.frac", "\\frac{${1}}{${2}}"),
    cmd(String.raw`\sqrt`, "latex.command.sqrt", "\\sqrt{${1}}"),
    cmd(String.raw`\overline`, "latex.command.overline", "\\overline{${1}}"),
    cmd(String.raw`\vec`, "latex.command.vec", "\\vec{${1}}"),
    cmd(String.raw`\hat`, "latex.command.hat", "\\hat{${1}}"),
    cmd(String.raw`\mathrm`, "latex.command.mathrm", "\\mathrm{${1}}"),
    cmd(String.raw`\mathbf`, "latex.command.mathbf", "\\mathbf{${1}}"),
    cmd(String.raw`\mathcal`, "latex.command.mathcal", "\\mathcal{${1}}"),
    cmd(String.raw`\mathbb`, "latex.command.mathbb", "\\mathbb{${1}}"),
    cmd(String.raw`\operatorname`, "latex.command.operatorname", "\\operatorname{${1}}"),
    cmd(String.raw`\sum`, "latex.command.sum"),
    cmd(String.raw`\prod`, "latex.command.prod"),
    cmd(String.raw`\int`, "latex.command.int"),
    cmd(String.raw`\lim`, "latex.command.lim"),
    cmd(String.raw`\itemize`, "latex.command.itemize", "\\begin{itemize}\n  \\item ${1}\n\\end{itemize}"),
    cmd(String.raw`\enumerate`, "latex.command.enumerate", "\\begin{enumerate}\n  \\item ${1}\n\\end{enumerate}"),
    cmd(String.raw`\equation`, "latex.command.equation", "\\begin{equation}\n  ${1}\n\\end{equation}"),
    cmd(String.raw`\align`, "latex.command.align", "\\begin{align}\n  ${1}\n\\end{align}"),
  ];
}

const STANDARD_ENVIRONMENT_BOOST = 1;

const OPEN_ENVIRONMENT_BOOST = 99;

const CURATED_COMMAND_BOOST = 50;

const COMMAND_TOKEN = /^\\[\p{L}\p{M}@]*$/u;

export const STANDARD_ENVIRONMENTS = [
  "document",
  "abstract",
  "itemize",
  "enumerate",
  "description",
  "figure",
  "figure*",
  "table",
  "table*",
  "tabular",
  "tabularx",
  "equation",
  "equation*",
  "align",
  "align*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "split",
  "cases",
  "array",
  "matrix",
  "pmatrix",
  "bmatrix",
  "Bmatrix",
  "vmatrix",
  "Vmatrix",
  "theorem",
  "proof",
  "center",
  "flushleft",
  "flushright",
  "quote",
  "quotation",
  "verbatim",
  "minipage",
  "tikzpicture",
  "alignat",
  "alignat*",
  "alignedat",
  "aligned",
  "gathered",
  "flalign",
  "flalign*",
  "subequations",
  "smallmatrix",
  "subarray",
  "thebibliography",
  "list",
  "picture",
  "filecontents",
  "filecontents*",
  "multicols",
  "lemma",
  "corollary",
  "proposition",
  "definition",
  "remark",
  "example",
  "titlepage",
  "verse",
  "verbatim*",
  "lstlisting",
] as const;

const STANDARD_CLASSES = [
  "article",
  "report",
  "book",
  "letter",
  "beamer",
  "memoir",
  "scrartcl",
  "scrreprt",
  "scrbook",
] as const;

const STANDARD_PACKAGES = [
  "amsmath",
  "amssymb",
  "mathtools",
  "graphicx",
  "xcolor",
  "hyperref",
  "cleveref",
  "geometry",
  "booktabs",
  "tabularx",
  "array",
  "microtype",
  "biblatex",
  "natbib",
  "csquotes",
  "enumitem",
  "siunitx",
  "tikz",
  "pgfplots",
  "fontspec",
  "inputenc",
  "fontenc",
  "babel",
  "polyglossia",
  "listings",
  "minted",
  "algorithm2e",
  "caption",
  "subcaption",
  "setspace",
  "fancyhdr",
  "titlesec",
] as const;

interface LocalCommand {
  label: string;
  detail: string;
  template: string;
}

interface LocalLatexCatalog {
  commands: LocalCommand[];
  environments: string[];
  labels: string[];
  packages: string[];
}

const catalogCache = new WeakMap<Text, LocalLatexCatalog>();

const LARGE_CATALOG_DOCUMENT = 200_000;

const CATALOG_REFRESH_MS = 400;

let latestCatalog: { path: string | null; catalog: LocalLatexCatalog } | null = null;

let catalogRefresh: ReturnType<typeof setTimeout> | null = null;

function commandArgumentCount(parameterText: string): number {
  let highest = 0;
  for (const match of parameterText.matchAll(/#([1-9])/gu)) {
    highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

interface ParsedGroup {
  content: string;
  from: number;
  to: number;
}

function skipWhitespace(text: string, start: number): number {
  let cursor = start;
  while (/\s/u.test(text[cursor] ?? "")) cursor += 1;
  return cursor;
}

function parsedGroup(
  text: string,
  start: number,
  opening = "{",
  closing = "}",
): ParsedGroup | null {
  const from = skipWhitespace(text, start);
  const to = latexBalancedGroupEnd(text, from, opening, closing);
  if (to === null) return null;
  return {
    content: text.slice(from + 1, to - 1),
    from,
    to,
  };
}

function parsedControlSequence(
  text: string,
  start: number,
): { label: string; to: number } | null {
  const from = skipWhitespace(text, start);
  if (text[from] === "{") {
    const group = parsedGroup(text, from);
    if (!group) return null;
    const label = group.content.trim();
    if (!/^\\(?:[\p{L}\p{M}@]+|.)$/u.test(label)) return null;
    return { label, to: group.to };
  }
  const match = /^\\(?:[\p{L}\p{M}@]+|.)/u.exec(text.slice(from));
  if (!match) return null;
  return { label: match[0], to: from + match[0].length };
}

function snippetDefaultField(placeholder: number, value: string): string {
  const text = value.trim();
  if (/[{}]/u.test(text)) {
    const escaped = text.replace(/[{}]/gu, String.raw`\$&`);
    return `${"${"}${escaped}}`;
  }
  return text ? `${"${"}${placeholder}:${text}}` : `${"${"}${placeholder}}`;
}

function argumentDetail(
  required: number,
  optional: number,
  specification?: string,
): string {
  if (specification !== undefined) {
    return specification
      ? editorMessage("latex.macro.xparse", { specification })
      : editorMessage("latex.macro.xparseNoArguments");
  }
  const total = required + optional;
  if (total === 0) return editorMessage("latex.macro.plain");
  if (optional === 0) {
    return editorMessage("latex.macro.arguments", { count: required });
  }
  if (required === 0) {
    return editorMessage("latex.macro.optionalArguments", { count: optional });
  }
  return editorMessage("latex.macro.mixedArguments", { optional, required });
}

function classicCommandDefinition(
  text: string,
  start: number,
): LocalCommand | null {
  const name = parsedControlSequence(text, start);
  if (!name) return null;
  let cursor = name.to;
  let count = 0;
  let defaultValue: string | null = null;
  const countGroup = parsedGroup(text, cursor, "[", "]");
  if (countGroup && /^\d$/u.test(countGroup.content.trim())) {
    count = Number(countGroup.content.trim());
    cursor = countGroup.to;
    const defaultGroup = parsedGroup(text, cursor, "[", "]");
    if (defaultGroup) {
      defaultValue = defaultGroup.content;
      cursor = defaultGroup.to;
    }
  }
  if (!parsedGroup(text, cursor)) return null;

  let template = name.label;
  let required = count;
  let optional = 0;
  for (let index = 1; index <= count; index += 1) {
    if (index === 1 && defaultValue !== null) {
      template += `[${snippetDefaultField(index, defaultValue)}]`;
      required -= 1;
      optional += 1;
    } else {
      template += `{${"${"}${index}}}`;
    }
  }
  return {
    label: name.label,
    detail: argumentDetail(required, optional),
    template,
  };
}

function xparseDelimiter(
  specification: string,
  start: number,
): { value: string; to: number } {
  const cursor = skipWhitespace(specification, start);
  if (specification[cursor] === "{") {
    const group = parsedGroup(specification, cursor);
    if (group) return { value: group.content, to: group.to };
  }
  if (specification[cursor] === "\\") {
    const controlSequence = /^\\(?:[\p{L}\p{M}@]+|.)/u.exec(
      specification.slice(cursor),
    )?.[0];
    if (controlSequence) {
      return {
        value: controlSequence,
        to: cursor + controlSequence.length,
      };
    }
  }
  return {
    value: specification[cursor] ?? "",
    to: Math.min(specification.length, cursor + 1),
  };
}

interface XparseTemplateStep {
  readonly cursor: number;
  readonly snippet: string;
}

function xparseDefaultedOptional(
  specification: string,
  cursor: number,
  placeholder: number,
): XparseTemplateStep {
  const defaultGroup = parsedGroup(specification, cursor);
  return {
    cursor: defaultGroup?.to ?? cursor,
    snippet: `[${snippetDefaultField(placeholder, defaultGroup?.content ?? "")}]`,
  };
}

function xparseSwitchArgument(
  kind: string,
  specification: string,
  cursor: number,
  placeholder: number,
): XparseTemplateStep {
  const next =
    kind === "t" ? xparseDelimiter(specification, cursor).to : cursor;
  return { cursor: next, snippet: `${"${"}${placeholder}}` };
}

function xparseDelimitedArgument(
  kind: string,
  specification: string,
  cursor: number,
  placeholder: number,
): XparseTemplateStep {
  const left = xparseDelimiter(specification, cursor);
  const right = xparseDelimiter(specification, left.to);
  const next =
    kind === "R" || kind === "D"
      ? (parsedGroup(specification, right.to)?.to ?? right.to)
      : right.to;
  return {
    cursor: next,
    snippet: `${left.value}${"${"}${placeholder}}${right.value}`,
  };
}

function xparseEmbellishedArgument(
  kind: string,
  specification: string,
  cursor: number,
  placeholder: number,
): XparseTemplateStep {
  const afterKeys = parsedGroup(specification, cursor)?.to ?? cursor;
  const next =
    kind === "E" ? (parsedGroup(specification, afterKeys)?.to ?? afterKeys) : afterKeys;
  return { cursor: next, snippet: `${"${"}${placeholder}}` };
}

function xparseTemplateStep(
  kind: string,
  specification: string,
  cursor: number,
  placeholder: number,
): XparseTemplateStep | null {
  switch (kind) {
    case "+":
    case "!":
      return { cursor, snippet: "" };
    case ">":
      return {
        cursor: parsedGroup(specification, cursor)?.to ?? cursor,
        snippet: "",
      };
    case "m":
    case "b":
    case "v":
      return { cursor, snippet: `{${"${"}${placeholder}}}` };
    case "o":
      return { cursor, snippet: `[${"${"}${placeholder}}]` };
    case "O":
      return xparseDefaultedOptional(specification, cursor, placeholder);
    case "s":
    case "t":
      return xparseSwitchArgument(kind, specification, cursor, placeholder);
    case "r":
    case "R":
    case "d":
    case "D":
      return xparseDelimitedArgument(kind, specification, cursor, placeholder);
    case "e":
    case "E":
      return xparseEmbellishedArgument(
        kind,
        specification,
        cursor,
        placeholder,
      );
    default:
      return null;
  }
}

function xparseCommandTemplate(
  label: string,
  specification: string,
): string {
  let template = label;
  let cursor = 0;
  let placeholder = 1;
  while (cursor < specification.length) {
    cursor = skipWhitespace(specification, cursor);
    const kind = specification[cursor];
    if (!kind) break;
    cursor += 1;

    const step = xparseTemplateStep(kind, specification, cursor, placeholder);
    if (!step) continue;
    cursor = step.cursor;
    if (step.snippet) {
      template += step.snippet;
      placeholder += 1;
    }
  }
  return template;
}

function xparseCommandDefinition(
  text: string,
  start: number,
): LocalCommand | null {
  const name = parsedControlSequence(text, start);
  if (!name) return null;
  const specification = parsedGroup(text, name.to);
  if (!specification) return null;
  if (
    validateXparseArgumentSpecification(specification.content).length >
    0
  ) {
    return null;
  }
  if (!parsedGroup(text, specification.to)) return null;
  const normalizedSpecification = specification.content.trim();
  return {
    label: name.label,
    detail: argumentDetail(0, 0, normalizedSpecification),
    template: xparseCommandTemplate(
      name.label,
      normalizedSpecification,
    ),
  };
}

function collectPackageNames(
  text: string,
  packages: Set<string>,
): void {
  const directive = /\\(?:usepackage|RequirePackage)/gu;
  let match: RegExpExecArray | null;
  while ((match = directive.exec(text))) {
    let cursor = skipWhitespace(text, match.index + match[0].length);
    if (text[cursor] === "[") {
      const optionsEnd = latexBalancedGroupEnd(text, cursor, "[", "]");
      if (optionsEnd === null) break;
      cursor = skipWhitespace(text, optionsEnd);
    }
    if (text[cursor] !== "{") continue;
    const namesEnd = latexBalancedGroupEnd(text, cursor);
    if (namesEnd === null) break;
    const names = text.slice(cursor + 1, namesEnd - 1);
    for (const name of names.split(",")) {
      const normalized = name.trim().toLowerCase();
      if (normalized) packages.add(normalized);
    }
    directive.lastIndex = namesEnd;
  }
}

function collectClassicCommands(
  catalogText: string,
  commands: Map<string, LocalCommand>,
): void {
  for (const match of catalogText.matchAll(
    /\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?/gu,
  )) {
    const definition = classicCommandDefinition(
      catalogText,
      (match.index ?? 0) + match[0].length,
    );
    if (definition) commands.set(definition.label, definition);
  }
}

function collectXparseCommands(
  catalogText: string,
  commands: Map<string, LocalCommand>,
): void {
  for (const match of catalogText.matchAll(
    /\\(?:New|Renew|Provide|Declare)DocumentCommand\*?/gu,
  )) {
    const definition = xparseCommandDefinition(
      catalogText,
      (match.index ?? 0) + match[0].length,
    );
    if (definition) commands.set(definition.label, definition);
  }
}

function primitiveDefinitionTemplate(
  label: string,
  argumentCount: number,
): string {
  let template = label;
  for (let index = 1; index <= argumentCount; index += 1) {
    template += `{${"${"}${index}}}`;
  }
  return template;
}

function collectPrimitiveDefinitions(
  catalogText: string,
  commands: Map<string, LocalCommand>,
): void {
  for (const match of catalogText.matchAll(
    /\\(?:def|gdef|edef|xdef)\s*(\\(?:[\p{L}\p{M}@]+|.))((?:\s*#[1-9])*)/gu,
  )) {
    const label = match[1];
    if (!label) continue;
    const bodyStart =
      (match.index ?? 0) + match[0].length;
    if (!parsedGroup(catalogText, bodyStart)) continue;
    const argumentCount = commandArgumentCount(match[2] ?? "");
    commands.set(label, {
      label,
      detail: argumentDetail(argumentCount, 0),
      template: primitiveDefinitionTemplate(label, argumentCount),
    });
  }
}

const ENVIRONMENT_DEFINITION_PATTERNS = [
  /\\(?:newenvironment|renewenvironment)\*?\s*\{\s*([^{}\s]+)\s*\}/gu,
  /\\(?:New|Renew|Provide|Declare)DocumentEnvironment\s*\{\s*([^{}\s]+)\s*\}/gu,
  /\\newtheorem\*?\s*\{\s*([^{}\s]+)\s*\}/gu,
];

function collectEnvironmentNames(
  catalogText: string,
  environments: Set<string>,
): void {
  for (const pattern of ENVIRONMENT_DEFINITION_PATTERNS) {
    for (const match of catalogText.matchAll(pattern)) {
      if (match[1]) environments.add(match[1]);
    }
  }
}

function collectLabelNames(catalogText: string, labels: Set<string>): void {
  for (const match of catalogText.matchAll(/\\label\s*\{([^}]{1,500})\}/gu)) {
    const label = match[1]?.trim();
    if (label) labels.add(label);
  }
}

function latexCatalog(state: { doc: Text }): LocalLatexCatalog {
  const cached = catalogCache.get(state.doc);
  if (cached) return cached;
  const path = getEditorDocumentPath();
  if (state.doc.length >= LARGE_CATALOG_DOCUMENT && latestCatalog?.path === path) {
    refreshCatalogLater(state.doc, path);
    return latestCatalog.catalog;
  }
  return buildCatalog(state.doc, path);
}

function refreshCatalogLater(doc: Text, path: string | null): void {
  if (catalogRefresh !== null) clearTimeout(catalogRefresh);
  catalogRefresh = setTimeout(() => {
    catalogRefresh = null;
    if (getEditorDocumentPath() === path) buildCatalog(doc, path);
  }, CATALOG_REFRESH_MS);
}

function buildCatalog(doc: Text, path: string | null): LocalLatexCatalog {
  const text = doc.toString();
  const catalogText = maskLatexIgnoredRegions(text);
  const commands = new Map<string, LocalCommand>();
  const environments = new Set<string>();
  const labels = new Set<string>();
  const packages = new Set<string>();

  collectClassicCommands(catalogText, commands);
  collectXparseCommands(catalogText, commands);
  collectPrimitiveDefinitions(catalogText, commands);
  collectEnvironmentNames(catalogText, environments);
  collectLabelNames(catalogText, labels);
  collectPackageNames(catalogText, packages);

  const catalog = {
    commands: [...commands.values()],
    environments: [...environments],
    labels: [...labels],
    packages: [...packages],
  };
  catalogCache.set(doc, catalog);
  latestCatalog = { path, catalog };
  return catalog;
}

function guardedLocalCompletion(
  guard: CompletionRequestGuard,
  label: string,
  type: Completion["type"],
  detail: string,
  template = label,
): Completion {
  return {
    label,
    type,
    detail,
    apply: (view, completion, from, to) => {
      if (!completionRequestIsCurrent(guard, view.state)) {
        closeCompletion(view);
        return;
      }
      if (template !== label) {
        insertTemplate(view, template, from, to, completion);
        return;
      }
      view.dispatch(insertCompletionText(view.state, label, from, to));
    },
  };
}

function guardedEnvironmentCompletion(
  guard: CompletionRequestGuard,
  name: string,
  detail: string,
): Completion {
  return {
    label: name,
    type: "type",
    detail,
    boost: STANDARD_ENVIRONMENT_BOOST,
    apply: (view, completion, from, to) => {
      if (!completionRequestIsCurrent(guard, view.state)) {
        closeCompletion(view);
        return;
      }
      applyEnvironmentName(view, name, from, to, completion);
    },
  };
}
export function guardCompletionForSource(
  guard: CompletionRequestGuard,
  option: Completion,
): Completion {
  const originalApply = option.apply;
  return {
    ...option,
    apply: (view, completion, from, to) => {
      if (!completionRequestIsCurrent(guard, view.state)) {
        closeCompletion(view);
        return;
      }
      if (typeof originalApply === "function") {
        originalApply(view, completion, from, to);
        return;
      }
      const insert =
        typeof originalApply === "string"
          ? originalApply
          : String(option.label);
      view.dispatch(insertCompletionText(view.state, insert, from, to));
    },
  };
}

function localCommandCompletions(
  state: EditorState,
  guard: CompletionRequestGuard,
): Completion[] {
  return latexCatalog(state).commands.map(({ label, detail, template }) => {
    return guardedLocalCompletion(
      guard,
      label,
      "function",
      detail,
      template,
    );
  });
}

function packageCommands(): Record<string, Completion[]> {
  return {
    amsmath: [
      cmd(String.raw`\dfrac`, "latex.packageCommand.dfrac", "\\dfrac{${1}}{${2}}"),
      cmd(
        String.raw`\DeclareMathOperator`,
        "latex.packageCommand.declareMathOperator",
        "\\DeclareMathOperator{${1}}{${2}}",
      ),
    ],
    amssymb: [cmd(String.raw`\mathbb`, "latex.packageCommand.mathbb")],
    graphicx: [
      cmd(String.raw`\rotatebox`, "latex.packageCommand.rotatebox", "\\rotatebox{${1}}{${2}}"),
    ],
    hyperref: [
      cmd(String.raw`\hypersetup`, "latex.packageCommand.hypersetup", "\\hypersetup{${1}}"),
    ],
    booktabs: [
      cmd(String.raw`\toprule`, "latex.packageCommand.toprule"),
      cmd(String.raw`\midrule`, "latex.packageCommand.midrule"),
      cmd(String.raw`\bottomrule`, "latex.packageCommand.bottomrule"),
    ],
    siunitx: [
      cmd(String.raw`\SI`, "latex.packageCommand.si", "\\SI{${1}}{${2}}"),
      cmd(String.raw`\num`, "latex.packageCommand.num", "\\num{${1}}"),
    ],
  };
}

function packageCompletions(
  state: EditorState,
  guard: CompletionRequestGuard,
): Completion[] {
  const table = packageCommands();
  return latexCatalog(state).packages.flatMap((name) =>
    (table[name] ?? []).map((option) =>
      guardCompletionForSource(guard, option),
    ),
  );
}

function uniqueCompletions(options: Completion[]): Completion[] {
  const seen = new Set<string>();
  return options.filter((option) => {
    const key = option.displayLabel ?? option.label;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function referenceQuery(text: string): string {
  if (text.endsWith("[")) return "";
  if (text.includes("{")) return currentArgumentQuery(text);
  return text.slice(text.lastIndexOf("[") + 1).trimStart();
}

function currentArgumentQuery(text: string): string {
  const open = text.lastIndexOf("{");
  const value = open >= 0 ? text.slice(open + 1) : text;
  const comma = value.lastIndexOf(",");
  return value.slice(comma + 1).trimStart();
}

interface OpenCommandArgument {
  readonly text: string;
}

function controlWordEnd(prefix: string, start: number): number {
  let cursor = start;
  while (/[A-Za-z@]/u.test(prefix[cursor] ?? "")) cursor += 1;
  return cursor;
}

function skipOptionalGroups(
  prefix: string,
  start: number,
  groups: number,
): number | null {
  let cursor = start;
  for (let group = 0; group < groups && prefix[cursor] === "["; group += 1) {
    const groupEnd = latexBalancedGroupEnd(prefix, cursor, "[", "]");
    if (groupEnd === null) return null;
    cursor = skipWhitespace(prefix, groupEnd);
  }
  return cursor;
}

function openArgumentStartsAt(
  prefix: string,
  commandStart: number,
  commands: ReadonlySet<string>,
  options: {
    readonly allowStar?: boolean;
    readonly optionalGroups?: number;
  },
): boolean {
  let cursor = controlWordEnd(prefix, commandStart + 1);
  if (!commands.has(prefix.slice(commandStart + 1, cursor))) return false;
  if (options.allowStar && prefix[cursor] === "*") cursor += 1;
  const afterGroups = skipOptionalGroups(
    prefix,
    skipWhitespace(prefix, cursor),
    options.optionalGroups ?? 0,
  );
  if (afterGroups === null) return false;
  if (prefix[afterGroups] !== "{") return false;
  const argument = prefix.slice(afterGroups + 1);
  return (
    argument.length <= 500 &&
    !argument.includes("{") &&
    !argument.includes("}")
  );
}

function openCommandArgument(
  context: CompletionContext,
  commands: ReadonlySet<string>,
  options: {
    readonly allowStar?: boolean;
    readonly optionalGroups?: number;
  } = {},
): OpenCommandArgument | null {
  const line = context.state.doc.lineAt(context.pos);
  const sliceFrom = Math.max(line.from, context.pos - 2_048);
  const prefix = context.state.doc.sliceString(sliceFrom, context.pos);
  let commandStart = prefix.lastIndexOf("\\");

  while (commandStart >= 0) {
    if (openArgumentStartsAt(prefix, commandStart, commands, options)) {
      return { text: prefix.slice(commandStart) };
    }
    if (commandStart === 0) break;
    commandStart = prefix.lastIndexOf("\\", commandStart - 1);
  }
  return null;
}

const PACKAGE_ARGUMENT_COMMANDS = new Set([
  "usepackage",
  "RequirePackage",
]);
const CLASS_ARGUMENT_COMMANDS = new Set(["documentclass"]);
const CITATION_ARGUMENT_COMMANDS = new Set([
  "cite",
  "citep",
  "citet",
  "citeauthor",
  "citeyear",
  "citealt",
  "parencite",
  "textcite",
  "autocite",
  "nocite",
]);
const BIBLIOGRAPHY_STYLE_COMMANDS = new Set(["bibliographystyle"]);

const PROJECT_STYLE_BOOST = 2;

function bibliographyStyleCompletions(
  context: CompletionContext,
  guard: CompletionRequestGuard,
): CompletionResult | null {
  const styleMatch = openCommandArgument(
    context,
    BIBLIOGRAPHY_STYLE_COMMANDS,
  );
  if (!styleMatch) return null;
  const query = currentArgumentQuery(styleMatch.text);
  return {
    from: context.pos - query.length,
    options: uniqueCompletions(
      bibliographyStyles().map((style) =>
        guardCompletionForSource(guard, {
          label: style.name,
          type: "type",
          detail: editorMessage(bibliographyStyleDetailKey(style.family)),
          boost: style.family === "project" ? PROJECT_STYLE_BOOST : 0,
        }),
      ),
    ),
  };
}

function structuralArgumentCompletions(
  context: CompletionContext,
  guard: CompletionRequestGuard,
): CompletionResult | null {
  const environmentMatch = context.matchBefore(
    /\\(?:begin|end)\s*\{[^{}]{0,500}$/u,
  );
  if (environmentMatch) {
    const opening = environmentMatch.text.startsWith(String.raw`\begin`);
    const query = currentArgumentQuery(environmentMatch.text);
    const closing = opening
      ? null
      : innermostOpenEnvironment(context.state, environmentMatch.from);
    const local = latexCatalog(context.state).environments.map((name) =>
      opening
        ? guardedEnvironmentCompletion(
            guard,
            name,
            editorMessage("latex.completion.documentEnvironment"),
          )
        : guardedLocalCompletion(
            guard,
            name,
            "type",
            editorMessage("latex.completion.documentEnvironment"),
          ),
    );
    return {
      from: context.pos - query.length,
      options: uniqueCompletions([
        ...(closing
          ? [
              guardCompletionForSource(guard, {
                label: closing,
                type: "type",
                detail: editorMessage("latex.completion.openEnvironment"),
                boost: OPEN_ENVIRONMENT_BOOST,
              }),
            ]
          : []),
        ...local,
        ...STANDARD_ENVIRONMENTS.map((name) =>
          opening
            ? guardedEnvironmentCompletion(
                guard,
                name,
                editorMessage("latex.completion.environment"),
              )
            : guardCompletionForSource(guard, {
                label: name,
                type: "type",
                detail: editorMessage("latex.completion.environment"),
                boost: STANDARD_ENVIRONMENT_BOOST,
              }),
        ),
      ]),
    };
  }

  const packageMatch = openCommandArgument(
    context,
    PACKAGE_ARGUMENT_COMMANDS,
    { optionalGroups: 1 },
  );
  if (packageMatch) {
    const query = currentArgumentQuery(packageMatch.text);
    return {
      from: context.pos - query.length,
      options: STANDARD_PACKAGES.map((name) =>
        guardCompletionForSource(guard, {
          label: name,
          type: "namespace",
          detail: editorMessage("latex.completion.package"),
        }),
      ),
    };
  }

  const classMatch = openCommandArgument(
    context,
    CLASS_ARGUMENT_COMMANDS,
    { optionalGroups: 1 },
  );
  if (classMatch) {
    const query = currentArgumentQuery(classMatch.text);
    return {
      from: context.pos - query.length,
      options: STANDARD_CLASSES.map((name) =>
        guardCompletionForSource(guard, {
          label: name,
          type: "type",
          detail: editorMessage("latex.completion.documentClass"),
        }),
      ),
    };
  }

  return null;
}

export const REFERENCE_COMPLETION_COMMANDS = [
  "ref", "eqref", "pageref", "vpageref", "fullref", "autoref", "Autoref", "cref", "Cref", "cpageref",
  "Cpageref", "vref", "Vref", "vrefrange", "labelcref", "labelcpageref", "nameref", "namecref", "nameCref",
  "lcnamecref", "crefrange", "Crefrange", "cpagerefrange", "Cpagerefrange", "fref", "sref", "labelref",
  "subref", "zref", "zcref", "zcpageref",
];

const HYPERREF_LABEL = /\\hyperref\s*\[[^\][\n]{0,500}$/u;
const REFERENCE_ARGUMENT = new RegExp(
  String.raw`\\(?:${REFERENCE_COMPLETION_COMMANDS.join("|")})\*?\s*\{[^}]{0,500}$`,
  "u",
);

function referenceCitationCompletions(
  context: CompletionContext,
  guard: CompletionRequestGuard,
): CompletionResult | null {
  const refMatch = context.matchBefore(REFERENCE_ARGUMENT) ?? context.matchBefore(HYPERREF_LABEL);
  if (refMatch) {
    const labels = labelsInDocument(context.state);
    const query = referenceQuery(refMatch.text);
    return {
      from: context.pos - query.length,
      options: labels.map((label) =>
        guardCompletionForSource(guard, {
          label,
          type: "variable",
          detail: editorMessage("latex.completion.label"),
        }),
      ),
    };
  }

  const citeMatch = openCommandArgument(
    context,
    CITATION_ARGUMENT_COMMANDS,
    { allowStar: true, optionalGroups: 1 },
  );
  if (citeMatch) {
    const query = currentArgumentQuery(citeMatch.text);
    return {
      from: context.pos - query.length,
      options: bibKeysProvider().map((label) =>
        guardCompletionForSource(guard, {
          label,
          type: "constant",
          detail: editorMessage("latex.completion.citation"),
        }),
      ),
    };
  }

  return null;
}

export function latexReferenceCitationCompletions(
  context: CompletionContext,
): CompletionResult | null {
  if (!shouldRunCompletionSource(context, "latex")) return null;
  if (inLatexIgnoredRegion(context.state, context.pos)) return null;
  return referenceCitationCompletions(
    context,
    createCompletionRequestGuard(context),
  );
}

export function latexCompletions(
  context: CompletionContext
): CompletionResult | null {
  if (!shouldRunCompletionSource(context, "latex")) return null;
  if (inLatexIgnoredRegion(context.state, context.pos)) return null;
  const guard = createCompletionRequestGuard(context);
  return (
    referenceCitationCompletions(context, guard) ??
    structuralArgumentCompletions(context, guard) ??
    bibliographyStyleCompletions(context, guard) ??
    delimiterFamilyCompletions(context, guard) ??
    commandCompletions(context, guard, true)
  );
}

const DELIMITER_FAMILY_BEFORE = /\\[A-Za-z]+(\\[A-Za-z]*)$/u;

function delimiterSpecCompletion(
  guard: CompletionRequestGuard,
  spec: LatexDelimiterCompletionSpec,
): Completion {
  return guardCompletionForSource(guard, {
    label: spec.label,
    type: spec.kind === "pair" ? "snippet" : "function",
    detail: spec.detail,
    apply: latexDelimiterCompletionApply(spec),
  });
}

function delimiterFamilyBefore(before: string) {
  const match = DELIMITER_FAMILY_BEFORE.exec(before);
  if (!match) return null;
  const prefix = latexDelimiterPrefixBefore(before.slice(0, before.length - match[1].length));
  if (!prefix || prefix.escapedSlash) return null;
  const specs = latexDelimiterFamilySpecs(prefix);
  return specs.length > 0 ? { length: match[0].length, specs } : null;
}

export function latexDelimiterFamilyBefore(before: string): boolean {
  return delimiterFamilyBefore(before) !== null;
}

function delimiterFamilyCompletions(
  context: CompletionContext,
  guard: CompletionRequestGuard,
): CompletionResult | null {
  const family = delimiterFamilyBefore(boundedCompletionContext(context.state, context.pos));
  if (!family) return null;
  return {
    from: context.pos - family.length,
    options: family.specs.map((spec) => delimiterSpecCompletion(guard, spec)),
  };
}

function commandCompletions(
  context: CompletionContext,
  guard: CompletionRequestGuard,
  explicitFallback: boolean,
): CompletionResult | null {
  const cmdMatch = latexCommandMatch(context);
  if (!cmdMatch && !(explicitFallback && context.explicit)) return null;
  return {
    from: cmdMatch ? cmdMatch.from : context.pos,
    validFor: COMMAND_TOKEN,
    options: withoutBareSignatureVariants(uniqueCompletions([
      ...localCommandCompletions(context.state, guard),
      ...latexCommands().map((option) =>
        guardCompletionForSource(guard, option),
      ),
      ...packageCompletions(context.state, guard),
      ...LATEX_DELIMITER_COMPLETIONS.map((spec) =>
        delimiterSpecCompletion(guard, spec),
      ),
      ...(corpusProvider?.coreCommands() ?? []).map((option) =>
        guardCompletionForSource(guard, option),
      ),
    ])),
  };
}

export function latexCommandCompletions(
  context: CompletionContext,
): CompletionResult | null {
  if (!shouldRunCompletionSource(context, "latex")) return null;
  if (inLatexIgnoredRegion(context.state, context.pos)) return null;
  const guard = createCompletionRequestGuard(context);
  return (
    structuralArgumentCompletions(context, guard) ??
    bibliographyStyleCompletions(context, guard) ??
    delimiterFamilyCompletions(context, guard) ??
    commandCompletions(context, guard, false)
  );
}
