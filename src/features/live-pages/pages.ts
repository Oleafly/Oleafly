import { pdfCanvasContext } from "@oleafly/preview/pdfDocumentOptions";
import type { LiveDrawing, LiveFrame, LivePageInfo, LiveRaster } from "./frame";

interface Drawn {
  readonly canvas: HTMLCanvasElement;
  readonly scale: number;
}

function paint(canvas: HTMLCanvasElement, { pixels, width, height, at }: LiveRaster): void {
  if (width === 0 || height === 0) return;
  pdfCanvasContext(canvas)?.putImageData(new ImageData(pixels, width, height), at?.[0] ?? 0, at?.[1] ?? 0);
}

/** The drawn pages. The engine sends a page whole once, then only what changed on it. */
export class LivePages {
  private readonly drawn = new Map<number, Drawn>();
  private readonly watchers = new Map<number, Set<() => void>>();

  canvasOf(index: number): HTMLCanvasElement | null {
    return this.drawn.get(index)?.canvas ?? null;
  }

  watch(index: number, changed: () => void): () => void {
    const watchers = this.watchers.get(index) ?? new Set();
    watchers.add(changed);
    this.watchers.set(index, watchers);
    return () => {
      watchers.delete(changed);
      if (watchers.size === 0) this.watchers.delete(index);
    };
  }

  /** Draws what a frame brought, and drops pages it changed without drawing them. */
  apply(frame: LiveFrame, scale: number): void {
    if (!frame.published) return;
    const painted = new Set(frame.rasters.map(({ index }) => index));
    for (const index of frame.changed) {
      if (!painted.has(index)) this.drop(index);
    }
    for (const index of [...this.drawn.keys()]) {
      if (index >= frame.pageCount) this.drop(index);
    }
    this.draw(frame.rasters, scale);
  }

  draw(drawings: readonly LiveDrawing[], scale: number): void {
    for (const raster of drawings) {
      if ("canvas" in raster) {
        this.drawn.set(raster.index, { canvas: raster.canvas, scale });
        this.tell(raster.index);
        continue;
      }
      const held = this.drawn.get(raster.index);
      if (raster.at) {
        if (held?.scale === scale) paint(held.canvas, raster);
        else this.drop(raster.index);
        continue;
      }
      const canvas = document.createElement("canvas");
      canvas.width = raster.width;
      canvas.height = raster.height;
      paint(canvas, raster);
      this.drawn.set(raster.index, { canvas, scale });
      this.tell(raster.index);
    }
  }

  holds(index: number, scale: number): boolean {
    return this.drawn.get(index)?.scale === scale;
  }

  held(): number[] {
    return [...this.drawn.keys()];
  }

  /** The pages of a range that have to be drawn to show them at this scale. */
  missing(first: number, last: number, scale: number): number[] {
    const pages: number[] = [];
    for (let index = first; index <= last; index++) {
      if (!this.holds(index, scale)) pages.push(index);
    }
    return pages;
  }

  /** The pages of a range that have no picture at all. */
  blank(first: number, last: number): number[] {
    const pages: number[] = [];
    for (let index = first; index <= last; index++) {
      if (!this.drawn.has(index)) pages.push(index);
    }
    return pages;
  }

  keepOnly(first: number, last: number): void {
    for (const index of [...this.drawn.keys()]) {
      if (index < first || index > last) this.drop(index);
    }
  }

  clear(): void {
    for (const index of [...this.drawn.keys()]) this.drop(index);
  }

  private drop(index: number): void {
    const held = this.drawn.get(index);
    if (!held) return;
    this.drawn.delete(index);
    this.tell(index);
  }

  private tell(index: number): void {
    for (const changed of this.watchers.get(index) ?? []) changed();
  }
}

/** The page list after a frame, the same array when nothing about it changed. */
export function pagesAfter(pages: readonly LivePageInfo[], frame: LiveFrame): readonly LivePageInfo[] {
  if (!frame.published || (frame.pages.length === 0 && frame.pageCount === pages.length)) return pages;
  const next = pages.slice(0, frame.pageCount);
  for (const page of frame.pages) next[page.index] = page;
  return next;
}
