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
}

export interface PdfLine {
  page: number;
  top: number;
  bottom: number;
  words: PdfWord[];
}

const WORD = /\S+/gu;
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

function overlapsLine(line: PdfLine, top: number, bottom: number): boolean {
  const overlap = Math.min(line.bottom, bottom) - Math.max(line.top, top);
  const smaller = Math.min(line.bottom - line.top, bottom - top);
  return smaller > 0 && overlap >= smaller * LINE_OVERLAP;
}

function pushWord(line: PdfLine, word: Omit<PdfWord, "key" | "line">, glue: boolean, index: number) {
  const last = line.words.at(-1);
  if (glue && last) {
    const right = Math.max(last.x + last.width, word.x + word.width);
    last.text += word.text;
    last.key = wordKey(last.text);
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
    const left = offset(start);
    const word = { text: match[0], page: line.page, x: run.x + left, y: run.top, width: offset(start + match[0].length) - left, height: run.height };
    pushWord(line, word, first && start === 0 && glueFirst, index);
    first = false;
  }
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
  let previousEnd: number | null = null;
  let previousSpace = true;
  for (const run of runs) {
    if (usable(run)) {
      const line = lineFor(lines, current, page, run);
      if (line !== current) {
        previousEnd = null;
        previousSpace = true;
      }
      current = line;
      const touching = previousEnd !== null && run.x - previousEnd < run.height * SAME_WORD_GAP;
      addRunWords(line, run, lines.length - 1, touching && !previousSpace);
      previousEnd = run.x + run.width;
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

export function mergeWordRects(words: readonly PdfWord[]): SynctexRect[] {
  const rects: SynctexRect[] = [];
  let open: (SynctexRect & { line: number }) | null = null;
  for (const word of words) {
    if (open?.page === word.page && open.line === word.line && word.x - (open.x + open.width) < word.height) {
      const right = Math.max(open.x + open.width, word.x + word.width);
      const top = Math.min(open.y, word.y);
      const bottom = Math.max(open.y + open.height, word.y + word.height);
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
