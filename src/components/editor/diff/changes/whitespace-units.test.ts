import { describe, expect, it } from "vitest";
import { getChunks, unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import type { TurnUnit } from "@/lib/agent-turns";
import { MERGE_DIFF_CONFIG } from "../diff-config";
import { hideWhitespace, whitespaceOnly, whitespaceUnits } from "./whitespace-units";

function unit(id: string, fromA: number, toA: number, fromB: number, toB: number): TurnUnit {
  return {
    id,
    kind: "text",
    fromA,
    toA,
    fromB,
    toB,
    line: 1,
    beforeLines: [1, 1],
    afterLines: [1, 1],
    currentLines: null,
    state: "applied",
  };
}

function chunkCount(before: string, after: string, hidden: boolean): number {
  const diffConfig = hidden ? hideWhitespace(MERGE_DIFF_CONFIG) : MERGE_DIFF_CONFIG;
  const state = EditorState.create({ doc: after, extensions: [unifiedMergeView({ original: before, diffConfig })] });
  return getChunks(state)?.chunks.length ?? 0;
}

describe("whitespace-only changes", () => {
  it("drops spacing and indentation changes but keeps a tie, a changed word and a blank line", () => {
    expect(whitespaceOnly("a  b", "a b")).toBe(true);
    expect(whitespaceOnly("\tindented", "    indented")).toBe(true);
    expect(whitespaceOnly("Figure 1", "Figure~1")).toBe(false);
    expect(whitespaceOnly("same", "same")).toBe(false);
    expect(whitespaceOnly("one\n\ntwo", "one\ntwo")).toBe(false);
    expect(whitespaceOnly("\n", "")).toBe(false);
  });

  it("filters whole units, keeping mixed ones", () => {
    const before = "a  b\nold words\n";
    const after = "a b\nnew  words\n";
    const units = [unit("spacing", 0, 4, 0, 3), unit("mixed", 5, 14, 4, 14)];
    expect([...whitespaceUnits(units, before, after)]).toEqual(["spacing"]);
  });

  it("hides whitespace-only chunks from CodeMirror's own diff only while asked to", () => {
    expect(chunkCount("alpha  beta\n", "alpha beta\n", false)).toBe(1);
    expect(chunkCount("alpha  beta\n", "alpha beta\n", true)).toBe(0);
    expect(chunkCount("para one\n\npara two\n", "para one\npara two\n", true)).toBe(1);
    expect(chunkCount("alpha beta\n", "alpha gamma\n", true)).toBe(1);
  });
});
