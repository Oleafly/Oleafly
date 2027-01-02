import type { LineChange } from "@oleafly/editor";
import { describe, expect, it } from "vitest";
import { lineChanges, linesOf, movedEdits, withOthersEdits } from "./line-changes";

const SIGNS = { added: "+", modified: "~", deleted: "-" };

function marks(before: string, after: string): string[] {
  return lineChanges(linesOf(before), linesOf(after)).map(({ kind, line, lines }) => `${SIGNS[kind]}${line}x${lines}`);
}

function text(...lines: string[]): string {
  return lines.join("\n");
}

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAIN_LINES = ["", "a b", String.raw`\begin{x}`, String.raw`\end{x}`];

function randomlyEdited(lines: readonly string[], pick: (count: number) => number, word: () => string): string[] {
  const next = [...lines];
  for (let edit = pick(6); edit > 0; edit -= 1) {
    const at = pick(next.length);
    const kind = pick(3);
    if (kind === 0) next.splice(at, pick(4));
    else if (kind === 1) next.splice(at, 0, ...Array.from({ length: pick(4) }, () => word()));
    else if (next.length > 0) next[at] += "w";
  }
  return next.length > 0 ? next : [""];
}

function tally(changes: readonly LineChange[]) {
  const changed = new Set<number>();
  const total = { added: 0, modified: 0, deleted: 0 };
  let reached = 0;
  for (const { kind, line, lines } of changes) {
    total[kind] += lines;
    expect(line).toBeGreaterThanOrEqual(kind === "deleted" ? reached : reached + 1);
    const shown = kind === "deleted" ? 0 : lines;
    for (let index = line; index < line + shown; index += 1) changed.add(index);
    reached = kind === "deleted" ? line : line + lines - 1;
  }
  return { changed, ...total };
}

function expectInOrder(some: readonly string[], all: readonly string[]) {
  let at = 0;
  for (const line of some) {
    const found = all.indexOf(line, at);
    expect(found).toBeGreaterThanOrEqual(at);
    at = found + 1;
  }
}

describe("lineChanges", () => {
  it("finds nothing in an unchanged text", () => {
    expect(marks("a\nb\n", "a\nb\n")).toEqual([]);
    expect(marks("", "")).toEqual([]);
  });

  it("tells an added line from a changed one, a removed one and an unchanged one", () => {
    const before = text("\\begin{proof}", "unchanged text", "modified line", "more unchanged text", "gone", "\\end{proof}");
    const after = text(
      "\\begin{proof}",
      "unchanged text",
      "a brand new sentence",
      "modified lines",
      "more unchanged text",
      "\\end{proof}",
    );
    expect(marks(before, after)).toEqual(["+3x1", "~4x1", "-5x1"]);
  });

  it("marks a new line above or below the line it was typed next to", () => {
    const line = "We thank Alice and Bob for their help with the data.";
    const edited = "I thank Alice and Bob for all their help with this.";
    const fresh = "We also wrote a completely different sentence here.";
    expect(marks(line, text(fresh, edited))).toEqual(["+1x1", "~2x1"]);
    expect(marks(line, text(edited, fresh))).toEqual(["~1x1", "+2x1"]);
    expect(marks("  \\item a", text("  \\item some brand new words", "  \\item ab"))).toEqual(["+1x1", "~2x1"]);
  });

  it("marks a line split in two as one changed and one added line", () => {
    expect(marks(text("a", "one two three four", "z"), text("a", "one two three", "four", "z"))).toEqual(["~2x1", "+3x1"]);
  });

  it("marks lines joined into one as a changed line with a removal beside it", () => {
    expect(marks(text("a", "one two three", "four", "z"), text("a", "one two three four", "z"))).toEqual(["~2x1", "-2x1"]);
    expect(marks(text("a", "x", "one two three", "z"), text("a", "one two three!", "z"))).toEqual(["-1x1", "~2x1"]);
  });

  it("puts removals at the start and at the end of the text", () => {
    expect(marks(text("a", "b", "c"), text("c"))).toEqual(["-0x2"]);
    expect(marks(text("a", "b", "c"), text("a"))).toEqual(["-1x2"]);
  });

  it("treats an empty file as having no lines", () => {
    expect(marks("", text("a", "b"))).toEqual(["+1x2"]);
    expect(marks("", "a\nb\n")).toEqual(["+1x2"]);
    expect(marks(text("a", "b"), "")).toEqual(["-0x2"]);
    expect(marks("a\nb\n", "")).toEqual(["-0x2"]);
  });

  it("ignores how the lines end", () => {
    expect(marks("a\r\nb\r\n", "a\nb\n")).toEqual([]);
  });

  it.each([
    ["an added figure before one that starts the same", "", ["+3x6"]],
    ["one that is indented", "  ", ["+3x6"]],
  ])("marks %s as one whole block", (_, indent, expected) => {
    const figure = (name: string) => [
      String.raw`\begin{figure}`,
      String.raw`${indent}\centering`,
      String.raw`${indent}\includegraphics{${name}}`,
      String.raw`${indent}\caption{${name}}`,
      String.raw`\end{figure}`,
    ];
    const before = text("Intro.", "", ...figure("old"), "", "Outro.");
    const after = text("Intro.", "", ...figure("new"), "", ...figure("old"), "", "Outro.");
    expect(marks(before, after)).toEqual(expected);
    expect(marks(after, before)).toEqual(["-2x6"]);
  });

  it("marks an added entry or brace group as one whole block", () => {
    const opening = String.raw`\foo{`;
    const before = text(opening, "  a", "}", "end");
    const after = text(opening, "  b", "}", opening, "  a", "}", "end");
    expect(marks(before, after)).toEqual(["+1x3"]);
  });

  it("keeps an unchanged line between two changes that could slide together", () => {
    expect(marks(text("a", "x", "x", "b"), text("a", "x", "x", "x", "b!"))).toEqual(["+4x1", "~5x1"]);
  });

  it("counts rewritten lines as changed even when there are too many to compare", () => {
    const before = Array.from({ length: 900 }, (_, index) => `line ${index}`);
    const after = before.map((line) => `  ${line}`);
    expect(marks(text(...before), text(...after))).toEqual(["~1x900"]);
    expect(marks(text(...before), text(...after, "one more"))).toEqual(["~1x900", "+901x1"]);
  });

  it("still finds the unchanged lines after hundreds of edits", () => {
    const before = Array.from({ length: 4_000 }, (_, index) => (index % 3 === 2 ? "" : `line ${index}`));
    const after = before.flatMap((line, index) => {
      if (index % 9 === 1) return [`${line}!`];
      return index % 9 === 3 ? [line, `new ${index}`] : [line];
    });
    const found = lineChanges(before, after);
    const total = (kind: string) => found.filter((change) => change.kind === kind).reduce((sum, { lines }) => sum + lines, 0);
    expect([total("modified"), total("added"), total("deleted")]).toEqual([445, 445, 0]);
    expect(found.every(({ kind, line }) => (kind === "added" ? after[line - 1].startsWith("new") : after[line - 1].endsWith("!")))).toBe(true);
  });

  it("accounts for every line of random edits", () => {
    const next = random(7);
    const pick = (count: number) => Math.floor(next() * count);
    for (let round = 0; round < 2_000; round += 1) {
      const words = pick(2) ? 4 : 40;
      const word = () => `w${pick(words)}`;
      const before = Array.from({ length: pick(30) + 1 }, () => PLAIN_LINES[pick(PLAIN_LINES.length + 1)] ?? word());
      const after = randomlyEdited(before, pick, word);
      const { changed, added, modified, deleted } = tally(lineChanges(before, after));
      if (text(...before) === "" || text(...after) === "") continue;
      const kept = after.filter((_, index) => !changed.has(index + 1));
      expect(kept.length + modified + deleted).toBe(before.length);
      expect(kept.length + modified + added).toBe(after.length);
      expectInOrder(kept, before);
    }
  });
});

describe("withOthersEdits", () => {
  it("takes the new text as it is while nothing of mine has changed", () => {
    expect(withOthersEdits("a\nb", "a\nb", "a\nX\nb")).toBe("a\nX\nb");
  });

  it("keeps my changes marked and leaves a co-author's unmarked", () => {
    const opened = text("one", "two", "three", "four", "five");
    const mine = text("one", "two!", "new", "three", "four", "five");
    const both = text("zero", "one", "two!", "new", "three", "five", "six");
    const folded = withOthersEdits(opened, mine, both);
    expect(folded).toBe(text("zero", "one", "two", "three", "five", "six"));
    expect(marks(folded, both)).toEqual(["~3x1", "+4x1"]);
  });

  it("puts lines a co-author adds beside mine on their own side", () => {
    expect(withOthersEdits(text("a", "b"), text("a", "mine", "b"), text("a", "theirs", "mine", "b"))).toBe(text("a", "theirs", "b"));
    expect(withOthersEdits(text("a", "b"), text("a", "mine", "b"), text("a", "mine", "theirs", "b"))).toBe(text("a", "theirs", "b"));
    expect(withOthersEdits(text("a", "gone", "b"), text("a", "b"), text("a", "theirs", "b"))).toBe(text("a", "gone", "theirs", "b"));
  });

  it("leaves a line both of us changed as my change", () => {
    const opened = text("a", "b", "c");
    expect(withOthersEdits(opened, text("a", "b mine", "c"), text("a", "b mine and theirs", "c"))).toBe(opened);
    expect(withOthersEdits(opened, text("a", "b mine", "c"), text("a", "c"))).toBe(opened);
  });

  it("never marks a line that only a co-author touched", () => {
    const next = random(11);
    const pick = (count: number) => Math.floor(next() * count);
    const edit = (block: string[], label: string) =>
      block.flatMap((line, index) => {
        const chance = pick(5);
        if (chance === 0) return [];
        if (chance === 1) return [line, `${label} ${index} ${pick(100)}`];
        return [chance === 2 ? `${line} ${label}` : line];
      });
    for (let round = 0; round < 500; round += 1) {
      const blocks = Array.from({ length: 6 }, (_, block) =>
        Array.from({ length: pick(5) + 1 }, (_unused, index) => `block ${block} line ${index}`),
      );
      const join = (parts: string[][]) => parts.flatMap((block, index) => [`fence ${index}`, ...block]).join("\n");
      const mine = blocks.map((block, index) => (index % 2 === 0 ? edit(block, "me") : block));
      const both = mine.map((block, index) => (index % 2 === 1 ? edit(block, "them") : block));
      const folded = withOthersEdits(join(blocks), join(mine), join(both));
      expect(folded).toBe(join(blocks.map((block, index) => (index % 2 === 1 ? both[index] : block))));
    }
  });
});

describe("movedEdits", () => {
  const PLACE = /<\d+>/gu;
  const placesIn = (source: string) =>
    [...source.matchAll(PLACE)].map((match) => ({ name: match[0], from: match.index, to: match.index + match[0].length }));
  const found = (before: string, after: string) => {
    const moved = movedEdits(placesIn(before), before, after);
    for (const { name, from, to } of moved) expect(after.slice(from, to)).toBe(name);
    return moved.map(({ name }) => name);
  };

  it("keeps every place in an unchanged text", () => {
    const line = "a <1> b <2>";
    expect(movedEdits(placesIn(line), line, line)).toEqual(placesIn(line));
  });

  it("follows a place when text is typed around it", () => {
    const before = text("top", "see <1> and <2>.", "end");
    expect(found(before, text("new line", "top", "see <1> and <2>.", "end"))).toEqual(["<1>", "<2>"]);
    expect(found(before, text("top", "Please see <1> and <2>.", "end"))).toEqual(["<1>", "<2>"]);
    expect(found(before, text("top", "see <1> and also <2>.", "end"))).toEqual(["<1>", "<2>"]);
    expect(found(before, text("top", "see <1>s and x<2>.", "end"))).toEqual(["<1>", "<2>"]);
    expect(found(before, text("see <1> and <2>."))).toEqual(["<1>", "<2>"]);
  });

  it("follows a place between two changes, also in lines next to each other", () => {
    const before = text("a <1>", "b <2>", "c <3>", "d <4>");
    expect(found(before, text("A <1>", "b <2>", "c <3>", "D <4>"))).toEqual(["<1>", "<2>", "<3>", "<4>"]);
    expect(found(before, text("AA <1>", "BB <2>", "CC <3>", "DD <4>"))).toEqual(["<1>", "<2>", "<3>", "<4>"]);
  });

  it("follows a place in a line that changed on both sides of it, or that got a new line above it", () => {
    const before = "The first <1> and the second <2> are here.";
    expect(found(before, "Our first <1> and the second <2> are there.")).toEqual(["<1>", "<2>"]);
    expect(found(before, text("A sentence that was not there before.", "The first <1> and a second <2> are here."))).toEqual(["<1>", "<2>"]);
    expect(found(before, text("The first <1> and", "the second <2> is here."))).toEqual(["<1>", "<2>"]);
  });

  it("does not take a word of a rewritten line for the one that stood there", () => {
    const before = "We show that this holds in general.";
    const at = before.indexOf("that");
    const place = [{ from: at, to: at + 4 }];
    expect(movedEdits(place, before, "It is known that, as others found, some cases differ.")).toEqual([]);
    expect(movedEdits(place, before, "We show that some cases differ from what others found.")).toEqual(place);
  });

  it("leaves out a place that was changed or removed, and only that one", () => {
    const before = text("a <1>", "b <2>", "c <3>", "d <4>");
    expect(found(before, text("a <1>", "b <two>", "c <3>", "d <4>"))).toEqual(["<1>", "<3>", "<4>"]);
    expect(found(before, text("a <1>", "c <3>", "d <4>"))).toEqual(["<1>", "<3>", "<4>"]);
    expect(found(before, text("a <1>", "b <2>"))).toEqual(["<1>", "<2>"]);
    expect(found(before, "")).toEqual([]);
  });

  it("drops zero-width edits when text at or touching the insertion point changed", () => {
    const at = (offset: number) => [{ from: offset, to: offset }];
    expect(movedEdits(at(0), "\nbar", "typed\nbar")).toEqual([]);
    expect(movedEdits(at(0), "\nbar", "\nbaz")).toEqual([{ from: 0, to: 0 }]);
    expect(movedEdits(at(4), "bar\n", "bar\ntyped")).toEqual([]);
    expect(movedEdits(at(4), "bar\n", "top\nbar\n")).toEqual([{ from: 8, to: 8 }]);
    expect(movedEdits(at(2), "a  b", "a b")).toEqual([]);
    expect(movedEdits(at(2), "a  b", "a x b")).toEqual([]);
    expect(movedEdits(at(2), "a  b", "aa  b")).toEqual([{ from: 3, to: 3 }]);
  });

  it("finds every place on an untouched line after random edits", () => {
    const next = random(5);
    const pick = (count: number) => Math.floor(next() * count);
    for (let round = 0; round < 1_000; round += 1) {
      const before = Array.from({ length: pick(20) + 1 }, (_, index) => `${"x".repeat(pick(4))}<${index}>${"y".repeat(pick(4))}`);
      const after = randomlyEdited(before, pick, () => `new ${pick(9)}`);
      const names = found(text(...before), text(...after));
      const untouched = before.flatMap((line, index) => (after.includes(line) ? [`<${index}>`] : []));
      expect(names).toEqual(expect.arrayContaining(untouched));
      expect(new Set(names).size).toBe(names.length);
    }
  });
});
