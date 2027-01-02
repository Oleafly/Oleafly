import { StateField, type EditorState, type Text } from "@codemirror/state";
import {
  embeddedBibliographyAtStart,
  embeddedBibliographyEndSpan,
  inlineCodeEnd,
  isCodeChunkEnd,
  isCodeChunkHeader,
} from "@oleafly/latex";

export type LatexIgnoredKind =
  | "comment"
  | "verbatim-environment"
  | "code-chunk"
  | "inline-verbatim";

export interface Span {
  from: number;
  to: number;
}

export interface LatexIgnoredRange extends Span {
  kind: LatexIgnoredKind;
  complete: boolean;
  openingLength?: number;
}

interface BibliographyBlock extends Span {
  kind: "bibliography";
  complete: boolean;
  headerLength: number;
  entries: Span;
}

type LexedRange = LatexIgnoredRange | BibliographyBlock;
type ReadText = (from: number, to: number) => string;

interface LexedLatex {
  readonly ranges: readonly LexedRange[];
  readonly ignored: LatexIgnoredRange[];
  readonly bibliographies: readonly Span[];
}

export interface LatexInlineVerbatimSpan {
  from: number;
  to: number;
  command: "verb" | "lstinline" | "mintinline";
  complete: boolean;
}

export const OPAQUE_ENVIRONMENTS: ReadonlySet<string> = new Set([
  "verbatim",
  "verbatim*",
  "Verbatim",
  "Verbatim*",
  "lstlisting",
  "minted",
  "comment",
]);

const commandCharacter = (character: string | undefined): boolean =>
  Boolean(character && /[\p{L}\p{M}@]/u.test(character));

function latexCommandEnd(text: string, start: number): number {
  let end = start + 1;
  while (commandCharacter(text[end])) end += 1;
  return end;
}

const inlineWhitespace = (character: string | undefined): boolean =>
  character === " " || character === "\t";

export function skipInlineWhitespace(text: string, start: number): number {
  let cursor = start;
  while (inlineWhitespace(text[cursor])) cursor += 1;
  return cursor;
}

interface LexOptions {
  readonly closedOnly?: boolean;
  readonly latexOnly?: boolean;
}

interface LexLimits extends LexOptions {
  truncated: boolean;
}

export function latexBalancedGroupEnd(
  text: string,
  start: number,
  opening = "{",
  closing = "}",
  limits?: LexLimits,
): number | null {
  if (text[start] !== opening) return null;
  let depth = 1;
  for (let cursor = start + 1; cursor < text.length; cursor += 1) {
    if (text[cursor] === "\\") {
      cursor += 1;
      continue;
    }
    if (text[cursor] === opening) {
      depth += 1;
    } else if (text[cursor] === closing) {
      depth -= 1;
      if (depth === 0) return cursor + 1;
    }
  }
  if (limits) limits.truncated = true;
  return null;
}

export function lineEnd(text: string, start: number): number {
  const newline = text.indexOf("\n", start);
  return newline < 0 ? text.length : newline;
}

function delimitedBodyEnd(
  text: string,
  start: number,
): { to: number; complete: boolean } | null {
  const codePoint = text.codePointAt(start);
  if (codePoint === undefined) return null;
  const delimiter = String.fromCodePoint(codePoint);
  if (/\s/u.test(delimiter)) return null;
  const bodyStart = start + delimiter.length;
  const endOfLine = lineEnd(text, bodyStart);
  const closing = text.indexOf(delimiter, bodyStart);
  if (closing < 0 || closing > endOfLine) {
    return { to: endOfLine, complete: false };
  }
  return { to: closing + delimiter.length, complete: true };
}

export function latexInlineVerbatimSpan(
  text: string,
  start: number,
  limits?: LexLimits,
): LatexInlineVerbatimSpan | null {
  const head = inlineVerbatimHead(text, start);
  if (!head) return null;
  const { command } = head;

  if (command === "verb") {
    const body = delimitedBodyEnd(text, head.cursor);
    if (!body) return null;
    return { from: start, to: body.to, command, complete: body.complete };
  }

  return listingsVerbatimSpan(text, start, head.cursor, command, limits);
}

function inlineVerbatimHead(
  text: string,
  start: number,
): { command: LatexInlineVerbatimSpan["command"]; cursor: number } | null {
  if (text[start] !== "\\") return null;
  const commandEnd = latexCommandEnd(text, start);
  const command = text.slice(start + 1, commandEnd);
  if (
    command !== "verb" &&
    command !== "lstinline" &&
    command !== "mintinline"
  ) {
    return null;
  }
  // listings takes a star as its delimiter.
  const star = command !== "lstinline" && text[commandEnd] === "*";
  return { command, cursor: star ? commandEnd + 1 : commandEnd };
}

// listings ends a braced body at the first `}`: it does not nest or read
// escapes, and it stops with an error at the end of the line.
function lstinlineBodyEnd(text: string, opening: number): number | null {
  const close = text.slice(opening + 1, lineEnd(text, opening + 1)).indexOf("}");
  return close < 0 ? null : opening + close + 2;
}

function listingsVerbatimSpan(
  text: string,
  start: number,
  from: number,
  command: "lstinline" | "mintinline",
  limits?: LexLimits,
): LatexInlineVerbatimSpan | null {
  let cursor = skipInlineWhitespace(text, from);
  if (text[cursor] === "[") {
    const optionEnd = latexBalancedGroupEnd(text, cursor, "[", "]", limits);
    if (optionEnd === null) {
      return {
        from: start,
        to: lineEnd(text, cursor + 1),
        command,
        complete: false,
      };
    }
    cursor = skipInlineWhitespace(text, optionEnd);
  }

  if (command === "mintinline") {
    const languageEnd = latexBalancedGroupEnd(
      text,
      cursor,
      "{",
      "}",
      limits,
    );
    if (languageEnd === null) return null;
    cursor = skipInlineWhitespace(text, languageEnd);
  }

  if (text[cursor] === "{") {
    const bodyEnd =
      command === "lstinline"
        ? lstinlineBodyEnd(text, cursor)
        : latexBalancedGroupEnd(text, cursor, "{", "}", limits);
    return {
      from: start,
      to: bodyEnd ?? lineEnd(text, cursor + 1),
      command,
      complete: bodyEnd !== null,
    };
  }

  const body = delimitedBodyEnd(text, cursor);
  if (!body) return null;
  return { from: start, to: body.to, command, complete: body.complete };
}

function simpleBracedValue(
  text: string,
  start: number,
  limits?: LexLimits,
): { value: string; to: number } | null {
  const opening = skipInlineWhitespace(text, start);
  const end = latexBalancedGroupEnd(text, opening, "{", "}", limits);
  if (end === null) return null;
  return {
    value: text.slice(opening + 1, end - 1),
    to: end,
  };
}

const URL_ARGUMENT = /\\(?:url|nolinkurl|path|href)\*?[ \t]*(?:\[[^[\]\n]*\][ \t]*)?\{/uy;

export function latexUrlArgument(text: string, start: number): Span | null {
  URL_ARGUMENT.lastIndex = start;
  const head = URL_ARGUMENT.exec(text);
  if (!head) return null;
  const opening = start + head[0].length - 1;
  const end = latexBalancedGroupEnd(text.slice(opening, lineEnd(text, opening)), 0);
  return end === null ? null : { from: opening, to: opening + end - 1 };
}

function environmentEnding(name: string): string {
  return String.raw`\end{${name}}`;
}

function verbatimEnvironmentEnd(
  text: string,
  start: number,
  name: string,
): number {
  const close = environmentEnding(name);
  const closing = text.indexOf(close, start);
  return closing < 0 ? text.length : closing + close.length;
}

function leavesBlockOpen(
  { from, to, complete, openingLength }: LatexIgnoredRange,
  read: ReadText,
): boolean {
  if (openingLength === undefined) return false;
  const body = from + openingLength;
  return !complete || read(body, to).includes(read(from, body));
}

function lexedLatex(ranges: readonly LexedRange[]): LexedLatex {
  const ignored: LatexIgnoredRange[] = [];
  const bibliographies: Span[] = [];
  for (const range of ranges) {
    if (range.kind !== "bibliography") ignored.push(range);
    else bibliographies.push({ from: range.from + range.entries.from, to: range.from + range.entries.to });
  }
  return { ranges, ignored, bibliographies };
}

function lexLatex(text: string, base = 0, options?: LexOptions): LexedLatex {
  return lexedLatex(lexIgnoredRanges(text, base, null, options).ranges);
}

function ignoredInPaper(
  { ranges, ignored, bibliographies }: LexedLatex,
  read: ReadText,
  { from, to }: Span,
  closedOnly = false,
): LatexIgnoredRange[] {
  if (bibliographies.length === 0) return ignored;
  return ranges.flatMap((range) => {
    if (range.kind !== "bibliography") return [range];
    const body = range.from + range.headerLength;
    const start = range.complete ? Math.max(body, from) : body;
    const end = Math.min(range.from + range.entries.to, to);
    return start < end ? lexLatex(read(start, end), start, { closedOnly, latexOnly: true }).ignored : [];
  });
}

export function latexIgnoredRanges(text: string): LatexIgnoredRange[] {
  return ignoredInPaper(lexLatex(text), (from, to) => text.slice(from, to), { from: 0, to: text.length });
}

interface LexStep {
  range: LexedRange | null;
  cursor: number;
}

interface LexPass {
  ranges: LexedRange[];
  resumedAt: number | null;
  truncated: boolean;
}

function resumesAt(
  text: string,
  base: number,
  cursor: number,
  resumable: ((position: number) => boolean) | null,
): boolean {
  if (!resumable) return false;
  const startsLine = cursor === 0 || text[cursor - 1] === "\n";
  return startsLine && resumable(base + cursor);
}

function opaqueEnvironment(
  text: string,
  base: number,
  cursor: number,
  commandEnd: number,
  limits: LexLimits,
): LexStep | null {
  const environment = simpleBracedValue(text, commandEnd, limits);
  if (!environment || !OPAQUE_ENVIRONMENTS.has(environment.value)) return null;
  const closing = environmentEnding(environment.value);
  const to = verbatimEnvironmentEnd(text, environment.to, environment.value);
  const range: LatexIgnoredRange = {
    from: base + cursor,
    to: base + to,
    kind: "verbatim-environment",
    complete: text.slice(to - closing.length, to) === closing,
    openingLength: environment.to - cursor,
  };
  if (limits.closedOnly && leavesBlockOpen(range, (start, end) => text.slice(start - base, end - base))) return null;
  return { range, cursor: to };
}

function embeddedBibliography(text: string, base: number, cursor: number): LexStep | null {
  const block = text.slice(cursor);
  const header = embeddedBibliographyAtStart(block.slice(0, lineEnd(block, 0)));
  if (!header) return null;
  const footer = embeddedBibliographyEndSpan(block.slice(header.end));
  const nextLine = Math.min(block.length, lineEnd(block, header.end) + 1);
  const last = footer ? header.end + footer.from : block.length;
  const length = footer ? header.end + footer.to : block.length;
  return {
    range: {
      from: base + cursor,
      to: base + cursor + length,
      kind: "bibliography",
      complete: footer !== null,
      headerLength: header.end,
      entries: { from: last < nextLine ? header.end : nextLine, to: last },
    },
    cursor: cursor + length,
  };
}

function codeChunk(text: string, base: number, cursor: number, limits: LexLimits): LexStep | null {
  if (text[cursor + 1] !== "<") return null;
  const lineStart = text.lastIndexOf("\n", cursor) + 1;
  const headerEnd = lineEnd(text, cursor);
  if (!isCodeChunkHeader(text.slice(lineStart, headerEnd))) return null;
  let to = headerEnd;
  let complete = false;
  while (to < text.length && !complete) {
    const next = lineEnd(text, to + 1);
    complete = isCodeChunkEnd(text.slice(to + 1, next));
    to = next;
  }
  if (!complete && limits.closedOnly) return null;
  return {
    range: { from: base + cursor, to: base + to, kind: "code-chunk", complete, openingLength: headerEnd - cursor },
    cursor: to,
  };
}

function inlineCode(text: string, base: number, cursor: number, commandEnd: number): LexStep | null {
  const to = text[commandEnd] === "{" ? inlineCodeEnd(text, commandEnd) : null;
  if (to === null) return null;
  return { range: { from: base + cursor, to: base + to, kind: "inline-verbatim", complete: true }, cursor: to };
}

function commandBlock(
  text: string,
  base: number,
  cursor: number,
  commandEnd: number,
  limits: LexLimits,
): LexStep | null {
  const command = text.slice(cursor + 1, commandEnd);
  if (command === "Sexpr") return inlineCode(text, base, cursor, commandEnd);
  if (command !== "begin") return null;
  const environment = opaqueEnvironment(text, base, cursor, commandEnd, limits);
  return environment || limits.latexOnly ? environment : embeddedBibliography(text, base, cursor);
}

function lexCommand(text: string, base: number, cursor: number, limits: LexLimits): LexStep {
  const inline = latexInlineVerbatimSpan(text, cursor, limits);
  if (inline) {
    return {
      range: {
        from: base + inline.from,
        to: base + inline.to,
        kind: "inline-verbatim",
        complete: inline.complete,
      },
      cursor: Math.max(cursor + 1, inline.to),
    };
  }
  const url = latexUrlArgument(text, cursor);
  if (url) return { range: null, cursor: url.to + 1 };

  const commandEnd = latexCommandEnd(text, cursor);
  const next = commandEnd > cursor + 1 ? commandEnd : Math.min(text.length, cursor + 2);
  return commandBlock(text, base, cursor, commandEnd, limits) ?? { range: null, cursor: next };
}

function lexIgnoredStep(text: string, base: number, cursor: number, limits: LexLimits): LexStep {
  const character = text[cursor];
  if (character === "\\") return lexCommand(text, base, cursor, limits);
  if (character === "%") {
    const to = lineEnd(text, cursor + 1);
    return {
      range: {
        from: base + cursor,
        to: base + to,
        kind: "comment",
        complete: text[to] === "\n",
      },
      cursor: to,
    };
  }
  const chunk = character === "<" ? codeChunk(text, base, cursor, limits) : null;
  return chunk ?? { range: null, cursor: cursor + 1 };
}

function lexIgnoredRanges(
  text: string,
  base: number,
  resumable: ((position: number) => boolean) | null,
  options?: LexOptions,
): LexPass {
  const ranges: LexedRange[] = [];
  const limits: LexLimits = { ...options, truncated: false };
  let cursor = 0;

  while (cursor < text.length) {
    if (resumesAt(text, base, cursor, resumable)) {
      return { ranges, resumedAt: base + cursor, truncated: limits.truncated };
    }
    const step = lexIgnoredStep(text, base, cursor, limits);
    if (step.range) ranges.push(step.range);
    cursor = step.cursor;
  }

  return { ranges, resumedAt: null, truncated: limits.truncated };
}

export function maskLatexIgnoredRegions(
  text: string,
  ranges: readonly LatexIgnoredRange[] = latexIgnoredRanges(text),
): string {
  if (ranges.length === 0) return text;
  const characters = text.split("");
  for (const range of ranges) {
    for (let cursor = range.from; cursor < range.to; cursor += 1) {
      if (characters[cursor] !== "\n") characters[cursor] = " ";
    }
  }
  return characters.join("");
}

export function closedLatexIgnoredRanges(
  doc: Text | string,
  ignored?: readonly LatexIgnoredRange[],
): readonly LatexIgnoredRange[] {
  const read: ReadText =
    typeof doc === "string"
      ? (from, to) => doc.slice(from, to)
      : (from, to) => doc.sliceString(from, to);
  const ranges = ignored ?? latexIgnoredRanges(doc.toString());
  if (!ranges.some((range) => leavesBlockOpen(range, read))) return ranges;
  return ignoredInPaper(lexLatex(doc.toString(), 0, { closedOnly: true }), read, { from: 0, to: doc.length }, true);
}

export function maskClosedLatexRegions(
  text: string,
  ignored = latexIgnoredRanges(text),
  masked?: string,
): string {
  const closed = closedLatexIgnoredRanges(text, ignored);
  if (closed !== ignored) return maskLatexIgnoredRegions(text, closed);
  return masked ?? maskLatexIgnoredRegions(text, ignored);
}

export function isLatexCompletionPosition(
  text: string,
  position: number,
): boolean {
  return !latexIgnoredRanges(text).some((range) =>
    positionIsIgnored(range, position),
  );
}

function positionIsIgnored(
  range: LatexIgnoredRange,
  position: number,
): boolean {
  if (range.openingLength !== undefined && position < range.from + range.openingLength) return false;
  return (
    position > range.from &&
    (position < range.to ||
      (position === range.to &&
        (range.kind === "comment" || !range.complete)))
  );
}

const lexedDocuments = new WeakMap<Text, LexedLatex>();

const RESCAN_WINDOWS = [4 * 1024, 64 * 1024];

function restartOffset(
  previous: readonly LexedRange[],
  doc: Text,
  earliest: number,
): number {
  let restart = doc.lineAt(Math.min(earliest, doc.length)).from;
  let index = firstRangeEndingAfter(previous, restart);
  while (index >= 0 && index < previous.length) {
    const range = previous[index];
    if (range.to < restart) break;
    if (range.to === restart && range.complete) break;
    if (range.from < restart) restart = doc.lineAt(range.from).from;
    index -= 1;
  }
  return restart;
}

export const latexIgnoredRangesField = StateField.define<LexedLatex>({
  create: (state) => lexLatex(state.doc.toString()),
  update: (lexed, transaction) => {
    if (!transaction.docChanged) return lexed;
    let earliest = Number.POSITIVE_INFINITY;
    let latest = -1;
    transaction.changes.iterChangedRanges((fromA, toA) => {
      if (fromA < earliest) earliest = fromA;
      if (toA > latest) latest = toA;
    });
    if (!Number.isFinite(earliest)) return lexed;

    const previous = lexed.ranges;
    const startDoc = transaction.startState.doc;
    const newDoc = transaction.newDoc;
    const restart = restartOffset(previous, startDoc, earliest);
    const delta = newDoc.length - startDoc.length;
    const keepCount = firstRangeEndingAfter(previous, restart + 1);

    let probe = 0;
    const resumable = (position: number): boolean => {
      const before = position - delta;
      if (before < latest || before > startDoc.length) return false;
      if (before === latest && startDoc.lineAt(before).from !== before) {
        return false;
      }
      while (probe < previous.length && previous[probe].to <= before) {
        probe += 1;
      }
      const range = previous[probe];
      return !range || range.from >= before;
    };

    const merge = (pass: LexPass): LexedLatex => {
      const merged = previous.slice(0, keepCount);
      for (const range of pass.ranges) merged.push(range);
      if (pass.resumedAt === null) return lexedLatex(merged);
      const resume = pass.resumedAt - delta;
      for (
        let index = firstRangeStartingAtOrAfter(previous, resume);
        index < previous.length;
        index += 1
      ) {
        const range = previous[index];
        merged.push({
          ...range,
          from: range.from + delta,
          to: range.to + delta,
        });
      }
      return lexedLatex(merged);
    };

    for (const window of RESCAN_WINDOWS) {
      if (restart + window >= newDoc.length) break;
      probe = firstRangeEndingAfter(previous, latest);
      const pass = lexIgnoredRanges(
        newDoc.sliceString(restart, restart + window),
        restart,
        resumable,
      );
      if (pass.resumedAt !== null && !pass.truncated) return merge(pass);
    }

    probe = firstRangeEndingAfter(previous, latest);
    return merge(
      lexIgnoredRanges(
        newDoc.sliceString(restart),
        restart,
        resumable,
      ),
    );
  },
});

export function lexedLatexIn(state: EditorState): LexedLatex {
  const known = state.field(latexIgnoredRangesField, false) ?? lexedDocuments.get(state.doc);
  if (known) return known;
  const lexed = lexLatex(state.doc.toString());
  lexedDocuments.set(state.doc, lexed);
  return lexed;
}

export function latexIgnoredRangesIn(
  state: EditorState,
): LatexIgnoredRange[] {
  return lexedLatexIn(state).ignored;
}

export function latexIgnoredInPaper(state: EditorState, from = 0, to = state.doc.length): LatexIgnoredRange[] {
  return ignoredInPaper(lexedLatexIn(state), (start, end) => state.sliceDoc(start, end), { from, to });
}

function firstRangeEndingAfter(
  ranges: readonly Span[],
  position: number,
): number {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].to < position) low = middle + 1;
    else high = middle;
  }
  return low;
}

function firstRangeStartingAtOrAfter(
  ranges: readonly Span[],
  position: number,
): number {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].from < position) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function inLatexIgnoredRegion(
  state: EditorState,
  position: number,
  closedOnly = false,
): boolean {
  const ranges = latexIgnoredRangesIn(state);
  for (
    let index = firstRangeEndingAfter(ranges, position);
    index < ranges.length;
    index += 1
  ) {
    const range = ranges[index];
    if (range.from >= position) return false;
    if (!positionIsIgnored(range, position)) continue;
    return !closedOnly || !leavesBlockOpen(range, (from, to) => state.sliceDoc(from, to));
  }
  return false;
}

export function latexMaskedSlice(
  state: EditorState,
  from: number,
  to: number,
): string {
  const text = state.sliceDoc(from, to);
  const ranges = latexIgnoredInPaper(state, state.doc.lineAt(from).from, state.doc.lineAt(to).to);
  let characters: string[] | null = null;
  for (
    let index = firstRangeEndingAfter(ranges, from + 1);
    index < ranges.length;
    index += 1
  ) {
    const range = ranges[index];
    if (range.from >= to) break;
    characters ??= text.split("");
    const start = Math.max(range.from, from);
    const end = Math.min(range.to, to);
    for (let at = start; at < end; at += 1) {
      if (characters[at - from] !== "\n") characters[at - from] = " ";
    }
  }
  return characters ? characters.join("") : text;
}

interface VerbatimBody extends Span {
  name: string;
}

export function verbatimBody(
  doc: Text,
  { from, to, kind, complete, openingLength }: LatexIgnoredRange,
): VerbatimBody | null {
  if (kind !== "verbatim-environment" || openingLength === undefined) return null;
  const opening = doc.sliceString(from, from + openingLength);
  const name = opening.slice(opening.indexOf("{") + 1, -1);
  return { name, from: from + openingLength, to: complete ? to - environmentEnding(name).length : to };
}

const LITERAL_AFTER_THE_NAME = new Set(["verbatim", "verbatim*", "comment"]);
const LEXICAL_CHARACTER = /[\\%{}[\]()]|\n[ \t]*\n/g;

function verbatimArgumentsEnd(text: string, start: number): number {
  let cursor = start;
  while (cursor < text.length) {
    const next = skipInlineWhitespace(text, cursor);
    const ch = text[next];
    if (ch !== "[" && ch !== "{") break;
    const end = latexBalancedGroupEnd(text, next, ch, ch === "[" ? "]" : "}");
    if (end === null) break;
    cursor = end;
  }
  return cursor;
}

function opaqueSpan(doc: Text, range: LatexIgnoredRange): Span {
  const body = verbatimBody(doc, range);
  if (!body || LITERAL_AFTER_THE_NAME.has(body.name)) return body ?? range;
  const head = verbatimArgumentsEnd(doc.sliceString(body.from, doc.lineAt(body.from).to), 0);
  return { from: body.from + head, to: body.to };
}

function* opaqueSpans(state: EditorState, from: number, to: number): Generator<Span, null> {
  const ranges = latexIgnoredRangesIn(state);
  for (let next = firstRangeEndingAfter(ranges, from + 1); next < ranges.length && ranges[next].from < to; next += 1) {
    if (ranges[next].kind !== "comment") yield opaqueSpan(state.doc, ranges[next]);
  }
  return null;
}

export const PARAGRAPH_BREAK = "\n";
const ESCAPE_OR_BRACKET = /\\.|[{}[\]()]/gsu;

function visitUrlBrackets(
  text: string,
  command: number,
  { from, to }: Span,
  visit: (bracket: string, at: number) => boolean,
): boolean {
  const options = command + 1;
  for (const { 0: found, index } of text.slice(options, from).matchAll(ESCAPE_OR_BRACKET)) {
    if (!found.startsWith("\\") && visit(found, options + index)) return true;
  }
  return visit("{", from) || visit("}", to);
}

export function scanLatexBrackets(
  state: EditorState,
  from: number,
  to: number,
  visit: (bracket: string, at: number) => boolean,
): void {
  const text = state.sliceDoc(from, to);
  const spans = opaqueSpans(state, from, to);
  const visitInText = (bracket: string, index: number) => visit(bracket, from + index);
  let opaque = spans.next().value;
  LEXICAL_CHARACTER.lastIndex = 0;
  for (let match = LEXICAL_CHARACTER.exec(text); match; match = LEXICAL_CHARACTER.exec(text)) {
    const { 0: character, index } = match;
    if (opaque && from + index >= opaque.from) {
      LEXICAL_CHARACTER.lastIndex = Math.max(index, opaque.to - from);
      opaque = spans.next().value;
    } else if (character === "%") {
      LEXICAL_CHARACTER.lastIndex = lineEnd(text, index);
    } else if (character === "\\") {
      const url = latexUrlArgument(text, index);
      if (url && visitUrlBrackets(text, index, url, visitInText)) return;
      LEXICAL_CHARACTER.lastIndex = url ? url.to + 1 : index + 2;
    } else if (visitInText(character.charAt(0), index)) {
      return;
    }
  }
}

export type LatexMathDelimiter = "$" | "\\(" | "\\[" | "env";

export interface LatexMathContext {
  inMath: boolean;
  delimiter: LatexMathDelimiter | null;
  from: number | null;
  width: number;
}

type MathToken = LatexMathDelimiter | "$$";

const INLINE_MATH_TOKEN = String.raw`\(` as MathToken;
const DISPLAY_MATH_TOKEN = String.raw`\[` as MathToken;

interface OpenMath {
  token: MathToken;
  at: number;
  width: number;
}

const MATH_CONTEXT_WINDOW = 2 * 1024;

const MATH_ENVIRONMENTS = new Set([
  "equation",
  "equation*",
  "displaymath",
  "align",
  "align*",
  "alignat",
  "alignat*",
  "flalign",
  "flalign*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "eqnarray",
  "eqnarray*",
  "math",
  "split",
  "aligned",
  "gathered",
  "cases",
  "array",
  "matrix",
  "pmatrix",
  "bmatrix",
  "Bmatrix",
  "vmatrix",
  "Vmatrix",
  "smallmatrix",
  "alignedat",
  "alignedat*",
  "xalignat",
  "xalignat*",
  "xxalignat",
  "xxalignat*",
  "multlined",
  "multlined*",
  "subarray",
  "cases*",
  "dcases",
  "dcases*",
  "rcases",
  "rcases*",
  "drcases",
  "drcases*",
  "numcases",
  "subnumcases",
  "IEEEeqnarray",
  "IEEEeqnarray*",
  "matrix*",
  "pmatrix*",
  "bmatrix*",
  "Bmatrix*",
  "vmatrix*",
  "Vmatrix*",
  "smallmatrix*",
]);

function mathEnvironmentStep(
  text: string,
  cursor: number,
  stack: OpenMath[],
): number {
  const commandEnd = latexCommandEnd(text, cursor);
  const command = text.slice(cursor + 1, commandEnd);
  if (command !== "begin" && command !== "end") return commandEnd;
  const environment = simpleBracedValue(text, commandEnd);
  if (!environment || !MATH_ENVIRONMENTS.has(environment.value.trim())) {
    return commandEnd;
  }
  if (command === "begin") {
    stack.push({
      token: "env",
      at: cursor,
      width: environment.to - cursor,
    });
  } else if (stack.at(-1)?.token === "env") {
    stack.pop();
  }
  return environment.to;
}

function mathBackslashStep(
  text: string,
  cursor: number,
  stack: OpenMath[],
): number {
  const next = text[cursor + 1];
  if (next === "(" || next === "[") {
    stack.push({
      token: next === "(" ? INLINE_MATH_TOKEN : DISPLAY_MATH_TOKEN,
      at: cursor,
      width: 2,
    });
    return cursor + 2;
  }
  if (next === ")" || next === "]") {
    const opener = next === ")" ? String.raw`\(` : String.raw`\[`;
    if (stack.at(-1)?.token === opener) stack.pop();
    return cursor + 2;
  }
  if (commandCharacter(next)) return mathEnvironmentStep(text, cursor, stack);
  return cursor + 2;
}

function mathDollarStep(
  text: string,
  cursor: number,
  stack: OpenMath[],
): number {
  const doubled = text[cursor + 1] === "$";
  const open = stack.at(-1);
  if (open && (open.token === "$" || open.token === "$$")) {
    stack.pop();
    return cursor + (open.token === "$$" && doubled ? 2 : 1);
  }
  const token: MathToken = doubled ? "$$" : "$";
  stack.push({ token, at: cursor, width: token.length });
  return cursor + token.length;
}

function mathNewlineStep(
  text: string,
  cursor: number,
  stack: OpenMath[],
): number {
  let scan = cursor + 1;
  while (inlineWhitespace(text[scan])) scan += 1;
  if (text[scan] === "\n") stack.length = 0;
  return cursor + 1;
}

function openMathTokens(text: string): OpenMath[] {
  const stack: OpenMath[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const character = text[cursor];
    if (character === "\\") {
      cursor = mathBackslashStep(text, cursor, stack);
    } else if (character === "$") {
      cursor = mathDollarStep(text, cursor, stack);
    } else if (character === "\n") {
      cursor = mathNewlineStep(text, cursor, stack);
    } else {
      cursor += 1;
    }
  }

  return stack;
}

export function mathContextAt(
  state: EditorState,
  pos: number,
): LatexMathContext {
  return mathContextInRange(state, Math.max(0, pos - MATH_CONTEXT_WINDOW), pos);
}

export function mathContextInRange(
  state: EditorState,
  from: number,
  pos: number,
  masked: string = latexMaskedSlice(state, from, pos),
): LatexMathContext {
  const stack = openMathTokens(masked);
  const open = stack.at(-1);
  if (!open) return { inMath: false, delimiter: null, from: null, width: 0 };
  return {
    inMath: true,
    delimiter: open.token === "$$" ? "$" : open.token,
    from: open.at + from,
    width: open.width,
  };
}
