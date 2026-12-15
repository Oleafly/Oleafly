import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { matchesInOrder, narrowOptions, rankedMatches, refinableResult } from "./completion-refine";

const labels = (names: readonly string[]) => names.map((label) => ({ label }));

describe("narrowOptions", () => {
  it("puts a prefix match ahead of the server's earlier but weaker matches", () => {
    const options = labels(["context expression", "import module by expression", "text", "textual"]);
    expect(narrowOptions(options, "text").map((option) => option.label)).toEqual(["text", "textual", "context expression"]);
  });

  it("ranks a whole-word match above a match inside a word, then scattered letters", () => {
    const options = labels(["xtext", "plain text", "t-e-x-t", "texture"]);
    expect(narrowOptions(options, "tex").map((option) => option.label)).toEqual(["texture", "plain text", "xtext", "t-e-x-t"]);
  });

  it("keeps the server's order within a rank and matches on the given text", () => {
    const options = labels(["lamport94", "knuth84"]);
    const byAuthor = (option: { label: string }) => (option.label === "lamport94" ? "knuth lamport94" : option.label);
    expect(narrowOptions(options, "knu", byAuthor).map((option) => option.label)).toEqual(["knuth84", "lamport94"]);
  });
});

describe("rankedMatches", () => {
  it("puts an exact name first, so a capped list never drops it", () => {
    const names = ["label", "Lambda", "lbrace", "l", "L"];
    expect(rankedMatches(names, "l", (name) => name).slice(0, 2)).toEqual(["l", "L"]);
    expect(rankedMatches(names, "lambda", (name) => name)).toEqual(["Lambda"]);
  });
});

describe("matchesInOrder", () => {
  it("needs every character in order", () => {
    expect(matchesInOrder("section", "sct")).toBe(true);
    expect(matchesInOrder("section", "tcs")).toBe(false);
  });
});

describe("refinableResult", () => {
  it("narrows the original list as the token grows and asks again once nothing is left", () => {
    const result = refinableResult({ from: 1, options: labels(["text", "table", "context"]), filter: false }, /^[\w-]*$/u);
    const at = (doc: string) => new CompletionContext(EditorState.create({ doc }), doc.length, false);
    const narrowed = result.update?.(result, 1, 3, at("#te")) as CompletionResult;
    expect(narrowed.options.map((option) => option.label)).toEqual(["text", "context", "table"]);
    expect(narrowed.update?.(narrowed, 1, 5, at("#tabl"))?.options.map((option) => option.label)).toEqual(["table"]);
    expect(result.update?.(result, 1, 4, at("#zzz"))).toBeNull();
    expect(result.update?.(result, 1, 4, at("#t("))).toBeNull();
  });
});
