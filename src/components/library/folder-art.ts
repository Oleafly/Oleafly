import type { FolderLook, FolderShape } from "@/lib/folder-look";

export interface CoverSpot {
  width: number;
  height: number;
  nameHeight?: number;
  rest: string;
  open: string;
}

export const MAX_FOLDER_COVERS = 5;
export const FOLDER_WIDTH = 178;
export const FRONT_TOP = 126;
export const FOLDER_BOX = "0 0 178 230.3";
export const FOLDER_BACK =
  "M0 8a8 8 0 0 1 8-8h52c4 0 7 1.6 9.6 4.6l4.8 5.6C76.6 12.7 79 14 83 14h87a8 8 0 0 1 8 8v200.3a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8z";
export const CURVED_FRONT =
  "M0 116a8 8 0 0 1 8-8h14c10 0 15 3.5 22 9.5 11 9.5 25 15.5 45 15.5s34-6 45-15.5c7-6 12-9.5 22-9.5h14a8 8 0 0 1 8 8v106.3a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8z";

const STACK_BOTTOM = 216;
const STACK_INSETS: readonly (readonly number[])[] = [
  [],
  [8],
  [8, 13],
  [8, 12, 16],
  [8, 11, 14, 17],
  [8, 10.5, 13, 15.5, 18],
];
type StackTops = readonly (readonly number[])[];

const STACK_TOPS: Record<"plain" | "named", StackTops> = {
  plain: [[], [36], [56, 30], [70, 46, 26], [78, 57, 39, 24], [82, 64, 48, 34, 21]],
  named: [[], [36], [58, 30], [78, 52, 26], [86, 65, 44, 23], [89, 72, 55, 38, 21]],
};
const STACK_OPEN_TOPS: Record<"plain" | "named", StackTops> = {
  plain: [[], [28], [52, 22], [66, 40, 17], [75, 54, 33, 14], [79, 60, 41, 23, 5]],
  named: [[], [29], [54, 23], [74, 46, 18], [83, 60, 37, 14], [86, 67, 48, 29, 10]],
};

const SPINE_BOTTOM = 214;
const SPINE_WIDTH = 30.8;
const SPINE_STEP = 31.8;
const SPINE_LIFT = 7;
const LEAN_SHIFT = 9;
const FROST_SOFTNESS = 6;
const SPINE_TOPS: Record<FolderShape, readonly number[]> = {
  curved: [20, 31, 23, 28, 17],
  flat: [25, 36, 21, 31, 27],
};
const SPINE_NAME_ENDS: Record<FolderShape, readonly number[]> = {
  curved: [109, 120, 131, 121, 109],
  flat: [126, 126, 126, 126, 126],
};

function placed(x: number, y: number, angle = 0): string {
  return `translate(${x}px, ${y}px) rotate(${angle}deg)`;
}

function stackSpot(look: FolderLook, count: number, index: number): CoverSpot {
  const inset = STACK_INSETS[count][index];
  const tops = look.folderProjectNames ? "named" : "plain";
  const top = STACK_TOPS[tops][count][index];
  return {
    width: FOLDER_WIDTH - 2 * inset,
    height: STACK_BOTTOM - top,
    rest: placed(inset, top),
    open: placed(inset, STACK_OPEN_TOPS[tops][count][index]),
  };
}

interface Span {
  left: number;
  right: number;
}

function leansAt(count: number, index: number): boolean {
  return count > 1 && count < MAX_FOLDER_COVERS && index === count - 1;
}

function spineLeft(count: number, index: number): number {
  return 10 + index * SPINE_STEP + (leansAt(count, index) ? 16 : 0);
}

function spineSpot(look: FolderLook, count: number, index: number): CoverSpot {
  const top = SPINE_TOPS[look.folderShape][index];
  const left = spineLeft(count, index);
  const angle = leansAt(count, index) ? -7 : 0;
  return {
    width: SPINE_WIDTH,
    height: SPINE_BOTTOM - top,
    nameHeight: SPINE_NAME_ENDS[look.folderShape][index] - top - 21,
    rest: placed(left, top, angle),
    open: placed(left, top - SPINE_LIFT, angle),
  };
}

export function coverSpots(look: FolderLook, count: number): CoverSpot[] {
  const shown = Math.min(count, MAX_FOLDER_COVERS);
  const spot = look.folderContents === "stacked" ? stackSpot : spineSpot;
  return Array.from({ length: shown }, (_, index) => spot(look, shown, index));
}

function spansBehindFront(look: FolderLook, count: number): Span[] {
  if (count === 0) return [];
  if (look.folderContents === "stacked") {
    const inset = STACK_INSETS[count][0];
    return [{ left: inset, right: FOLDER_WIDTH - inset }];
  }
  return Array.from({ length: count }, (_, index) => {
    const left = spineLeft(count, index) - (leansAt(count, index) ? LEAN_SHIFT : 0);
    return { left, right: left + SPINE_WIDTH };
  });
}

export function frostedColors(look: FolderLook, back: string, covers: readonly string[]): string {
  const spans = spansBehindFront(look, covers.length);
  const bands = [{ color: back, end: spans[0]?.left ?? FOLDER_WIDTH }];
  spans.forEach(({ right }, index) => {
    const next = spans[index + 1]?.left;
    if (next !== undefined && next - right < 2 * FROST_SOFTNESS) {
      bands.push({ color: covers[index], end: (right + next) / 2 });
      return;
    }
    bands.push({ color: covers[index], end: right }, { color: back, end: next ?? FOLDER_WIDTH });
  });
  const stops = bands.flatMap(({ color, end }, index) => {
    const after = bands[index + 1];
    return after ? [`${color} ${end - FROST_SOFTNESS}px`, `${after.color} ${end + FROST_SOFTNESS}px`] : [];
  });
  return `linear-gradient(90deg, ${[`${back} 0`, ...stops, `${back} 100%`].join(", ")})`;
}
