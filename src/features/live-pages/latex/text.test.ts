import { describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@oleafly/preview/pdfStandalone", () => ({ openStandalonePdf: pdf.open }));

import type { LiveFrame } from "../frame";
import { LatexText } from "./text";

const frame = (changed: number[], published = true) => ({ published, changed }) as unknown as LiveFrame;
const page = {
  getViewport: () => ({ width: 600, height: 800 }),
  getTextContent: async () => ({ items: [], styles: {}, lang: null }),
};
const opened = () => ({
  numPages: 3,
  destroy: vi.fn(),
  document: {
    numPages: 3,
    getPage: async () => page,
    getPageIndex: async () => 2,
    getDestination: async () => [{ num: 9 }, { name: "XYZ" }, 70, 500, null],
    getOutline: async () => [{ title: "Methods", dest: "section.1", items: [] }],
  },
});

describe("the words on live LaTeX pages", () => {
  it("keeps a page's words until the engine typesets it differently", async () => {
    pdf.open.mockResolvedValue(opened());
    const changed = vi.fn();
    const text = new LatexText(async () => new Uint8Array(), changed);
    text.follow(frame([0, 1, 2]));
    expect(text.stale).toBe(true);
    expect(text.keyOf(1)).toBeNull();
    await text.refresh();
    const key = text.keyOf(1);
    expect(key).not.toBeNull();
    expect(text.document()).not.toBeNull();
    text.follow(frame([2]));
    expect(text.keyOf(1)).toBe(key);
    expect(text.keyOf(2)).toBeNull();
    expect(text.document()).toBeNull();
    text.follow(frame([0], false));
    expect(text.keyOf(0)).not.toBeNull();
    expect(text.keyOf(7)).toBeNull();
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("gives up on a document whose words can't be read until it changes", async () => {
    const text = new LatexText(async () => Promise.reject(new Error("image inclusion failed for a.eps")), vi.fn());
    text.follow(frame([0]));
    await expect(text.refresh()).rejects.toThrow("a.eps");
    expect(text).toMatchObject({ stale: false, unreadable: true });
    text.follow(frame([0]));
    expect(text).toMatchObject({ stale: true, unreadable: false });
  });

  it("leads from a heading to its page and place", async () => {
    pdf.open.mockResolvedValue(opened());
    const text = new LatexText(async () => new Uint8Array(), vi.fn());
    text.follow(frame([0]));
    await text.refresh();
    const outline = await text.outline();
    expect(outline.items.map(({ title }) => title)).toEqual(["Methods"]);
    expect(await outline.placeOf(outline.items[0]?.id ?? "")).toEqual({ page: 2, y: 300 });
    text.close();
  });
});
