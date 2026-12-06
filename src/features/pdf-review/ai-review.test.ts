import { beforeEach, describe, expect, it, vi } from "vitest";

const completeText = vi.hoisted(() => vi.fn());
const annotations = vi.hoisted(() => ({
  state: { projectId: "p", loaded: true, load: vi.fn(async () => {}), add: vi.fn() },
}));

vi.mock("@/lib/agent-backend", () => ({ completeText }));
vi.mock("@/store/pdf-annotations", () => ({
  usePdfAnnotationsStore: { getState: () => annotations.state },
}));
vi.mock("@/features/synctex", () => ({
  sourceTexts: () => ({
    "main.tex": "\\section{Intro}\nWe show that the method is fast.\nIt is also accurate.\n",
    "chapters/two.tex": "More text here.\n",
  }),
}));
vi.mock("@/lib/tex-root", () => ({ resolveEffectiveMainDoc: () => ({ mainDoc: "main.tex" }) }));

import { checkFinding, findingAnnotation, numberedSources, parseFindings, reviewWithAi } from "./ai-review";

const texts = { "main.tex": "line one\nThe method is fast\nand accurate.\nlast line\n" };

beforeEach(() => {
  completeText.mockReset();
  annotations.state.add.mockReset();
  annotations.state.load.mockClear();
  annotations.state.projectId = "p";
  annotations.state.loaded = true;
});

describe("parseFindings", () => {
  it("reads a JSON array inside fences or prose", () => {
    expect(parseFindings('```json\n[{"a":1}]\n```')).toEqual([{ a: 1 }]);
    expect(parseFindings('Here you go: [{"a":2}] done')).toEqual([{ a: 2 }]);
  });

  it("gives nothing for broken or missing JSON", () => {
    expect(parseFindings("no findings")).toEqual([]);
    expect(parseFindings("[{broken")).toEqual([]);
    expect(parseFindings('{"a":1}')).toEqual([]);
  });
});

describe("checkFinding", () => {
  it("finds the quote near the given line, across a line break", () => {
    const finding = checkFinding(
      { path: "main.tex", line: 2, quote: "is fast and accurate", comment: "Say how fast.", replacement: "" },
      texts,
    );
    expect(finding).toEqual({ path: "main.tex", startLine: 2, endLine: 3, quote: "is fast and accurate", comment: "Say how fast." });
  });

  it("looks through the whole file when the line is wrong, and adds the suggested text", () => {
    const finding = checkFinding({ path: "main.tex", line: 99, quote: "last line", comment: "Cut this.", replacement: "end" }, texts);
    expect(finding?.startLine).toBe(4);
    expect(finding?.comment).toBe("Cut this.\n\nend");
  });

  it("drops findings it can't check on their own", () => {
    expect(checkFinding(null, texts)).toBeNull();
    expect(checkFinding({ path: "missing.tex", line: 1, quote: "x", comment: "y" }, texts)).toBeNull();
    expect(checkFinding({ path: "main.tex", line: 1, quote: "not in the file", comment: "y" }, texts)).toBeNull();
    expect(checkFinding({ path: "main.tex", line: 1, quote: "line one", comment: "" }, texts)).toBeNull();
  });
});

describe("numberedSources and findingAnnotation", () => {
  it("numbers lines and puts the main document first", () => {
    const text = numberedSources({ "b.tex": "B", "main.tex": "A\nA2" }, "main.tex");
    expect(text.split("\n")).toEqual(["=== main.tex ===", "1: A", "2: A2", "=== b.tex ===", "1: B"]);
  });

  it("stops at the size limit", () => {
    const text = numberedSources({ "main.tex": "x".repeat(70_000) }, "main.tex");
    expect(text).toBe("=== main.tex ===");
  });

  it("turns a finding into an unplaced AI review annotation", () => {
    const annotation = findingAnnotation({ path: "main.tex", startLine: 2, endLine: 2, quote: "fast", comment: "c" }, texts);
    expect(annotation).toMatchObject({
      kind: "comment",
      origin: "aiReview",
      boxes: [],
      build: null,
      source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "The method is fast" },
    });
  });
});

describe("reviewWithAi", () => {
  it("adds each finding that checks out and counts the rest", async () => {
    completeText.mockResolvedValue(
      JSON.stringify([
        { path: "main.tex", line: 2, quote: "the method is fast", comment: "How fast?", replacement: "" },
        { path: "main.tex", line: 1, quote: "invented text", comment: "Nope", replacement: "" },
        { path: "chapters/two.tex", line: 1, quote: "More text", comment: "Vague", replacement: "" },
      ]),
    );
    annotations.state.add.mockResolvedValueOnce({ id: "a1" }).mockResolvedValueOnce(null);
    const outcome = await reviewWithAi("p");
    expect(outcome).toEqual({ added: 1, dropped: 2 });
    expect(completeText.mock.calls[0][0].user).toContain("=== main.tex ===");
    expect(annotations.state.load).not.toHaveBeenCalled();
  });

  it("loads the annotations of the project first", async () => {
    completeText.mockResolvedValue("[]");
    annotations.state.loaded = false;
    expect(await reviewWithAi("p")).toEqual({ added: 0, dropped: 0 });
    expect(annotations.state.load).toHaveBeenCalledWith("p");
  });
});
