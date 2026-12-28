/**
 * What the canvas renderer can't draw, taken from its SVG output. It fills
 * letters and leaves out their outlines, which `text(stroke: ..)` draws and
 * many documents use for a bold their font doesn't have. Those go on top of
 * the canvas. It also paints tilings black, and older ones gradients too, it
 * blurs SVG figures, and it ignores that an image is stretched. A page with one
 * of these is drawn from the SVG as a picture.
 */

type Matrix = readonly [number, number, number, number, number, number];

export interface TextStroke {
  readonly matrix: Matrix;
  readonly color: string;
  readonly width: number;
  readonly miterLimit: number;
  readonly cap: CanvasLineCap;
  readonly join: CanvasLineJoin;
  readonly dash: readonly number[];
  readonly glyphs: readonly { readonly id: string; readonly x: number; readonly y: number }[];
}

const GLYPH = /<path id="([^"]+)" class="outline_glyph" d="([^"]*)"/g;
const STROKED = /<g\b[^>]*class="typst-text"[^>]*\sstroke="/;
const TAG = /<(\/?)(g|use)\b([^>]*)>/g;
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function attribute(attributes: string, name: string): string | null {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1] ?? null;
}

const numbers = (text: string) => text.split(/[\s,]+/).filter(Boolean).map(Number);

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function matrixOf(kind: string, values: readonly number[]): Matrix {
  const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = values;
  if (kind === "translate") return [1, 0, 0, 1, a, b ?? 0];
  if (kind === "scale") return [a, 0, 0, b ?? a, 0, 0];
  if (kind === "matrix") return [a, b ?? 0, c, d, e, f];
  if (kind === "rotate") {
    const angle = (a * Math.PI) / 180;
    return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
  }
  return IDENTITY;
}

function transformOf(text: string | null): Matrix {
  let matrix = IDENTITY;
  for (const [, kind = "", values = ""] of (text ?? "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    matrix = multiply(matrix, matrixOf(kind, numbers(values)));
  }
  return matrix;
}

/** Remembers the outlines of letters. The renderer writes each one once. */
export class GlyphOutlines {
  private readonly paths = new Map<string, string>();
  private readonly drawn = new Map<string, Path2D>();

  learn(svg: string): void {
    const end = svg.indexOf("</defs>");
    for (const [, id = "", path = ""] of svg.slice(0, end < 0 ? svg.length : end).matchAll(GLYPH)) this.paths.set(id, path);
  }

  /** The letters a page uses, as SVG definitions. */
  definitions(svg: string): string {
    const used = new Set([...svg.matchAll(/<use [^>]*href="#([^"]+)"/g)].map(([, id = ""]) => id));
    return [...used]
      .map((id) => {
        const path = this.paths.get(id);
        return path === undefined ? "" : `<path id="${id}" d="${path}"/>`;
      })
      .join("");
  }

  outline(id: string): Path2D | null {
    const known = this.drawn.get(id);
    if (known) return known;
    const path = this.paths.get(id);
    if (path === undefined) return null;
    const outline = new Path2D(path);
    this.drawn.set(id, outline);
    return outline;
  }
}

/** Whether the canvas gets a page wrong, blurs a figure on it, or neither. */
export function pictureNeed(svg: string, gradients: boolean): "wrong" | "blurred" | null {
  if ((gradients ? /\s(?:fill|stroke)="url\(#[pg]/ : /\s(?:fill|stroke)="url\(#p/).test(svg)) return "wrong";
  return /href="data:image\/svg\+xml/.test(svg) ? "blurred" : null;
}

export interface PlacedImage {
  readonly href: string;
  /** The width it is shown at, over the height. */
  readonly ratio: number;
}

/** The photos and drawings on a page. SVG figures aren't among them. */
export function imagesOn(svg: string): PlacedImage[] {
  const images: PlacedImage[] = [];
  for (const [, attributes = ""] of svg.matchAll(/<image\b([^>]*)>/g)) {
    const href = attribute(attributes, "xlink:href") ?? attribute(attributes, "href") ?? "";
    const ratio = Number(attribute(attributes, "width")) / Number(attribute(attributes, "height"));
    if (href.startsWith("data:image/") && !href.startsWith("data:image/svg") && Number.isFinite(ratio)) images.push({ href, ratio });
  }
  return images;
}

/**
 * How far down the SVG its page starts. The SVG stacks the pages by rounded
 * heights, so this isn't the sum of the real ones.
 */
export function topOfPage(svg: string): number {
  for (const [tag, top] of svg.matchAll(/<g class="typst-page" transform="translate\(0, ?([\d.]+)\)"[^>]*>/g)) {
    if (!tag.includes("data-dummy")) return Number(top);
  }
  return 0;
}

/** A link and its box. The address isn't escaped, so a `<` in it would make the picture invalid. */
const LINK = /<a(?:\s+[\w:-]+="[^"]*")*\s*>\s*<rect class="pseudo-link"[^>]*>(?:<\/rect>)?\s*<\/a>/g;

/** A page as an SVG picture of its own, without the parts that are there for the pointer: selectable text and link boxes. */
export function pagePicture(
  svg: string,
  outlines: GlyphOutlines,
  { width, height }: { width: number; height: number },
  scale: number,
): string {
  const top = topOfPage(svg);
  const body = svg
    .slice(Math.max(0, svg.indexOf("</defs>")) + "</defs>".length)
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/g, "")
    .replace(LINK, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"` +
    ` viewBox="0 ${top} ${width} ${height}" width="${width * scale}" height="${height * scale}">` +
    `<defs>${outlines.definitions(body)}</defs>${body}`
  );
}

/** The outlined text of a page, placed in points from the top left of the document. */
export function readStrokes(svg: string): TextStroke[] {
  const body = svg.slice(Math.max(0, svg.indexOf("</defs>")));
  if (!STROKED.test(body)) return [];
  const strokes: TextStroke[] = [];
  const stack: Matrix[] = [IDENTITY];
  let text: { depth: number; glyphs: { id: string; x: number; y: number }[] } | null = null;
  for (const [, closing, name, attributes = ""] of body.matchAll(TAG)) {
    if (name === "use") {
      const id = (attribute(attributes, "href") ?? attribute(attributes, "xlink:href"))?.slice(1);
      if (text && id) text.glyphs.push({ id, x: Number(attribute(attributes, "x") ?? 0), y: Number(attribute(attributes, "y") ?? 0) });
      continue;
    }
    if (closing) {
      if (text?.depth === stack.length) text = null;
      stack.pop();
      continue;
    }
    const matrix = multiply(stack.at(-1) ?? IDENTITY, transformOf(attribute(attributes, "transform")));
    stack.push(matrix);
    const color = attribute(attributes, "stroke");
    if (attribute(attributes, "class") !== "typst-text" || !color || !/^(?:#|rgb|hsl)/.test(color)) continue;
    text = { depth: stack.length, glyphs: [] };
    strokes.push({
      matrix,
      color,
      width: Number(attribute(attributes, "stroke-width") ?? 1),
      miterLimit: Number(attribute(attributes, "stroke-miterlimit") ?? 4),
      cap: (attribute(attributes, "stroke-linecap") ?? "butt") as CanvasLineCap,
      join: (attribute(attributes, "stroke-linejoin") ?? "miter") as CanvasLineJoin,
      dash: numbers(attribute(attributes, "stroke-dasharray") ?? ""),
      glyphs: text.glyphs,
    });
  }
  return strokes;
}

/** Draws the outlines of a page that starts `top` points down the SVG. */
export function drawStrokes(
  context: CanvasRenderingContext2D,
  strokes: readonly TextStroke[],
  outlines: GlyphOutlines,
  { top, scale }: { top: number; scale: number },
): void {
  context.save();
  for (const { matrix, color, width, miterLimit, cap, join, dash, glyphs } of strokes) {
    const [a, b, c, d, e, f] = multiply([scale, 0, 0, scale, 0, -top * scale], matrix);
    context.strokeStyle = color;
    context.lineWidth = width;
    context.miterLimit = miterLimit;
    context.lineCap = cap;
    context.lineJoin = join;
    context.setLineDash([...dash]);
    for (const { id, x, y } of glyphs) {
      const outline = outlines.outline(id);
      if (!outline) continue;
      context.setTransform(a, b, c, d, a * x + c * y + e, b * x + d * y + f);
      context.stroke(outline);
    }
  }
  context.restore();
}
