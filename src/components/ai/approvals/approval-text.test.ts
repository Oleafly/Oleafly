import { describe, expect, it } from "vitest";
import { APPROVAL_TEXT_LIMIT, namedRuns, splitApprovalText, summaryRuns } from "./approval-text";
import { oneLine } from "./approval-title";

const char = (point: number) => String.fromCodePoint(point);
const ZWSP = char(0x200b);
const RLO = char(0x202e);
const ZWJ = char(0x200d);
const VS16 = char(0xfe0f);
const ESCAPE = char(0x1b);
const BACKSPACE = char(0x08);
const BELL = char(0x07);
const LINE_SEPARATOR = char(0x2028);

describe("namedRuns", () => {
  it("leaves plain text, tabs and line feeds alone", () => {
    expect(namedRuns("make\tall\nmake test")).toEqual([{ text: "make\tall\nmake test" }]);
    expect(namedRuns("")).toEqual([]);
  });

  it("names carriage returns, backspaces and escapes as backslash escapes", () => {
    expect(namedRuns(`a\r\nb${BACKSPACE}c${ESCAPE}[0m`)).toEqual([
      { text: "a" },
      { text: "\r", named: "\\r" },
      { text: "\nb" },
      { text: BACKSPACE, named: "\\b" },
      { text: "c" },
      { text: ESCAPE, named: "\\e" },
      { text: "[0m" },
    ]);
  });

  it("names other invisible and reordering characters by code point", () => {
    expect(namedRuns(`rm${ZWSP} -rf ${RLO}gpj.exe${BELL}${LINE_SEPARATOR}`).filter((run) => run.named)).toEqual([
      { text: ZWSP, named: "U+200B" },
      { text: RLO, named: "U+202E" },
      { text: BELL, named: "U+0007" },
      { text: LINE_SEPARATOR, named: "U+2028" },
    ]);
  });

  it("keeps the joiners and presentation selectors that belong to an emoji", () => {
    const family = `${char(0x1f469)}${ZWJ}${char(0x1f4bb)}`;
    const heart = `${char(0x2764)}${VS16}`;
    const flame = `${char(0x2764)}${VS16}${ZWJ}${char(0x1f525)}`;
    const toned = `${char(0x1f469)}${char(0x1f3fd)}${ZWJ}${char(0x1f4bb)}`;
    for (const emoji of [family, heart, flame, toned]) expect(namedRuns(`echo ${emoji}`)).toEqual([{ text: `echo ${emoji}` }]);
    expect(namedRuns(`a${ZWJ}b`).filter((run) => run.named)).toEqual([{ text: ZWJ, named: "U+200D" }]);
    expect(namedRuns(`x${VS16}`).filter((run) => run.named)).toEqual([{ text: VS16, named: "U+FE0F" }]);
  });

  it("keeps the tag characters of a subdivision flag, and names stray ones", () => {
    const tags = [0xe0067, 0xe0062, 0xe0073, 0xe0063, 0xe0074, 0xe007f].map(char).join("");
    const scotland = `${char(0x1f3f4)}${tags}`;
    expect(namedRuns(`echo ${scotland}`)).toEqual([{ text: `echo ${scotland}` }]);
    expect(namedRuns(`a${char(0xe0067)}`)).toEqual([{ text: "a" }, { text: char(0xe0067), named: "U+E0067" }]);
  });

  it("names a joiner again once plain text has ended the emoji before it", () => {
    const fire = char(0x1f525);
    expect(namedRuns(`${char(0x2705)} ${ZWJ}${fire}`)).toEqual([
      { text: `${char(0x2705)} ` },
      { text: ZWJ, named: "U+200D" },
      { text: fire },
    ]);
  });

  it("stops naming after the cap and keeps the rest as plain text", () => {
    const runs = namedRuns(`${ZWSP}a${ZWSP}b${ZWSP}`, 2);
    expect(runs.filter((run) => run.named)).toHaveLength(2);
    expect(runs.at(-1)).toEqual({ text: `b${ZWSP}` });
  });
});

describe("splitApprovalText", () => {
  it("shows text up to the limit whole", () => {
    const text = "x".repeat(APPROVAL_TEXT_LIMIT);
    expect(splitApprovalText(text)).toEqual({ head: [{ text }], tail: null, hidden: 0 });
  });

  it("shows the beginning and the end of longer text and counts what it leaves out", () => {
    const text = `${"a".repeat(60_000)}${"b".repeat(60_000)}| sh`;
    const parts = splitApprovalText(text);
    const head = parts.head.map((run) => run.text).join("");
    const tail = (parts.tail ?? []).map((run) => run.text).join("");
    expect(head).toHaveLength(96_000);
    expect(tail).toHaveLength(4_000);
    expect(tail.endsWith("| sh")).toBe(true);
    expect(parts.hidden).toBe(text.length - 100_000);
  });

  it("never splits a character in two", () => {
    const emoji = char(0x1f600);
    const text = `${"a".repeat(95_999)}${emoji}${"b".repeat(10_000)}${emoji}${"c".repeat(3_999)}`;
    const parts = splitApprovalText(text);
    const head = parts.head.map((run) => run.text).join("");
    const tail = (parts.tail ?? []).map((run) => run.text).join("");
    expect(head).toBe("a".repeat(95_999));
    expect(tail).toBe("c".repeat(3_999));
    expect(head.length + parts.hidden + tail.length).toBe(text.length);
  });

  it("keeps a character that ends right at the cut in the beginning", () => {
    const emoji = char(0x1f600);
    const text = `${"a".repeat(95_998)}${emoji}${"b".repeat(10_000)}`;
    const parts = splitApprovalText(text);

    expect(parts.head.map((run) => run.text).join("")).toBe(`${"a".repeat(95_998)}${emoji}`);
    expect(parts.hidden).toBe(6_000);
  });
});

describe("summaryRuns", () => {
  it("names hidden characters in a summary and keeps only as much as one line can show, whole characters only", () => {
    expect(summaryRuns(`rm -rf ${RLO}gpj.exe`)).toEqual([{ text: "rm -rf " }, { text: RLO, named: "U+202E" }, { text: "gpj.exe" }]);
    const emoji = char(0x1f600);
    const runs = summaryRuns(`${"a".repeat(1_999)}${emoji}${"b".repeat(10)}`);
    expect(runs).toEqual([{ text: "a".repeat(1_999) }]);
  });
});

describe("oneLine", () => {
  it("collapses line breaks into single spaces", () => {
    expect(oneLine("  cd paper \n\n  latexmk -pdf\r\nmain.tex  ")).toBe("cd paper latexmk -pdf main.tex");
    expect(oneLine(`a${LINE_SEPARATOR}b`)).toBe("a b");
  });
});
