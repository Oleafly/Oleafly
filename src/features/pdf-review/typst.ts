import { pageLines, type PdfLine } from "@oleafly/preview/pdfWords";
import { mapPool } from "@/lib/map-pool";
import type { SynctexRect } from "@/lib/tauri";
import type { SideMapper } from "./map";
import type { WordSource } from "./words";

const MAX_PARAGRAPH_LINES = 40;
const PARALLEL_LOOKUPS = 4;
const PARAGRAPH_GAP = 0.85;

function lineBox(line: PdfLine): SynctexRect {
  const first = line.words[0];
  const last = line.words.at(-1) ?? first;
  return { page: line.page, x: first.x, y: line.top, width: last.x + last.width - first.x, height: line.bottom - line.top };
}

export function paragraphAt(lines: readonly PdfLine[], point: SynctexRect): SynctexRect[] {
  const centre = point.y + point.height / 2;
  const sorted = [...lines].sort((a, b) => a.top - b.top);
  const start = sorted.findIndex((line) => line.top - 2 <= centre && line.bottom + 2 >= centre);
  if (start < 0) return [point];
  const boxes = [lineBox(sorted[start])];
  for (let index = start + 1; index < sorted.length && boxes.length < MAX_PARAGRAPH_LINES; index += 1) {
    const previous = sorted[index - 1];
    const line = sorted[index];
    const height = previous.bottom - previous.top;
    if (line.top - previous.bottom > height * PARAGRAPH_GAP) break;
    boxes.push(lineBox(line));
  }
  return boxes;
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
      let failure: unknown = null;
      const boxes = await mapPool(lines, PARALLEL_LOOKUPS, async (line) => {
        const point = await sync.typstForward({ projectId, mainDoc, file: path, line, column: null }).catch((error: unknown) => {
          failure = error;
          return null;
        });
        return point ? paragraphAt(await linesOn(point.page), point) : [];
      });
      if (failure !== null && boxes.every((found) => found.length === 0)) {
        if (failure instanceof Error) throw failure;
        throw new Error(typeof failure === "string" ? failure : "Tinymist placed none of the lines");
      }
      return boxes;
    },
  };
}
