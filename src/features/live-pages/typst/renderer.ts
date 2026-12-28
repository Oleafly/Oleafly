import type { TypstRenderer } from "typst-renderer-0.15";
import { pdfCanvasContext } from "@oleafly/preview/pdfDocumentOptions";
import { logError } from "@/lib/log";
import { drawStrokes, GlyphOutlines, imagesOn, pagePicture, pictureNeed, readStrokes, topOfPage } from "./page-svg";

type RendererModule = typeof import("typst-renderer-0.15");

/**
 * Tinymist's page data has no version of its own and changed with every
 * release of the renderer, so each Tinymist gets the one it was built with.
 */
const RENDERERS: Record<string, () => Promise<[RendererModule, string]>> = {
  "0.13": () =>
    Promise.all([
      import("typst-renderer-0.13") as unknown as Promise<RendererModule>,
      import("typst-renderer-0.13/wasm?url").then((module) => module.default),
    ]),
  "0.14": () =>
    Promise.all([
      import("typst-renderer-0.14") as unknown as Promise<RendererModule>,
      import("typst-renderer-0.14/wasm?url").then((module) => module.default),
    ]),
  "0.15": () =>
    Promise.all([import("typst-renderer-0.15"), import("typst-renderer-0.15/wasm?url").then((module) => module.default)]),
};

/** The renderers that paint gradients black on a canvas. */
const BLACK_GRADIENTS = { "0.13": true, "0.14": true };

/** The bit that asks for the words and links of a page. */
const SEMANTICS = 8;

interface Loaded {
  readonly module: RendererModule;
  readonly renderer: TypstRenderer;
}

const loaded = new Map<string, Promise<Loaded>>();

export function rendererFor(tinymist: string): string | null {
  const minor = tinymist.split(".").slice(0, 2).join(".");
  return minor in RENDERERS ? minor : null;
}

function load(minor: string): Promise<Loaded> {
  const known = loaded.get(minor);
  if (known) return known;
  const loading = (async () => {
    const source = RENDERERS[minor];
    if (!source) throw new Error(`no renderer for Tinymist ${minor}`);
    const [module, url] = await source();
    await module.default({ module_or_path: url });
    return { module, renderer: await new module.TypstRendererBuilder().build() };
  })();
  loaded.set(minor, loading);
  loading.catch(() => loaded.delete(minor));
  return loading;
}

export interface PageSize {
  readonly width: number;
  readonly height: number;
}

interface Rendered {
  readonly cacheKey: string;
  readonly htmlSemantics?: readonly string[];
}

interface PagePlace extends PageSize {
  /** The start of the page in the document, in points. */
  readonly top: number;
}

/** What the canvas leaves out of a page, by the look the page had when it was checked. */
interface Checked {
  readonly key: string;
  readonly more: boolean;
  /** Adding it takes long, and the page is readable without it, so it waits for a pause in typing. */
  readonly waits: boolean;
}

/** A page drawn from its SVG within this time keeps up with typing. */
const QUICK_MS = 40;

/** An image shown this much wider or taller than it is was stretched. */
const STRETCHED = 0.002;

/** The shapes of the images seen so far, by a short name for their data. */
class ImageShapes {
  private readonly ratios = new Map<string, Promise<number | null>>();

  private ratioOf(href: string): Promise<number | null> {
    const name = `${href.length}:${href.slice(0, 200)}:${href.slice(-100)}`;
    const known = this.ratios.get(name);
    if (known) return known;
    const image = new Image();
    image.src = href;
    const ratio = image.decode().then(
      () => image.naturalWidth / image.naturalHeight,
      () => null,
    );
    this.ratios.set(name, ratio);
    return ratio;
  }

  async anyStretched(svg: string): Promise<boolean> {
    for (const { href, ratio } of imagesOn(svg)) {
      const own = await this.ratioOf(href);
      if (own && Math.abs(ratio / own - 1) > STRETCHED) return true;
    }
    return false;
  }
}

async function drawPicture(context: CanvasRenderingContext2D, svg: string): Promise<void> {
  const { width, height } = context.canvas;
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    // The renderer leaves its own scale behind.
    context.resetTransform();
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(picture, 0, 0, width, height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The document as Tinymist last sent it. Its calls run one after another,
 * because the renderer can't take page data while it draws.
 */
export class TypstPages {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly session;
  private readonly outlines = new GlyphOutlines();
  private readonly shapes = new ImageShapes();
  private readonly checked = new Map<number, Checked>();
  private places: readonly PagePlace[] = [];
  private closed = false;

  private constructor(
    private readonly engine: Loaded,
    private readonly paintsGradientsBlack: boolean,
  ) {
    this.session = engine.renderer.create_session();
  }

  static async open(tinymist: string): Promise<TypstPages> {
    const minor = rendererFor(tinymist);
    if (!minor) throw new Error(`Tinymist ${tinymist} sends pages this version of Oleafly can't draw`);
    return new TypstPages(await load(minor), minor in BLACK_GRADIENTS);
  }

  private next<T>(work: () => T | Promise<T>): Promise<T> {
    const run = this.queue.then(() => {
      if (this.closed) throw new Error("the live pages are closed");
      return work();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Takes page data and answers with the size of every page. */
  merge(parts: readonly { fresh: boolean; bytes: Uint8Array }[]): Promise<PageSize[]> {
    return this.next(() => {
      for (const { fresh, bytes } of parts) {
        if (fresh) this.engine.renderer.reset(this.session);
        this.engine.renderer.manipulate_data(this.session, "merge", bytes);
      }
      const info = this.session.pages_info;
      const sizes = Array.from({ length: info.page_count }, (_, index) => {
        const page = info.page(index);
        const size = { width: page.width_pt, height: page.height_pt };
        page.free();
        return size;
      });
      info.free();
      let top = 0;
      this.places = sizes.map(({ width, height }) => {
        const place = { top, width, height };
        top += height;
        return place;
      });
      return sizes;
    });
  }

  /**
   * A page as SVG. The renderer writes only what changed since the window it
   * wrote last, so an empty window comes first.
   */
  private svgOf({ top, width, height }: PagePlace): string {
    this.outlines.learn(this.session.render_in_window(0, -100, 1, -50));
    // A hair inside the page, so the pages next to it stay out.
    const svg = this.session.render_in_window(0, top + 0.5, width, top + height - 0.5);
    this.outlines.learn(svg);
    return svg;
  }

  private async needOf(svg: string): Promise<ReturnType<typeof pictureNeed>> {
    const need = pictureNeed(svg, this.paintsGradientsBlack);
    return need !== "wrong" && (await this.shapes.anyStretched(svg)) ? "wrong" : need;
  }

  /** Adds to a drawn page what the canvas renderer leaves out. */
  private async complete(page: number, canvas: HTMLCanvasElement, scale: number, key: string): Promise<void> {
    const place = this.places[page];
    const context = pdfCanvasContext(canvas);
    if (!place || !context) return;
    const started = performance.now();
    const svg = this.svgOf(place);
    const need = await this.needOf(svg);
    if (need) {
      try {
        await drawPicture(context, pagePicture(svg, this.outlines, place, scale));
      } catch (error) {
        void logError("draw a live page from its picture", error);
        this.checked.set(page, { key, more: false, waits: false });
        return;
      }
      const waits = need === "blurred" && performance.now() - started > QUICK_MS;
      this.checked.set(page, { key, more: true, waits });
      return;
    }
    const strokes = readStrokes(svg);
    this.checked.set(page, { key, more: strokes.length > 0, waits: false });
    drawStrokes(context, strokes, this.outlines, { top: topOfPage(svg), scale });
  }

  private async render(
    page: number,
    { canvas, scale, key, selection }: { canvas?: HTMLCanvasElement; scale: number; key?: string; selection?: number },
  ): Promise<Rendered> {
    const options = new this.engine.module.RenderPageImageOptions();
    options.page_off = page;
    options.pixel_per_pt = scale;
    options.background_color = "#ffffff";
    if (key !== undefined) options.cache_key = key;
    if (selection !== undefined) options.data_selection = selection;
    const context = canvas ? pdfCanvasContext(canvas) : null;
    return (await this.engine.renderer.render_page_to_canvas(this.session, context ?? undefined, options)) as Rendered;
  }

  /**
   * Draws a page unless it still looks like `key`. Answers with what it looks
   * like now. Looking for what the canvas leaves out takes time on a page full
   * of pictures, so while someone types it is done only where it pays.
   */
  draw(page: number, canvas: HTMLCanvasElement, scale: number, key?: string, whole = false): Promise<string> {
    return this.next(async () => {
      const { cacheKey } = await this.render(page, { canvas, scale, key, selection: 1 });
      const known = this.checked.get(page);
      const adds = whole || !known || (known.more && !known.waits);
      if (cacheKey !== key && adds) await this.complete(page, canvas, scale, cacheKey);
      return cacheKey;
    });
  }

  /** Whether a page has to be drawn again, whole, because its quick picture left something out. */
  needsMore(page: number, key: string): Promise<boolean> {
    return this.next(async () => {
      const known = this.checked.get(page);
      const place = this.places[page];
      if (!known || !place || known.key === key) return false;
      if (known.more) return known.waits;
      const svg = this.svgOf(place);
      const more = (await this.needOf(svg)) !== null || readStrokes(svg).length > 0;
      if (!more) this.checked.set(page, { key, more, waits: false });
      return more;
    });
  }

  /** The words and links of a page as markup, and what the page looks like. */
  semantics(page: number): Promise<{ key: string; html: string }> {
    return this.next(async () => {
      const { cacheKey, htmlSemantics } = await this.render(page, { scale: 1, selection: SEMANTICS });
      return { key: cacheKey, html: htmlSemantics?.[0] ?? "" };
    });
  }

  close(): void {
    void this.next(() => {
      this.closed = true;
      this.session.free();
    }).catch(() => undefined);
  }
}
