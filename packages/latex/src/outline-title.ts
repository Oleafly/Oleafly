import {
  latexWrapperSections,
  scanLatexDefinitions,
  type LatexDefinitions,
  type LatexWrapperSection,
} from "./latex-definitions";
import { maskCodeChunks } from "./code-chunks";
import { decodeLatexAccents, isBackslashEscaped } from "./tex-text";

const SIMPLE_TEXT_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "emph",
  "footnotesize",
  "Huge",
  "huge",
  "LARGE",
  "Large",
  "large",
  "MakeLowercase",
  "MakeTextLowercase",
  "MakeTextUppercase",
  "MakeUppercase",
  "bm",
  "boldsymbol",
  "mathbf",
  "mathit",
  "mathrm",
  "mathsf",
  "mbox",
  "pmb",
  "scriptsize",
  "small",
  "text",
  "textbf",
  "textit",
  "textmd",
  "textnormal",
  "textrm",
  "textsc",
  "textsf",
  "textsl",
  "texttt",
  "textup",
  "tiny",
  "uline",
  "underline",
]);
const TEXT_COMMAND_GROUP = /\\([A-Za-z]+)\s*\{([^{}]*)\}/gu;
const COLOURED_TEXT = /\\(?:colorbox|textcolor)\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}\s*\{([^{}]*)\}/gu;
const COLOUR_SWITCH = /\\color\s*(?:\[[^\]]*\]\s*)?\{[^{}]*\}/gu;
const FONT_SWITCH_NAMES: ReadonlySet<string> = new Set([
  "bfseries",
  "em",
  "footnotesize",
  "Huge",
  "huge",
  "itshape",
  "LARGE",
  "Large",
  "large",
  "mdseries",
  "normalfont",
  "normalsize",
  "rmfamily",
  "scriptsize",
  "scshape",
  "selectfont",
  "sffamily",
  "slshape",
  "small",
  "tiny",
  "ttfamily",
  "upshape",
]);
const SWITCH_COMMAND = /\\([A-Za-z]+)(?![\p{L}@])\s*/gu;
const NAME_REFERENCE = /\\[nN]ameref\*?\s*\{([^{}]*)\}/gu;
const MATH_DELIMITERS = /(?<!\\)\$|\\[()]/gu;
const BRACE_GROUP = /\{([^{}\\]*)\}/gu;
const COMMAND_LETTER = /[\p{L}@]/u;
const SPACE = /\s/u;

function stripSimpleTextCommands(text: string): string {
  return text.replace(TEXT_COMMAND_GROUP, (whole, name: string, inner: string) =>
    SIMPLE_TEXT_COMMAND_NAMES.has(name) ? inner : whole,
  );
}

function stripFontSwitches(text: string): string {
  return text.replace(SWITCH_COMMAND, (whole, name: string) => (FONT_SWITCH_NAMES.has(name) ? "" : whole));
}

function bracesAnArgument(text: string, open: number): boolean {
  if (text[open - 1] === "\\") return true;
  let at = open - 1;
  while (at >= 0 && SPACE.test(text[at])) at -= 1;
  if (text[at] === "]") return true;
  if (text[at] === "*") at -= 1;
  const end = at;
  while (at >= 0 && COMMAND_LETTER.test(text[at])) at -= 1;
  return at < end && text[at] === "\\";
}

function unwrapPlainGroups(text: string): string {
  return text.replace(BRACE_GROUP, (whole, inner: string, offset: number) =>
    bracesAnArgument(text, offset) ? whole : inner,
  );
}

function maskComments(source: string): string {
  const text = maskCodeChunks(source);
  return text
    .split("\n")
    .map((line) => {
      for (let index = 0; index < line.length; index += 1) {
        if (line[index] !== "%") continue;
        if (!isBackslashEscaped(line, index)) {
          return `${line.slice(0, index)}${" ".repeat(line.length - index)}`;
        }
      }
      return line;
    })
    .join("\n");
}

function matchingBrace(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
      continue;
    }
    if (text[index] === "{") depth += 1;
    if (text[index] !== "}") continue;
    depth -= 1;
    if (depth === 0) return index;
  }
  return -1;
}

function collectNewCommands(text: string, macros: Map<string, string>): void {
  const command =
    /\\(?:newcommand|renewcommand|providecommand)\*?\s*(?:\{\s*)?\\([\p{L}\p{M}@]+)\s*(?:\}\s*)?(?:\[(\d+)\]\s*)?\{/gu;
  for (let match = command.exec(text); match; match = command.exec(text)) {
    if (match[2] && match[2] !== "0") continue;
    const open = command.lastIndex - 1;
    const close = matchingBrace(text, open);
    if (close < 0) continue;
    macros.set(match[1], text.slice(open + 1, close));
    command.lastIndex = close + 1;
  }
}

function collectDefinitions(text: string, macros: Map<string, string>): void {
  const definition = /\\def\s*\\([\p{L}\p{M}@]+)\s*\{/gu;
  for (
    let match = definition.exec(text);
    match;
    match = definition.exec(text)
  ) {
    const open = definition.lastIndex - 1;
    const close = matchingBrace(text, open);
    if (close < 0) continue;
    macros.set(match[1], text.slice(open + 1, close));
    definition.lastIndex = close + 1;
  }
}

const LATEX_MACRO_SOURCE = /\.(?:cls|jnw|latex|ltx|rnw|sty|tex)$/iu;

function collectFileMacros(source: string, macros: Map<string, string>): void {
  const text = maskComments(source);
  collectNewCommands(text, macros);
  collectDefinitions(text, macros);
}

export function collectLatexOutlineMacros(
  files: Readonly<Record<string, string>>,
): ReadonlyMap<string, string> {
  const macros = new Map<string, string>();
  for (const [path, source] of Object.entries(files)) {
    if (!LATEX_MACRO_SOURCE.test(path)) continue;
    collectFileMacros(source, macros);
  }
  return macros;
}

type FileMacros = Readonly<{
  source: string;
  macros: ReadonlyMap<string, string>;
}>;

export function createLatexOutlineMacroCollector(): (
  files: Readonly<Record<string, string>>,
) => ReadonlyMap<string, string> {
  let cache = new Map<string, FileMacros>();
  return (files) => {
    const next = new Map<string, FileMacros>();
    const macros = new Map<string, string>();
    for (const [path, source] of Object.entries(files)) {
      if (!LATEX_MACRO_SOURCE.test(path)) continue;
      let entry = cache.get(path);
      if (entry?.source !== source) {
        const fileMacros = new Map<string, string>();
        collectFileMacros(source, fileMacros);
        entry = { source, macros: fileMacros };
      }
      next.set(path, entry);
      for (const [name, body] of entry.macros) macros.set(name, body);
    }
    cache = next;
    return macros;
  };
}

export const LATEX_DOCUMENT_SOURCE = /\.(?:jnw|latex|ltx|rnw|tex)$/iu;

type FileDefinitions = Readonly<{ source: string; masked: string; definitions: LatexDefinitions }>;
type FileWrapperSections = Readonly<{ source: string; key: string; sections: readonly LatexWrapperSection[] }>;

export function createLatexWrapperSectionCollector(mask: (source: string) => string = maskComments): (
  files: Readonly<Record<string, string>>,
) => ReadonlyMap<string, readonly LatexWrapperSection[]> {
  let definitionCache = new Map<string, FileDefinitions>();
  let sectionCache = new Map<string, FileWrapperSections>();
  return (files) => {
    const nextDefinitions = new Map<string, FileDefinitions>();
    for (const [path, source] of Object.entries(files)) {
      if (!LATEX_MACRO_SOURCE.test(path)) continue;
      let entry = definitionCache.get(path);
      if (entry?.source !== source) {
        const masked = maskComments(source);
        entry = { source, masked, definitions: scanLatexDefinitions(masked) };
      }
      nextDefinitions.set(path, entry);
    }
    definitionCache = nextDefinitions;
    const wrappers = [...nextDefinitions.values()].flatMap((entry) => entry.definitions.wrappers);
    const key = JSON.stringify(wrappers);
    const nextSections = new Map<string, FileWrapperSections>();
    const result = new Map<string, readonly LatexWrapperSection[]>();
    for (const [path, entry] of nextDefinitions) {
      if (!LATEX_DOCUMENT_SOURCE.test(path)) continue;
      let sections = sectionCache.get(path);
      if (sections?.source !== entry.source || sections.key !== key) {
        const found = latexWrapperSections(entry.masked, wrappers, entry.definitions.spans);
        const code = found.length > 0 ? mask(entry.source) : "";
        sections = {
          source: entry.source,
          key,
          sections: found.filter((section) => code[section.from] === "\\"),
        };
      }
      nextSections.set(path, sections);
      if (sections.sections.length > 0) result.set(path, sections.sections);
    }
    sectionCache = nextSections;
    return result;
  };
}

function expandProjectMacros(
  source: string,
  macros: ReadonlyMap<string, string>,
): string {
  let result = source;
  for (let depth = 0; depth < 8; depth += 1) {
    let changed = false;
    result = result.replace(
      /\\([\p{L}\p{M}@]+)(?:\s*\{\s*\})?/gu,
      (whole, name: string) => {
        const replacement = macros.get(name);
        if (replacement === undefined) return whole;
        changed = true;
        return replacement;
      },
    );
    if (!changed) break;
  }
  return result;
}

const SHIELDED = "{}$~\\";
const SHIELD_BASE = 0xfdd0;
const SHIELD = /[﷐-﷔]/gu;
const LITERAL_COMMAND = /\\(textbackslash|textasciitilde|textasciicircum)(?![\p{L}@])(?:\s*\{\s*\})?/gu;
const LITERAL_OF: Readonly<Record<string, string>> = {
  textbackslash: "\\",
  textasciitilde: "~",
  textasciicircum: "^",
};
const ESCAPED_SPECIAL = /\\([%$&#_{}])/gu;
const TEXT_SYMBOL = /\\([A-Za-z]+)(?![\p{L}@])(?:\s*\{\s*\})?/gu;
const TEXT_SYMBOLS: Readonly<Record<string, string>> = {
  BibTeX: "BibTeX",
  LaTeX: "LaTeX",
  LaTeXe: "LaTeX2ε",
  LuaLaTeX: "LuaLaTeX",
  LuaTeX: "LuaTeX",
  TeX: "TeX",
  XeLaTeX: "XeLaTeX",
  XeTeX: "XeTeX",
  enskip: " ",
  enspace: " ",
  nobreakspace: " ",
  qquad: " ",
  quad: " ",
  space: " ",
  thinspace: " ",
  dots: "…",
  ldots: "…",
  textellipsis: "…",
  textemdash: "—",
  textendash: "–",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ϵ",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  varpi: "ϖ",
  rho: "ρ",
  varrho: "ϱ",
  sigma: "σ",
  varsigma: "ς",
  tau: "τ",
  upsilon: "υ",
  phi: "ϕ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
};
const HORIZONTAL_SPACE = /\\hspace\*?\s*\{[^{}]*\}/gu;
const PDF_STRING = "\\texorpdfstring";

function shield(char: string): string {
  const at = SHIELDED.indexOf(char);
  return at < 0 ? char : String.fromCodePoint(SHIELD_BASE + at);
}

function shieldLiterals(text: string): string {
  return text
    .replace(LITERAL_COMMAND, (_whole, name: string) => shield(LITERAL_OF[name] ?? ""))
    .replace(ESCAPED_SPECIAL, (_whole, char: string) => shield(char));
}

function unshield(text: string): string {
  return text.replace(SHIELD, (char) => SHIELDED[(char.codePointAt(0) ?? SHIELD_BASE) - SHIELD_BASE]);
}

function braceAfter(text: string, from: number): number {
  let at = from;
  while (at < text.length && SPACE.test(text[at])) at += 1;
  return text[at] === "{" ? at : -1;
}

function keepPdfStrings(text: string): string {
  let result = text;
  let at = result.indexOf(PDF_STRING);
  while (at >= 0) {
    const typeset = braceAfter(result, at + PDF_STRING.length);
    const typesetEnd = typeset < 0 ? -1 : matchingBrace(result, typeset);
    const plain = typesetEnd < 0 ? -1 : braceAfter(result, typesetEnd + 1);
    const plainEnd = plain < 0 ? -1 : matchingBrace(result, plain);
    if (plainEnd < 0) {
      at = result.indexOf(PDF_STRING, at + PDF_STRING.length);
      continue;
    }
    result = `${result.slice(0, at)}${result.slice(plain + 1, plainEnd)}${result.slice(plainEnd + 1)}`;
    at = result.indexOf(PDF_STRING, at);
  }
  return result;
}

function replaceTextSymbols(text: string): string {
  return text
    .replace(TEXT_SYMBOL, (whole, name: string) => TEXT_SYMBOLS[name] ?? whole)
    .replaceAll(HORIZONTAL_SPACE, " ")
    .replace(/\\(?:centering|protect|relax|xspace)\b/gu, "")
    .replace(/\\(?:,|;|:|!|\s|-)/gu, (control) => (control === String.raw`\-` ? "" : " "))
    .replace(/\\pm\b/gu, "±")
    .replace(/\\times\b/gu, "×")
    .replace(/\\to\b/gu, "→");
}

export function renderLatexOutlineTitle(
  source: string,
  macros: ReadonlyMap<string, string> = new Map(),
  headingsByLabel: ReadonlyMap<string, string> = new Map(),
): string {
  const named = source.replace(NAME_REFERENCE, (_whole, label: string) => headingsByLabel.get(label.trim()) ?? label.trim());
  let result = decodeLatexAccents(keepPdfStrings(shieldLiterals(expandProjectMacros(named, macros)))).replace(MATH_DELIMITERS, "");
  let previous = "";
  while (result !== previous) {
    previous = result;
    result = stripSimpleTextCommands(result).replace(COLOURED_TEXT, "$1");
  }
  result = replaceTextSymbols(
    stripFontSwitches(result.replace(COLOUR_SWITCH, "").replace(/\{\\(?:bf|it|rm|sf|tt)\s+([^\s{}][^{}]*|)\}/gu, "$1")),
  );
  previous = "";
  while (result !== previous) {
    previous = result;
    result = unwrapPlainGroups(result);
  }
  return unshield(
    result
      .replace(/\{\s*\}/gu, "")
      .replaceAll("~", " ")
      .replaceAll("---", "—")
      .replaceAll("--", "–")
      .replace(/``|''/gu, '"'),
  )
    .replace(/\s+/gu, " ")
    .trim();
}
