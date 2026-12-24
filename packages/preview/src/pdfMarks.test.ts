// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  badgeSlot,
  clientBoxToPageRect,
  describePdfSelection,
  markFraction,
  paintPdfMarks,
  type PdfMark,
  snapRangeToWords,
  snapSelectionToWords,
} from "./pdfMarks";

const upright = {
  viewBox: [0, 0, 612, 792],
  width: 612,
  height: 792,
  convertToViewportPoint: (x: number, y: number) => [x, 792 - y],
};

const quarterTurn = {
  viewBox: [0, 0, 612, 792],
  width: 792,
  height: 612,
  convertToViewportPoint: (x: number, y: number) => [792 - y, 612 - x],
};

function domRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function pageWrap(page: number, rect: DOMRect): HTMLElement {
  const wrap = document.createElement("div");
  wrap.dataset.page = String(page);
  wrap.getBoundingClientRect = () => rect;
  document.body.appendChild(wrap);
  return wrap;
}

const toPagePoint = (wrap: HTMLElement, page: number, point: { clientX: number; clientY: number }) => {
  const r = wrap.getBoundingClientRect();
  return { page, x: point.clientX - r.left, y: point.clientY - r.top };
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("markFraction", () => {
  it("places a SyncTeX box as fractions of an upright page", () => {
    const box = markFraction({ page: 1, x: 61.2, y: 79.2, width: 306, height: 39.6 }, upright);
    expect(box?.left).toBeCloseTo(0.1);
    expect(box?.top).toBeCloseTo(0.1);
    expect(box?.width).toBeCloseTo(0.5);
    expect(box?.height).toBeCloseTo(0.05);
  });

  it("follows a rotated page", () => {
    const box = markFraction({ page: 1, x: 0, y: 0, width: 61.2, height: 79.2 }, quarterTurn);
    expect(box?.left).toBeCloseTo(0);
    expect(box?.top).toBeCloseTo(0.9);
    expect(box?.width).toBeCloseTo(0.1);
    expect(box?.height).toBeCloseTo(0.1);
  });

  it("gives a flat box a visible height", () => {
    const box = markFraction({ page: 1, x: 0, y: 100, width: 100, height: 0 }, upright);
    expect(box?.height).toBeCloseTo(4 / 792);
  });

  it("refuses geometry without a size", () => {
    expect(markFraction({ page: 1, x: 0, y: 0, width: 1, height: 1 }, { ...upright, width: 0 })).toBeNull();
  });
});

describe("paintPdfMarks", () => {
  const marks: PdfMark[] = [
    {
      id: "a",
      label: "1",
      rects: [
        { page: 1, x: 10, y: 10, width: 100, height: 12 },
        { page: 1, x: 10, y: 24, width: 80, height: 12 },
      ],
    },
    { id: "b", label: "2", rects: [{ page: 2, x: 0, y: 0, width: 10, height: 10 }], active: true },
  ];

  it("draws the marks on its page with one badge each, in percentages", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const onActivate = vi.fn();
    paintPdfMarks(wrap, 1, upright, marks, { badgeLabel: (mark) => `Annotation ${mark.label}`, onActivate });

    const layer = wrap.querySelector(".pdf-mark-layer") as HTMLElement;
    expect(layer).not.toBeNull();
    const highlights = layer.querySelectorAll<HTMLElement>(".pdf-mark");
    expect(highlights).toHaveLength(2);
    expect(highlights[0].style.left).toMatch(/%$/u);
    const badges = layer.querySelectorAll<HTMLButtonElement>(".pdf-mark-badge");
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe("1");
    expect(badges[0].getAttribute("aria-label")).toBe("Annotation 1");
    expect(badges[0].style.fontSize).toMatch(/rem$/u);

    badges[0].click();
    expect(onActivate).toHaveBeenCalledWith("a");
  });

  it("puts each badge in the page margin beside its first line, never over the text, and side by side on a shared line", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const line = { page: 1, x: 300, y: 400, width: 200, height: 12 };
    paintPdfMarks(
      wrap,
      1,
      upright,
      [
        { id: "a", label: "20", rects: [line] },
        { id: "b", label: "21", rects: [{ ...line, x: 100 }] },
        { id: "c", label: "22", rects: [{ ...line, y: 100 }] },
      ],
      { badgeLabel: () => "" },
    );
    const badges = [...wrap.querySelectorAll<HTMLButtonElement>(".pdf-mark-badge")];
    expect(badges.map((badge) => badge.style.left)).toEqual([
      "calc(1.2% + 0rem)",
      "calc(1.2% + 1.5rem)",
      "calc(1.2% + 0rem)",
    ]);
    expect(badges[0].style.transform).toBe("translateY(-50%)");
    const highlight = wrap.querySelector<HTMLElement>(".pdf-mark");
    expect(Number.parseFloat(badges[0].style.top)).toBeGreaterThan(Number.parseFloat(highlight?.style.top ?? "0"));
    expect(badgeSlot([0.5, 0.9], 0.505)).toBe(1);
    expect(badgeSlot([0.5, 0.9], 0.7)).toBe(0);
  });

  it("gives a badge back its dark number when it stops being the active one", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const rect = { page: 1, x: 72, y: 72, width: 100, height: 12 };
    paintPdfMarks(wrap, 1, upright, [{ id: "y", label: "5", rects: [rect], tone: "insert", active: true }], { badgeLabel: () => "" });
    const badge = wrap.querySelector<HTMLElement>(".pdf-mark-badge");
    expect(badge?.style.color).toBe("white");

    paintPdfMarks(wrap, 1, upright, [{ id: "y", label: "5", rects: [rect], tone: "insert", active: false }], { badgeLabel: () => "" });
    expect(wrap.querySelector(".pdf-mark-badge")).toBe(badge);
    expect(badge?.style.color).toContain("annotation-pin-ink");
  });

  it("keeps a badge click from reaching the page", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const pageClick = vi.fn();
    wrap.addEventListener("click", pageClick);
    paintPdfMarks(wrap, 1, upright, marks, { badgeLabel: () => "" });
    wrap.querySelector<HTMLButtonElement>(".pdf-mark-badge")?.click();
    expect(pageClick).not.toHaveBeenCalled();
  });

  it("replaces its layer when painted again, and clears it when nothing is left", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    paintPdfMarks(wrap, 1, upright, marks, { badgeLabel: () => "" });
    paintPdfMarks(wrap, 1, upright, marks, { badgeLabel: () => "" });
    expect(wrap.querySelectorAll(".pdf-mark-layer")).toHaveLength(1);

    paintPdfMarks(wrap, 1, upright, [], { badgeLabel: () => "" });
    expect(wrap.querySelector(".pdf-mark-layer")).toBeNull();
  });

  it("tints changes, draws removals as a thin bar, and leaves the badge off when asked", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const rect = { page: 1, x: 10, y: 10, width: 100, height: 12 };
    paintPdfMarks(
      wrap,
      1,
      upright,
      [
        { id: "c", label: "3", rects: [rect], tone: "change", badge: false },
        { id: "c:removed", label: "3", rects: [rect], tone: "removal", badge: false },
        { id: "d", label: "4", rects: [rect], tone: "removal", active: true },
        { id: "e", label: "5", rects: [rect], tone: "change", active: true },
      ],
      { badgeLabel: (mark) => `Change ${mark.label}` },
    );
    const highlights = [...wrap.querySelectorAll<HTMLElement>(".pdf-mark")];
    expect(highlights.map((mark) => mark.dataset.markTone)).toEqual(["change", "removal", "removal", "change"]);
    expect(highlights[0].style.background).toContain("diff-insert-strong");
    expect(highlights[1].style.width).toBe("2px");
    expect(highlights[1].style.background).toContain("diff-delete-strong");
    expect(highlights[2].style.width).toBe("3px");
    expect(highlights[3].style.borderBottom).toContain("2px");
    expect(highlights[3].style.boxSizing).toBe("content-box");
    const badges = [...wrap.querySelectorAll<HTMLButtonElement>(".pdf-mark-badge")];
    expect(badges.map((badge) => badge.getAttribute("aria-label"))).toEqual(["Change 4", "Change 5"]);
  });

  it("waits for the page geometry", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    paintPdfMarks(wrap, 1, undefined, marks, { badgeLabel: () => "" });
    expect(wrap.querySelector(".pdf-mark-layer")).toBeNull();
  });

  it("keeps the drawn nodes when only the active mark changes, so a focused badge keeps focus", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const rect = { page: 1, x: 10, y: 10, width: 100, height: 12 };
    const first: PdfMark[] = [
      { id: "a", label: "1", rects: [rect], tip: "Tighten this" },
      { id: "b", label: "2", rects: [{ ...rect, y: 200 }], tone: "finding" },
      { id: "c", label: "3", rects: [{ ...rect, y: 400 }], tone: "removal" },
    ];
    paintPdfMarks(wrap, 1, upright, first, { badgeLabel: () => "" });
    const layer = wrap.querySelector(".pdf-mark-layer");
    const badge = wrap.querySelector<HTMLButtonElement>('.pdf-mark-badge[data-mark-id="a"]');
    expect(badge?.dataset.tooltip).toBe("Tighten this");
    expect(wrap.querySelector<HTMLButtonElement>('.pdf-mark-badge[data-mark-id="b"]')?.dataset.tooltip).toBeUndefined();
    badge?.focus();

    paintPdfMarks(
      wrap,
      1,
      upright,
      first.map((mark) => ({ ...mark, active: mark.id !== "b" })),
      { badgeLabel: () => "" },
    );
    expect(wrap.querySelector(".pdf-mark-layer")).toBe(layer);
    expect(document.activeElement).toBe(badge);
    expect(badge?.dataset.active).toBe("true");
    const band = wrap.querySelector<HTMLElement>('.pdf-mark[data-mark-id="a"]');
    expect(band?.dataset.active).toBe("true");
    expect(band?.style.borderBottom).toContain("2px");
    expect(wrap.querySelector<HTMLElement>('.pdf-mark[data-mark-id="c"]')?.style.width).toBe("3px");

    badge?.blur();
    const blurred = badge?.style.background;
    badge?.focus();
    expect(badge?.style.background).not.toBe(blurred);

    paintPdfMarks(wrap, 1, upright, first, { badgeLabel: () => "" });
    expect(badge?.dataset.active).toBeUndefined();
    expect(band?.dataset.active).toBeUndefined();

    paintPdfMarks(wrap, 1, upright, [{ ...first[0], label: "9" }], { badgeLabel: () => "" });
    expect(wrap.querySelector(".pdf-mark-layer")).not.toBe(layer);
    expect(wrap.querySelector(".pdf-mark-badge")?.textContent).toBe("9");
  });

  it("gives your annotations, AI findings and finished ones their own colours, blended under the text", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const rect = { page: 1, x: 10, y: 10, width: 100, height: 12 };
    paintPdfMarks(
      wrap,
      1,
      upright,
      [
        { id: "n", label: "1", rects: [rect], tone: "note" },
        { id: "f", label: "2", rects: [{ ...rect, y: 100 }], tone: "finding", active: true },
        { id: "d", label: "3", rects: [{ ...rect, y: 200 }], tone: "done" },
        { id: "x", label: "4", rects: [{ ...rect, y: 300 }] },
      ],
      { badgeLabel: () => "" },
    );
    const band = (id: string) => wrap.querySelector<HTMLElement>(`.pdf-mark[data-mark-id="${id}"]`)?.style.background ?? "";
    const badge = (id: string) => wrap.querySelector<HTMLElement>(`.pdf-mark-badge[data-mark-id="${id}"]`)?.style.background ?? "";
    expect(band("n")).toContain("--annotation-pin");
    expect(band("x")).toContain("--annotation-pin");
    expect(band("f")).toContain("--annotation-finding-pin");
    expect(band("d")).toContain("--annotation-done-pin");
    expect(wrap.querySelector<HTMLElement>(".pdf-mark-layer")?.style.mixBlendMode).toBe("var(--pdf-mark-blend, multiply)");
    expect(badge("n")).toContain("--annotation-pin");
    expect(badge("f")).toContain("--annotation-finding-deep");
    expect(badge("d")).toContain("--annotation-done-pin");
  });

  describe("in WebKitGTK, which can drop the blend", () => {
    const WEBKITGTK = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
    const opaque = "color-mix(in srgb, var(--annotation-pin, #a9def9) var(--pdf-mark-strength, 100%), black)";
    const channels = ["r", "g", "b"].map((channel) => `calc(${channel} * 2 - var(--pdf-mark-paper, 1))`).join(" ");
    const line = (y: number) => ({ page: 1, x: 10, y, width: 100, height: 12 });

    async function painterIn(userAgent: string) {
      vi.spyOn(globalThis.navigator, "userAgent", "get").mockReturnValue(userAgent);
      vi.resetModules();
      const { paintPdfMarks: paint } = await import("./pdfMarks");
      const wrap = pageWrap(1, domRect(0, 0, 612, 792));
      const draw = (...marks: PdfMark[]) => paint(wrap, 1, upright, marks, { badgeLabel: () => "" });
      const faded = () => [...wrap.querySelectorAll<HTMLElement>("[style*='opacity'] > div")];
      const marks = () => [...wrap.querySelectorAll<HTMLElement>(".pdf-mark")];
      return { draw, faded, marks };
    }

    it("shows the text through a mark, and leaves other webviews alone", async () => {
      const note: PdfMark = { id: "n", label: "1", rects: [line(10)], badge: false };
      const linux = await painterIn(WEBKITGTK);
      linux.draw(note);
      expect(linux.faded().map((fill) => fill.style.background)).toEqual([`color(from ${opaque} srgb ${channels} / 1)`]);
      expect(linux.faded()[0].parentElement?.style.opacity).toBe("0.5");
      expect(linux.marks().map((mark) => mark.style.background)).toEqual(["none"]);

      const mac = await painterIn(MAC);
      mac.draw(note);
      expect(mac.faded()).toEqual([]);
      expect(mac.marks().map((mark) => mark.style.background)).toEqual([opaque]);
    });

    it("fades the boxes of a page together, so they don't add up where lines overlap", async () => {
      const { draw, faded, marks } = await painterIn(WEBKITGTK);
      draw(
        { id: "a", label: "1", rects: [line(10), line(20)], badge: false },
        { id: "b", label: "2", rects: [line(15)], badge: false },
      );
      expect(faded()).toHaveLength(3);
      expect(new Set(faded().map((fill) => fill.parentElement)).size).toBe(1);
      expect(marks().map((mark) => [mark.style.left, mark.style.top, mark.style.width, mark.style.height])).toEqual(
        faded().map((fill) => [fill.style.left, fill.style.top, fill.style.width, fill.style.height]),
      );
    });

    it("recolors the fill when a mark turns active", async () => {
      const { draw, faded } = await painterIn(WEBKITGTK);
      const note: PdfMark = { id: "n", label: "1", rects: [line(10)], badge: false };
      draw(note);
      const [fill] = faded();
      const resting = fill.style.background;
      draw({ ...note, active: true });
      expect(faded()).toEqual([fill]);
      expect(fill.style.background).not.toBe(resting);
      expect(fill.style.background).toContain("75%");
    });

    it("keeps the colors of a change, which are see-through already", async () => {
      const { draw, faded, marks } = await painterIn(WEBKITGTK);
      draw({ id: "c", label: "1", rects: [line(10)], badge: false, tone: "change" });
      expect(faded()).toEqual([]);
      expect(marks()[0].style.background).toContain("--diff-insert-strong");
    });
  });

  it("draws a line once when the selection reported both its element and its text", () => {
    const wrap = pageWrap(1, domRect(0, 0, 612, 792));
    const text = { page: 1, x: 10, y: 31, width: 200, height: 10 };
    const element = { page: 1, x: 10, y: 30, width: 200, height: 12 };
    const first = { page: 1, x: 60, y: 10, width: 150, height: 12 };
    const last = { page: 1, x: 10, y: 40, width: 80, height: 12 };
    paintPdfMarks(
      wrap,
      1,
      upright,
      [
        { id: "a", label: "1", rects: [first, text, element, last], badge: false },
        { id: "b", label: "2", rects: [element, element, { ...element, page: 2 }], badge: false },
      ],
      { badgeLabel: () => "" },
    );
    const tops = (id: string) =>
      [...wrap.querySelectorAll<HTMLElement>(`.pdf-mark[data-mark-id="${id}"]`)].map((mark) =>
        Math.round((Number.parseFloat(mark.style.top) * 792) / 100),
      );
    expect(tops("a")).toEqual([10, 30, 40]);
    expect(tops("b")).toEqual([30]);
  });
});

describe("clientBoxToPageRect", () => {
  it("normalises the corners into a box on the page", () => {
    const wrap = pageWrap(3, domRect(20, 40, 612, 792));
    const flipped = (_wrap: HTMLElement, page: number, point: { clientX: number; clientY: number }) => ({
      page,
      x: 612 - (point.clientX - 20),
      y: point.clientY - 40,
    });
    const rect = clientBoxToPageRect(
      { left: 120, top: 140, right: 220, bottom: 160, width: 100, height: 20 },
      3,
      wrap,
      flipped,
    );
    expect(rect).toEqual({ page: 3, x: 412, y: 100, width: 100, height: 20 });
  });
});

describe("describePdfSelection", () => {
  function textPage(container: HTMLElement, page: number, bounds: DOMRect, ...lines: string[]) {
    const wrap = document.createElement("div");
    wrap.dataset.page = String(page);
    const bound = vi.fn(() => bounds);
    wrap.getBoundingClientRect = bound;
    const layer = document.createElement("div");
    layer.className = "textLayer";
    for (const line of lines) {
      const span = document.createElement("span");
      span.textContent = line;
      layer.append(span, document.createElement("br"));
    }
    wrap.append(layer);
    container.append(wrap);
    return { wrap, bound, texts: Array.from(layer.querySelectorAll("span"), (span) => span.firstChild as Text) };
  }

  function selectionOf(range: Range, rects: DOMRect[], text = range.toString()): Selection {
    range.getClientRects = () => rects as unknown as DOMRectList;
    return {
      isCollapsed: range.collapsed,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => text,
    } as unknown as Selection;
  }

  function setup() {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const one = textPage(container, 1, domRect(0, 0, 612, 792), "First page text.");
    const two = textPage(container, 2, domRect(0, 800, 612, 792), "  The  quick brown", "fox jumps over the lazy dog");
    const three = textPage(container, 3, domRect(0, 1600, 612, 792), "Third page");
    return { container, one, two, three };
  }

  it("reports the selected words on their page with both ends and the text around them", () => {
    const { container, two, three, one } = setup();
    const range = document.createRange();
    range.setStart(two.texts[0], 2);
    range.setEnd(two.texts[1], 3);
    const selection = selectionOf(
      range,
      [domRect(100, 900, 200, 12), domRect(100, 914, 50, 12), domRect(100, 1700, 50, 12), domRect(0, 0, 0, 0)],
      "The  quick brown\nfox",
    );

    const info = describePdfSelection(selection, container, toPagePoint, (text) => text);

    expect(info).not.toBeNull();
    expect(info?.page).toBe(2);
    expect(info?.text).toBe("The quick brown fox");
    expect(info?.before).toBe("");
    expect(info?.after).toBe(" jumps over the lazy dog");
    expect(info?.rects).toEqual([
      { page: 2, x: 100, y: 100, width: 200, height: 12 },
      { page: 2, x: 100, y: 114, width: 50, height: 12 },
    ]);
    expect(info?.start).toEqual({ page: 2, x: 101, y: 106 });
    expect(info?.end).toEqual({ page: 2, x: 149, y: 120 });
    expect(info?.clientRect).toEqual({ left: 100, top: 900, width: 200, height: 26 });
    expect(three.bound).not.toHaveBeenCalled();
    expect(one.bound).not.toHaveBeenCalled();
  });

  it("keeps up to 32 characters of collapsed context on each side, with the space next to the selection", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const long = "a".repeat(40);
    const page = textPage(container, 1, domRect(0, 0, 612, 792), `${long}  x   middle`, `tail  end ${long}`);
    const range = document.createRange();
    range.setStart(page.texts[0], 46);
    range.setEnd(page.texts[0], 52);
    const info = describePdfSelection(
      selectionOf(range, [domRect(10, 10, 40, 10)]),
      container,
      toPagePoint,
      (text) => text,
    );
    expect(info?.text).toBe("middle");
    expect(info?.before).toBe(`${"a".repeat(29)} x `);
    expect(info?.after).toBe(` tail end ${"a".repeat(22)}`);
  });

  it("puts boxes on the start and end pages of a selection across a page break", () => {
    const { container, one, two } = setup();
    const range = document.createRange();
    range.setStart(one.texts[0], 6);
    range.setEnd(two.texts[0], 7);
    const info = describePdfSelection(
      selectionOf(range, [domRect(10, 700, 60, 12), domRect(10, 820, 40, 12)]),
      container,
      toPagePoint,
      (text) => text,
    );
    expect(info?.rects).toEqual([
      { page: 1, x: 10, y: 700, width: 60, height: 12 },
      { page: 2, x: 10, y: 20, width: 40, height: 12 },
    ]);
    expect(info?.before).toBe("First ");
    expect(info?.after).toBe("quick brown fox jumps over the l");
  });

  it("ignores a selection outside the PDF or without text", () => {
    const { container, two } = setup();
    const outside = document.createElement("p");
    outside.textContent = "elsewhere";
    document.body.appendChild(outside);
    const away = document.createRange();
    away.selectNodeContents(outside);
    expect(describePdfSelection(selectionOf(away, [domRect(1, 1, 5, 5)]), container, toPagePoint, (text) => text)).toBeNull();

    const blank = document.createRange();
    blank.setStart(two.texts[0], 0);
    blank.setEnd(two.texts[0], 2);
    expect(describePdfSelection(selectionOf(blank, [domRect(10, 810, 20, 10)]), container, toPagePoint, (text) => text)).toBeNull();

    const collapsed = { isCollapsed: true, rangeCount: 1 } as unknown as Selection;
    expect(describePdfSelection(collapsed, container, toPagePoint, (text) => text)).toBeNull();
  });
});

describe("snapping a selection to words", () => {
  function textRange(node: Text, start: number, end: number, endNode: Text = node): Range {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(endNode, end);
    return range;
  }

  it("widens both ends to whole words", () => {
    const node = document.createTextNode("The quick brown fox");
    expect(snapRangeToWords(textRange(node, 6, 12))).toEqual({ start: 4, end: 15 });
  });

  it("leaves ends already on a word boundary or on spaces", () => {
    const node = document.createTextNode("The quick brown fox");
    expect(snapRangeToWords(textRange(node, 4, 9))).toBeNull();
    expect(snapRangeToWords(textRange(node, 3, 10))).toBeNull();
  });

  it("follows Unicode letters and marks", () => {
    const node = document.createTextNode("naïve Größe 数学");
    expect(snapRangeToWords(textRange(node, 2, 8))).toEqual({ start: 0, end: 11 });
  });

  it("updates the document selection, keeping its direction", () => {
    const container = document.createElement("div");
    const first = document.createElement("span");
    first.textContent = "alpha beta";
    const second = document.createElement("span");
    second.textContent = "gamma delta";
    container.append(first, second);
    document.body.appendChild(container);
    const a = first.firstChild as Text;
    const b = second.firstChild as Text;
    const selection = document.getSelection() as Selection;

    selection.setBaseAndExtent(a, 7, b, 2);
    expect(snapSelectionToWords(selection, container)).toBe(true);
    expect(selection.toString()).toBe("betagamma");
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([6, 5]);

    selection.setBaseAndExtent(b, 2, a, 8);
    expect(snapSelectionToWords(selection, container)).toBe(true);
    expect(selection.anchorNode).toBe(b);
    expect([selection.anchorOffset, selection.focusOffset]).toEqual([5, 6]);

    expect(snapSelectionToWords(selection, container)).toBe(false);
  });

  it("leaves a selection outside the container alone", () => {
    const outside = document.createElement("p");
    outside.textContent = "outside words";
    document.body.appendChild(outside);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const selection = document.getSelection() as Selection;
    selection.setBaseAndExtent(outside.firstChild as Text, 2, outside.firstChild as Text, 5);
    expect(snapSelectionToWords(selection, container)).toBe(false);
    expect(selection.toString()).toBe("tsi");
  });
});

describe("markFraction with incomplete geometry", () => {
  it("places nothing instead of failing", () => {
    const partial = { width: 612, height: 792 } as unknown as Parameters<typeof markFraction>[1];
    expect(markFraction({ page: 1, x: 0, y: 0, width: 1, height: 1 }, partial)).toBeNull();
  });
});
