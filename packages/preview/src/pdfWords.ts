import type { PdfTextRun, SynctexRect } from "./pdfController";

export interface PdfWord {
  text: string;
  key: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  line: number;
  joinsNext?: boolean;
  rtl?: boolean;
}

export interface PdfLine {
  page: number;
  top: number;
  bottom: number;
  words: PdfWord[];
}

const UNSPACED = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー`;
export const UNSPACED_CHARACTER = `[${UNSPACED}]`;
const WORD = new RegExp(String.raw`${UNSPACED_CHARACTER}|[^\s${UNSPACED}]+`, "gu");
const ONE_UNSPACED = new RegExp(`^${UNSPACED_CHARACTER}$`, "u");
const SOFT_HYPHEN = /\u00AD/gu;
const TRAILING_HYPHEN = /\p{L}-$/u;
const LOWER_START = /^\p{Ll}/u;
const TRAILING_SPACE = /\s$/u;
const SAME_WORD_GAP = 0.18;
const MEASURE_SIZE = 100;
const LINE_OVERLAP = 0.5;

export function wordKey(text: string): string {
  return text.normalize("NFKC").replaceAll(SOFT_HYPHEN, "");
}

export function unspaced(text: string): boolean {
  return ONE_UNSPACED.test(text);
}

function overlapsLine(line: PdfLine, top: number, bottom: number): boolean {
  const overlap = Math.min(line.bottom, bottom) - Math.max(line.top, top);
  const smaller = Math.min(line.bottom - line.top, bottom - top);
  return smaller > 0 && overlap >= smaller * LINE_OVERLAP;
}

function pushWord(line: PdfLine, word: Omit<PdfWord, "key" | "line">, glue: boolean, index: number) {
  const last = line.words.at(-1);
  if (glue && last && !unspaced(last.text) && !unspaced(word.text)) {
    const right = Math.max(last.x + last.width, word.x + word.width);
    last.text += word.text;
    last.key = wordKey(last.text);
    last.x = Math.min(last.x, word.x);
    last.y = Math.min(last.y, word.y);
    last.height = Math.max(last.height, word.height);
    last.width = right - last.x;
    return;
  }
  line.words.push({ ...word, key: wordKey(word.text), line: index });
}

function usable(run: PdfTextRun): boolean {
  return run.width >= 0 && run.height > 0 && Boolean(run.str);
}

function lineFor(lines: PdfLine[], current: PdfLine | null, page: number, run: PdfTextRun): PdfLine {
  const top = run.top;
  const bottom = run.top + run.height;
  if (current && overlapsLine(current, top, bottom)) {
    current.top = Math.min(current.top, top);
    current.bottom = Math.max(current.bottom, bottom);
    return current;
  }
  const line: PdfLine = { page, top, bottom, words: [] };
  lines.push(line);
  return line;
}

let measurer: OffscreenCanvasRenderingContext2D | null = null;

function measuring(): OffscreenCanvasRenderingContext2D | null {
  if (!measurer && typeof OffscreenCanvas === "function") measurer = new OffscreenCanvas(1, 1).getContext("2d");
  return measurer;
}

function offsetsIn(run: PdfTextRun): (index: number) => number {
  const perChar = run.width / run.str.length;
  const even = (index: number) => index * perChar;
  const context = run.fontFamily ? measuring() : null;
  if (!context) return even;
  context.font = `${MEASURE_SIZE}px ${run.fontFamily}`;
  const total = context.measureText(run.str).width;
  if (!Number.isFinite(total) || total <= 0) return even;
  const scale = run.width / total;
  return (index) => context.measureText(run.str.slice(0, index)).width * scale;
}

function addRunWords(line: PdfLine, run: PdfTextRun, index: number, glueFirst: boolean) {
  const offset = offsetsIn(run);
  let first = true;
  for (const match of run.str.matchAll(WORD)) {
    const start = match.index ?? 0;
    const from = offset(start);
    const to = offset(start + match[0].length);
    const x = run.rtl ? run.x + run.width - to : run.x + from;
    const word = { text: match[0], page: line.page, x, y: run.top, width: to - from, height: run.height };
    pushWord(line, run.rtl ? { ...word, rtl: true } : word, first && start === 0 && glueFirst, index);
    first = false;
  }
}

function gapAfter(previous: PdfTextRun, run: PdfTextRun): number {
  if (!run.rtl) return run.x - (previous.x + previous.width);
  return run.x < previous.x ? previous.x - (run.x + run.width) : Number.POSITIVE_INFINITY;
}

function markHyphenJoins(lines: readonly PdfLine[]) {
  for (let index = 0; index + 1 < lines.length; index += 1) {
    const last = lines[index].words.at(-1);
    const next = lines[index + 1].words[0];
    if (last && next && TRAILING_HYPHEN.test(last.text) && LOWER_START.test(next.text)) last.joinsNext = true;
  }
}

export function pageLines(page: number, runs: readonly PdfTextRun[]): PdfLine[] {
  const lines: PdfLine[] = [];
  let current: PdfLine | null = null;
  let previous: PdfTextRun | null = null;
  let previousSpace = true;
  for (const run of runs) {
    if (usable(run)) {
      const line = lineFor(lines, current, page, run);
      if (line !== current) {
        previous = null;
        previousSpace = true;
      }
      current = line;
      const touching = previous !== null && gapAfter(previous, run) < run.height * SAME_WORD_GAP;
      addRunWords(line, run, lines.length - 1, touching && !previousSpace);
      previous = run;
      previousSpace = TRAILING_SPACE.test(run.str);
    }
    if (run.hasEOL) {
      current = null;
      previousSpace = true;
    }
  }
  const kept = lines.filter((line) => line.words.length > 0);
  markHyphenJoins(kept);
  return kept;
}

function centreIn(word: PdfWord, rect: SynctexRect, slack: number): boolean {
  const x = word.x + word.width / 2;
  const y = word.y + word.height / 2;
  return (
    rect.page === word.page &&
    x >= rect.x - slack &&
    x <= rect.x + rect.width + slack &&
    y >= rect.y - slack &&
    y <= rect.y + rect.height + slack
  );
}

export function wordInRects(word: PdfWord, rects: readonly SynctexRect[], slack = 1): boolean {
  return rects.some((rect) => centreIn(word, rect, slack));
}

export function wordRect(word: PdfWord): SynctexRect {
  return { page: word.page, x: word.x, y: word.y, width: word.width, height: word.height };
}

function gapBetween(a: SynctexRect, b: PdfWord): number {
  return Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
}

export function mergeWordRects(words: readonly PdfWord[]): SynctexRect[] {
  const rects: SynctexRect[] = [];
  let open: (SynctexRect & { line: number }) | null = null;
  for (const word of words) {
    if (open?.page === word.page && open.line === word.line && gapBetween(open, word) < word.height) {
      const right = Math.max(open.x + open.width, word.x + word.width);
      const top = Math.min(open.y, word.y);
      const bottom = Math.max(open.y + open.height, word.y + word.height);
      open.x = Math.min(open.x, word.x);
      open.width = right - open.x;
      open.y = top;
      open.height = bottom - top;
      continue;
    }
    if (open) rects.push({ page: open.page, x: open.x, y: open.y, width: open.width, height: open.height });
    open = { ...wordRect(word), line: word.line };
  }
  if (open) rects.push({ page: open.page, x: open.x, y: open.y, width: open.width, height: open.height });
  return rects;
}
