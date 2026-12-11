import { afterEach, describe, expect, it, vi } from "vitest";
import type { PdfTextRun } from "./pdfController";
import { mergeWordRects, pageLines, wordInRects, wordKey, wordRect } from "./pdfWords";

function run(str: string, x: number, top: number, width = str.length * 5, hasEOL = false): PdfTextRun {
  return { str, x, top, width, height: 10, hasEOL };
}

describe("pageLines", () => {
  it("splits runs into words with boxes proportional to their characters", () => {
    const [line] = pageLines(1, [run("The cat", 10, 100)]);
    expect(line.words.map((word) => word.text)).toEqual(["The", "cat"]);
    expect(line.words[1]).toMatchObject({ page: 1, x: 30, width: 15, y: 100, height: 10 });
  });

  it("groups runs that share a baseline into one line and starts a new line after an end of line", () => {
    const lines = pageLines(2, [run("first ", 10, 100), run("half", 45, 100.5, 20, true), run("next", 10, 120)]);
    expect(lines.map((line) => line.words.map((word) => word.text))).toEqual([["first", "half"], ["next"]]);
  });

  it("glues a word split across touching runs", () => {
    const [line] = pageLines(1, [run("Hel", 10, 100, 15), run("lo world", 25.5, 100, 40)]);
    expect(line.words.map((word) => word.text)).toEqual(["Hello", "world"]);
    expect(line.words[0].key).toBe("Hello");
    expect(line.words[0].width).toBeCloseTo(25.5);
  });

  it("takes each character of a script that puts no spaces between words as a word, however its runs are split", () => {
    const whole = pageLines(1, [run("使用BERT模型", 10, 100, 80)])[0].words;
    expect(whole.map((word) => word.text)).toEqual(["使", "用", "BERT", "模", "型"]);
    expect(whole[3]).toMatchObject({ x: 70, width: 10 });
    const split = pageLines(1, [run("使", 10, 100, 10), run("用BERT模", 20, 100, 60), run("型", 80, 100, 10)])[0].words;
    expect(split.map((word) => word.text)).toEqual(["使", "用", "BERT", "模", "型"]);
  });

  it("marks a hyphenated line end that continues in lower case", () => {
    const lines = pageLines(1, [run("a differ-", 10, 100, 45, true), run("ent result", 10, 112, 50)]);
    expect(lines[0].words.at(-1)?.joinsNext).toBe(true);
    const capital = pageLines(1, [run("a well-", 10, 100, 35, true), run("Known", 10, 112, 25)]);
    expect(capital[0].words.at(-1)?.joinsNext).toBeUndefined();
  });

  it("skips runs with no text or no height", () => {
    const lines = pageLines(1, [{ str: "", x: 0, top: 0, width: 0, height: 10, hasEOL: true }, { ...run("x", 0, 0), height: 0 }]);
    expect(lines).toEqual([]);
  });
});

describe("word boxes in a proportional font", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("places words by the measured width of the text before them, scaled to the run", () => {
    const wide = (text: string) => [...text].reduce((sum, char) => sum + (char === "m" ? 3 : 1), 0) * 10;
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext() {
          return { font: "", measureText: (text: string) => ({ width: wide(text) }) };
        }
      },
    );
    const [line] = pageLines(1, [{ ...run("mmm ab", 0, 100, 60), fontFamily: "serif" }]);
    expect(line.words[0]).toMatchObject({ text: "mmm", x: 0, width: 45 });
    expect(line.words[1]).toMatchObject({ text: "ab", x: 50, width: 10 });
    const [even] = pageLines(1, [run("mmm ab", 0, 100, 60)]);
    expect(even.words[1]).toMatchObject({ x: 40, width: 20 });
  });
});

describe("right-to-left runs", () => {
  const rtl = (str: string, x: number, top: number, width = str.length * 5, hasEOL = false): PdfTextRun => ({
    ...run(str, x, top, width, hasEOL),
    rtl: true,
  });

  it("places words from the right edge of the run", () => {
    const [line] = pageLines(1, [rtl("שלום עולם", 10, 100)]);
    expect(line.words).toEqual([
      expect.objectContaining({ text: "שלום", x: 35, width: 20, rtl: true }),
      expect.objectContaining({ text: "עולם", x: 10, width: 20, rtl: true }),
    ]);
  });

  it("glues a word split across touching runs and keeps the ones apart separate", () => {
    const [line] = pageLines(1, [rtl("ראשון של", 100, 100, 40), rtl("ום", 89.5, 100, 10), rtl("סוף", 60, 100, 15)]);
    expect(line.words.map((word) => word.text)).toEqual(["ראשון", "שלום", "סוף"]);
    expect(line.words[1]).toMatchObject({ x: 89.5, width: 20.5 });
  });

  it("merges neighbouring words into one box and leaves a far one out", () => {
    const [line] = pageLines(1, [rtl("אחת שתים", 100, 100, 40), rtl("רחוק", 20, 100, 20)]);
    expect(mergeWordRects(line.words)).toEqual([
      { page: 1, x: 100, y: 100, width: 40, height: 10 },
      { page: 1, x: 20, y: 100, width: 20, height: 10 },
    ]);
  });
});

describe("word helpers", () => {
  it("normalizes ligatures and soft hyphens in keys", () => {
    expect(wordKey("ﬁle")).toBe("file");
    expect(wordKey("co­op")).toBe("coop");
  });

  it("finds words inside rectangles on their own page", () => {
    const [line] = pageLines(3, [run("alpha beta", 10, 100)]);
    expect(wordInRects(line.words[0], [{ page: 3, x: 5, y: 95, width: 40, height: 20 }])).toBe(true);
    expect(wordInRects(line.words[0], [{ page: 4, x: 5, y: 95, width: 40, height: 20 }])).toBe(false);
    expect(wordRect(line.words[1])).toEqual({ page: 3, x: 40, y: 100, width: 20, height: 10 });
  });

  it("merges neighbouring words on a line into one box", () => {
    const lines = pageLines(1, [run("one two", 10, 100, 35, true), run("three", 10, 120)]);
    const rects = mergeWordRects([...lines[0].words, ...lines[1].words]);
    expect(rects).toHaveLength(2);
    expect(rects[0]).toMatchObject({ page: 1, x: 10, width: 35 });
    expect(rects[1]).toMatchObject({ x: 10, y: 120 });
    expect(mergeWordRects([])).toEqual([]);
  });
});
