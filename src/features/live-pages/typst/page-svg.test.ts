// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { drawStrokes, GlyphOutlines, imagesOn, pagePicture, pictureNeed, readStrokes, topOfPage } from "./page-svg";

const glyph = (id: string) => `<path id="${id}" class="outline_glyph" d="M 0 0 L 10 0 Z "/>`;
const svg = (body: string, glyphs = glyph("gA") + glyph("gB")) =>
  `<svg class="typst-doc"><defs class="glyph">${glyphs}</defs><defs class="clip-path"></defs>${body}</svg>`;
const text = (more: string, uses = '<use x="0" y="0" href="#gA"/><use x="500" y="0" href="#gB"/>') =>
  `<g data-tid="g1" class="typst-text"${more} fill="#111" transform="scale(0.02,-0.02)">${uses}<g transform="scale(16,-16)"><foreignObject x="0" y="-55"><h5:div class="tsel">AB</h5:div></foreignObject></g></g>`;
const page = (body: string) => `<g class="typst-page" transform="translate(0, 800)"><g transform="translate(20,30)">${body}</g></g>`;

describe("what the canvas leaves out of a live Typst page", () => {
  it("finds the letters, where they are and how they are outlined", () => {
    const strokes = readStrokes(svg(page(text(' stroke-width="45" stroke-miterlimit="200" stroke="#284967"') + text(""))));
    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatchObject({ color: "#284967", width: 45, miterLimit: 200, cap: "butt", join: "miter", dash: [] });
    expect(strokes[0]?.matrix).toEqual([0.02, 0, 0, -0.02, 20, 830]);
    expect(strokes[0]?.glyphs).toEqual([
      { id: "gA", x: 0, y: 0 },
      { id: "gB", x: 500, y: 0 },
    ]);
  });

  it("follows letters that are turned or moved, and passes over a transform it doesn't know", () => {
    const placed = (transform: string) => readStrokes(svg(`<g transform="${transform}">${text(' stroke="#000"')}</g>`))[0]?.matrix.map((value) => Math.round(value * 1000) / 1000 + 0);
    expect(placed("rotate(90)")).toEqual([0, 0.02, 0.02, 0, 0, 0]);
    expect(placed("matrix(1 0 0 1 5 6) scale(2)")).toEqual([0.04, 0, 0, -0.04, 5, 6]);
    expect(placed("translate(7) skewX(10)")).toEqual([0.02, 0, 0, -0.02, 7, 0]);
  });

  it("finds nothing on a page without any, and leaves lines and unknown paints alone", () => {
    expect(readStrokes(svg(page(`${text("")}<path class="typst-shape" stroke="#000" d="M 0 0"/>`)))).toEqual([]);
    expect(readStrokes(svg(page(text(' stroke="url(#gradient)"'))))).toEqual([]);
  });

  it("draws each letter in the page's own space, with outlines the renderer wrote earlier", () => {
    vi.stubGlobal("Path2D", class { constructor(readonly path: string) {} });
    const outlines = new GlyphOutlines();
    outlines.learn(svg("", glyph("gA") + glyph("gB")));
    outlines.learn(svg("", ""));
    const strokes = readStrokes(svg(page(text(' stroke-width="45" stroke="#284967"', '<use x="500" y="0" href="#gB"/><use x="0" y="0" href="#gMissing"/>')), ""));
    const context = { save: vi.fn(), restore: vi.fn(), setLineDash: vi.fn(), setTransform: vi.fn(), stroke: vi.fn() };
    drawStrokes(context as unknown as CanvasRenderingContext2D, strokes, outlines, { top: 800, scale: 2 });
    expect(context.stroke).toHaveBeenCalledOnce();
    expect(context.setTransform.mock.calls[0]?.map((value: number) => Math.round(value * 100) / 100 + 0)).toEqual([0.04, 0, 0, -0.04, 60, 60]);
    vi.unstubAllGlobals();
  });

  it("draws a page with a tiling from its SVG, and one with a gradient only where the canvas can't", () => {
    const tiling = svg(page('<path class="typst-shape" fill="url(#pabc)" d="M 0 0"/>'));
    const gradient = svg(page('<path class="typst-shape" stroke="url(#gabc)" d="M 0 0"/>'));
    expect([pictureNeed(tiling, false), pictureNeed(tiling, true)]).toEqual(["wrong", "wrong"]);
    expect([pictureNeed(gradient, false), pictureNeed(gradient, true)]).toEqual([null, "wrong"]);
    expect(pictureNeed(svg(page(`${text("")}<g clip-path="url(#cabc)"></g>`)), true)).toBeNull();
  });

  it("draws a page with an SVG figure from its SVG, so the figure is sharp", () => {
    const figure = (type: string) => svg(page(`<image width="10" height="10" xlink:href="data:image/${type};base64,AAAA"/>`));
    expect(pictureNeed(figure("svg+xml"), false)).toBe("blurred");
    expect(pictureNeed(figure("png"), false)).toBeNull();
  });

  it("reads the shape each image is shown in, so a stretched one is noticed", () => {
    const image = (type: string) =>
      `<image class="typst-image" width="532" height="76" xlink:href="data:image/${type};base64,AAAA" preserveAspectRatio="none"/>`;
    expect(imagesOn(svg(page(image("png") + image("svg+xml"))))).toEqual([{ href: "data:image/png;base64,AAAA", ratio: 7 }]);
  });

  it("knows where the page is among the empty ones around it", () => {
    const empty = (top: number) => `<g class="typst-page" transform="translate(0, ${top})" data-dummy="1"></g>`;
    expect(topOfPage(svg(empty(0) + page(text("")) + empty(1200)))).toBe(800);
  });

  it("leaves links out of a picture, because their boxes would be black and their addresses aren't escaped", () => {
    const box = '<rect class="pseudo-link" width="20" height="10"></rect>';
    const links =
      `<a target="_blank" xlink:href="mailto:San%20Zhang<me@zhangsan.io>">${box}</a>` +
      `<a xlink:href="#" onclick="handleTypstLocation(this, 1, 10, 10); return false">${box}</a>`;
    const picture = pagePicture(svg(page(links + text(""))), new GlyphOutlines(), { width: 600, height: 400 }, 1);
    expect(picture).not.toMatch(/pseudo-link|<a\b/);
    expect(picture).toContain('class="typst-text"');
    expect(new DOMParser().parseFromString(picture, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });

  it("makes a picture of one page, with its letters and without the text for selecting", () => {
    const outlines = new GlyphOutlines();
    const source = svg(page(text("")), glyph("gA") + glyph("gB") + glyph("gUnused"));
    outlines.learn(source);
    const picture = pagePicture(source, outlines, { width: 600, height: 400 }, 1.5);
    expect(picture).toContain('viewBox="0 800 600 400" width="900" height="600"');
    expect(picture).toContain('<path id="gA"');
    expect(picture).not.toContain("gUnused");
    expect(picture).not.toContain("foreignObject");
    expect(new DOMParser().parseFromString(picture, "image/svg+xml").querySelector("parsererror")).toBeNull();
  });
});
