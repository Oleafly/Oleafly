import { describe, expect, it } from "vitest";
import {
  layoutLine,
  type MinimapInput,
  minimapGeometry,
  type RoleSpan,
  scrollAfterDrag,
  scrollCenteredOn,
} from "./minimap-layout";

function picture(text: string, limits: { columns: number; rows?: number }, spans: readonly RoleSpan[] = []): string[] {
  const rows: string[][] = [];
  layoutLine(text, spans, { rows: 1, tabSize: 4, ...limits }, (row, column, width, role) => {
    rows[row] ??= [];
    for (let at = column; at < column + width; at += 1) {
      expect(rows[row][at], "runs do not overlap").toBeUndefined();
      rows[row][at] = String(role);
    }
  });
  return Array.from(rows, (row) => Array.from(row ?? [], (cell) => cell ?? " ").join(""));
}

describe("layoutLine", () => {
  it("keeps the gaps between words and the roles of their parts", () => {
    expect(picture("  \\item{a} bc", { columns: 40 }, [
      { from: 2, to: 7, role: 1 },
      { from: 8, to: 9, role: 2 },
    ])).toEqual(["  11111020 00"]);
  });

  it("counts a tab up to the next stop and wide characters twice", () => {
    expect(picture("a\tb", { columns: 40 })).toEqual(["0   0"]);
    expect(picture("中文 a", { columns: 40 })).toEqual(["0000 0"]);
    expect(picture("e\u0301x 😀b", { columns: 40 })).toEqual(["00 00"]);
  });

  it("cuts a line that does not wrap at the edge", () => {
    expect(picture("abcdef ghij", { columns: 8 })).toEqual(["000000 0"]);
    expect(picture("abcdefghij", { columns: 4 })).toEqual(["0000"]);
  });

  it("moves whole words to the next row and splits only those that are too long", () => {
    expect(picture("aaaa bbbb cccc", { columns: 9, rows: 4 })).toEqual(["0000 0000", "0000"]);
    expect(picture("aa bbbbbbbbbb c", { columns: 6, rows: 4 })).toEqual(["00", "000000", "0000 0"]);
  });

  it("stops after the rows the line has", () => {
    expect(picture("aaaa bbbb cccc dddd", { columns: 4, rows: 2 })).toEqual(["0000", "0000"]);
    expect(picture("aaaaaaaaaaaa", { columns: 4, rows: 2 })).toEqual(["0000", "0000"]);
  });

  it("draws nothing for a blank line", () => {
    expect(picture("   \t ", { columns: 8 })).toEqual([]);
  });
});

describe("minimapGeometry", () => {
  const input = (change: Partial<MinimapInput>): MinimapInput => ({
    content: 22_000,
    viewport: 880,
    scroll: 0,
    scale: 0.1,
    ...change,
  });

  it("puts the slider over the text on screen", () => {
    for (const scroll of [0, 4_000, 11_111, 21_120]) {
      const { offset, slider } = minimapGeometry(input({ scroll }));
      expect(slider.top + offset).toBeCloseTo(scroll * 0.1);
      expect(slider.height).toBe(88);
    }
  });

  it("moves the picture so that both ends of the document can be reached", () => {
    expect(minimapGeometry(input({ scroll: 0 }))).toMatchObject({ offset: 0, slider: { top: 0 } });
    const end = minimapGeometry(input({ scroll: 21_120 }));
    expect(end.offset).toBeCloseTo(2_200 - 880);
    expect(end.slider.top + end.slider.height).toBeCloseTo(880);
  });

  it("leaves a picture that fits where it is", () => {
    const { offset, slider, travel } = minimapGeometry(input({ content: 4_400, scroll: 3_520 }));
    expect(offset).toBe(0);
    expect(slider.top + slider.height).toBeCloseTo(440);
    expect(travel).toBeCloseTo(352);
  });

  it("stands still when there is nothing to scroll", () => {
    const geometry = minimapGeometry(input({ content: 500 }));
    expect(geometry).toMatchObject({ offset: 0, limit: 0, travel: 0, slider: { top: 0 } });
    expect(scrollAfterDrag(0, 40, geometry)).toBe(0);
    expect(scrollCenteredOn(300, geometry, input({ content: 500 }))).toBe(0);
  });

  it("centres the place that was clicked", () => {
    const at = input({ scroll: 11_000 });
    const geometry = minimapGeometry(at);
    const clicked = 200;
    const scroll = scrollCenteredOn(clicked, geometry, at);
    expect(scroll + at.viewport / 2).toBeCloseTo((clicked + geometry.offset) / at.scale);
    expect(scrollCenteredOn(0, minimapGeometry(input({})), input({}))).toBe(0);
    expect(scrollCenteredOn(880, minimapGeometry(input({ scroll: 21_120 })), input({ scroll: 21_120 }))).toBe(21_120);
  });

  it("keeps the slider under the pointer while it is dragged", () => {
    const start = minimapGeometry(input({ scroll: 5_000 }));
    const scroll = scrollAfterDrag(5_000, 120, start);
    expect(minimapGeometry(input({ scroll })).slider.top).toBeCloseTo(start.slider.top + 120);
    expect(scrollAfterDrag(5_000, 5_000, start)).toBe(start.limit);
    expect(scrollAfterDrag(5_000, -5_000, start)).toBe(0);
  });
});
