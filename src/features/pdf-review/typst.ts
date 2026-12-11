import { pageLines, type PdfLine } from "@oleafly/preview/pdfWords";
import type { SynctexRect } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import type { SideMapper } from "./map";
import { lineBoxes, type WordSource } from "./words";

const MAX_PARAGRAPH_LINES = 40;
const PARAGRAPH_GAP = 0.85;

export function paragraphAt(lines: readonly PdfLine[], point: SynctexRect): SynctexRect[] {
  const centre = point.y + point.height / 2;
  const sorted = [...lines].sort((a, b) => a.top - b.top);
  const start = sorted.findIndex((line) => line.top - 2 <= centre && line.bottom + 2 >= centre);
  if (start < 0) return [point];
  const boxes = lineBoxes(sorted[start].words);
  for (let index = start + 1; index < sorted.length && boxes.length < MAX_PARAGRAPH_LINES; index += 1) {
    const previous = sorted[index - 1];
    const line = sorted[index];
    const height = previous.bottom - previous.top;
    if (line.top - previous.bottom > height * PARAGRAPH_GAP) break;
    boxes.push(...lineBoxes(line.words));
  }
  return boxes;
}

const placedLines = new WeakMap<object, Map<string, SynctexRect>>();

function placedInBuild(): Map<string, SynctexRect> {
  const build = useCompileStore.getState().compiledSources;
  const placed = (build && placedLines.get(build)) ?? new Map<string, SynctexRect>();
  if (build) placedLines.set(build, placed);
  return placed;
}

export function typstMapper(projectId: string, mainDoc: string, source: WordSource | null): SideMapper {
  const pages = new Map<number, Promise<PdfLine[]>>();
  const linesOn = (page: number) => {
    let found = pages.get(page);
    if (!found) {
      found = source ? source.text(page).then((runs) => (runs ? pageLines(page, runs) : [])) : Promise.resolve([]);
      pages.set(page, found);
    }
    return found;
  };
  return {
    async lines(path, lines) {
      const sync = await import("@/features/typst-sync");
      sync.watchTypstSyncProject(projectId);
      const placed = placedInBuild();
      const keyOf = (line: number) => JSON.stringify([projectId, mainDoc, path, line]);
      const unplaced = lines.filter((line) => !placed.has(keyOf(line)));
      let failure: unknown = null;
      if (unplaced.length > 0) {
        const points = await sync.typstForwardLines({ projectId, mainDoc, file: path, lines: unplaced }).catch((error: unknown) => {
          failure = error;
          return [];
        });
        points.forEach((point, index) => {
          if (point) placed.set(keyOf(unplaced[index]), point);
        });
      }
      const boxes = await Promise.all(
        lines.map(async (line) => {
          const point = placed.get(keyOf(line));
          return point ? paragraphAt(await linesOn(point.page), point) : [];
        }),
      );
      if (failure !== null && boxes.every((found) => found.length === 0)) {
        if (failure instanceof Error) throw failure;
        throw new Error(typeof failure === "string" ? failure : "Tinymist placed none of the lines");
      }
      return boxes;
    },
  };
}
