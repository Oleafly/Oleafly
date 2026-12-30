import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reply: vi.fn(async () => {}),
  focus: vi.fn(async () => {}),
  locate: vi.fn(),
  comment: vi.fn(),
  send: vi.fn(),
  edit: vi.fn(),
  compiledText: vi.fn(),
  typesetLines: vi.fn(),
  outlines: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setFocus: mocks.focus }) }));
vi.mock("@/lib/preview-requests", () => ({ replyToPreview: mocks.reply }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/features/pdf-review/ai-review-run", () => ({ startAiReview: mocks.start, stopAiReview: mocks.stop }));
vi.mock("./main-port", () => ({
  locateAnnotation: mocks.locate,
  commentOnSelection: mocks.comment,
  sendAnnotations: mocks.send,
  editInSource: mocks.edit,
  sectionOutlines: mocks.outlines,
  mainAnnotationPort: { compiledText: mocks.compiledText, typesetLines: mocks.typesetLines },
}));

import { answerAnnotations } from "./bridge";

const checkpoint = {
  version: 1,
  projectId: "p",
  mainDocument: "main.tex",
  projectRevision: 2,
  requestGeneration: 1,
  outputKind: "standard",
  producerId: "test",
  outputRevision: 1,
  outputId: "pdf-v1:1:0000000000000000",
  completedAt: 1,
};
const quote = { text: "a claim", before: "We make ", after: " here." };
const start = { page: 2, x: 11, y: 26 };
const end = { page: 2, x: 109, y: 26 };

beforeEach(() => vi.clearAllMocks());

describe("main-window answers to the PDF window's annotation requests", () => {
  it("finds the source of a passage or a region and replies with it", async () => {
    mocks.locate.mockResolvedValue({ path: "main.tex", startLine: 4, endLine: 4, excerpt: "x" });
    await answerAnnotations("p", { action: "annotations:locate", id: "r1", quote, start, end, checkpoint });
    expect(mocks.locate).toHaveBeenCalledWith({ quote, start, end, checkpoint });
    expect(mocks.reply).toHaveBeenCalledWith("p", { id: "r1", ok: true, value: { path: "main.tex", startLine: 4, endLine: 4, excerpt: "x" } });

    const region = { page: 1, x: 5, y: 6, width: 70, height: 30 };
    await answerAnnotations("p", { action: "annotations:locate", id: "r2", quote, region, checkpoint: { bogus: true } });
    expect(mocks.locate).toHaveBeenLastCalledWith({ quote, region, checkpoint: null });

    await answerAnnotations("p", { action: "annotations:locate", id: "r3", quote: "not a quote", start, end });
    expect(mocks.locate).toHaveBeenCalledTimes(2);
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "r3", ok: true, value: null });
  });

  it("reads compiled text and typeset lines for placing notes again", async () => {
    mocks.compiledText.mockResolvedValue({ path: "main.tex", text: "t", current: true });
    mocks.typesetLines.mockResolvedValue([{ page: 1, x: 1, y: 2, width: 3, height: 4 }]);
    await answerAnnotations("p", { action: "annotations:compiled-text", id: "c", path: "main.tex", checkpoint });
    await answerAnnotations("p", { action: "annotations:typeset-lines", id: "t", path: "main.tex", startLine: 3, endLine: 5, checkpoint });
    expect(mocks.compiledText).toHaveBeenCalledWith("", "main.tex", checkpoint);
    expect(mocks.typesetLines).toHaveBeenCalledWith("", "main.tex", 3, 5, checkpoint);
    expect(mocks.reply).toHaveBeenCalledWith("p", { id: "t", ok: true, value: [{ page: 1, x: 1, y: 2, width: 3, height: 4 }] });
  });

  it("reads the headings of the files the PDF window asks about", async () => {
    const outlines = { "main.tex": [{ line: 1, level: 2, title: "Intro" }] };
    mocks.outlines.mockResolvedValue(outlines);
    await answerAnnotations("p", { action: "annotations:outlines", id: "o", paths: ["main.tex", 4] });
    expect(mocks.outlines).toHaveBeenLastCalledWith(["main.tex"]);
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "o", ok: true, value: outlines });
    await answerAnnotations("p", { action: "annotations:outlines", id: "none" });
    expect(mocks.outlines).toHaveBeenLastCalledWith([]);
  });

  it("opens a comment in the main window's editor and brings that window forward", async () => {
    mocks.comment.mockResolvedValueOnce("opened").mockResolvedValueOnce("noSource");
    const selection = { page: 2, ...quote, start, end, rects: [] };
    await answerAnnotations("p", { action: "annotations:comment-selection", id: "m", selection, checkpoint });
    expect(mocks.comment).toHaveBeenCalledWith({ page: 2, ...quote, start, end }, checkpoint);
    expect(mocks.focus).toHaveBeenCalledTimes(1);
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "m", ok: true, value: "opened" });
    await answerAnnotations("p", { action: "annotations:comment-selection", id: "n", selection, checkpoint });
    expect(mocks.focus).toHaveBeenCalledTimes(1);
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "n", ok: true, value: "noSource" });
  });

  it("hands annotations to the main window's assistant and shows it", async () => {
    mocks.send.mockResolvedValue("sent");
    const annotations = [{ id: "a1", number: 1 }];
    await answerAnnotations("p", { action: "annotations:send", id: "s", annotations });
    expect(mocks.send).toHaveBeenCalledWith("p", annotations);
    expect(mocks.focus).toHaveBeenCalled();
    expect(mocks.reply).toHaveBeenCalledWith("p", { id: "s", ok: true, value: "sent" });
  });

  it("edits the source for the PDF window and shows the main window when the inline edit opens", async () => {
    const annotation = { id: "a1", number: 1 };
    mocks.edit.mockResolvedValueOnce("applied").mockResolvedValueOnce("inline");
    await answerAnnotations("p", { action: "annotations:apply", id: "e1", annotation, mode: "apply" });
    expect(mocks.edit).toHaveBeenCalledWith("p", annotation, "apply");
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "e1", ok: true, value: "applied" });
    await answerAnnotations("p", { action: "annotations:apply", id: "e2", annotation, mode: "revise" });
    expect(mocks.focus).toHaveBeenCalledTimes(1);
    await answerAnnotations("p", { action: "annotations:apply", id: "e3", annotation, mode: "shout" });
    await answerAnnotations("p", { action: "annotations:apply", id: "e4", annotation: "a1", mode: "apply" });
    expect(mocks.edit).toHaveBeenCalledTimes(2);
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "e4", ok: true, value: "noSource" });
  });

  it("starts and stops the AI review in the main window", async () => {
    mocks.start.mockResolvedValueOnce("started").mockResolvedValueOnce("noProvider");
    await answerAnnotations("p", { action: "annotations:ai-review", id: "a" });
    expect(mocks.start).toHaveBeenCalledWith("p");
    expect(mocks.focus).not.toHaveBeenCalled();
    await answerAnnotations("p", { action: "annotations:ai-review", id: "b" });
    expect(mocks.focus).toHaveBeenCalledTimes(1);
    expect(mocks.reply).toHaveBeenLastCalledWith("p", { id: "b", ok: true, value: "noProvider" });
    await answerAnnotations("p", { action: "annotations:ai-stop" });
    expect(mocks.stop).toHaveBeenCalledTimes(1);
  });

  it("replies with the error when the work fails", async () => {
    mocks.comment.mockRejectedValueOnce(new Error("locked"));
    await answerAnnotations("p", { action: "annotations:comment-selection", id: "x", selection: { page: 1, ...quote, start, end }, checkpoint });
    expect(mocks.reply).toHaveBeenCalledWith("p", { id: "x", ok: false, error: "locked" });
    expect(mocks.logError).toHaveBeenCalled();
  });
});
