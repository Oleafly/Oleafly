import type { MarkdownNodeSpec } from "tiptap-markdown";
import { markdownParseContext } from "./engine";
import { ATTRIBUTE_BLOCK, lastBefore } from "./pandoc-inline";

type MarkdownIt = Parameters<NonNullable<NonNullable<MarkdownNodeSpec["parse"]>["setup"]>>[0];
type InlineRule = Parameters<MarkdownIt["inline"]["ruler"]["before"]>[2];
type InlineState = Parameters<InlineRule>[0];

export const VERBATIM_INLINE = "verbatim_inline";
export const CITATION_KEY = String.raw`[\p{L}\p{N}_](?:[\p{L}\p{N}_]|[:.#$%&+?~/-](?=[\p{L}\p{N}_]))*`;
export const BOOKDOWN_REFERENCE = String.raw`\\@ref\([^()\s]+\)`;
const SHORTCODE_OPEN = "{{<";
const SHORTCODE_CLOSE = ">}}";
const ESCAPED_SOURCE = new RegExp(
  String.raw`${BOOKDOWN_REFERENCE}|\\@(?:\{[^{}\s]+\}|${CITATION_KEY})|(?<=\()\\#[^()\s]+(?=\))`,
  "uy",
);
const TEX_LETTER = /[A-Za-z]/u;
const TITLE_LIMIT = 500;
const DESTINATION_ENDS = new Set([" ", "\t", "\n", "[", "]", "<"]);
const PAREN_DEPTH: Readonly<Record<string, number>> = { "(": 1, ")": -1 };
const groupEnds = new WeakMap<InlineState, { posMax: number; from: number; ends: Map<number, number> }>();
const BARE_TEX_COMMANDS = new Set([
  "LaTeX",
  "TeX",
  "appendix",
  "bigskip",
  "centering",
  "cleardoublepage",
  "clearpage",
  "dots",
  "hfill",
  "ldots",
  "linebreak",
  "listoffigures",
  "listoftables",
  "maketitle",
  "medskip",
  "newline",
  "newpage",
  "noindent",
  "pagebreak",
  "smallskip",
  "tableofcontents",
  "today",
  "vfill",
]);

export function lastShortcodeClose(text: string): number {
  return text.lastIndexOf(SHORTCODE_CLOSE, text.length - SHORTCODE_CLOSE.length);
}

export function shortcodeEnd(text: string, from: number, lastClose: number): number {
  if (!text.startsWith(SHORTCODE_OPEN, from)) return -1;
  const body = from + SHORTCODE_OPEN.length;
  if (lastClose < body) return -1;
  return text.indexOf(SHORTCODE_CLOSE, body) + SHORTCODE_CLOSE.length;
}

function stateShortcodeEnd(state: InlineState, from: number): number {
  if (!state.src.startsWith(SHORTCODE_OPEN, from)) return -1;
  return shortcodeEnd(state.src, from, lastBefore(state, SHORTCODE_CLOSE));
}

function texGroupEnds(state: InlineState): Map<number, number> {
  const cached = groupEnds.get(state);
  if (cached?.posMax === state.posMax && cached.from <= state.pos) return cached.ends;
  const ends = new Map<number, number>();
  const opens: Record<string, number[]> = { "{": [], "[": [] };
  const closers: Record<string, string> = { "}": "{", "]": "[" };
  for (let at = state.pos; at < state.posMax; at++) {
    const char = state.src[at];
    if (char === "\\") at++;
    else if (char in opens) opens[char].push(at);
    else if (char in closers) {
      const open = opens[closers[char]].pop();
      if (open !== undefined) ends.set(open, at + 1);
    }
  }
  groupEnds.set(state, { posMax: state.posMax, from: state.pos, ends });
  return ends;
}

function standsAlone(src: string, from: number, to: number, max: number): boolean {
  let before = from - 1;
  while (before >= 0 && (src[before] === " " || src[before] === "\t")) before--;
  let after = to;
  while (after < max && (src[after] === " " || src[after] === "\t")) after++;
  return (before < 0 || src[before] === "\n") && (after >= max || src[after] === "\n");
}

function rawTexEnd(state: InlineState): number {
  const { src, pos, posMax } = state;
  let name = pos + 1;
  while (name < posMax && TEX_LETTER.test(src[name])) name++;
  if (name === pos + 1) return -1;
  let end = src[name] === "*" ? name + 1 : name;
  let groups = 0;
  while (src[end] === "{" || src[end] === "[") {
    const close = texGroupEnds(state).get(end);
    if (close === undefined) break;
    end = close;
    groups++;
  }
  if (groups > 0) return end;
  return BARE_TEX_COMMANDS.has(src.slice(pos + 1, name)) || standsAlone(src, pos, name, posMax) ? name : -1;
}

function skipBlanks(state: InlineState, from: number): number {
  let at = from;
  while (at < state.posMax && (state.src[at] === " " || state.src[at] === "\t")) at++;
  return at;
}

function titleEnd(state: InlineState, from: number): number {
  const at = skipBlanks(state, from);
  const quote = state.src[at];
  if (quote === ")") return at;
  if (quote !== '"' && quote !== "'") return -1;
  for (let close = at + 1; close < Math.min(state.posMax, at + TITLE_LIMIT); close++) {
    if (state.src[close] === "\n") return -1;
    if (state.src[close] === "\\") close++;
    else if (state.src[close] === quote) {
      const end = skipBlanks(state, close + 1);
      return state.src[end] === ")" ? end : -1;
    }
  }
  return -1;
}

function scanDestination(state: InlineState, from: number): { at: number; depth: number; shortcodes: number } {
  let at = from;
  let depth = 0;
  let shortcodes = 0;
  while (at < state.posMax) {
    const end = stateShortcodeEnd(state, at);
    if (end >= 0) {
      shortcodes++;
      at = end;
      continue;
    }
    const char = state.src[at];
    if (DESTINATION_ENDS.has(char) || (char === ")" && depth === 0)) break;
    depth += PAREN_DEPTH[char] ?? 0;
    at += char === "\\" ? 2 : 1;
  }
  return { at, depth, shortcodes };
}

function shortcodeDestinationEnd(state: InlineState, from: number): number {
  const { at, depth, shortcodes } = scanDestination(state, skipBlanks(state, from));
  const char = state.src[at];
  if (shortcodes === 0 || at >= state.posMax) return -1;
  if (char === ")") return at;
  return (char === " " || char === "\t") && depth === 0 ? titleEnd(state, at) : -1;
}

function keep(state: InlineState, silent: boolean, end: number): boolean {
  if (end <= state.pos || end > state.posMax) return false;
  if (!silent) state.push(VERBATIM_INLINE, "", 0).content = state.src.slice(state.pos, end);
  state.pos = end;
  return true;
}

const shortcode: InlineRule = (state, silent) =>
  markdownParseContext().pandoc && keep(state, silent, stateShortcodeEnd(state, state.pos));

const escapedSource: InlineRule = (state, silent) => {
  if (state.src.codePointAt(state.pos) !== 0x5c || !markdownParseContext().pandoc) return false;
  ESCAPED_SOURCE.lastIndex = state.pos;
  const match = ESCAPED_SOURCE.exec(state.src);
  return keep(state, silent, match ? state.pos + match[0].length : rawTexEnd(state));
};

const shortcodeLink: InlineRule = (state, silent) => {
  if (!markdownParseContext().pandoc) return false;
  const open = state.src.codePointAt(state.pos) === 0x21 ? state.pos + 1 : state.pos;
  if (state.src.codePointAt(open) !== 0x5b) return false;
  const label = state.md.helpers.parseLinkLabel(state, open, true);
  if (label < 0 || state.src.codePointAt(label + 1) !== 0x28) return false;
  const close = shortcodeDestinationEnd(state, label + 2);
  if (close < 0) return false;
  const attributes = ATTRIBUTE_BLOCK.exec(state.src.slice(close + 1, state.posMax));
  return keep(state, silent, close + 1 + (attributes?.[0].length ?? 0));
};

export function setupVerbatimInline(md: MarkdownIt, render: (source: string) => string): void {
  md.inline.ruler.before("escape", "escaped_source", escapedSource);
  md.inline.ruler.after("text", "shortcode", shortcode);
  md.inline.ruler.before("link", "shortcode_link", shortcodeLink);
  md.renderer.rules[VERBATIM_INLINE] = (tokens, index) => render(tokens[index].content);
  const asText = md.renderer.renderInlineAsText.bind(md.renderer);
  md.renderer.renderInlineAsText = (tokens, options, env) =>
    asText(
      tokens.map((token) => (token.type === VERBATIM_INLINE ? ({ ...token, type: "text" } as typeof token) : token)),
      options,
      env,
    );
}
