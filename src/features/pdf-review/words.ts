import { mergeWordRects, pageLines, type PdfLine, type PdfWord, wordInRects } from "@oleafly/preview/pdfWords";
import type { PdfTextRun } from "@/components/pdf/pdfController";
import type { SynctexRect } from "@/lib/tauri";
import type { AlignLine, AlignResult } from "./align";
import type { ElsewhereChange, ReviewChange, WordRun } from "./model";

export interface WordSource {
  pages: number;
  text(page: number): Promise<PdfTextRun[] | null>;
}

export type Aligner = (before: AlignLine[], after: AlignLine[]) => Promise<AlignResult>;

interface SideText {
  words: PdfWord[];
  lines: AlignLine[];
}

const WINDOW_PADDING = 1;
const ELSEWHERE_CHUNK = 24;
const CARET_WIDTH = 0.5;

type PageCache = Map<number, Promise<PdfLine[]>>;

function linesOf(source: WordSource, page: number, cache: PageCache): Promise<PdfLine[]> {
  let lines = cache.get(page);
  if (!lines) {
    lines = source.text(page).then((runs) => (runs ? pageLines(page, runs) : []));
    cache.set(page, lines);
  }
  return lines;
}

async function sideText(source: WordSource, from: number, to: number, cache: PageCache): Promise<SideText> {
  const first = Math.max(1, from);
  const count = Math.min(source.pages, to) - first + 1;
  const pages = Array.from({ length: Math.max(0, count) }, (_, offset) => first + offset);
  const perPage = await Promise.all(pages.map((page) => linesOf(source, page, cache)));
  const words: PdfWord[] = [];
  const lines: AlignLine[] = [];
  for (const line of perPage.flat()) {
    lines.push({ keys: line.words.map((word) => word.key), joins: line.words.map((word) => word.joinsNext === true) });
    words.push(...line.words);
  }
  return { words, lines };
}

export function pageWindows(ranges: readonly [number, number][], pages: number): [number, number][] {
  const sorted = ranges
    .map(([from, to]) => [Math.max(1, from - WINDOW_PADDING), Math.min(pages, to + WINDOW_PADDING)] as [number, number])
    .filter(([from, to]) => from <= to)
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

function pagesOf(change: ReviewChange): [number, number] | null {
  const pages = [...change.afterBoxes, ...change.beforeBoxes].map((box) => box.page).filter((page) => page > 0);
  if (pages.length === 0) return null;
  return [Math.min(...pages), Math.max(...pages)];
}

function caretAt(word: PdfWord, side: "after" | "before"): SynctexRect {
  return {
    page: word.page,
    x: side === "after" ? word.x + word.width : word.x,
    y: word.y,
    width: CARET_WIDTH,
    height: word.height,
  };
}

function textOf(words: readonly PdfWord[]): string {
  return words
    .map((word) => word.text)
    .join(" ")
    .replaceAll(/-\s(\p{Ll})/gu, "$1");
}

function passage(words: readonly PdfWord[], region: readonly number[], changed: ArrayLike<number>): WordRun[] {
  const flags = region.map((index) => changed[index] === 1);
  region.forEach((index, at) => {
    if (words[index].joinsNext && region[at + 1] === index + 1 && flags[at] !== flags[at + 1]) {
      flags[at] = true;
      flags[at + 1] = true;
    }
  });
  const groups: { words: PdfWord[]; changed: boolean }[] = [];
  region.forEach((index, at) => {
    const last = groups.at(-1);
    if (last?.changed === flags[at]) last.words.push(words[index]);
    else groups.push({ words: [words[index]], changed: flags[at] });
  });
  return groups.map((group) => ({ text: textOf(group.words), changed: group.changed }));
}

function runsOf(indices: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const index of indices) {
    const last = runs.at(-1);
    if (last?.at(-1) === index - 1) last.push(index);
    else runs.push([index]);
  }
  return runs;
}

function beforeToAfter(result: AlignResult): Map<number, number> {
  const map = new Map<number, number>();
  result.afterToBefore.forEach((before, after) => {
    if (before >= 0 && !map.has(before)) map.set(before, after);
  });
  return map;
}

function caretsFor(removedRuns: number[][], before: SideText, after: SideText, inverse: Map<number, number>): SynctexRect[] {
  const carets: SynctexRect[] = [];
  for (const run of removedRuns) {
    const first = run[0];
    const last = run.at(-1) ?? first;
    let anchor: SynctexRect | null = null;
    for (let index = first - 1; index >= 0 && first - index <= 8 && !anchor; index -= 1) {
      const mapped = inverse.get(index);
      if (mapped !== undefined) anchor = caretAt(after.words[mapped], "after");
    }
    for (let index = last + 1; index < before.words.length && index - last <= 8 && !anchor; index += 1) {
      const mapped = inverse.get(index);
      if (mapped !== undefined) anchor = caretAt(after.words[mapped], "before");
    }
    if (anchor) carets.push(anchor);
  }
  return carets;
}

export function lineBoxes(words: readonly PdfWord[]): SynctexRect[] {
  const boxes = new Map<string, SynctexRect>();
  for (const word of words) {
    const key = `${word.page}:${word.line}`;
    const box = boxes.get(key);
    if (!box) {
      boxes.set(key, { page: word.page, x: word.x, y: word.y, width: word.width, height: word.height });
      continue;
    }
    const right = Math.max(box.x + box.width, word.x + word.width);
    const bottom = Math.max(box.y + box.height, word.y + word.height);
    box.x = Math.min(box.x, word.x);
    box.y = Math.min(box.y, word.y);
    box.width = right - box.x;
    box.height = bottom - box.y;
  }
  return [...boxes.values()];
}

function indicesIn(words: readonly PdfWord[], rects: readonly SynctexRect[]): number[] {
  const indices: number[] = [];
  words.forEach((word, index) => {
    if (wordInRects(word, rects)) indices.push(index);
  });
  return indices;
}

function widen(anchors: readonly number[], changed: ArrayLike<number>, length: number): number[] {
  if (anchors.length === 0) return [];
  let low = Math.min(...anchors);
  let high = Math.max(...anchors);
  while (low > 0 && changed[low - 1] === 1) low -= 1;
  while (high + 1 < length && changed[high + 1] === 1) high += 1;
  return Array.from({ length: high - low + 1 }, (_, offset) => low + offset);
}

function narrowed(region: number[], anchors: readonly number[], changed: ArrayLike<number>, length: number): number[] {
  const span = widen(anchors, changed, length);
  if (span.length === 0) return region;
  const low = span[0];
  const high = span.at(-1) ?? low;
  return region.filter((index) => index >= low && index <= high);
}

function regions(
  change: ReviewChange,
  before: SideText,
  after: SideText,
  result: AlignResult,
  inverse: Map<number, number>,
  deriveAfter: boolean,
): { afterRegion: number[]; beforeRegion: number[] } {
  const afterRegion = indicesIn(after.words, change.afterBoxes);
  const beforeAnchors = afterRegion.map((index) => result.afterToBefore[index]).filter((index) => index >= 0);
  if (change.beforeBoxes.length === 0) {
    return { afterRegion, beforeRegion: widen(beforeAnchors, result.beforeChanged, before.words.length) };
  }
  const beforeRegion = indicesIn(before.words, change.beforeBoxes);
  const afterAnchors = beforeRegion.flatMap((index) => {
    const mapped = inverse.get(index);
    return mapped === undefined ? [] : [mapped];
  });
  if (change.afterBoxes.length === 0) {
    const derived = deriveAfter ? widen(afterAnchors, result.afterChanged, after.words.length) : afterRegion;
    return { afterRegion: derived, beforeRegion };
  }
  return {
    afterRegion: narrowed(afterRegion, afterAnchors, result.afterChanged, after.words.length),
    beforeRegion: narrowed(beforeRegion, beforeAnchors, result.beforeChanged, before.words.length),
  };
}

function gapOnLine(word: PdfWord, boxes: readonly SynctexRect[]): number {
  const middle = word.y + word.height / 2;
  let gap = Number.POSITIVE_INFINITY;
  for (const box of boxes) {
    if (box.page !== word.page || middle < box.y - 1 || middle > box.y + box.height + 1) continue;
    gap = Math.min(gap, Math.max(0, box.x - (word.x + word.width), word.x - (box.x + box.width)));
  }
  return gap;
}

function claimed(
  region: readonly number[],
  words: readonly PdfWord[],
  changed: ArrayLike<number>,
  boxes: readonly SynctexRect[],
  others: readonly SynctexRect[],
): number[] {
  const free = (index: number) => {
    const word = words[index];
    if (changed[index] !== 1 || wordInRects(word, others, 2)) return false;
    const other = gapOnLine(word, others);
    return other === Number.POSITIVE_INFINITY || gapOnLine(word, boxes) <= other;
  };
  const taken = new Set(region);
  words.forEach((word, index) => {
    if (!taken.has(index) && free(index) && gapOnLine(word, boxes) < Number.POSITIVE_INFINITY) taken.add(index);
  });
  for (const index of [...taken]) {
    if (changed[index] !== 1) continue;
    for (let next = index + 1; next < words.length && !taken.has(next) && free(next); next += 1) taken.add(next);
    for (let previous = index - 1; previous >= 0 && !taken.has(previous) && free(previous); previous -= 1) taken.add(previous);
  }
  return [...taken].sort((a, b) => a - b);
}

interface OtherBoxes {
  after: readonly SynctexRect[];
  before: readonly SynctexRect[];
}

function otherBoxes(changes: readonly ReviewChange[], key: string): OtherBoxes {
  const others = changes.filter((change) => change.key !== key);
  return { after: others.flatMap((change) => change.afterBoxes), before: others.flatMap((change) => change.beforeBoxes) };
}

function attribute(
  change: ReviewChange,
  before: SideText,
  after: SideText,
  result: AlignResult,
  inverse: Map<number, number>,
  deriveAfter: boolean,
  others: OtherBoxes,
): ReviewChange {
  const found = regions(change, before, after, result, inverse, deriveAfter);
  const afterRegion = claimed(found.afterRegion, after.words, result.afterChanged, change.afterBoxes, others.after);
  const beforeRegion = claimed(found.beforeRegion, before.words, result.beforeChanged, change.beforeBoxes, others.before);
  const removedIndices = beforeRegion.filter((index) => result.beforeChanged[index] === 1);
  const added = afterRegion.filter((index) => result.afterChanged[index] === 1).map((index) => after.words[index]);
  const removed = removedIndices.map((index) => before.words[index]);
  const afterBoxes = change.afterBoxes.length > 0 ? change.afterBoxes : lineBoxes(afterRegion.map((index) => after.words[index]));
  const removedAt = afterBoxes.length > 0 || removed.length > 0 ? caretsFor(runsOf(removedIndices), before, after, inverse) : [];
  const beforeBoxes = change.beforeBoxes.length > 0 ? change.beforeBoxes : lineBoxes(beforeRegion.map((index) => before.words[index]));
  const anchor = afterBoxes[0] ?? removedAt[0] ?? null;
  return {
    ...change,
    afterBoxes,
    beforeBoxes,
    afterWords: mergeWordRects(added),
    beforeWords: mergeWordRects(removed),
    removedAt: added.length > 0 ? removedAt.filter((caret) => !added.some((word) => word.page === caret.page && Math.abs(word.x - caret.x) < 1)) : removedAt,
    addedText: textOf(added),
    removedText: textOf(removed),
    beforeRuns: passage(before.words, beforeRegion, result.beforeChanged),
    afterRuns: passage(after.words, afterRegion, result.afterChanged),
    noWordDifference: (afterBoxes.length > 0 || beforeBoxes.length > 0) && added.length === 0 && removed.length === 0,
    page: anchor?.page ?? change.page,
    y: anchor?.y ?? change.y,
  };
}

interface Sides {
  after: WordSource;
  before: WordSource;
  afterCache: PageCache;
  beforeCache: PageCache;
  align: Aligner;
}

async function alignWindow(sides: Sides, from: number, to: number) {
  const [afterText, beforeText] = await Promise.all([
    sideText(sides.after, from, to, sides.afterCache),
    sideText(sides.before, from, to, sides.beforeCache),
  ]);
  if (afterText.words.length === 0 && beforeText.words.length === 0) return null;
  const result = await sides.align(beforeText.lines, afterText.lines);
  return { afterText, beforeText, result, inverse: beforeToAfter(result) };
}

export async function attachWords(
  changes: readonly ReviewChange[],
  after: WordSource,
  before: WordSource,
  align: Aligner,
  live: () => boolean,
  deriveAfter = false,
): Promise<ReviewChange[]> {
  const ranges = changes.map(pagesOf).filter((range): range is [number, number] => range !== null);
  const windows = pageWindows(ranges, Math.max(after.pages, before.pages));
  const sides: Sides = { after, before, afterCache: new Map(), beforeCache: new Map(), align };
  const updated = new Map<string, ReviewChange>();
  await windows.reduce<Promise<void>>(
    (chain, [from, to]) =>
      chain.then(async () => {
        if (!live()) return;
        const aligned = await alignWindow(sides, from, to);
        if (!aligned) return;
        for (const change of changes) {
          const range = pagesOf(change);
          if (!range || range[0] < from || range[1] > to) continue;
          const others = otherBoxes(changes, change.key);
          updated.set(change.key, attribute(change, aligned.beforeText, aligned.afterText, aligned.result, aligned.inverse, deriveAfter, others));
        }
      }),
    Promise.resolve(),
  );
  if (!live()) return [...changes];
  return changes.map((change) => updated.get(change.key) ?? change);
}

function covered(word: PdfWord, changes: readonly ReviewChange[], side: "after" | "before"): boolean {
  return changes.some((change) =>
    wordInRects(word, side === "after" ? [...change.afterBoxes, ...change.afterWords] : [...change.beforeBoxes, ...change.beforeWords], 2),
  );
}

interface ElsewhereGroup {
  added: PdfWord[];
  removed: PdfWord[];
  carets: SynctexRect[];
}

function changedOutside(text: SideText, changed: Uint8Array, changes: readonly ReviewChange[], side: "after" | "before", to: number): number[] {
  const indices: number[] = [];
  text.words.forEach((_, index) => {
    if (changed[index] === 1) indices.push(index);
  });
  return runsOf(indices)
    .filter((run) => !run.some((index) => covered(text.words[index], changes, side)))
    .flat()
    .filter((index) => text.words[index].page <= to);
}

function elsewhereIn(
  changes: readonly ReviewChange[],
  aligned: { afterText: SideText; beforeText: SideText; result: AlignResult; inverse: Map<number, number> },
  to: number,
): ElsewhereChange[] {
  const { afterText, beforeText, result, inverse } = aligned;
  const groups = new Map<string, ElsewhereGroup>();
  const groupFor = (page: number, line: number) => {
    const key = `${page}:${line}`;
    let group = groups.get(key);
    if (!group) {
      group = { added: [], removed: [], carets: [] };
      groups.set(key, group);
    }
    return group;
  };
  for (const index of changedOutside(afterText, result.afterChanged, changes, "after", to)) {
    const word = afterText.words[index];
    groupFor(word.page, word.line).added.push(word);
  }
  for (const run of runsOf(changedOutside(beforeText, result.beforeChanged, changes, "before", to))) {
    const [caret] = caretsFor([run], beforeText, afterText, inverse);
    if (!caret) continue;
    const anchor = afterText.words.find((word) => word.page === caret.page && Math.abs(word.y - caret.y) < 1);
    const group = groupFor(caret.page, anchor?.line ?? -1);
    group.removed.push(...run.map((index) => beforeText.words[index]));
    group.carets.push(caret);
  }
  return [...groups].flatMap(([key, group]): ElsewhereChange[] => {
    const page = group.added[0]?.page ?? group.carets[0]?.page ?? 0;
    if (page <= 0) return [];
    return [
      {
        key: `elsewhere:${key}`,
        page,
        rects: [...mergeWordRects(group.added), ...group.carets],
        beforePage: group.removed[0]?.page ?? null,
        beforeRects: mergeWordRects(group.removed),
        addedText: textOf(group.added),
        removedText: textOf(group.removed),
      },
    ];
  });
}

export async function findElsewhere(
  changes: readonly ReviewChange[],
  after: WordSource,
  before: WordSource,
  align: Aligner,
  live: () => boolean,
  onProgress?: (done: number, total: number) => void,
): Promise<ElsewhereChange[]> {
  const total = Math.max(after.pages, before.pages);
  const found: ElsewhereChange[] = [];
  const sides: Sides = { after, before, afterCache: new Map(), beforeCache: new Map(), align };
  const starts = Array.from({ length: Math.ceil(total / ELSEWHERE_CHUNK) }, (_, chunk) => 1 + chunk * ELSEWHERE_CHUNK);
  await starts.reduce<Promise<void>>(
    (chain, from) =>
      chain.then(async () => {
        if (!live()) return;
        const to = Math.min(total, from + ELSEWHERE_CHUNK - 1);
        const aligned = await alignWindow(sides, from, to + 1);
        if (aligned) found.push(...elsewhereIn(changes, aligned, to));
        onProgress?.(to, total);
      }),
    Promise.resolve(),
  );
  return found.sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0));
}
