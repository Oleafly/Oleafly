import { describe, expect, it } from "vitest";
import { parseLineTarget } from "./line-target";

const LINES = 342;
const CURRENT = 100;

function target(input: string) {
  return parseLineTarget(input, CURRENT, LINES);
}

describe("parseLineTarget", () => {
  it("takes a line number and puts the caret at the start of it", () => {
    expect(target("42")).toEqual({ line: 42, column: 1 });
    expect(target("  42  ")).toEqual({ line: 42, column: 1 });
  });

  it("takes a line and a column", () => {
    expect(target("42:7")).toEqual({ line: 42, column: 7 });
  });

  it("takes a column alone on the current line", () => {
    expect(target(":7")).toEqual({ line: CURRENT, column: 7 });
  });

  it("moves down and up from the current line", () => {
    expect(target("+5")).toEqual({ line: 105, column: 1 });
    expect(target("-5")).toEqual({ line: 95, column: 1 });
    expect(target("+5:3")).toEqual({ line: 105, column: 3 });
  });

  it("goes to a share of the file", () => {
    expect(target("50%")).toEqual({ line: 171, column: 1 });
    expect(target("100%")).toEqual({ line: LINES, column: 1 });
    expect(target("0%")).toEqual({ line: 1, column: 1 });
  });

  it("moves by a share of the file from the current line", () => {
    expect(target("+10%")).toEqual({ line: Math.round(LINES * (0.1 + CURRENT / LINES)), column: 1 });
    expect(target("-10%")).toEqual({ line: Math.round(LINES * (-0.1 + CURRENT / LINES)), column: 1 });
  });

  it("keeps the line inside the file and the column at least 1", () => {
    expect(target("0")).toEqual({ line: 1, column: 1 });
    expect(target("9999")).toEqual({ line: LINES, column: 1 });
    expect(target("+9999")).toEqual({ line: LINES, column: 1 });
    expect(target("-9999")).toEqual({ line: 1, column: 1 });
    expect(target("42:0")).toEqual({ line: 42, column: 1 });
  });

  it("refuses anything else", () => {
    for (const input of ["", "   ", "abc", "4 2", "42:", ":", "+", "-", "%", "+:7", ":7%", "42::7", "4.2", "line 42", "42:x"]) {
      expect(target(input), input).toBeNull();
    }
  });
});
