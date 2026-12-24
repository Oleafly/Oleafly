import {
  addWords,
  countWords,
  firstStrongDirection,
  hasRtlText,
  NO_WORDS,
  type TextDirection,
  type WordCount,
  wordsDirection,
} from "@oleafly/latex/text-direction";
import { latexBalancedGroupEnd, latexInlineVerbatimSpan } from "./latex-lexical";
import { typstAutolinkEnd, typstIdentifierEnd, typstRawEnd, typstReferenceEnd } from "./typst-syntax";

export type MarkupSyntax = "latex" | "typst" | "markdown" | "bibtex";

/** A stretch of a line that keeps its own direction whatever surrounds it. */
export interface Isolate {
  readonly from: number;
  readonly to: number;
  readonly direction: TextDirection;
  readonly inner: readonly Isolate[];
  /** The same command once it wraps: its name stands alone and its text joins the line's flow. */
  readonly wrapped?: () => readonly Isolate[];
}

export interface LineOptions {
  /** Inside math, a drawing or code, words never pick the line's side. */
  readonly code?: boolean;
  /** Visual view hides command names, so an argument reads as part of the sentence. */
  readonly argumentsAreText?: boolean;
}

export interface MarkupLine {
  /** Null when nothing on the line has a direction of its own. */
  readonly direction: TextDirection | null;
  isolates(line: TextDirection): readonly Isolate[];
}

interface Region {
  readonly from: number;
  readonly to: number;
  readonly words: WordCount;
  /** The direction of the first command, which decides when there are no words. */
  readonly command: TextDirection | null;
  readonly parts: readonly Part[];
  /** Right-to-left words stand in the region itself, not only inside its parts. */
  readonly rtlBeside: boolean;
  /** Math or code: always left to right, with every piece of text in it set apart already. */
  readonly code?: boolean;
}

interface Part {
  readonly from: number;
  readonly to: number;
  /** Null for a bare group, a string or a table cell: its text belongs to the text around it. */
  readonly direction: TextDirection | null;
  readonly nameTo: number;
  readonly regions: readonly Region[];
}

interface Source {
  readonly text: string;
  readonly syntax: MarkupSyntax;
  readonly closers: ReadonlyMap<number, number>;
  readonly argumentsAreText: boolean;
}

type ReadPart = (source: Source, at: number, to: number, depth: number) => Part | null;
type ReadRegion = (source: Source, from: number, to: number, depth: number) => Region;

const SCAN_LIMIT = 8_192;
const MAX_DEPTH = 24;
const MARKUP_LINE = /[\])}]|^\s*(?:`{3}|~{3}|:{3}|-{3})/;

const LATIN_COMMAND = /\\[a-zA-Z@]+\*?/y;
// Persian packages make the zero-width non-joiner a letter, so it can sit inside a name.
const UNICODE_COMMAND = /\\(?![a-zA-Z@])[\p{L}\p{M}\u200c\u200d]+\*?/uy;
const ACCENT = /[`'"^~=.]/;
const DIGIT = /\d/;
const AMOUNT_AFTER = /\d+(?:[.,]\d+)*/y;
const BEAMER_OVERLAY = /<[^<>{}\\]*>/y;
const PRECEDES_ADDRESS = /\\(?:url|href|path|nolinkurl)$/;
const LONGEST_ADDRESS_COMMAND = String.raw`\nolinkurl`.length;
// Commands that read no argument, so a brace after a space belongs to the text.
const TAKES_NO_GROUP: ReadonlySet<string> = new Set(
  [
    "item par indent noindent centering raggedleft raggedright newline hfill quad qquad TeX LaTeX",
    "bf it rm sf sc sl tt em",
    "tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge",
  ].flatMap((names) => names.split(" ")),
);
const FONT_SWITCH = /(?:series|shape|family)$/;

const FILE_NAME = /^[^\s{}\\]+\.[a-zA-Z][a-zA-Z0-9]{1,4}$/;
const LIST_ITEM = /^\s*\\item(?![a-zA-Z@])/;
const OPTION_LIST = /^\s*[a-zA-Z@][\w@:/.-]+\s*=/;
const BIBTEX_FIELD = /^\s*(?:@|[\w-]+\s*=)/;

const TYPST_LABEL = /<[\p{L}\p{N}_:.-]+>/uy;
const TYPST_STATEMENT = /#(?:let|set|show|import|include)(?![\p{L}\p{N}_-])/uy;
const TYPST_BRANCH = /#(?:if|for|while|context)(?![\p{L}\p{N}_-])/uy;
const TYPST_ELSE = /\s*else(?![\p{L}\p{N}_-])/uy;
const TYPST_NAME = /[\p{L}\p{M}\p{N}_\u200c-]+/uy;
const LTR_WORDS: WordCount = { first: "ltr", marked: true, ltr: 1, rtl: 0 };
const NAME_CHARACTER = /[\p{L}\p{M}\p{N}_\u200c-]/u;

const HTML_TAG = /<[a-zA-Z/!][^>]*>/y;
const CITATION_KEY = /@[\w:.#$%&+?/-]*\w/y;
const REFERENCE_BRACKET = /\[(?:-?@|\^)/y;

const CLOSING: Readonly<Record<string, string>> = { "{": "}", "[": "]", "(": ")" };
const OPENING: Readonly<Record<string, string>> = { "}": "{", "]": "[", ")": "(" };

function matchEnd(pattern: RegExp, text: string, at: number, to = text.length): number | null {
  pattern.lastIndex = at;
  return pattern.test(text) && pattern.lastIndex <= to ? pattern.lastIndex : null;
}

/** Where the number that ends at `to` starts, with the separators inside it, as in 1,234.5. */
function amountStart(text: string, to: number): number {
  const digitAt = (at: number) => DIGIT.test(text[at] ?? "");
  let from = to;
  while (digitAt(from - 1) || (/[.,]/.test(text[from - 1] ?? "") && from < to && digitAt(from - 2))) from -= 1;
  return from;
}

function closingEnd(text: string, closing: string, from: number, to: number): number | null {
  for (let at = text.indexOf(closing, from); at >= 0 && at + closing.length <= to; at = text.indexOf(closing, at + 1)) {
    if (text[at - 1] !== "\\" || closing.startsWith("\\")) return at + closing.length;
  }
  return null;
}

function codeSpanEnd(text: string, at: number, to: number): number | null {
  let width = 1;
  while (text[at + width] === "`") width += 1;
  return closingEnd(text, "`".repeat(width), at + width, to);
}

/** The end of an escape, a verbatim span or raw text, whose brackets are only characters. */
function opaqueEnd(text: string, syntax: MarkupSyntax, at: number): number | null {
  if (text[at] === "\\") return (syntax === "typst" ? null : latexInlineVerbatimSpan(text, at)?.to) ?? at + 2;
  if (text[at] !== "`" || syntax === "latex" || syntax === "bibtex") return null;
  return syntax === "typst" ? typstRawEnd(text, at) : codeSpanEnd(text, at, text.length);
}

/** Pairs the brackets once, so reading nested arguments stays linear in the line's length. */
function pairBrackets(text: string, syntax: MarkupSyntax, from: number, to: number, closers: Map<number, number>): void {
  const open: number[] = [];
  let at = from;
  while (at < to) {
    const opaque = opaqueEnd(text, syntax, at);
    if (opaque !== null) {
      at = opaque;
      continue;
    }
    const opening = OPENING[text[at]];
    if (CLOSING[text[at]]) open.push(at);
    else if (opening) {
      let pair = open.length - 1;
      while (pair >= 0 && text[open[pair]] !== opening && text[open[pair]] !== "{") pair -= 1;
      if (pair >= 0 && text[open[pair]] === opening) {
        closers.set(open[pair], at);
        open.length = pair;
      }
    }
    at += 1;
  }
}

function latexCommentStart(text: string): number {
  if (!text.includes("%")) return text.length;
  let at = 0;
  while (at < text.length) {
    if (text[at] === "%") return at;
    const before = text[at] === "{" ? text.slice(Math.max(0, at - LONGEST_ADDRESS_COMMAND), at) : "";
    const address = PRECEDES_ADDRESS.test(before) ? latexBalancedGroupEnd(text, at) : null;
    at = address ?? opaqueEnd(text, "latex", at) ?? at + 1;
  }
  return text.length;
}

function typstCommentStart(text: string): number {
  if (!text.includes("//")) return text.length;
  let at = 0;
  while (at < text.length) {
    if (text.startsWith("//", at)) return at;
    at = typstAutolinkEnd(text, at) ?? opaqueEnd(text, "typst", at) ?? at + 1;
  }
  return text.length;
}

const COMMENT_START: Readonly<Record<MarkupSyntax, (text: string) => number>> = {
  latex: latexCommentStart,
  typst: typstCommentStart,
  markdown: (text) => text.length,
  bibtex: (text) => text.length,
};

function hasLtrText(text: string): boolean {
  for (const [character] of text.matchAll(/[\p{L}\p{N}]/gu)) if (!hasRtlText(character)) return true;
  return false;
}

function spanPart(from: number, to: number): Part {
  return { from, to, direction: "ltr", nameTo: to, regions: [] };
}

function sharedPart(from: number, to: number, region: Region): Part {
  return { from, to, direction: null, nameTo: from, regions: [region] };
}

function plainRegion({ text }: Source, from: number, to: number): Region {
  const read = text.slice(from, to);
  const words = FILE_NAME.test(read) ? LTR_WORDS : countWords(read);
  return { from, to, words, command: null, parts: [], rtlBeside: words.rtl > 0 };
}

function wordsOf(part: Part, { text, argumentsAreText }: Source): WordCount {
  if (part.direction !== null && !argumentsAreText) return NO_WORDS;
  return part.regions
    .filter((region) => part.direction === null || hasRtlText(text.slice(region.from, region.to)))
    .reduce((words, region) => addWords(words, region.words), NO_WORDS);
}

/**
 * The words of a cell or list item. One that holds only commands, as in \textbf{...}, is still
 * running text, so right-to-left words in an argument keep it on the side of its neighbours.
 */
function runningWords(source: Source, region: Region): WordCount {
  if (region.words.first !== null || region.code) return region.words;
  return region.parts
    .flatMap((part) => part.regions)
    .filter(({ from, to }) => hasRtlText(source.text.slice(from, to)))
    .reduce((words, argument) => addWords(words, runningWords(source, argument)), NO_WORDS);
}

function readParts(source: Source, from: number, to: number, depth: number, readPart: ReadPart): Region {
  const { text } = source;
  const parts: Part[] = [];
  let words = NO_WORDS;
  let command: TextDirection | null = null;
  let rtlBeside = false;
  let textFrom = from;
  let at = from;
  const readWords = (end: number) => {
    const beside = countWords(text.slice(textFrom, end));
    rtlBeside ||= beside.rtl > 0;
    words = addWords(words, beside);
  };
  while (at < to) {
    const part = readPart(source, at, to, depth);
    if (!part || part.to <= at) {
      at += 1;
      continue;
    }
    const partFrom = Math.max(part.from, textFrom);
    readWords(partFrom);
    words = addWords(words, wordsOf(part, source));
    command ??= part.direction ?? part.regions[0]?.command ?? null;
    parts.push({ ...part, from: partFrom });
    at = part.to;
    textFrom = at;
  }
  readWords(to);
  return { from, to, words, command, parts, rtlBeside };
}

/** The end of the row break at `at`, along with its star and spacing. */
function rowBreakEnd(source: Source, at: number, to: number): number {
  return ltrGroupsEnd(source, source.text[at + 2] === "*" ? at + 3 : at + 2, to, "[");
}

/** Where a table row's cells start and end, or null when the text is not a row. */
function cellRanges(source: Source, from: number, to: number): [number, number][] | null {
  const { text, syntax, closers } = source;
  if (syntax !== "latex" && syntax !== "markdown") return null;
  const separator = syntax === "latex" ? "&" : "|";
  const first = text.indexOf(separator, from);
  if (first < 0 || first >= to) return null;
  if (syntax === "markdown" && text.slice(from, first).trim()) return null;
  const cells: [number, number][] = [];
  let separated = false;
  let cellFrom = from;
  let at = from;
  const close = (next: number) => {
    const cell = text.slice(cellFrom, at);
    const start = cellFrom + cell.length - cell.trimStart().length;
    if (cell.trim()) cells.push([start, start + cell.trim().length]);
    cellFrom = next;
    at = next;
  };
  while (at < to) {
    if (text[at] === separator) {
      separated = true;
      close(at + 1);
    } else if (syntax === "latex" && text.startsWith(String.raw`\\`, at)) close(rowBreakEnd(source, at, to));
    else if (text[at] === "$") at = closingEnd(text, "$", at + 1, to) ?? at + 1;
    else if (text[at] === "{") at = Math.min(closers.get(at) ?? to, to - 1) + 1;
    else at = opaqueEnd(text, syntax, at) ?? at + 1;
  }
  at = Math.min(at, to);
  close(to);
  return separated ? cells : null;
}

function readCells(source: Source, from: number, to: number, depth: number, cells: readonly [number, number][]): Region {
  let next = 0;
  const row = readParts(source, from, to, depth, (_source, at) => {
    const cell = cells[next];
    if (source.syntax === "latex" && source.text.startsWith(String.raw`\\`, at)) {
      return spanPart(at, rowBreakEnd(source, at, to));
    }
    if (at !== cell?.[0]) return null;
    next += 1;
    return sharedPart(cell[0], cell[1], readParts(source, cell[0], cell[1], depth, READ_PART[source.syntax]));
  });
  // A row follows its first cell with words, and one that holds only numbers follows the row above,
  // so the rows of one table stay on one side.
  const cellWords = row.parts.flatMap((part) => part.regions).map((cell) => runningWords(source, cell));
  return { ...row, words: cellWords.find((words) => words.first !== null) ?? NO_WORDS, command: null };
}

/** Options such as pdftitle={...} are code, however long their values are. */
function isOptionList(syntax: MarkupSyntax, text: string, depth: number): boolean {
  if (syntax === "latex") return OPTION_LIST.test(text);
  return syntax === "bibtex" && depth === 0 && BIBTEX_FIELD.test(text);
}

function readText(source: Source, from: number, to: number, depth: number): Region {
  if (depth > MAX_DEPTH) return plainRegion(source, from, to);
  const cells = cellRanges(source, from, to);
  const region = cells
    ? readCells(source, from, to, depth, cells)
    : readParts(source, from, to, depth, READ_PART[source.syntax]);
  const text = source.text.slice(from, to);
  if (isOptionList(source.syntax, text, depth) || (depth > 0 && FILE_NAME.test(text))) {
    return { ...region, words: LTR_WORDS };
  }
  return LIST_ITEM.test(text) ? { ...region, words: runningWords(source, region) } : region;
}

function readTypstCode(source: Source, from: number, to: number, depth: number): Region {
  const region = depth > MAX_DEPTH ? plainRegion(source, from, to) : readParts(source, from, to, depth, typstCodePart);
  return { ...region, words: NO_WORDS, command: null, code: true };
}

/** Reads the group that opens at `at`. One left open runs to the end, since it goes on below. */
function readGroup(source: Source, at: number, to: number, depth: number, read: ReadRegion): { region: Region; to: number } {
  const closer = Math.min(source.closers.get(at) ?? to, to);
  return { region: read(source, at + 1, closer, depth + 1), to: Math.min(closer + 1, to) };
}

function bareGroup(source: Source, at: number, to: number, depth: number, read: ReadRegion = readText): Part {
  const body = readGroup(source, at, to, depth, read);
  return sharedPart(at, body.to, body.region);
}

function ltrGroupsEnd({ text, closers }: Source, at: number, to: number, openings: string): number {
  let end = at;
  while (end < to && openings.includes(text[end])) {
    const closer = closers.get(end);
    if (closer === undefined || closer >= to || hasRtlText(text.slice(end, closer))) break;
    end = closer + 1;
  }
  return end;
}

function ltrGroups(openings: string): ReadPart {
  return (source, at, to) => spanPart(at, ltrGroupsEnd(source, at, to, openings));
}

function ltrMatch(pattern: RegExp): ReadPart {
  return ({ text }, at, to) => spanPart(at, matchEnd(pattern, text, at, to) ?? at);
}

function mathPart(source: Source, at: number, to: number, width: number, depth: number): Part {
  const body = readParts(source, at + width, Math.max(at + width, to - width), depth + 1, READ_PART[source.syntax]);
  return { ...spanPart(at, to), regions: [{ ...body, code: true }] };
}

function dollarMath(source: Source, at: number, to: number, depth: number): Part | null {
  const { text } = source;
  const width = text[at + 1] === "$" ? 2 : 1;
  const end = closingEnd(text, "$".repeat(width), at + width, to);
  if (end === null) return width === 2 ? spanPart(at, Math.min(at + 2, to)) : null;
  const body = text.slice(at + width, end - width);
  if (hasRtlText(body) && !/[\\"]/.test(body)) return null;
  return depth > MAX_DEPTH ? spanPart(at, end) : mathPart(source, at, end, width, depth);
}

function latexSymbol(source: Source, at: number, to: number, depth: number): Part {
  const { text } = source;
  const symbol = at + 1 < to ? String.fromCodePoint(text.codePointAt(at + 1) ?? 0) : "";
  const nameTo = Math.min(at + 1 + symbol.length, to);
  if (symbol === "\\") return spanPart(at, rowBreakEnd(source, at, to));
  // 50\% and \$5 are read as one amount.
  if (symbol === "%") return spanPart(amountStart(text, at), nameTo);
  if (symbol === "$") return spanPart(at, matchEnd(AMOUNT_AFTER, text, nameTo, to) ?? nameTo);
  if (!ACCENT.test(symbol) || text[nameTo] !== "{" || nameTo >= to) return spanPart(at, nameTo);
  const letter = readGroup(source, nameTo, to, depth, readText);
  return { from: at, to: letter.to, direction: "ltr", nameTo, regions: [letter.region] };
}

function latexArgumentAt({ text, closers }: Source, at: number, to: number, name: string, first: boolean): number | null {
  let opening = at;
  if (first && !TAKES_NO_GROUP.has(name.slice(1)) && !FONT_SWITCH.test(name)) {
    while (text[opening] === " " || text[opening] === "\t") opening += 1;
    if (text[opening] !== "{") opening = at;
  }
  if (opening >= to) return null;
  if (text[opening] === "{") return opening;
  const closer = closers.get(opening);
  if (closer === undefined || closer >= to) return null;
  if (text[opening] === "[") return opening;
  // A picture coordinate, as in \put(0,0){...}. Any other parenthesis is part of the sentence.
  const coordinate = text[opening] === "(" && !hasRtlText(text.slice(opening, closer));
  return coordinate && /[{[(]/.test(text[closer + 1] ?? "") ? opening : null;
}

function latexCommand(source: Source, at: number, to: number, depth: number): Part {
  const { text } = source;
  const next = text[at + 1];
  if (next === "(" || next === "[") {
    const end = closingEnd(text, next === "(" ? String.raw`\)` : String.raw`\]`, at + 2, to);
    return end === null || depth > MAX_DEPTH
      ? spanPart(at, end ?? Math.min(at + 2, to))
      : mathPart(source, at, end, 2, depth);
  }
  const verbatim = latexInlineVerbatimSpan(text, at);
  if (verbatim) return spanPart(at, Math.min(verbatim.to, to));
  const nameTo = matchEnd(LATIN_COMMAND, text, at, to) ?? matchEnd(UNICODE_COMMAND, text, at, to);
  if (nameTo === null) return latexSymbol(source, at, to, depth);

  const name = text.slice(at, nameTo);
  const regions: Region[] = [];
  let end = matchEnd(BEAMER_OVERLAY, text, nameTo, to) ?? nameTo;
  for (;;) {
    const opening = latexArgumentAt(source, end, to, name, regions.length === 0);
    if (opening === null) break;
    const argument = readGroup(source, opening, to, depth, readText);
    regions.push(argument.region);
    end = argument.to;
  }
  return { from: at, to: end, direction: firstStrongDirection(name) ?? "ltr", nameTo, regions };
}

function quotedText(source: Source, at: number, to: number): Part {
  const end = closingEnd(source.text, '"', at + 1, to);
  return sharedPart(at, end ?? to, plainRegion(source, at + 1, end === null ? to : end - 1));
}

function typstCodePart(source: Source, at: number, to: number, depth: number): Part | null {
  const { text } = source;
  const character = text[at];
  if (character === '"') return quotedText(source, at, to);
  if (character === "[") return bareGroup(source, at, to, depth);
  if (character === "(" || character === "{") return bareGroup(source, at, to, depth, readTypstCode);
  if (character === "`") return spanPart(at, Math.min(typstRawEnd(text, at), to));
  if (character === "$") return dollarMath(source, at, to, depth);
  if (!hasRtlText(character) || (at > 0 && NAME_CHARACTER.test(text[at - 1]))) return null;
  const end = matchEnd(TYPST_NAME, text, at, to);
  return end === null ? null : sharedPart(at, end, plainRegion(source, at, end));
}

/** The end of `if`, `for`, `while` or `context`: its last body, along with any `else`. */
function typstBranchEnd({ text, closers }: Source, at: number, to: number): number {
  let end = at;
  for (;;) {
    let body = end;
    while (body < to && text[body] !== "[" && text[body] !== "{") {
      body = (text[body] === "(" ? (closers.get(body) ?? to) : body) + 1;
    }
    const closer = closers.get(body);
    if (closer === undefined || closer >= to) return to;
    end = closer + 1;
    const alternative = matchEnd(TYPST_ELSE, text, end, to);
    if (alternative === null) return end;
    end = alternative;
  }
}

/** A keyword and the code after it: the rest of the line, or the bodies of a branch or loop. */
function typstKeyword(source: Source, at: number, to: number, depth: number): Part | null {
  const branch = matchEnd(TYPST_BRANCH, source.text, at, to);
  const nameTo = branch ?? matchEnd(TYPST_STATEMENT, source.text, at, to);
  if (nameTo === null) return null;
  const end = branch === null ? to : typstBranchEnd(source, branch, to);
  return { from: at, to: end, direction: "ltr", nameTo, regions: [readTypstCode(source, nameTo, end, depth + 1)] };
}

function typstCall(source: Source, at: number, to: number, depth: number): Part | null {
  const { text } = source;
  const block = text[at + 1] === "(" || text[at + 1] === "{";
  const nameTo = block ? at + 1 : Math.min(typstIdentifierEnd(text, at + 1), to);
  if (!block && nameTo === at + 1) return null;
  const regions: Region[] = [];
  let end = nameTo;
  while (end < to) {
    if (text[end] === "(" || text[end] === "[" || (block && end === nameTo)) {
      const argument = readGroup(source, end, to, depth, text[end] === "[" ? readText : readTypstCode);
      regions.push(argument.region);
      end = argument.to;
      continue;
    }
    const field = text[end] === "." ? typstIdentifierEnd(text, end + 1) : 0;
    if (field <= end + 1 || field > to) break;
    end = field;
  }
  return { from: at, to: end, direction: firstStrongDirection(text.slice(at, nameTo)) ?? "ltr", nameTo, regions };
}

function typstExpression(source: Source, at: number, to: number, depth: number): Part | null {
  if (source.text[at + 1] === "[") return bareGroup(source, at + 1, to, depth);
  return typstKeyword(source, at, to, depth) ?? typstCall(source, at, to, depth);
}

function typstReference({ text }: Source, at: number, to: number): Part {
  const end = Math.min(typstReferenceEnd(text, at + 1), to);
  return spanPart(at, end === at + 1 || hasRtlText(text.slice(at, end)) ? at : end);
}

const HANDLERS: Readonly<Record<MarkupSyntax, Readonly<Record<string, ReadPart>>>> = {
  latex: { "\\": latexCommand, $: dollarMath, "{": bareGroup },
  bibtex: { "\\": latexCommand, $: dollarMath, "{": bareGroup, '"': quotedText },
  typst: {
    "#": typstExpression,
    $: dollarMath,
    "`": ({ text }, at, to) => spanPart(at, Math.min(typstRawEnd(text, at), to)),
    "@": typstReference,
    "<": ltrMatch(TYPST_LABEL),
    "\\": (_source, at, to) => spanPart(at, Math.min(at + 2, to)),
    h: ({ text }, at, to) => spanPart(at, Math.min(typstAutolinkEnd(text, at) ?? at, to)),
  },
  markdown: {
    "`": ({ text }, at, to) => spanPart(at, codeSpanEnd(text, at, to) ?? at),
    $: dollarMath,
    "\\": latexCommand,
    "<": ltrMatch(HTML_TAG),
    "@": ltrMatch(CITATION_KEY),
    "[": (source, at, to, depth) =>
      matchEnd(REFERENCE_BRACKET, source.text, at, to) === null ? null : ltrGroups("[{(")(source, at, to, depth),
    "(": (source, at, to, depth) => (source.text[at - 1] === "]" ? ltrGroups("[{(")(source, at, to, depth) : null),
    "{": ltrGroups("[{"),
    h: ({ text }, at, to) => spanPart(at, Math.min(typstAutolinkEnd(text, at) ?? at, to)),
  },
};

function handled(syntax: MarkupSyntax): ReadPart {
  const handlers = HANDLERS[syntax];
  return (source, at, to, depth) => handlers[source.text[at]]?.(source, at, to, depth) ?? null;
}

const READ_PART: Readonly<Record<MarkupSyntax, ReadPart>> = {
  latex: handled("latex"),
  typst: handled("typst"),
  markdown: handled("markdown"),
  bibtex: handled("bibtex"),
};

function regionDirection({ code, words, command }: Region): TextDirection | null {
  return code ? "ltr" : (wordsDirection(words) ?? command);
}

function contentIsolates(source: Source, region: Region, container: TextDirection): readonly Isolate[] {
  const direction = regionDirection(region) ?? container;
  const inner = partIsolates(source, region, direction);
  const text = source.text.slice(region.from, region.to);
  const mixed = !region.code && (container === "ltr" ? hasRtlText(text) : hasLtrText(text));
  if (!text || (direction === container && !mixed)) return inner;
  return [{ from: region.from, to: region.to, direction, inner }];
}

function wrappedCommand(source: Source, part: Part, container: TextDirection): readonly Isolate[] {
  const isolates: Isolate[] = [];
  let nameTo = part.nameTo;
  for (const region of part.regions) {
    const own = part.direction === "rtl" ? hasRtlText : hasLtrText;
    const foreign = part.direction === "rtl" ? hasLtrText : hasRtlText;
    const text = source.text.slice(region.from, region.to);
    if (nameTo === region.from - 1 && own(text) && !foreign(text)) nameTo = Math.min(region.to + 1, part.to);
    else isolates.push(...contentIsolates(source, region, container));
  }
  return [{ from: part.from, to: nameTo, direction: part.direction ?? container, inner: [] }, ...isolates];
}

function partIsolates(source: Source, region: Region, container: TextDirection): readonly Isolate[] {
  const isolates: Isolate[] = [];
  for (const part of region.parts) {
    const { from, to, direction } = part;
    // Right-to-left words on both sides would pull the command's brackets into their run.
    const drawnApart = direction !== null && (direction !== container || (direction === "ltr" && region.rtlBeside));
    if (!drawnApart) {
      isolates.push(...part.regions.flatMap((argument) => contentIsolates(source, argument, container)));
      continue;
    }
    const inner = part.regions.flatMap((argument) => contentIsolates(source, argument, direction));
    const last = isolates.at(-1);
    if (last?.to === from && last.direction === direction && last.inner.length + inner.length === 0) {
      isolates[isolates.length - 1] = { ...last, to };
    } else if (direction !== container && inner.some((argument) => argument.direction === container)) {
      isolates.push({ from, to, direction, inner, wrapped: () => wrappedCommand(source, part, container) });
    } else isolates.push({ from, to, direction, inner });
  }
  return isolates;
}

export function readMarkupLine(line: string, syntax: MarkupSyntax, options: LineOptions = {}): MarkupLine {
  const text = line.slice(0, SCAN_LIMIT);
  const commentFrom = COMMENT_START[syntax](text);
  const closers = new Map<number, number>();
  pairBrackets(text, syntax, 0, commentFrom, closers);
  pairBrackets(text, syntax, commentFrom, text.length, closers);
  const source: Source = { text, syntax, closers, argumentsAreText: options.argumentsAreText ?? false };

  const marker = /^(?:%+|\/{2,})?\s*/.exec(text.slice(commentFrom))?.[0].length ?? 0;
  const comment = readText(source, commentFrom + marker, text.length, 0);
  const onlyComment = commentFrom < text.length && !text.slice(0, commentFrom).trim();
  const read = options.code && syntax === "typst" ? readTypstCode : readText;
  const content = onlyComment ? comment : read(source, 0, commentFrom, 0);

  const found = options.code ? "ltr" : regionDirection(content);
  return {
    direction: found ?? (MARKUP_LINE.test(text) || commentFrom < text.length ? "ltr" : null),
    isolates: (direction) => {
      if (!hasRtlText(text)) return [];
      if (onlyComment && direction === regionDirection(comment)) return partIsolates(source, comment, direction);
      return onlyComment
        ? contentIsolates(source, comment, direction)
        : [...partIsolates(source, content, direction), ...contentIsolates(source, comment, direction)];
    },
  };
}
