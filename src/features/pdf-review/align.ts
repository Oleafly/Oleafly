import { commonAffixBounds, myersEditScript } from "@/lib/myers-diff";

export interface AlignLine {
  keys: string[];
  joins: boolean[];
}

export interface AlignResult {
  beforeChanged: Uint8Array;
  afterChanged: Uint8Array;
  afterToBefore: Int32Array;
}

const LINE_WORK = 4_000_000;
const WORD_WORK = 1_000_000;
const DASHES = /[-\u2010\u2013\u2014]/gu;
const TRAILING_DASH = /[\p{L}\p{N}][-\u2010\u2013\u2014]$/u;

interface Token {
  key: string;
  words: number[];
}

interface Side {
  lineKeys: string[];
  lineStart: number[];
  wordCount: number;
  keys: string[];
  joins: boolean[];
  breaks: boolean[];
}

function side(lines: readonly AlignLine[]): Side {
  const lineKeys: string[] = [];
  const lineStart: number[] = [];
  const keys: string[] = [];
  const joins: boolean[] = [];
  const breaks: boolean[] = [];
  for (const line of lines) {
    lineStart.push(keys.length);
    lineKeys.push(line.keys.join(" "));
    for (let index = 0; index < line.keys.length; index += 1) {
      keys.push(line.keys[index]);
      joins.push(line.joins[index] === true);
      breaks.push(index === line.keys.length - 1 && TRAILING_DASH.test(line.keys[index]));
    }
  }
  lineStart.push(keys.length);
  return { lineKeys, lineStart, wordCount: keys.length, keys, joins, breaks };
}

function tokens(data: Side, from: number, to: number, whole: ReadonlySet<string>): Token[] {
  const out: Token[] = [];
  let index = from;
  while (index < to) {
    if (index + 1 < to && (data.joins[index] || (data.breaks[index] && whole.has(data.keys[index] + data.keys[index + 1])))) {
      out.push({ key: data.keys[index] + data.keys[index + 1], words: [index, index + 1] });
      index += 2;
      continue;
    }
    out.push({ key: data.keys[index], words: [index] });
    index += 1;
  }
  return out;
}

function markAll(target: Uint8Array, from: number, to: number) {
  for (let index = from; index < to; index += 1) target[index] = 1;
}

function pairTokens(result: AlignResult, before: Token[], after: Token[], offsetBefore: number, offsetAfter: number, length: number) {
  for (let step = 0; step < length; step += 1) {
    const a = before[offsetBefore + step];
    const b = after[offsetAfter + step];
    for (let index = 0; index < b.words.length; index += 1) {
      result.afterToBefore[b.words[index]] = a.words[Math.min(index, a.words.length - 1)];
    }
  }
}

function markTokens(target: Uint8Array, list: readonly Token[]) {
  for (const token of list) for (const word of token.words) target[word] = 1;
}

function undashed(key: string): string {
  return key.replaceAll(DASHES, "");
}

function alignTokens(result: AlignResult, before: Token[], after: Token[]) {
  const broken = new Set([...before, ...after].filter((token) => token.words.length > 1).map((token) => undashed(token.key)));
  const keyOf = ({ key }: Token) => {
    const loose = undashed(key);
    return broken.has(loose) ? loose : key;
  };
  const beforeKeys = before.map(keyOf);
  const afterKeys = after.map(keyOf);
  const bounds = commonAffixBounds(beforeKeys, afterKeys);
  pairTokens(result, before, after, 0, 0, bounds.prefix);
  const tailLength = beforeKeys.length - bounds.oldEnd;
  pairTokens(result, before, after, bounds.oldEnd, bounds.newEnd, tailLength);
  const script = myersEditScript(
    beforeKeys.slice(bounds.prefix, bounds.oldEnd),
    afterKeys.slice(bounds.prefix, bounds.newEnd),
    WORD_WORK,
  );
  if (!script) {
    markTokens(result.beforeChanged, before.slice(bounds.prefix, bounds.oldEnd));
    markTokens(result.afterChanged, after.slice(bounds.prefix, bounds.newEnd));
    return;
  }
  for (const edit of script) {
    const oldStart = bounds.prefix + edit.oldStart;
    const newStart = bounds.prefix + edit.newStart;
    if (edit.kind === "same") pairTokens(result, before, after, oldStart, newStart, edit.length);
    else if (edit.kind === "del") markTokens(result.beforeChanged, before.slice(oldStart, oldStart + edit.length));
    else markTokens(result.afterChanged, after.slice(newStart, newStart + edit.length));
  }
}

function pairLines(result: AlignResult, before: Side, after: Side, beforeLine: number, afterLine: number, count: number) {
  for (let step = 0; step < count; step += 1) {
    const a = before.lineStart[beforeLine + step];
    const b = after.lineStart[afterLine + step];
    const words = after.lineStart[afterLine + step + 1] - b;
    for (let index = 0; index < words; index += 1) result.afterToBefore[b + index] = a + index;
  }
}

export function alignWords(beforeLines: readonly AlignLine[], afterLines: readonly AlignLine[]): AlignResult {
  const before = side(beforeLines);
  const after = side(afterLines);
  const result: AlignResult = {
    beforeChanged: new Uint8Array(before.wordCount),
    afterChanged: new Uint8Array(after.wordCount),
    afterToBefore: new Int32Array(after.wordCount).fill(-1),
  };
  const bounds = commonAffixBounds(before.lineKeys, after.lineKeys);
  pairLines(result, before, after, 0, 0, bounds.prefix);
  pairLines(result, before, after, bounds.oldEnd, bounds.newEnd, before.lineKeys.length - bounds.oldEnd);
  const wholeBefore = new Set(before.keys);
  const wholeAfter = new Set(after.keys);
  const script = myersEditScript(
    before.lineKeys.slice(bounds.prefix, bounds.oldEnd),
    after.lineKeys.slice(bounds.prefix, bounds.newEnd),
    LINE_WORK,
  );
  const replaceWords = (fromLineA: number, toLineA: number, fromLineB: number, toLineB: number) => {
    const fromA = before.lineStart[fromLineA];
    const toA = before.lineStart[toLineA];
    const fromB = after.lineStart[fromLineB];
    const toB = after.lineStart[toLineB];
    if (toA - fromA === 0) {
      markAll(result.afterChanged, fromB, toB);
      return;
    }
    if (toB - fromB === 0) {
      markAll(result.beforeChanged, fromA, toA);
      return;
    }
    alignTokens(result, tokens(before, fromA, toA, wholeAfter), tokens(after, fromB, toB, wholeBefore));
  };
  if (!script) {
    replaceWords(bounds.prefix, bounds.oldEnd, bounds.prefix, bounds.newEnd);
    return result;
  }
  let positionA = bounds.prefix;
  let positionB = bounds.prefix;
  let blockA = -1;
  let blockB = -1;
  const close = () => {
    if (blockA < 0) return;
    replaceWords(blockA, positionA, blockB, positionB);
    blockA = -1;
    blockB = -1;
  };
  for (const edit of script) {
    if (edit.kind === "same") {
      close();
      pairLines(result, before, after, positionA, positionB, edit.length);
      positionA += edit.length;
      positionB += edit.length;
      continue;
    }
    if (blockA < 0) {
      blockA = positionA;
      blockB = positionB;
    }
    if (edit.kind === "del") positionA += edit.length;
    else positionB += edit.length;
  }
  close();
  return result;
}
