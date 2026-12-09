import type { TurnFileState, TurnUnit } from "@/lib/agent-turns";
import type { SynctexForwardHit, SynctexRect } from "@/lib/tauri";
import {
  type ReviewChange,
  type ReviewFile,
  type ReviewTarget,
  sharesTypesetLine,
  sliceUtf16,
  spanLines,
  typesetSource,
  uniqueRects,
  unitAfterLines,
  unitBeforeLines,
} from "./model";

export interface SideMapper {
  lines(path: string, lines: number[]): Promise<SynctexRect[][]>;
}

const MAX_LINES_PER_RANGE = 24;
const MAX_WHOLE_FILE_LINES = 400;

export function sampleLines([first, last]: [number, number]): number[] {
  const count = last - first + 1;
  if (count <= 0) return [];
  if (count <= MAX_LINES_PER_RANGE) return Array.from({ length: count }, (_, index) => first + index);
  const half = MAX_LINES_PER_RANGE / 2;
  return [
    ...Array.from({ length: half }, (_, index) => first + index),
    ...Array.from({ length: half }, (_, index) => last - half + 1 + index),
  ];
}

export function hitBoxes(hit: SynctexForwardHit | null): SynctexRect[] {
  if (!hit) return [];
  const lines = hit.lines?.length ? hit.lines : [hit];
  return lines.map(({ page, x, y, width, height }) => ({ page, x, y, width, height }));
}

export function forwardMapper(
  forward: (path: string, lines: number[]) => Promise<(SynctexForwardHit | null)[]>,
): SideMapper {
  return {
    async lines(path, lines) {
      if (lines.length === 0) return [];
      const hits = await forward(path, lines);
      return lines.map((_, index) => hitBoxes(hits[index] ?? null));
    },
  };
}

export function withFallback(primary: SideMapper | null, fallback: SideMapper): SideMapper {
  if (!primary) return fallback;
  return { lines: (path, lines) => primary.lines(path, lines).catch(() => fallback.lines(path, lines)) };
}

function lineCount(text: string | null): number {
  if (!text) return 0;
  let count = 1;
  for (let index = text.indexOf("\n"); index >= 0; index = text.indexOf("\n", index + 1)) count += 1;
  return text.endsWith("\n") ? count - 1 : count;
}

interface Placement {
  file: ReviewFile;
  unit: TurnUnit | null;
  afterLines: [number, number] | null;
  beforeLines: [number, number] | null;
  after: SynctexRect[];
  before: SynctexRect[];
}

async function lookup(mapper: SideMapper, path: string, ranges: ([number, number] | null)[]) {
  const wanted = [...new Set(ranges.flatMap((range) => (range ? sampleLines(range) : [])))].sort((a, b) => a - b);
  const boxes = await mapper.lines(path, wanted);
  const byLine: Record<number, SynctexRect[]> = Object.fromEntries(wanted.map((line, index) => [line, boxes[index] ?? []]));
  return (range: [number, number] | null) => (range ? uniqueRects(sampleLines(range).flatMap((line) => byLine[line])) : []);
}

function wholeRange(text: string | null, cap: number): [number, number] | null {
  const lines = lineCount(text);
  return lines > 0 ? [1, Math.min(lines, cap)] : null;
}

export async function placeUnits(
  target: ReviewTarget,
  files: readonly ReviewFile[],
  after: SideMapper,
  before: SideMapper,
): Promise<Placement[]> {
  const placed = await Promise.all(
    files.map(async (file): Promise<Placement[]> => {
      const mappable = typesetSource(file.path);
      if (file.change !== "modified") {
        const afterLines = file.change === "added" ? wholeRange(file.after, MAX_WHOLE_FILE_LINES) : null;
        const beforeLines = file.change === "deleted" ? wholeRange(file.before, MAX_WHOLE_FILE_LINES) : null;
        const [afterBoxes, beforeBoxes] = mappable
          ? await Promise.all([lookup(after, file.path, [afterLines]), lookup(before, file.path, [beforeLines])])
          : [() => [], () => []];
        return [
          { file, unit: null, afterLines, beforeLines, after: afterBoxes(afterLines), before: beforeBoxes(beforeLines) },
        ];
      }
      const ranges = file.units.map((unit) => ({
        unit,
        afterLines: unitAfterLines(target, unit),
        beforeLines: unitBeforeLines(target, unit),
      }));
      if (!mappable) {
        return ranges.map((range) => ({ file, ...range, after: [], before: [] }));
      }
      const [afterBoxes, beforeBoxes] = await Promise.all([
        lookup(
          after,
          file.path,
          ranges.map((range) => range.afterLines),
        ),
        lookup(
          before,
          file.path,
          ranges.map((range) => range.beforeLines),
        ),
      ]);
      return ranges.map((range) => ({
        file,
        ...range,
        after: afterBoxes(range.afterLines),
        before: beforeBoxes(range.beforeLines),
      }));
    }),
  );
  return placed.flat();
}

function find(parent: number[], index: number): number {
  let root = index;
  while (parent[root] !== root) root = parent[root];
  let walk = index;
  while (parent[walk] !== root) {
    const next = parent[walk];
    parent[walk] = root;
    walk = next;
  }
  return root;
}

export function stateOf(target: ReviewTarget, units: readonly TurnUnit[], file: TurnFileState): ReviewChange["state"] {
  if (target.kind === "task") return "proposed";
  if (units.length === 0) return file === "undone" || file === "edited" ? file : "applied";
  if (units.some((unit) => unit.state === "edited")) return "edited";
  const undone = units.filter((unit) => unit.state === "undone").length;
  if (undone === units.length) return "undone";
  return undone > 0 ? "partial" : "applied";
}

export function withStates(target: ReviewTarget, changes: readonly ReviewChange[], files: readonly ReviewFile[]): ReviewChange[] {
  return changes.map((change) => {
    const file = files.find((entry) => entry.key === change.fileKey);
    if (!file) return change;
    const units = file.units.filter((unit) => change.unitIds.includes(unit.id));
    if (units.length < change.unitIds.length) return change;
    const state = stateOf(target, units, file.state);
    return state === change.state ? change : { ...change, state };
  });
}

function together(a: Placement, b: Placement): boolean {
  if (a.file.key !== b.file.key || !a.unit || !b.unit) return false;
  if (sharesTypesetLine(a.after, b.after)) return true;
  return a.after.length === 0 && b.after.length === 0 && sharesTypesetLine(a.before, b.before);
}

function groupsOf(placements: readonly Placement[]): Placement[][] {
  const parent = placements.map((_, index) => index);
  for (let left = 0; left < placements.length; left += 1) {
    for (let right = left + 1; right < placements.length; right += 1) {
      if (together(placements[left], placements[right])) parent[find(parent, right)] = find(parent, left);
    }
  }
  const groups = new Map<number, Placement[]>();
  placements.forEach((placement, index) => {
    const root = find(parent, index);
    const group = groups.get(root);
    if (group) group.push(placement);
    else groups.set(root, [placement]);
  });
  return [...groups.values()];
}

function sourceSpan(units: readonly TurnUnit[], before: string | null, after: string | null) {
  if (units.length === 0) return { fromA: 0, toA: before?.length ?? 0, fromB: 0, toB: after?.length ?? 0 };
  return {
    fromA: Math.min(...units.map((unit) => unit.fromA)),
    toA: Math.max(...units.map((unit) => unit.toA)),
    fromB: Math.min(...units.map((unit) => unit.fromB)),
    toB: Math.max(...units.map((unit) => unit.toB)),
  };
}

function changeOf(target: ReviewTarget, group: readonly Placement[]): ReviewChange {
  const file = group[0].file;
  const units = group.flatMap((placement) => (placement.unit ? [placement.unit] : []));
  units.sort((a, b) => a.fromA - b.fromA || a.fromB - b.fromB);
  const afterBoxes = uniqueRects(group.flatMap((placement) => placement.after));
  const beforeBoxes = uniqueRects(group.flatMap((placement) => placement.before));
  const anchor = afterBoxes[0] ?? beforeBoxes[0];
  const { fromA, toA, fromB, toB } = sourceSpan(units, file.before, file.after);
  return {
    key: units.length ? units[0].id : `file:${file.key}`,
    number: 0,
    fileKey: file.key,
    fileIndex: file.index,
    path: file.path,
    unitIds: units.map((unit) => unit.id),
    whole: units.length === 0 ? file.change : null,
    afterLines: group.reduce<[number, number] | null>((span, placement) => spanLines(span, placement.afterLines), null),
    beforeLines: group.reduce<[number, number] | null>((span, placement) => spanLines(span, placement.beforeLines), null),
    afterBoxes,
    beforeBoxes,
    afterWords: [],
    beforeWords: [],
    removedAt: [],
    addedText: "",
    removedText: "",
    beforeSource: sliceUtf16(file.before, fromA, toA),
    afterSource: sliceUtf16(file.after, fromB, toB),
    state: stateOf(target, units, file.state),
    noWordDifference: false,
    page: anchor?.page ?? 0,
    y: anchor?.y ?? 0,
  };
}

export function groupChanges(target: ReviewTarget, placements: readonly Placement[]): ReviewChange[] {
  return groupsOf(placements).map((group) => changeOf(target, group));
}
