import type { LineChange } from "@oleafly/editor";
import { minimalReplacement } from "@oleafly/editor/minimal-replacement";
import { commonAffixBounds, type MyersEdit, myersEditScript } from "./myers-diff";

interface Hunk {
  oldFrom: number;
  oldTo: number;
  newFrom: number;
  newTo: number;
}

interface Landmark {
  old: number;
  now: number;
}

type Lines = readonly string[];

const EDIT_WORK = 100_000;
const MAX_SLIDE = 100;
const MAX_PAIRINGS = 2_500;
const BUCKETS = 256;
const MISSING = -1;
const REPEATED = -2;
const LINE_BREAK = /\r\n?|\n/u;
const WORDS = /[\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]/gu;
const NESTING = /\\(?:(begin)|(end))\b|\\.|([([{])|([)\]}])/gu;

export function linesOf(text: string): string[] {
  return text.split(LINE_BREAK);
}

function addScript(hunks: Hunk[], script: readonly MyersEdit[], oldAt: number, newAt: number): void {
  let open: Hunk | null = null;
  for (const { kind, oldStart, newStart, length } of script) {
    if (kind === "same") {
      open = null;
      continue;
    }
    if (!open) {
      const [old, now] = [oldAt + oldStart, newAt + newStart];
      open = { oldFrom: old, oldTo: old, newFrom: now, newTo: now };
      hunks.push(open);
    }
    if (kind === "del") open.oldTo += length;
    else open.newTo += length;
  }
}

function risingBy(landmarks: readonly Landmark[]): Landmark[] {
  const tails: number[] = [];
  const previous: number[] = [];
  for (const [index, { now }] of landmarks.entries()) {
    let [low, high] = [0, tails.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (landmarks[tails[middle]].now < now) low = middle + 1;
      else high = middle;
    }
    previous.push(low > 0 ? tails[low - 1] : MISSING);
    tails[low] = index;
  }
  const rising: Landmark[] = [];
  for (let at = tails.at(-1) ?? MISSING; at !== MISSING; at = previous[at]) rising.push(landmarks[at]);
  return rising.reverse();
}

function sharedLandmarks(before: Lines, after: Lines): Landmark[] {
  const places = new Map<string, Landmark>();
  for (const [index, line] of before.entries()) {
    const place = places.get(line);
    if (place) place.old = REPEATED;
    else places.set(line, { old: index, now: MISSING });
  }
  for (const [index, line] of after.entries()) {
    const place = places.get(line);
    if (place) place.now = place.now === MISSING ? index : REPEATED;
  }
  return risingBy([...places.values()].filter(({ old, now }) => old >= 0 && now >= 0));
}

function addHunks(hunks: Hunk[], before: Lines, after: Lines, oldAt: number, newAt: number): void {
  const { prefix, oldEnd, newEnd } = commonAffixBounds(before, after);
  if (prefix === oldEnd && prefix === newEnd) return;
  const [old, now] = [before.slice(prefix, oldEnd), after.slice(prefix, newEnd)];
  const [oldFrom, newFrom] = [oldAt + prefix, newAt + prefix];
  const script = myersEditScript(old, now, EDIT_WORK);
  if (script) {
    addScript(hunks, script, oldFrom, newFrom);
    return;
  }
  const landmarks = sharedLandmarks(old, now);
  if (landmarks.length === 0) {
    hunks.push({ oldFrom, oldTo: oldFrom + old.length, newFrom, newTo: newFrom + now.length });
    return;
  }
  let from: Landmark = { old: 0, now: 0 };
  for (const to of [...landmarks, { old: old.length, now: now.length }]) {
    if (to.old > from.old || to.now > from.now) {
      addHunks(hunks, old.slice(from.old, to.old), now.slice(from.now, to.now), oldFrom + from.old, newFrom + from.now);
    }
    from = { old: to.old + 1, now: to.now + 1 };
  }
}

function findHunks(before: Lines, after: Lines): Hunk[] {
  const hunks: Hunk[] = [];
  addHunks(hunks, before, after, 0, 0);
  return hunks;
}

function nestingOf(line: string): number {
  let depth = 0;
  for (const [, begin, end, open, close] of line.matchAll(NESTING)) {
    if (begin || open) depth += 1;
    else if (end || close) depth -= 1;
  }
  return depth;
}

function outermostShift(lines: Lines, from: number, to: number, first: number, last: number): number {
  let best = 0;
  let lowest = 0;
  let depth = 0;
  for (let shift = 1; shift <= MAX_SLIDE; shift += 1) {
    if (to + shift > last || lines[from + shift - 1] !== lines[to + shift - 1]) break;
    depth += nestingOf(lines[from + shift - 1]);
    if (depth <= lowest) [best, lowest] = [shift, depth];
  }
  depth = 0;
  for (let shift = 1; shift <= MAX_SLIDE; shift += 1) {
    if (from - shift < first || lines[from - shift] !== lines[to - shift]) break;
    depth -= nestingOf(lines[from - shift]);
    if (depth < lowest) [best, lowest] = [-shift, depth];
  }
  return best;
}

interface Side {
  from: number;
  to: number;
}

const oldSide = ({ oldFrom, oldTo }: Hunk): Side => ({ from: oldFrom, to: oldTo });
const newSide = ({ newFrom, newTo }: Hunk): Side => ({ from: newFrom, to: newTo });

function settleHunks(hunks: readonly Hunk[], before: Lines, after: Lines): void {
  for (const [index, hunk] of hunks.entries()) {
    const grows = hunk.oldFrom === hunk.oldTo;
    if (!grows && hunk.newFrom !== hunk.newTo) continue;
    const lines = grows ? after : before;
    const sideOf = grows ? newSide : oldSide;
    const { from, to } = sideOf(hunk);
    const first = index > 0 ? sideOf(hunks[index - 1]).to + 1 : 0;
    const last = index + 1 < hunks.length ? sideOf(hunks[index + 1]).from - 1 : lines.length;
    const shift = outermostShift(lines, from, to, first, last);
    hunk.oldFrom += shift;
    hunk.oldTo += shift;
    hunk.newFrom += shift;
    hunk.newTo += shift;
  }
}

interface Fingerprint {
  counts: Uint16Array;
  size: number;
}

function fingerprint(line: string): Fingerprint {
  const counts = new Uint16Array(BUCKETS);
  let previous = 0;
  for (let index = 0; index < line.length; index += 1) {
    const code = line.codePointAt(index) ?? 0;
    counts[(previous * 31 + code) % BUCKETS] += 1;
    previous = code;
  }
  return { counts, size: line.length };
}

function likeness(left: Fingerprint, right: Fingerprint): number {
  const size = left.size + right.size;
  if (size === 0) return 0;
  let shared = 0;
  for (let bucket = 0; bucket < BUCKETS; bucket += 1) shared += Math.min(left.counts[bucket], right.counts[bucket]);
  return (2 * shared) / size;
}

function partnersInOrder(few: Lines, many: Lines): number[] {
  if (few.length === 0 || few.length === many.length || few.length * many.length > MAX_PAIRINGS) {
    return few.map((_, index) => index);
  }
  const candidates = many.map((line) => fingerprint(line));
  const width = many.length + 1;
  const best = new Float64Array((few.length + 1) * width);
  for (const [row, line] of few.entries()) {
    const print = fingerprint(line);
    for (let column = row; column < many.length; column += 1) {
      const paired = best[row * width + column] + likeness(print, candidates[column]);
      const skipped = column > row ? best[(row + 1) * width + column] : MISSING;
      best[(row + 1) * width + column + 1] = Math.max(paired, skipped);
    }
  }
  const partners: number[] = [];
  let column = many.length;
  for (let row = few.length; row > 0; row -= 1) {
    while (column > row && best[row * width + column] === best[row * width + column - 1]) column -= 1;
    column -= 1;
    partners.push(column);
  }
  return partners.reverse();
}

type Change = { -readonly [Key in keyof LineChange]: LineChange[Key] };

function addChange(changes: Change[], kind: LineChange["kind"], line: number, lines: number): void {
  const last = changes.at(-1);
  if (kind !== "deleted" && last?.kind === kind && last.line + last.lines === line) last.lines += lines;
  else changes.push({ kind, line, lines });
}

function describeGrowth(changes: Change[], old: Lines, now: Lines, at: number): void {
  const modified = new Set(partnersInOrder(old, now));
  for (const index of now.keys()) addChange(changes, modified.has(index) ? "modified" : "added", at + index + 1, 1);
}

function describeLoss(changes: Change[], old: Lines, now: Lines, at: number): void {
  let kept = 0;
  for (const [index, partner] of partnersInOrder(now, old).entries()) {
    if (partner > kept) addChange(changes, "deleted", at + index, partner - kept);
    addChange(changes, "modified", at + index + 1, 1);
    kept = partner + 1;
  }
  if (old.length > kept) addChange(changes, "deleted", at + now.length, old.length - kept);
}

function withoutBlank(lines: Lines, other: Lines): Lines {
  return lines.length === 1 && lines[0] === "" && other.at(-1) !== "" ? [] : lines;
}

export function lineChanges(before: Lines, after: Lines): LineChange[] {
  const [opened, current] = [withoutBlank(before, after), withoutBlank(after, before)];
  const hunks = findHunks(opened, current);
  settleHunks(hunks, opened, current);
  const changes: Change[] = [];
  for (const { oldFrom, oldTo, newFrom, newTo } of hunks) {
    const [old, now] = [opened.slice(oldFrom, oldTo), current.slice(newFrom, newTo)];
    if (old.length <= now.length) describeGrowth(changes, old, now, newFrom);
    else describeLoss(changes, old, now, newFrom);
  }
  return changes;
}

export function withOthersEdits(opened: string, before: string, after: string): string {
  if (before === after) return opened;
  if (opened === before) return after;
  const [base, mine, theirs] = [linesOf(opened), linesOf(before), linesOf(after)];
  const own = findHunks(base, mine);
  const merged: Lines[] = [];
  let copied = 0;
  let passed = 0;
  for (const { oldFrom, oldTo, newFrom, newTo } of findHunks(mine, theirs)) {
    while (passed < own.length && own[passed].newTo <= oldFrom) passed += 1;
    if (passed < own.length && own[passed].newFrom < oldTo) continue;
    const last = own[passed - 1];
    const offset = last ? last.oldTo - last.newTo : 0;
    merged.push(base.slice(copied, oldFrom + offset), theirs.slice(newFrom, newTo));
    copied = oldTo + offset;
  }
  if (merged.length === 0) return opened;
  return [...merged, base.slice(copied)].flat().join("\n");
}

interface TextChange extends Side {
  insert: string;
}

function startsOf(parts: readonly string[]): number[] {
  const starts = [0];
  for (const [index, part] of parts.entries()) starts.push(starts[index] + part.length);
  return starts;
}

function wordsIn(text: string): string[] {
  return text.match(WORDS) ?? [];
}

function wholeLinesIn(text: string): string[] {
  return text.split("\n").slice(0, -1).map((line) => `${line}\n`);
}

function changesBy(partsIn: (text: string) => string[], before: string, { from, to, insert }: TextChange): TextChange[] {
  const old = partsIn(before.slice(from, to));
  const now = partsIn(insert);
  const starts = startsOf(old);
  return findHunks(old, now).map((hunk) => ({
    from: from + starts[hunk.oldFrom],
    to: from + starts[hunk.oldTo],
    insert: now.slice(hunk.newFrom, hunk.newTo).join(""),
  }));
}

function changesInside(before: string, change: TextChange): TextChange[] {
  const words = changesBy(wordsIn, before, change);
  const lost = words.reduce((sum, { from, to }) => sum + to - from, 0);
  const rewritten = lost * 2 > change.to - change.from;
  return (rewritten ? [change] : words).map(({ from, to, insert }) => {
    const least = minimalReplacement(before.slice(from, to), insert);
    return { from: from + least.from, to: from + least.to, insert: least.insert };
  });
}

export function movedEdits<Edit extends Side>(edits: readonly Edit[], before: string, after: string): Edit[] {
  if (before === after) return [...edits];
  const old = `${before}\n`;
  const lines = changesBy(wholeLinesIn, old, { from: 0, to: old.length, insert: `${after}\n` });
  const changes = lines.flatMap((change) => changesInside(old, change));
  return edits.flatMap((edit) => {
    const empty = edit.from === edit.to;
    let shift = 0;
    for (const { from, to, insert } of changes) {
      if (empty ? from > edit.to : from >= edit.to) break;
      if (empty ? to >= edit.from : to > edit.from) return [];
      shift += insert.length - (to - from);
    }
    return [{ ...edit, from: edit.from + shift, to: edit.to + shift }];
  });
}
