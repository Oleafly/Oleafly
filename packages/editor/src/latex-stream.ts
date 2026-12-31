import type { StreamParser, StringStream } from "@codemirror/language";
import { r } from "@codemirror/legacy-modes/mode/r";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import {
  embeddedBibliographyEnd,
  embeddedBibliographyHeader,
  inlineCodeEnd,
  isCodeChunkEnd,
  isCodeChunkHeader,
} from "@oleafly/latex";
import { tags as t } from "@lezer/highlight";
import { bibtexParser, type BibtexState } from "./bibtex";
import { pastedBibtexEntry } from "./embedded-bibtex";
import { latexUrlArgument } from "./latex-lexical";
import { syntaxTags } from "./syntax-colors";

type CommandRole = "heading" | "structure" | "reference" | "environment" | "formatting" | "link";

const roleEntries = (role: CommandRole, names: readonly string[]): [string, CommandRole][] =>
  names.map((name) => [name, role]);

const COMMAND_ROLES: ReadonlyMap<string, CommandRole> = new Map([
  ...roleEntries("heading", [
    "part",
    "chapter",
    "section",
    "subsection",
    "subsubsection",
    "paragraph",
    "subparagraph",
  ]),
  ...roleEntries("structure", ["documentclass", "usepackage", "RequirePackage"]),
  ...roleEntries("reference", [
    "cite",
    "citep",
    "citet",
    "citealp",
    "citealt",
    "citeauthor",
    "citeyear",
    "citeyearpar",
    "nocite",
    "parencite",
    "Parencite",
    "textcite",
    "Textcite",
    "autocite",
    "Autocite",
    "footcite",
    "smartcite",
    "supercite",
    "fullcite",
    "ref",
    "eqref",
    "pageref",
    "autoref",
    "cref",
    "Cref",
    "nameref",
    "vref",
    "label",
    "bibitem",
  ]),
  ...roleEntries("environment", ["begin", "end"]),
  ...roleEntries("link", ["href", "url"]),
  ...roleEntries("formatting", [
    "textbf",
    "textit",
    "emph",
    "underline",
    "textsc",
    "texttt",
    "textsf",
    "textmd",
    "textrm",
    "textup",
    "textsl",
    "textsuperscript",
    "textsubscript",
    "sout",
    "uline",
  ]),
]);

const MATH_ENVIRONMENTS: ReadonlySet<string> = new Set(
  ["equation", "align", "alignat", "flalign", "gather", "multline", "eqnarray", "dmath"].flatMap(
    (name) => [name, `${name}*`],
  ).concat(["displaymath", "math"]),
);

const COMMAND = /^\\[a-zA-Z@\xc0-῿⁠-￿]+$/;
const OPAQUE_ENVIRONMENTS: ReadonlySet<string> = new Set([
  "verbatim",
  "verbatim*",
  "Verbatim",
  "Verbatim*",
  "lstlisting",
  "minted",
  "comment",
]);

const DOCUMENT_COMMAND =
  /^\s*\\(?:begin|end|part|chapter|(?:sub){0,2}section|(?:sub)?paragraph|usepackage|bibliography|printbibliography)\b/;

interface EmbeddedEntries {
  entries: BibtexState;
  pasted: boolean;
  entered: boolean;
}

interface LatexStreamState {
  inner: unknown;
  role: CommandRole | null;
  command: string;
  depth: number;
  argument: string;
  math: boolean;
  mathEnvironment: string | null;
  opaqueEnvironment: string | null;
  url: { from: number; to: number } | null;
  chunk: { code: unknown } | null;
  bibtex: EmbeddedEntries | null;
  bibtexFollows: boolean;
}

const code = r as StreamParser<unknown>;
const inner = stex as StreamParser<unknown>;

function closeArgument(state: LatexStreamState): void {
  const name = state.argument.trim();
  if (state.command === "begin") {
    if (MATH_ENVIRONMENTS.has(name)) state.mathEnvironment = name;
    else if (OPAQUE_ENVIRONMENTS.has(name)) state.opaqueEnvironment = name;
  } else if (state.command === "end") {
    if (name === state.mathEnvironment) state.mathEnvironment = null;
    if (name === state.opaqueEnvironment) state.opaqueEnvironment = null;
  }
  state.argument = "";
}

function commandToken(name: string, state: LatexStreamState, inMath: boolean): string {
  const role = COMMAND_ROLES.get(name) ?? null;
  if (!(state.role && state.depth > 0)) {
    state.role = role;
    state.command = name;
    state.depth = 0;
    state.argument = "";
  }
  if (role === null || role === "link") return inMath ? "math" : "tag";
  return role;
}

function bracketToken(text: string, state: LatexStreamState, inMath: boolean): string {
  if (state.role) {
    if (text === "{" || text === "[") state.depth += 1;
    else if (state.depth > 0) {
      state.depth -= 1;
      if (state.depth === 0) closeArgument(state);
    }
    return state.math ? "math" : "bracket";
  }
  return inMath ? "math" : "bracket";
}

function argumentToken(text: string, style: string | null, state: LatexStreamState, inMath: boolean): string | null {
  if (state.command === "begin" || state.command === "end") state.argument += text;
  if (state.math) return "math";
  if (state.role === "formatting") return inMath ? "math" : style;
  if (style === "atom" && state.role === "structure" && /^\d/.test(text)) return style;
  if (style === null || style === "atom") return state.role;
  return style;
}

function plainToken(text: string, style: string | null, inMath: boolean): string | null {
  if (inMath) return "math";
  if (style === "tag") return "operator";
  if (style === null && (text === "~" || text === "&")) return "operator";
  return style;
}

function copyCode(state: unknown): unknown {
  if (code.copyState) return code.copyState(state);
  return state && typeof state === "object" ? { ...state } : state;
}

function chunkToken(stream: StringStream, state: LatexStreamState): string | null | undefined {
  if (state.bibtex || !(state.chunk || stream.sol())) return undefined;
  if (!state.chunk) {
    if (!isCodeChunkHeader(stream.string)) return undefined;
    state.chunk = { code: code.startState?.(stream.indentUnit) };
    stream.skipToEnd();
    return "meta";
  }
  if (stream.sol() && isCodeChunkEnd(stream.string)) {
    state.chunk = null;
    stream.skipToEnd();
    return "meta";
  }
  if (stream.eatSpace()) return null;
  return code.token(stream, state.chunk.code);
}

function openEntries(stream: StringStream, state: LatexStreamState): void {
  if (state.opaqueEnvironment !== null || state.math || state.mathEnvironment !== null) {
    state.bibtexFollows = false;
    return;
  }
  if (state.bibtexFollows || pastedBibtexEntry(stream.string)) {
    const pasted = !state.bibtexFollows;
    state.bibtex = {
      entries: bibtexParser.startState!(stream.indentUnit),
      pasted,
      entered: !pasted,
    };
    state.bibtexFollows = false;
    state.role = null;
    state.depth = 0;
  } else {
    const header = embeddedBibliographyHeader(stream.string);
    state.bibtexFollows =
      header !== null && embeddedBibliographyEnd(stream.string.slice(header.end)) < 0;
  }
}

function pasteEndsAbove(line: string, { mode }: BibtexState): boolean {
  if (mode === "quoteString" || mode === "braceString") return DOCUMENT_COMMAND.test(line);
  return line.trimStart().startsWith("\\");
}

function entriesToken(stream: StringStream, state: LatexStreamState): string | null | undefined {
  if (stream.sol() && !state.bibtex) openEntries(stream, state);
  if (!state.bibtex) return undefined;
  const { entries, pasted } = state.bibtex;
  const end = pasted ? -1 : embeddedBibliographyEnd(stream.string);
  if (pasted ? stream.sol() && state.bibtex.entered && pasteEndsAbove(stream.string, entries) : stream.pos === end) {
    state.bibtex = null;
    return undefined;
  }
  const style = bibtexParser.token(stream, entries);
  if (end >= 0 && stream.pos > end) stream.pos = end;
  if (entries.mode !== "top") state.bibtex.entered = true;
  if (pasted && state.bibtex.entered && entries.mode === "top") state.bibtex = null;
  return style;
}

function inlineCodeToken(stream: StringStream): string | undefined {
  if (!stream.match(String.raw`\Sexpr{`, false)) return undefined;
  const end = inlineCodeEnd(stream.string, stream.pos + 6);
  if (end === null) return undefined;
  stream.pos = end;
  return "meta";
}

function urlToken(stream: StringStream, state: LatexStreamState): string | undefined {
  if (stream.sol()) state.url = null;
  if (!state.url || stream.pos <= state.url.from) return undefined;
  const { to } = state.url;
  state.url = null;
  if (stream.pos >= to) return undefined;
  stream.pos = to;
  return state.math || state.mathEnvironment !== null ? "math" : "link";
}

function latexToken(stream: StringStream, state: LatexStreamState): string | null {
  const style = inner.token(stream, state.inner);
  const text = stream.current();
  if (style === "comment") return style;
  if (style === "keyword") {
    state.math = !state.math;
    return "math";
  }
  const inMath = state.math || state.mathEnvironment !== null;
  if (style === "tag" && COMMAND.test(text)) {
    state.url = latexUrlArgument(stream.string, stream.start) ?? state.url;
    return commandToken(text.slice(1), state, inMath);
  }
  if (style === "bracket") return bracketToken(text, state, inMath);
  if (state.role && state.depth > 0) return argumentToken(text, style, state, inMath);
  if (state.role && text === "*") return state.role;
  if (state.role && text.trim()) state.role = null;
  if (!inMath && style === null && text.length > 1 && (text.startsWith("~") || text.startsWith("&"))) {
    stream.backUp(text.length - 1);
    return "operator";
  }
  return plainToken(text, style, inMath);
}

const EMBEDDED_TOKENS = [chunkToken, entriesToken, inlineCodeToken, urlToken];

export const latexStreamParser: StreamParser<LatexStreamState> = {
  name: "stex",
  startState: (indentUnit) => ({
    inner: inner.startState?.(indentUnit),
    role: null,
    command: "",
    depth: 0,
    argument: "",
    math: false,
    mathEnvironment: null,
    opaqueEnvironment: null,
    url: null,
    chunk: null,
    bibtex: null,
    bibtexFollows: false,
  }),
  copyState: (state) => ({
    ...state,
    inner: inner.copyState?.(state.inner) ?? state.inner,
    chunk: state.chunk && { code: copyCode(state.chunk.code) },
    bibtex: state.bibtex && { ...state.bibtex, entries: { ...state.bibtex.entries } },
  }),
  blankLine: (state, indentUnit) => {
    if (state.chunk || state.bibtex) return;
    inner.blankLine?.(state.inner, indentUnit);
    state.math = false;
    state.role = null;
    state.depth = 0;
  },
  token(stream: StringStream, state: LatexStreamState): string | null {
    for (const token of EMBEDDED_TOKENS) {
      const style = token(stream, state);
      if (style !== undefined) return style;
    }
    return latexToken(stream, state);
  },
  tokenTable: {
    heading: t.heading,
    structure: t.moduleKeyword,
    reference: syntaxTags.reference,
    environment: syntaxTags.environment,
    formatting: syntaxTags.formatting,
    math: syntaxTags.math,
    link: t.link,
  },
};
