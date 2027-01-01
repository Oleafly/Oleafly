import {
  EMAIL_ADDRESS_PATTERN,
  spellingWordSpans,
  type SpellingWord,
  type SpellingWordSpan,
} from "./spelling-words";
import { escapeRegExp } from "./regexp";
import { codeChunkRanges, isBackslashEscaped } from "@oleafly/latex";

export interface Range {
  from: number;
  to: number;
  word: string;
}

const OPAQUE_ENVS = new Set([
  "math", "displaymath", "equation", "align", "gather", "multline", "eqnarray",
  "alignat", "flalign", "gathered", "aligned", "split", "cases", "array",
  "verbatim", "Verbatim", "lstlisting", "minted", "alltt", "tikzpicture",
  "comment", "luacode", "pycode", "python", "asy", "filecontents",
]);

const REF_ARG_CMDS = [
  "cpageref", "Cpageref", "labelcref", "labelcpageref", "Vref", "vpageref",
  "Vpageref", "namecref", "nameCref", "lcnamecref", "namecrefs", "nameCrefs",
  "fref", "Fref", "sref", "labelref", "crefrange", "Crefrange",
  "cpagerefrange", "Cpagerefrange", "fullref", "vrefrange", "vpagerefrange",
];

const OPAQUE_ARG_CMDS = new Set([
  "label", "ref", "eqref", "pageref", "autoref", "cref", "Cref", "vref", "nameref",
  "cite", "citep", "citet", "citeauthor", "citeyear", "citealt", "nocite",
  "usepackage", "RequirePackage", "documentclass", "includegraphics",
  "input", "include", "includeonly", "bibliography", "bibliographystyle",
  "lstinputlisting", "inputminted",
  "addbibresource", "printbibliography", "url", "path", "email", "hypersetup", "geometry",
  "usetikzlibrary", "setlength", "setlist", "titleformat", "titlespacing",
  "pagenumbering", "pagestyle", "thispagestyle", "newcommand", "renewcommand",
  "providecommand", "newenvironment", "def", "definecolor", "graphicspath",
  "usetheme", "IEEEkeywords",
  "SI", "SIrange", "qty", "qtyrange", "num", "numrange", "unit", "ang",
  "ce", "ch", "chemfig",
  "gls", "Gls", "glspl", "Glspl", "acrshort", "Acrshort", "acrlong",
  "Acrlong", "acrfull", "Acrfull", "index",
  "vspace", "hspace", "vskip", "hskip", "addvspace", "addtolength", "Sexpr", "SweaveOpts",
  "title", "subtitle", "author", "date", "subject", "keywords",
  "institute", "affiliation",
  "renewenvironment",
  ...REF_ARG_CMDS,
]);

const INLINE_ARG_CMDS = new Set([
  ...REF_ARG_CMDS,
  "ref", "eqref", "pageref", "autoref", "cref", "Cref", "vref", "nameref",
  "cite", "citep", "citet", "citeauthor", "citeyear", "citealt",
  "url", "path", "email",
  "SI", "SIrange", "qty", "qtyrange", "num", "numrange", "unit", "ang",
  "ce", "ch", "chemfig",
  "gls", "Gls", "glspl", "Glspl", "acrshort", "Acrshort", "acrlong",
  "Acrlong", "acrfull", "Acrfull", "Sexpr",
]);

const CITE_LIKE = /(?:^cite|cites?$)/iu;

// Commands whose FIRST argument is opaque but the rest is prose, e.g.
// \textcolor{red}{text}, \hyperref[key]{text}, \href{url}{shown prose}.
const FIRST_ARG_OPAQUE_CMDS = new Set([
  "textcolor", "colorbox", "fcolorbox", "hyperref", "href",
  "bibitem", "color", "pagecolor", "hyperlink", "hypertarget",
  "foreignlanguage", "selectlanguage", "setdefaultlanguage",
  "setmainlanguage", "setotherlanguage", "setotherlanguages", "babelprovide",
  "includesvg", "includepdf", "includestandalone", "subfile",
  "externaldocument", "import", "subimport", "inputfrom", "subinputfrom",
  "includefrom", "subincludefrom",
  "lstset", "tikzset", "pgfplotsset", "tcbset", "pgfkeys", "pgfqkeys",
  "setkeys", "newgeometry",
  "newcounter", "setcounter", "addtocounter", "stepcounter",
  "refstepcounter", "addcontentsline", "crefname", "Crefname",
  "newtheorem", "newacronym", "newglossaryentry", "DeclareMathOperator",
  "setmainfont", "setsansfont", "setmonofont", "setmathfont", "fontspec",
  "newfontfamily", "babelfont", "fontsize", "usefont", "newlength",
]);
const OPAQUE_BRACE_PREFIX_COUNTS = new Map<string, number>([
  ["textcolor", 1],
  ["colorbox", 1],
  ["fcolorbox", 2],
  ["href", 1],
  ["import", 2],
  ["subimport", 2],
  ["inputfrom", 2],
  ["subinputfrom", 2],
  ["includefrom", 2],
  ["subincludefrom", 2],
  ["setkeys", 2],
  ["setcounter", 2],
  ["addtocounter", 2],
  ["addcontentsline", 2],
  ["newacronym", 2],
  ["newglossaryentry", 2],
  ["DeclareMathOperator", 2],
  ["newfontfamily", 2],
  ["babelfont", 2],
  ["fontsize", 2],
  ["usefont", 4],
]);
const CONTROL_WORD_ARG_CMDS = new Set([
  "newcommand", "renewcommand", "providecommand", "setlength", "addtolength",
  "newlength", "DeclareMathOperator", "newfontfamily",
]);
const SETUP_CMD = /.setup$/u;
const OPTION_SCAN_LIMIT = 1000;

const ACCENT_MARKS = new Map<string, string>([
  ["'", "\u0301"],
  ["`", "\u0300"],
  ["^", "\u0302"],
  ['"', "\u0308"],
  ["~", "\u0303"],
  ["=", "\u0304"],
  [".", "\u0307"],
  ["u", "\u0306"],
  ["v", "\u030C"],
  ["H", "\u030B"],
  ["c", "\u0327"],
  ["d", "\u0323"],
  ["b", "\u0331"],
  ["r", "\u030A"],
  ["k", "\u0328"],
  ["t", "\u0361"],
]);
const LETTER_MACROS = new Map<string, string>([
  ["ss", "ß"],
  ["o", "ø"],
  ["O", "Ø"],
  ["l", "ł"],
  ["L", "Ł"],
  ["ae", "æ"],
  ["AE", "Æ"],
  ["oe", "œ"],
  ["OE", "Œ"],
  ["aa", "å"],
  ["AA", "Å"],
  ["i", "ı"],
  ["j", "ȷ"],
]);
const GERMAN_SHORTHANDS = new Map<string, string>([
  ["a", "ä"],
  ["o", "ö"],
  ["u", "ü"],
  ["A", "Ä"],
  ["O", "Ö"],
  ["U", "Ü"],
  ["s", "ß"],
  ["z", "ß"],
  ["S", "SS"],
  ["Z", "SZ"],
  ["-", ""],
  ["|", ""],
  ['"', ""],
  ["=", "-"],
  ["~", "-"],
]);
const BABEL_OPTION_LIST = /\\(?:usepackage|documentclass)\s*\[([^\]\\]*)\]/gu;
const GERMAN_BABEL_OPTION = /\bn?(?:german|austrian|swissgerman)\b/u;
const GERMAN_BABEL_PACKAGE = /\\usepackage\s*\{\s*n?german\s*\}/gu;

const LATEX_SPECIAL = new Set(["{", "}", "[", "]", "~", "&", "#", "^", "_"]);

const VERBATIM_CMDS = new Set(["verb", "Verb", "lstinline", "mintinline"]);

export const PROSE_PLACEHOLDER = "Dummy";
export const PROSE_SHORT_PLACEHOLDER = "X";

export interface MaskSpan {
  from: number;
  to: number;
}

type MaskKind = "block" | "inline";

interface MaskRegion {
  from: number;
  to: number;
  kind: MaskKind;
  blanks: MaskSpan[];
}

function findEnvEnd(text: string, from: number, env: string): number {
  const re = new RegExp(String.raw`\\(begin|end)\s*\{${escapeRegExp(env)}\*?\}`, "g");
  re.lastIndex = from;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] === "begin") depth++;
    else if (--depth === 0) return m.index + m[0].length;
  }
  return text.length;
}

interface LatexConstruct {
  from: number;
  to: number;
  text: string;
}

interface LatexScan {
  regions: MaskRegion[];
  constructs: LatexConstruct[];
}

export interface LatexLanguageChange {
  from: number;
  language: string | null;
}

// Follow the same tokens as the prose mask. Braces and commands in math,
// comments, verbatim and opaque arguments never reach this stack.
class LanguageScopes {
  readonly changes: LatexLanguageChange[] = [];
  private readonly stack: (string | null)[] = [];
  private current: string | null = null;
  private foreign: { open: number; language: string } | null = null;

  select(from: number, language: string | null) {
    if (language === this.current) return;
    this.current = language;
    this.changes.push({ from, language });
  }

  inline(open: number, language: string) {
    this.foreign = { open, language };
  }

  enter(at: number, language?: string) {
    this.stack.push(this.current);
    if (this.foreign?.open === at) this.select(at, this.foreign.language);
    else if (language) this.select(at, language);
  }

  leave(at: number) {
    if (this.stack.length) this.select(at, this.stack.pop() ?? null);
  }
}

function collectLatexRegions(
  text: string,
  options: { preamble: boolean; languages?: LanguageScopes },
): LatexScan {
  const { languages } = options;
  const regions: MaskRegion[] = [];
  const constructs: LatexConstruct[] = [];
  const chars = text.split("");
  const n = chars.length;
  let documentClassAt = -1;
  let preambleEnd = -1;

  const blankSource = (a: number, b: number) => {
    for (let k = a; k < b; k++) if (chars[k] !== "\n") chars[k] = " ";
  };
  const clampSpans = (spans: MaskSpan[]): MaskSpan[] => {
    const output: MaskSpan[] = [];
    for (const span of spans) {
      const from = Math.max(0, Math.min(span.from, n));
      const to = Math.max(from, Math.min(span.to, n));
      if (to > from) output.push({ from, to });
    }
    return output;
  };
  const push = (
    rawFrom: number,
    rawTo: number,
    kind: MaskKind,
    spans?: MaskSpan[],
  ) => {
    const from = Math.max(0, Math.min(rawFrom, n));
    const to = Math.max(from, Math.min(rawTo, n));
    if (to <= from) return;
    regions.push({
      from,
      to,
      kind,
      blanks: spans ? clampSpans(spans) : [{ from, to }],
    });
  };

  for (const { from, to } of codeChunkRanges(text)) {
    push(from, to, "block");
    blankSource(from, to);
  }

  for (const pattern of [
    /(?:https?:\/\/|www\.)[^\s<>{}\\]+/giu,
    EMAIL_ADDRESS_PATTERN,
  ]) {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      const to = match.index + match[0].length;
      push(match.index, to, "inline");
      blankSource(match.index, to);
    }
  }

  const matchGroup = (open: number): number => {
    const o = chars[open];
    const close = o === "{" ? "}" : "]";
    let depth = 0;
    for (let k = open; k < n; k++) {
      const ch = chars[k];
      if (ch === "\\") {
        k++;
        continue;
      }
      if (ch === o) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return k + 1;
      }
    }
    return n;
  };

  const closedOptionEnd = (open: number): number => {
    let depth = 0;
    const limit = Math.min(n, open + OPTION_SCAN_LIMIT);
    for (let k = open; k < limit; k++) {
      const ch = chars[k];
      if (ch === "\\") {
        k++;
      } else if (ch === "[") {
        depth++;
      } else if (ch === "]" && --depth === 0) {
        return k + 1;
      } else if (ch === "\n") {
        let next = k + 1;
        while (next < n && /[ \t\r]/u.test(chars[next])) next++;
        if (chars[next] === "\n") return -1;
      }
    }
    return -1;
  };

  const skipInlineSpace = (k: number): number => {
    while (k < n && (chars[k] === " " || chars[k] === "\t")) k++;
    return k;
  };

  const skipLanguageSpace = (k: number): number => {
    while (k < n) {
      if (/\s/u.test(chars[k])) k++;
      else if (chars[k] === "%") k = endOfLine(k);
      else break;
    }
    return k;
  };

  const controlWordEnd = (k: number): number => {
    if (chars[k] !== "\\" || !/[a-zA-Z@]/.test(chars[k + 1] ?? "")) return k;
    let end = k + 1;
    while (end < n && /[a-zA-Z@]/.test(chars[end])) end++;
    return end;
  };

  const endOfArgs = (
    k: number,
    controlWord = false,
  ): { end: number; spans: MaskSpan[] } => {
    const spans: MaskSpan[] = [];
    if (chars[k] === "*") {
      spans.push({ from: k, to: k + 1 });
      k++;
    }
    if (controlWord) {
      const s = skipInlineSpace(k);
      const end = controlWordEnd(s);
      if (end > s) {
        spans.push({ from: s, to: end });
        k = end;
      }
    }
    for (;;) {
      const s = skipInlineSpace(k);
      const ch = chars[s];
      if (ch !== "{" && ch !== "[") break;
      const end = matchGroup(s);
      spans.push({ from: s, to: end });
      k = end;
    }
    return { end: k, spans };
  };

  const endOfHyperrefPrefix = (
    k: number,
    spans: MaskSpan[],
  ): { end: number; spans: MaskSpan[] } => {
    const start = skipInlineSpace(k);
    if (chars[start] !== "{" && chars[start] !== "[") {
      return { end: k, spans };
    }
    const end = matchGroup(start);
    spans.push({ from: start, to: end });
    return { end, spans };
  };

  const endOfOpaquePrefix = (
    k: number,
    name: string,
  ): { end: number; spans: MaskSpan[] } => {
    const spans: MaskSpan[] = [];
    if (chars[k] === "*") {
      spans.push({ from: k, to: k + 1 });
      k++;
    }
    if (name === "hyperref") return endOfHyperrefPrefix(k, spans);
    const braces = OPAQUE_BRACE_PREFIX_COUNTS.get(name) ?? 1;
    const controlWord = CONTROL_WORD_ARG_CMDS.has(name);
    let consumed = 0;
    for (;;) {
      const start = skipInlineSpace(k);
      const word =
        controlWord && consumed < braces ? controlWordEnd(start) : start;
      if (word > start) {
        spans.push({ from: start, to: word });
        consumed++;
        k = word;
        continue;
      }
      if (chars[start] === "[") {
        const end = matchGroup(start);
        spans.push({ from: start, to: end });
        k = end;
        continue;
      }
      if (chars[start] === "{" && consumed < braces) {
        const end = matchGroup(start);
        spans.push({ from: start, to: end });
        consumed++;
        k = end;
        continue;
      }
      return { end: k, spans };
    }
  };

  const endOfLine = (k: number): number => {
    const at = chars.indexOf("\n", k);
    return at === -1 ? n : at;
  };

  const mathCloseAt = (k: number, mode: 1 | 2 | 3 | 4): number | null => {
    const ch = chars[k];
    if (ch === "\n") return mode === 1 ? k : null;
    if (ch === "\\" && (chars[k + 1] === ")" || chars[k + 1] === "]")) {
      return k + 2;
    }
    if (ch === "$") {
      if (mode === 2 && chars[k + 1] === "$") return k + 2;
      if (mode === 1) return k + 1;
    }
    return null;
  };

  const endOfMath = (start: number, mode: 1 | 2 | 3 | 4): number => {
    let k = start;
    while (k < n) {
      const close = mathCloseAt(k, mode);
      if (close !== null) return close;
      k = chars[k] === "%" ? endOfLine(k) : k + 1;
    }
    return n;
  };

  const verbatimDelimitedEnd = (start: number, delimiter: string): number => {
    let k = start + 1;
    while (k < n && chars[k] !== "\n") {
      if (chars[k] === delimiter && chars[k - 1] !== "\\") {
        k++;
        break;
      }
      k++;
    }
    return k;
  };

  const endOfVerbatim = (j: number, name: string): number => {
    let k = j;
    // listings takes a star as its delimiter.
    if (name !== "lstinline" && chars[k] === "*") k++;
    k = skipInlineSpace(k);
    if (chars[k] === "[") k = matchGroup(k);
    k = skipInlineSpace(k);
    if (name === "mintinline" && chars[k] === "{") {
      k = matchGroup(k);
      k = skipInlineSpace(k);
    }
    if (chars[k] === "{") return matchGroup(k);
    const delimiter = chars[k];
    if (!delimiter || delimiter === "\n") return k;
    return verbatimDelimitedEnd(k, delimiter);
  };

  const beginRegion = (start: number, j: number): number => {
    const s = skipInlineSpace(j);
    if (chars[s] !== "{") {
      push(start, j, "block");
      return j;
    }
    const groupEnd = matchGroup(s);
    const env = text
      .slice(s + 1, groupEnd - 1)
      .trim()
      .replace(/\*$/, "");
    if (OPAQUE_ENVS.has(env)) {
      const envEnd = findEnvEnd(text, groupEnd, env);
      push(start, envEnd, "block");
      return envEnd;
    }
    if (env === "document" && documentClassAt >= 0 && preambleEnd < 0) {
      preambleEnd = start;
    }
    if (env === "otherlanguage" || env === "document") {
      // The next group is prose, even when it immediately follows the header.
      const end = env === "otherlanguage" ? endOfOpaquePrefix(skipLanguageSpace(groupEnd), env) : null;
      const arg = end?.spans.find((span) => chars[span.from] === "{");
      languages?.enter(start, arg ? text.slice(arg.from + 1, arg.to - 1).trim() : undefined);
      push(start, end?.end ?? groupEnd, "block");
      return end?.end ?? groupEnd;
    }
    languages?.enter(start);
    const args = endOfArgs(j);
    push(start, args.end, "block", [{ from: start, to: j }, ...args.spans]);
    return args.end;
  };

  const namedCommandRegion = (
    start: number,
    j: number,
    name: string,
  ): number => {
    if (VERBATIM_CMDS.has(name)) {
      const k = endOfVerbatim(j, name);
      push(start, k, "inline");
      return Math.max(k, j);
    }
    if (name === "begin") return beginRegion(start, j);
    if (name === "begingroup") languages?.enter(start);
    if (name === "endgroup") languages?.leave(start);
    if (name === "end") {
      languages?.leave(start);
      const args = endOfOpaquePrefix(j, name);
      push(start, args.end, "block", [{ from: start, to: j }, ...args.spans]);
      return args.end;
    }
    if (name === "documentclass" && documentClassAt < 0) {
      documentClassAt = start;
    }
    const opaqueArgs = OPAQUE_ARG_CMDS.has(name);
    if (opaqueArgs || CITE_LIKE.test(name)) {
      const args = endOfArgs(j, CONTROL_WORD_ARG_CMDS.has(name));
      const inline =
        INLINE_ARG_CMDS.has(name) ||
        (!opaqueArgs && CITE_LIKE.test(name));
      push(start, args.end, inline ? "inline" : "block", [
        { from: start, to: j },
        ...args.spans,
      ]);
      return args.end;
    }
    if (FIRST_ARG_OPAQUE_CMDS.has(name) || SETUP_CMD.test(name)) {
      const switchLanguage = name === "selectlanguage" || name === "foreignlanguage";
      const prefix = endOfOpaquePrefix(switchLanguage ? skipLanguageSpace(j) : j, name);
      if (languages && switchLanguage) {
        const arg = prefix.spans.find((span) => chars[span.from] === "{");
        if (arg && chars[arg.to - 1] === "}") {
          const language = text.slice(arg.from + 1, arg.to - 1).trim();
          if (name === "selectlanguage") languages.select(prefix.end, language);
          else {
            const open = skipLanguageSpace(prefix.end);
            if (chars[open] === "{") languages.inline(open, language);
          }
        }
      }
      push(start, prefix.end, "block", [
        { from: start, to: switchLanguage ? prefix.end : j },
        ...prefix.spans,
      ]);
      return prefix.end;
    }
    const option = skipInlineSpace(j);
    const end = chars[option] === "[" ? closedOptionEnd(option) : -1;
    if (
      end > option &&
      chars
        .slice(option + 1, end - 1)
        .join("")
        .replace(/\$[^$]*\$/gu, "")
        .includes("=")
    ) {
      push(start, end, "block", [
        { from: start, to: j },
        { from: option, to: end },
      ]);
      return end;
    }
    push(start, j, "block");
    return j;
  };

  const escapedAt = (k: number): boolean => isBackslashEscaped(text, k);

  const argumentBrace = (open: number): boolean => {
    if (escapedAt(open)) return true;
    let k = open - 1;
    while (k >= 0 && /\s/u.test(text[k])) k--;
    if (k < 0) return false;
    if (text[k] === "]" || text[k] === "}") return true;
    if (!/[a-zA-Z@]/u.test(text[k])) return escapedAt(k);
    while (k >= 0 && /[a-zA-Z@]/u.test(text[k])) k--;
    return k >= 0 && text[k] === "\\" && !escapedAt(k);
  };

  const addConstruct = (from: number, to: number, decoded: string): number => {
    const wrapped =
      chars[from - 1] === "{" && chars[to] === "}" && !argumentBrace(from - 1);
    const start = wrapped ? from - 1 : from;
    const end = wrapped ? to + 1 : to;
    push(start, end, "block");
    constructs.push({ from: start, to: end, text: decoded });
    return end;
  };

  const letterMacroEnd = (k: number): number =>
    chars[k] === "{" && chars[k + 1] === "}" ? k + 2 : skipInlineSpace(k);

  const accentArgument = (
    k: number,
    controlWord: boolean,
    tie: boolean,
  ): { base: string; end: number } | null => {
    const at = controlWord ? skipInlineSpace(k) : k;
    const ch = chars[at] ?? "";
    if (ch === "{") {
      const end = matchGroup(at);
      const inner = chars.slice(at + 1, end - 1).join("");
      const letters = (
        tie ? /^[ \t]*(\p{L}{1,2})[ \t]*$/u : /^[ \t]*(\p{L})[ \t]*$/u
      ).exec(inner);
      if (letters) return { base: letters[1], end };
      const dotless =
        /^[ \t]*\\([ij])(?![a-zA-Z@])[ \t]*(?:\{\}[ \t]*)?$/u.exec(inner);
      return dotless ? { base: dotless[1], end } : null;
    }
    if (
      ch === "\\" &&
      controlWordEnd(at) === at + 2 &&
      /[ij]/.test(chars[at + 1])
    ) {
      return { base: chars[at + 1], end: letterMacroEnd(at + 2) };
    }
    return /\p{L}/u.test(ch) ? { base: ch, end: at + 1 } : null;
  };

  const accentConstruct = (
    start: number,
    j: number,
    name: string,
  ): number | null => {
    const letter = LETTER_MACROS.get(name);
    if (letter) return addConstruct(start, letterMacroEnd(j), letter);
    if (name === "-" || name === "/") return addConstruct(start, j, "");
    const mark = ACCENT_MARKS.get(name);
    if (!mark) return null;
    const argument = accentArgument(j, /[a-zA-Z]/.test(name), name === "t");
    if (!argument) return null;
    const { base, end } = argument;
    return addConstruct(
      start,
      end,
      `${base[0]}${mark}${base.slice(1)}`.normalize("NFC"),
    );
  };

  const backslashRegion = (start: number, next: string): number => {
    if (next === "(" || next === "[") {
      const stop = endOfMath(start + 2, next === "(" ? 3 : 4);
      push(start, stop, next === "(" ? "inline" : "block");
      return stop;
    }
    if (next === "\\") {
      const spans: MaskSpan[] = [{ from: start, to: start + 2 }];
      let k = skipInlineSpace(start + 2);
      if (chars[k] === "[") {
        const end = matchGroup(k);
        spans.push({ from: k, to: end });
        k = end;
      }
      push(start, k, "block", spans);
      return k;
    }
    if (!/[\p{L}\p{M}@]/u.test(next)) {
      const construct = accentConstruct(start, start + 2, next);
      if (construct !== null) return construct;
      push(start, start + 2, "block");
      return start + 2;
    }
    let j = start + 1;
    while (j < n && /[\p{L}\p{M}@]/u.test(chars[j])) j++;
    const name = text.slice(start + 1, j);
    return (
      accentConstruct(start, j, name) ?? namedCommandRegion(start, j, name)
    );
  };

  const dollarRegion = (start: number, next: string): number => {
    const mode = next === "$" ? 2 : 1;
    const stop = endOfMath(start + mode, mode);
    push(start, stop, mode === 2 ? "block" : "inline");
    return stop;
  };

  const regionAt = (i: number): number => {
    const c = chars[i];
    const next = chars[i + 1] ?? "";
    if (c === "%") {
      const stop = endOfLine(i);
      push(i, stop, "block");
      return stop;
    }
    if (c === "\\") return backslashRegion(i, next);
    if (c === "$") return dollarRegion(i, next);
    if (c === "{") languages?.enter(i);
    if (c === "}") languages?.leave(i);
    if (LATEX_SPECIAL.has(c)) push(i, i + 1, "block");
    return i + 1;
  };

  let i = 0;
  while (i < n) i = regionAt(i);

  const maskedPreambleEnd = options.preamble ? preambleEnd : -1;
  if (maskedPreambleEnd > 0) push(0, maskedPreambleEnd, "block");
  regions.sort((left, right) => left.from - right.from || right.to - left.to);
  return {
    regions,
    constructs: constructs.filter(
      (construct) => construct.from >= maskedPreambleEnd,
    ),
  };
}

function blankInto(out: string[], from: number, to: number): void {
  for (let k = from; k < to && k < out.length; k++) {
    if (out[k] !== "\n") out[k] = " ";
  }
}

function maskRegions(text: string, regions: readonly MaskRegion[]): string {
  const out = text.split("");
  let applied = 0;
  for (const region of regions) {
    if (region.to <= applied) continue;
    for (const span of region.blanks) {
      const from = Math.max(span.from, applied);
      if (span.to > from) blankInto(out, from, span.to);
    }
    applied = region.to;
  }
  return out.join("");
}

export function maskLatex(text: string): string {
  return maskRegions(
    text,
    collectLatexRegions(text, { preamble: false }).regions,
  );
}

export interface DecodedLatexProse {
  text: string;
  decoded: boolean;
  start(index: number): number;
  end(index: number): number;
}

function uncommented(text: string, index: number): boolean {
  const line = text.slice(text.lastIndexOf("\n", index) + 1, index);
  return !/(?:^|[^\\])(?:\\\\)*%/u.test(line);
}

function germanBabelIndices(text: string): number[] {
  const options = [...text.matchAll(BABEL_OPTION_LIST)].filter((match) =>
    GERMAN_BABEL_OPTION.test(match[1]),
  );
  const indices = options.map((match) => match.index ?? 0);
  let next = 0;
  for (const match of text.matchAll(GERMAN_BABEL_PACKAGE)) {
    const index = match.index ?? 0;
    while (
      next < options.length &&
      (options[next].index ?? 0) + options[next][0].length <= index
    ) {
      next++;
    }
    const option = options[next];
    if (option === undefined || (option.index ?? 0) > index) {
      indices.push(index);
    }
  }
  return indices;
}

function germanShorthands(text: string, masked: string): LatexConstruct[] {
  const active = germanBabelIndices(text).some((index) =>
    uncommented(text, index),
  );
  if (!active) return [];
  const constructs: LatexConstruct[] = [];
  let index = masked.indexOf('"');
  while (index >= 0) {
    const decoded = GERMAN_SHORTHANDS.get(masked[index + 1] ?? "");
    if (decoded !== undefined) {
      constructs.push({ from: index, to: index + 2, text: decoded });
      index += 1;
    }
    index = masked.indexOf('"', index + 1);
  }
  return constructs;
}

function decodeScan(text: string, scan: LatexScan): DecodedLatexProse {
  const masked = maskRegions(text, scan.regions);
  const constructs = [...scan.constructs, ...germanShorthands(text, masked)];
  if (constructs.length === 0) {
    return {
      text: masked,
      decoded: false,
      start: (index) => index,
      end: (index) => index + 1,
    };
  }
  constructs.sort((left, right) => left.from - right.from);
  let decoded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let cursor = 0;
  for (const construct of constructs) {
    if (construct.from < cursor) continue;
    for (; cursor < construct.from; cursor++) {
      decoded += masked[cursor];
      starts.push(cursor);
      ends.push(cursor + 1);
    }
    const units = construct.text.split("");
    decoded += construct.text;
    starts.push(...units.map(() => construct.from));
    ends.push(...units.map(() => construct.to));
    cursor = construct.to;
  }
  for (; cursor < masked.length; cursor++) {
    decoded += masked[cursor];
    starts.push(cursor);
    ends.push(cursor + 1);
  }
  return {
    text: decoded,
    decoded: true,
    start: (index) => starts[index] ?? text.length,
    end: (index) => ends[index] ?? text.length,
  };
}

export function decodeLatexProse(text: string): DecodedLatexProse {
  return decodeScan(text, collectLatexRegions(text, { preamble: true }));
}

export function decodedWords(
  prose: DecodedLatexProse,
  source: string,
): SpellingWord[] {
  const locate = (span: SpellingWordSpan) => {
    const from = prose.start(span.from);
    const to = prose.end(span.to - 1);
    const word = prose.text.slice(span.from, span.to);
    return {
      from,
      to,
      word: prose.decoded ? word : source.slice(from, to),
    };
  };
  return spellingWordSpans(prose.text).map((span) => ({
    ...locate(span),
    ...(span.compound ? { compound: locate(span.compound) } : {}),
  }));
}

export interface ProseMask {
  prose: string;
  masked: MaskSpan[];
}

function blankRegionSpans(
  out: string[],
  blanks: readonly MaskSpan[],
  from: number,
): void {
  for (const span of blanks) {
    const start = Math.max(span.from, from);
    if (span.to > start) blankInto(out, start, span.to);
  }
}

export function writeProsePlaceholder(
  out: string[],
  text: string,
  from: number,
  to: number,
): void {
  const span = to - from;
  const placeholder =
    span >= PROSE_PLACEHOLDER.length
      ? PROSE_PLACEHOLDER
      : PROSE_SHORT_PLACEHOLDER;
  const before = from > 0 ? text[from - 1] : " ";
  const after = span === placeholder.length ? (text[to] ?? " ") : " ";
  if (
    span < placeholder.length ||
    /[\p{L}\p{N}]/u.test(before) ||
    /[\p{L}\p{N}]/u.test(after) ||
    text.slice(from, from + placeholder.length).includes("\n")
  ) {
    return;
  }
  for (let k = 0; k < placeholder.length; k++) {
    out[from + k] = placeholder[k];
  }
}

function writeDecodedUnits(
  out: string[],
  text: string,
  prose: DecodedLatexProse,
): MaskSpan[] {
  const written: MaskSpan[] = [];
  for (const word of decodedWords(prose, text)) {
    const unit = word.compound ?? word;
    if (written.at(-1)?.from === unit.from) continue;
    if (unit.word === text.slice(unit.from, unit.to)) continue;
    if (unit.word.length > unit.to - unit.from) continue;
    blankInto(out, unit.from, unit.to);
    for (let k = 0; k < unit.word.length; k++) {
      out[unit.from + k] = unit.word[k];
    }
    written.push({ from: unit.from, to: unit.to });
  }
  return written;
}

export function writeDecodedWords(
  out: string[],
  masked: MaskSpan[],
  text: string,
  prose: DecodedLatexProse,
): MaskSpan[] {
  if (!prose.decoded) return masked;
  const written = writeDecodedUnits(out, text, prose);
  if (written.length === 0) return masked;
  const merged: MaskSpan[] = [];
  for (const span of [...masked, ...written].sort(
    (left, right) => left.from - right.from,
  )) {
    const last = merged.at(-1);
    if (last && span.from < last.to) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }
  return merged;
}

export function maskLatexForProseRegions(text: string): ProseMask {
  const out = text.split("");
  const masked: MaskSpan[] = [];
  let applied = 0;
  const scan = collectLatexRegions(text, { preamble: true });
  for (const region of scan.regions) {
    if (region.to <= applied) continue;
    const from = Math.max(region.from, applied);
    applied = region.to;
    masked.push({ from, to: region.to });
    if (region.kind === "block") {
      blankRegionSpans(out, region.blanks, from);
      continue;
    }
    blankInto(out, from, region.to);
    writeProsePlaceholder(out, text, from, region.to);
  }
  const regions = writeDecodedWords(out, masked, text, decodeScan(text, scan));
  return { prose: out.join(""), masked: regions };
}

export function maskLatexForProse(text: string): string {
  return maskLatexForProseRegions(text).prose;
}

export function intersectsMaskedRegion(
  masked: readonly MaskSpan[],
  from: number,
  to: number,
): boolean {
  let low = 0;
  let high = masked.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const span = masked[middle];
    if (span.to <= from) low = middle + 1;
    else if (span.from >= to) high = middle - 1;
    else return true;
  }
  return false;
}

const TRAILING_PUNCT = new Set([".", ",", ";", ":", "!", "?", ")", "]", "}", "'"]);

export function maskToProse(text: string): { prose: string; map: number[] } {
  const masked = maskLatex(text);
  let prose = "";
  const map: number[] = [];
  let pending = false;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === " " || c === "\n" || c === "\t" || c === "\r") {
      if (prose.length > 0) pending = true;
      continue;
    }
    if (pending) {
      pending = false;
      if (!TRAILING_PUNCT.has(c)) {
        prose += " ";
        map.push(i);
      }
    }
    prose += c;
    map.push(i);
  }
  return { prose, map };
}

export function spellcheckRanges(text: string): SpellingWord[] {
  return decodedWords(decodeLatexProse(text), text);
}

export function latexSpellingProse(text: string): {
  words: SpellingWord[];
  changes: LatexLanguageChange[];
} {
  const languages = new LanguageScopes();
  const scan = collectLatexRegions(text, { preamble: true, languages });
  return { words: decodedWords(decodeScan(text, scan), text), changes: languages.changes };
}
