import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewPdfAnnotation } from "@/lib/tauri";

interface StreamArgs {
  effort?: string;
  user: string;
  signal: AbortSignal;
  onToken: (full: string) => void;
}

const streamText = vi.hoisted(() => vi.fn<(args: StreamArgs) => Promise<string>>());
const annotations = vi.hoisted(() => ({
  state: {
    projectId: "p" as string | null,
    loaded: true,
    load: vi.fn(async (_projectId: string) => {}),
    add: vi.fn(),
    addMany: vi.fn(
      async (inputs: readonly NewPdfAnnotation[], _options?: { activate?: boolean }): Promise<{ id: string }[] | null> =>
        inputs.map((_input, index) => ({ id: `a${index}` })),
    ),
  },
}));
const config = vi.hoisted(() => ({ value: {} as Record<string, unknown>, broken: false }));
const project = vi.hoisted(() => ({ texts: {} as Record<string, string>, mainDoc: "main.tex" }));

vi.mock("@/lib/agent-backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent-backend")>()),
  streamText,
}));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  getConfig: async () => {
    if (config.broken) throw new Error("no config");
    return config.value;
  },
}));
vi.mock("@/store/pdf-annotations", () => ({
  usePdfAnnotationsStore: { getState: () => annotations.state },
}));
vi.mock("@/features/synctex-forward", () => ({ sourceTexts: () => project.texts }));
vi.mock("@/lib/tex-root", () => ({ resolveEffectiveMainDoc: () => ({ mainDoc: project.mainDoc }) }));

import { loadNamespace } from "@/i18n";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import {
  AI_REVIEW_SYSTEM,
  checkFinding,
  findingAnnotation,
  parseFindingLines,
  reviewFailure,
  reviewModelName,
  documentTexts,
  reviewPieces,
  reviewWithAi,
} from "./ai-review";

const texts = { "main.tex": "line one\nThe method is fast\nand accurate.\nlast line\n" };
const MANUSCRIPT = {
  "main.tex": "\\section{Intro}\nWe show that the method is fast.\nIt is also accurate.\n",
  "chapters/two.tex": "More text here.\n",
};
const GLM = { ai_provider: "zai", ai_model: "glm-5.3", ai_keys: { zai: "key" } };

function finding(item: Record<string, unknown>): string {
  return JSON.stringify({ path: "main.tex", line: 2, replacement: "", category: "clarity", ...item });
}

function replying(...chunks: string[]) {
  return async ({ onToken }: StreamArgs) => {
    let full = "";
    for (const chunk of chunks) {
      full += chunk;
      onToken(full);
    }
    return full;
  };
}

function untilAborted(signal: AbortSignal): Promise<string> {
  return new Promise((_resolve, reject) => {
    const stop = () => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
  });
}

function savedInputs(): NewPdfAnnotation[] {
  return annotations.state.addMany.mock.calls.flatMap(([inputs]) => [...inputs]);
}

function lines(char: string, count: number): string {
  return Array.from({ length: count }, () => char.repeat(96)).join("\n");
}

function bigFiles(count: number): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, index) => [`f${index}.tex`, "word ".repeat(1_800)]));
}

beforeEach(() => {
  streamText.mockReset();
  annotations.state.add.mockReset();
  annotations.state.addMany.mockClear();
  annotations.state.load.mockClear();
  annotations.state.projectId = "p";
  annotations.state.loaded = true;
  config.value = GLM;
  config.broken = false;
  project.texts = MANUSCRIPT;
  project.mainDoc = "main.tex";
});

afterEach(() => {
  vi.useRealTimers();
});

describe("parseFindingLines", () => {
  it("reads one object per line and skips fences, blank lines and prose", () => {
    expect(parseFindingLines('```jsonl\n{"a":1}\n\nHere is more:\n  {"b":2}  \n```')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it("still reads a JSON array on one line, or spread over lines", () => {
    expect(parseFindingLines('[{"a":1},{"b":2}]')).toEqual([{ a: 1 }, { b: 2 }]);
    expect(parseFindingLines('[\n{"a":1},\n{"b":2}\n]')).toEqual([{ a: 1 }, { b: 2 }]);
    expect(parseFindingLines('[{"a":1},')).toEqual([{ a: 1 }]);
    expect(parseFindingLines("[]")).toEqual([]);
  });

  it("reads past a list marker and keeps brackets inside strings", () => {
    expect(parseFindingLines('1. {"quote":"\\\\cite[p. 3]{knuth}"}')).toEqual([{ quote: "\\cite[p. 3]{knuth}" }]);
    expect(parseFindingLines('- {"a":1} and more')).toEqual([{ a: 1 }]);
  });

  it("gives nothing for broken or missing JSON", () => {
    expect(parseFindingLines("no findings")).toEqual([]);
    expect(parseFindingLines('{"a":1')).toEqual([]);
    expect(parseFindingLines("[1, 2")).toEqual([]);
    expect(parseFindingLines("- [ ] todo")).toEqual([]);
    expect(parseFindingLines("a set {x} of things")).toEqual([]);
    expect(parseFindingLines("")).toEqual([]);
  });
});

describe("checkFinding", () => {
  it("finds the quote near the given line, across a line break", () => {
    const found = checkFinding(
      { path: "main.tex", line: 2, quote: "is fast and accurate", comment: "Say how fast.", replacement: "", category: "clarity" },
      texts,
    );
    expect(found).toEqual({
      path: "main.tex",
      startLine: 2,
      endLine: 3,
      quote: "is fast and accurate",
      reason: "Say how fast.",
      replacement: "",
      category: "clarity",
    });
  });

  it("looks through the whole file when the line is wrong, and keeps the suggested text apart", () => {
    const found = checkFinding({ path: "main.tex", line: 99, quote: "last line", comment: "Cut this.", replacement: "end" }, texts);
    expect(found).toMatchObject({ startLine: 4, reason: "Cut this.", replacement: "end", category: null });
  });

  it("starts from the first line when the line is missing, and ignores a replacement that changes nothing", () => {
    const found = checkFinding(
      { path: "main.tex", line: "two", quote: "line one", comment: "Odd.", replacement: " line   one ", category: "style" },
      texts,
    );
    expect(found).toMatchObject({ startLine: 1, replacement: "", category: null });
  });

  it("keeps each category it knows", () => {
    for (const category of ["grammar", "clarity", "notation", "unsupportedClaim", "missingCitation"]) {
      expect(checkFinding({ path: "main.tex", line: 1, quote: "line one", comment: "c", category }, texts)?.category).toBe(category);
    }
  });

  it("cuts long fields to size", () => {
    const long = "w".repeat(500);
    const found = checkFinding(
      { path: "main.tex", line: 1, quote: long, comment: "c".repeat(2_000), replacement: "r".repeat(2_000) },
      { "main.tex": long },
    );
    expect(found?.quote).toHaveLength(400);
    expect(found?.reason).toHaveLength(1_200);
    expect(found?.replacement).toHaveLength(1_200);
  });

  it("drops findings it can't check on their own", () => {
    expect(checkFinding(null, texts)).toBeNull();
    expect(checkFinding("text", texts)).toBeNull();
    expect(checkFinding({ path: "missing.tex", line: 1, quote: "x", comment: "y" }, texts)).toBeNull();
    expect(checkFinding({ path: "constructor", line: 1, quote: "x", comment: "y" }, texts)).toBeNull();
    expect(checkFinding({ path: "main.tex", line: 1, quote: "not in the file", comment: "y" }, texts)).toBeNull();
    expect(checkFinding({ path: "main.tex", line: 1, quote: "line one", comment: "" }, texts)).toBeNull();
    expect(checkFinding({ path: "main.tex", line: 1, quote: "   ", comment: "y" }, texts)).toBeNull();
    expect(checkFinding({ path: "long.tex", line: 1, quote: "zzz", comment: "y" }, { "long.tex": `${"a".repeat(300)}\n${"b".repeat(300)}` })).toBeNull();
  });
});

describe("findingAnnotation", () => {
  const base = { path: "main.tex", startLine: 2, endLine: 2, quote: "fast", reason: "Say how fast.", category: null };

  it("stores a suggested rewrite as a replacement, with the reason beside it", () => {
    const annotation = findingAnnotation({ ...base, replacement: "quick", category: "grammar" }, texts, "GLM-5.3");
    expect(annotation).toEqual({
      kind: "replace",
      comment: "quick",
      rationale: "Say how fast.",
      category: "grammar",
      model: "GLM-5.3",
      quote: { text: "fast", before: "", after: "" },
      page: 1,
      source: { path: "main.tex", startLine: 2, endLine: 2, excerpt: "The method is fast" },
      boxes: [],
      build: null,
      origin: "aiReview",
    });
  });

  it("stores a finding without a rewrite as a comment, and leaves out what is unknown", () => {
    const annotation = findingAnnotation({ ...base, replacement: "" }, texts, null);
    expect(annotation).toMatchObject({ kind: "comment", comment: "Say how fast.", origin: "aiReview", page: 1 });
    expect(annotation).not.toHaveProperty("rationale");
    expect(annotation).not.toHaveProperty("category");
    expect(annotation).not.toHaveProperty("model");
  });

  it("keeps a long model name to what the store accepts, and an empty excerpt for a file that went away", () => {
    const annotation = findingAnnotation({ ...base, path: "gone.tex", replacement: "" }, texts, "m".repeat(300));
    expect(annotation.model).toHaveLength(200);
    expect(annotation.source?.excerpt).toBe("");
  });
});

describe("documentTexts", () => {
  const project = { "main.tex": "A", "ch/one.tex": "B", "notes.md": "N", "refs.bib": "R" };

  it("keeps only the files that make up the document", () => {
    expect(documentTexts(project, ["main.tex", "ch/one.tex", "gone.tex", "constructor"])).toEqual({ "main.tex": "A", "ch/one.tex": "B" });
  });

  it("keeps every file when the document's own files aren't known", () => {
    expect(documentTexts(project, [])).toBe(project);
    expect(documentTexts(project, ["gone.tex"])).toBe(project);
  });
});

describe("reviewPieces", () => {
  it("numbers lines and puts the main document first, with small files sharing a piece", () => {
    const plan = reviewPieces({ "b.tex": "B", "main.tex": "A\nA2" }, "main.tex");
    expect(plan).toEqual({ pieces: ["=== main.tex ===\n1: A\n2: A2\n=== b.tex ===\n1: B"], files: 2, total: 2 });
    expect(reviewPieces({ "b.tex": "B", "a.tex": "A" }, null).pieces[0].startsWith("=== a.tex ===")).toBe(true);
    expect(reviewPieces({ "b.tex": "B", "main.tex": "A" }, "main.tex").pieces[0].startsWith("=== main.tex ===")).toBe(true);
  });

  it("gives nothing to review for a project without sources", () => {
    expect(reviewPieces({}, null)).toEqual({ pieces: [], files: 0, total: 0 });
  });

  it("starts a new piece when the next whole file does not fit", () => {
    const plan = reviewPieces({ "main.tex": "a".repeat(9_000), "b.tex": "b".repeat(9_000) }, "main.tex");
    expect(plan.pieces).toHaveLength(2);
    expect(plan.pieces[1].startsWith("=== b.tex ===\n1: bbb")).toBe(true);
    expect(plan.files).toBe(2);
  });

  it("splits a long file before a heading near the limit, and keeps the real line numbers", () => {
    const lines = Array.from({ length: 300 }, (_, index) => (index === 119 ? "\\section{Two}" : `${"x".repeat(95)}`));
    const plan = reviewPieces({ "main.tex": lines.join("\n"), "end.tex": "End." }, "main.tex");
    expect(plan.pieces.every((piece) => piece.length <= 15_000)).toBe(true);
    expect(plan.pieces[0].split("\n").at(-1)).toMatch(/^119: x+$/u);
    expect(plan.pieces[1].startsWith("=== main.tex ===\n120: \\section{Two}\n121: ")).toBe(true);
    expect(plan.pieces.at(-1)).toMatch(/300: x+\n=== end.tex ===\n1: End\.$/u);
    expect(plan).toMatchObject({ files: 2, total: 2 });
  });

  it("cuts at the limit when no heading is near it", () => {
    const lines = Array.from({ length: 300 }, (_, index) => (index === 20 ? "# Early" : "y".repeat(95)));
    const plan = reviewPieces({ "notes.md": lines.join("\n") }, null);
    const first = plan.pieces[0];
    expect(first.length).toBeGreaterThan(14_800);
    expect(first.length).toBeLessThanOrEqual(15_000);
    expect(plan.pieces[1].startsWith("=== notes.md ===\n")).toBe(true);
    expect(reviewPieces({ "refs.bib": lines.join("\n") }, null).pieces[0].length).toBeGreaterThan(14_800);
  });

  it("cuts a line longer than the limit at the limit", () => {
    const plan = reviewPieces({ "main.tex": `${"z".repeat(11_000)}\n${"q".repeat(3_000)}\n${"r".repeat(20_000)}` }, "main.tex");
    expect(plan.pieces).toHaveLength(2);
    expect(plan.pieces.every((piece) => piece.length <= 15_000)).toBe(true);
    expect(plan.pieces[0].split("\n").map((line) => line.slice(0, 3))).toEqual(["===", "1: ", "2: "]);
    expect(plan.pieces[1].startsWith("=== main.tex ===\n3: rrr")).toBe(true);
  });

  it("reviews whole files up to the size cap and counts the ones left out", () => {
    const plan = reviewPieces({ "main.tex": lines("m", 2_000), "a.tex": lines("a", 500), "b.tex": lines("b", 100) }, "main.tex");
    expect(plan).toMatchObject({ files: 2, total: 3 });
    expect(plan.pieces.some((piece) => piece.includes("=== a.tex ==="))).toBe(false);
    expect(plan.pieces.some((piece) => piece.includes("=== b.tex ===\n1: bbb"))).toBe(true);
    expect(plan.pieces[0].startsWith("=== main.tex ===\n1: mmm")).toBe(true);
    expect(plan.pieces.join("\n")).toContain("\n2000: mmm");
    expect(plan.pieces.every((piece) => piece.length <= 15_000)).toBe(true);
    expect(reviewPieces({ "main.tex": lines("m", 2_500) }, "main.tex")).toEqual({ pieces: [], files: 0, total: 1 });
  });
});

describe("reviewWithAi", () => {
  it("asks for JSON Lines, a few at a time, most important first", () => {
    expect(AI_REVIEW_SYSTEM).toContain("JSON Lines");
    expect(AI_REVIEW_SYSTEM).toContain("at most 15 lines, the most important first");
    expect(AI_REVIEW_SYSTEM).toContain('"missingCitation"');
  });

  it("reads findings while the reply streams in, a line split across tokens included", async () => {
    const split = finding({
      line: 3,
      quote: "also accurate",
      comment: "Against what?",
      replacement: "also accurate on X",
      category: "unsupportedClaim",
    });
    streamText.mockImplementation(
      replying(
        `${finding({ quote: "the method is fast", comment: "How fast?" })}\n${split.slice(0, 30)}`,
        `${split.slice(30)}\n`,
        `${finding({ quote: "invented text", comment: "Nope" })}\n`,
        finding({ path: "chapters/two.tex", line: 1, quote: "More text", comment: "Vague", category: "other" }),
      ),
    );
    expect(await reviewWithAi("p")).toEqual({ added: 3, dropped: 1, files: 2, total: 2 });
    expect(annotations.state.addMany).toHaveBeenCalledTimes(1);
    expect(annotations.state.addMany).toHaveBeenCalledWith(expect.any(Array), { activate: false });
    expect(annotations.state.add).not.toHaveBeenCalled();
    expect(savedInputs()).toEqual([
      expect.objectContaining({ kind: "comment", comment: "How fast?", category: "clarity", model: "GLM-5.3" }),
      expect.objectContaining({
        kind: "replace",
        comment: "also accurate on X",
        rationale: "Against what?",
        category: "unsupportedClaim",
        source: expect.objectContaining({ path: "main.tex", startLine: 3, endLine: 3 }),
      }),
      expect.objectContaining({ kind: "comment", comment: "Vague", source: expect.objectContaining({ path: "chapters/two.tex" }) }),
    ]);
    expect(savedInputs()[2]).not.toHaveProperty("category");
    expect(streamText.mock.calls[0][0].user).toBe(reviewPieces(MANUSCRIPT, "main.tex").pieces[0]);
    expect(streamText.mock.calls[0][0].effort).toBe("low");
    expect(annotations.state.load).not.toHaveBeenCalled();
  });

  it("still reads a whole JSON array, on one line or pretty-printed", async () => {
    const items = [{ path: "main.tex", line: 2, quote: "the method is fast", comment: "How fast?", replacement: "" }];
    streamText.mockImplementationOnce(replying(JSON.stringify(items)));
    expect(await reviewWithAi("p")).toMatchObject({ added: 1, dropped: 0 });
    streamText.mockImplementationOnce(replying("```json\n", `${JSON.stringify(items, null, 2)}\n`, "```"));
    expect(await reviewWithAi("p")).toMatchObject({ added: 1, dropped: 0 });
  });

  it("takes at most 15 findings from one reply", async () => {
    streamText.mockImplementation(replying(Array.from({ length: 17 }, () => finding({ quote: "the method", comment: "c" })).join("\n")));
    expect(await reviewWithAi("p")).toMatchObject({ added: 15, dropped: 0 });
  });

  it("saves the findings in batches, one store write per 400 ms, without moving the active note", async () => {
    let go: () => void = () => {};
    const started = new Promise<void>((resolve) => (go = resolve));
    let more: () => void = () => {};
    streamText.mockImplementation(async ({ onToken }) => {
      await started;
      const first = `${finding({ quote: "the method is fast", comment: "A" })}\n${finding({ quote: "also accurate", comment: "B" })}\n`;
      onToken(first);
      await new Promise<void>((resolve) => (more = resolve));
      const full = `${first}${finding({ quote: "We show", comment: "C" })}\n`;
      onToken(full);
      await new Promise<void>((resolve) => (more = resolve));
      return full;
    });
    const progress = vi.fn();
    const review = reviewWithAi("p", undefined, progress);
    await vi.waitFor(() => expect(streamText).toHaveBeenCalled());
    vi.useFakeTimers();
    go();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(399);
    expect(annotations.state.addMany).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(annotations.state.addMany).toHaveBeenCalledTimes(1);
    expect(annotations.state.addMany.mock.calls[0][0].map((input) => input.comment)).toEqual(["A", "B"]);
    expect(annotations.state.addMany.mock.calls[0][1]).toEqual({ activate: false });
    expect(progress.mock.calls).toEqual([[{ files: 2, findings: 0 }], [{ files: 2, findings: 2 }]]);
    more();
    await vi.advanceTimersByTimeAsync(0);
    expect(annotations.state.addMany).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(annotations.state.addMany).toHaveBeenCalledTimes(2);
    expect(annotations.state.addMany.mock.calls[1][0].map((input) => input.comment)).toEqual(["C"]);
    more();
    expect(await review).toEqual({ added: 3, dropped: 0, files: 2, total: 2 });
    expect(annotations.state.addMany).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenLastCalledWith({ files: 2, findings: 3 });
  });

  it("gives each piece its own time limits and keeps waiting while the model writes", async () => {
    streamText.mockResolvedValue("");
    await reviewWithAi("p", new AbortController().signal);
    expect(streamText.mock.calls[0][0]).toMatchObject({
      system: AI_REVIEW_SYSTEM,
      temperature: 0.2,
      timeoutMs: 5 * 60_000,
      idleTimeoutMs: 2 * 60_000,
      signal: expect.any(AbortSignal),
    });
  });

  it("runs at most three requests at once and reviews every piece", async () => {
    project.texts = bigFiles(5);
    project.mainDoc = "f0.tex";
    let running = 0;
    let most = 0;
    const gates: Array<() => void> = [];
    streamText.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise<void>((resolve) => gates.push(resolve));
      running -= 1;
      return "";
    });
    const review = reviewWithAi("p");
    await vi.waitFor(() => expect(gates).toHaveLength(3));
    for (const open of gates.splice(0)) open();
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    for (const open of gates.splice(0)) open();
    expect(await review).toEqual({ added: 0, dropped: 0, files: 5, total: 5 });
    expect(most).toBe(3);
    expect(streamText).toHaveBeenCalledTimes(5);
    expect(streamText.mock.calls[0][0].user.startsWith("=== f0.tex ===")).toBe(true);
  });

  it("stops the other requests when one fails, keeps what it found, and fails the review", async () => {
    project.texts = bigFiles(5);
    project.mainDoc = "f0.tex";
    const error = new Error("[provider] HTTP 500: upstream exploded");
    let fail: () => void = () => {};
    const signals: AbortSignal[] = [];
    streamText.mockImplementation(async ({ signal, onToken, user }) => {
      signals.push(signal);
      if (user.startsWith("=== f0.tex")) {
        await new Promise<void>((resolve) => (fail = resolve));
        throw error;
      }
      if (user.startsWith("=== f1.tex")) onToken(`${finding({ path: "f1.tex", line: 1, quote: "word word", comment: "Repeats." })}\n`);
      return untilAborted(signal);
    });
    const review = reviewWithAi("p");
    await vi.waitFor(() => expect(signals).toHaveLength(3));
    fail();
    await expect(review).rejects.toBe(error);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(streamText).toHaveBeenCalledTimes(3);
    expect(savedInputs().map((input) => input.comment)).toEqual(["Repeats."]);
  });

  it("keeps the saved findings on Stop and makes no more requests or writes", async () => {
    project.texts = bigFiles(5);
    project.mainDoc = "f0.tex";
    const controller = new AbortController();
    let more: () => void = () => {};
    streamText.mockImplementation(async ({ signal, onToken, user }) => {
      if (user.startsWith("=== f0.tex")) {
        const first = `${finding({ path: "f0.tex", line: 1, quote: "word word", comment: "Saved." })}\n`;
        onToken(first);
        await new Promise<void>((resolve) => (more = resolve));
        onToken(`${first}${finding({ path: "f0.tex", line: 1, quote: "word", comment: "Not saved." })}\n`);
      }
      return untilAborted(signal);
    });
    const review = reviewWithAi("p", controller.signal);
    await vi.waitFor(() => expect(annotations.state.addMany).toHaveBeenCalledTimes(1));
    more();
    controller.abort();
    expect(await review).toEqual({ added: 1, dropped: 0, files: 5, total: 5 });
    expect(streamText).toHaveBeenCalledTimes(3);
    expect(savedInputs().map((input) => input.comment)).toEqual(["Saved."]);
  });

  it("makes no request when stopped before it starts", async () => {
    const controller = new AbortController();
    controller.abort();
    annotations.state.projectId = "other";
    expect(await reviewWithAi("p", controller.signal)).toEqual({ added: 0, dropped: 0, files: 2, total: 2 });
    expect(streamText).not.toHaveBeenCalled();
    expect(annotations.state.load).not.toHaveBeenCalled();
  });

  it("counts findings the store could not save, or that belong to a project no longer open", async () => {
    streamText.mockImplementation(replying(finding({ quote: "the method is fast", comment: "How fast?" })));
    annotations.state.addMany.mockResolvedValueOnce(null);
    expect(await reviewWithAi("p")).toEqual({ added: 0, dropped: 1, files: 2, total: 2 });
    annotations.state.addMany.mockClear();
    annotations.state.projectId = "other";
    expect(await reviewWithAi("p")).toEqual({ added: 0, dropped: 1, files: 2, total: 2 });
    expect(annotations.state.addMany).not.toHaveBeenCalled();
  });

  it("loads the annotations of the project before saving, and leaves the model out when it is unknown", async () => {
    config.broken = true;
    streamText.mockImplementation(replying(finding({ quote: "the method is fast", comment: "How fast?" })));
    annotations.state.loaded = false;
    expect(await reviewWithAi("p")).toMatchObject({ added: 1 });
    expect(annotations.state.load).toHaveBeenCalledWith("p");
    expect(savedInputs()[0]).not.toHaveProperty("model");
  });

  it("reviews nothing in a project without sources", async () => {
    project.texts = {};
    project.mainDoc = "";
    const progress = vi.fn();
    expect(await reviewWithAi("p", undefined, progress)).toEqual({ added: 0, dropped: 0, files: 0, total: 0 });
    expect(streamText).not.toHaveBeenCalled();
    expect(progress).toHaveBeenCalledWith({ files: 0, findings: 0 });
  });
});

describe("what the review says about itself", () => {
  it("names the model the review runs on, or the CLI agent", async () => {
    config.value = GLM;
    expect(await reviewModelName()).toBe("GLM-5.3");
    config.value = { ai_tools_model: { provider: "acp:claude", model: "opus", label: "Claude Code" } };
    expect(await reviewModelName()).toBe("Claude Code");
    config.broken = true;
    expect(await reviewModelName()).toBeNull();
  });

  it("says a slow model ran out of time, and gives other failures with what to do", async () => {
    await loadNamespace("annotations");
    const panel = enAnnotations.panel;
    expect(reviewFailure(new Error("[timeout] The request timed out."))).toBe(panel.aiTimedOut);
    expect(reviewFailure(new Error("[provider] HTTP 500: upstream exploded"))).toBe(
      panel.aiStopped.replace("{{reason}}", `HTTP 500: upstream exploded. ${panel.aiRetry}`),
    );
    expect(reviewFailure(new Error("[provider] HTTP 500: upstream exploded!"))).toBe(
      panel.aiStopped.replace("{{reason}}", `HTTP 500: upstream exploded! ${panel.aiRetry}`),
    );
    expect(reviewFailure(new Error("[transport] could not reach the provider"))).toContain("Couldn't reach the AI provider.");
  });
});
