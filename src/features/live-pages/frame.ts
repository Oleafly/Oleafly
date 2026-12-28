export interface LiveLink {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly uri: string | null;
  readonly destination: string | null;
  /** Where the link leads, for an engine that tells right away. */
  readonly spot?: { readonly page: number; readonly y: number };
}

export interface LiveDestination {
  readonly name: string;
  readonly y: number;
}

export interface LivePageInfo {
  readonly index: number;
  /** In PostScript points. */
  readonly width: number;
  readonly height: number;
  readonly links: readonly LiveLink[];
  readonly destinations: readonly LiveDestination[];
}

export interface LiveRaster {
  readonly index: number;
  /** Where the pixels go on the page as last drawn, or null for a whole page. */
  readonly at: readonly [number, number] | null;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray<ArrayBuffer>;
}

/** A page the window drew itself. */
export interface LiveCanvas {
  readonly index: number;
  readonly canvas: HTMLCanvasElement;
}

export type LiveDrawing = LiveRaster | LiveCanvas;

export interface LiveView {
  readonly first: number;
  readonly last: number;
  /** Pixels per PostScript point. */
  readonly scale: number;
}

export interface LivePlace {
  readonly page: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LiveProblem {
  readonly severity: "error" | "warning";
  readonly path: string | null;
  readonly line: number | null;
  readonly message: string;
}

export interface LiveFrame {
  /** False for a run that was cancelled or gave up: keep the pages you have. */
  readonly published: boolean;
  readonly pageCount: number;
  readonly changed: readonly number[];
  readonly pages: readonly LivePageInfo[];
  readonly rasters: readonly LiveDrawing[];
  readonly aborted: string | null;
  readonly tailPending: boolean;
  /** After a full pass: another one would typeset something differently. */
  readonly rerun: boolean | null;
  /** Null when nothing changed since the last frame. */
  readonly problems: readonly LiveProblem[] | null;
  readonly texMs: number;
}

type RasterHead = Omit<LiveRaster, "pixels"> & { readonly bytes: number };
type Reply = ArrayBuffer | Uint8Array | readonly number[];

function bufferOf(reply: Reply): ArrayBuffer {
  if (reply instanceof ArrayBuffer) return reply;
  return Uint8Array.from(reply).buffer;
}

function readReply<T extends { rasters: readonly RasterHead[] }>(
  reply: Reply,
): Omit<T, "rasters"> & { rasters: LiveRaster[] } {
  const buffer = bufferOf(reply);
  const headBytes = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headBytes))) as T;
  let offset = 4 + headBytes;
  const rasters = head.rasters.map(({ bytes, ...raster }) => {
    if (bytes !== raster.width * raster.height * 4) throw new Error(`page ${raster.index} has the wrong pixels`);
    const pixels = new Uint8ClampedArray(buffer, offset, bytes);
    offset += bytes;
    return { ...raster, pixels };
  });
  return { ...head, rasters };
}

export function decodeFrame(reply: Reply): LiveFrame & { readonly rasters: readonly LiveRaster[] } {
  return readReply<Omit<LiveFrame, "rasters"> & { rasters: readonly RasterHead[] }>(reply);
}

export function decodeRasters(reply: Reply): LiveRaster[] {
  return readReply<{ rasters: readonly RasterHead[] }>(reply).rasters;
}
