// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  request: vi.fn(async (_projectId: string, _command: Record<string, unknown>, _timeout?: number) => ({ id: "r", ok: true, value: "done" })),
  send: vi.fn(async () => {}),
}));

vi.mock("@/lib/preview-requests", () => ({ previewRequest: mocks.request }));
vi.mock("@/lib/preview-protocol", () => ({ sendToMain: mocks.send }));

import { usePreviewWorkspace } from "@/store/preview-workspace";
import { windowAnnotationPort as port } from "./window-port";

const checkpoint = null;

beforeEach(() => {
  vi.clearAllMocks();
  usePreviewWorkspace.setState({ snapshot: null });
});

describe("the detached window's annotation port", () => {
  it("asks the main window for everything that needs its files, editor or assistant", async () => {
    const quote = { text: "q", before: "", after: "" };
    await expect(port.locate("p", { quote, checkpoint, start: { page: 1, x: 1, y: 2 }, end: { page: 1, x: 3, y: 2 } })).resolves.toBe("done");
    await port.compiledText("p", "main.tex", checkpoint);
    await port.typesetLines("p", "main.tex", 2, 4, checkpoint);
    await port.commentOn("p", { page: 1, ...quote, start: { page: 1, x: 1, y: 2 }, end: { page: 1, x: 3, y: 2 } }, checkpoint);
    await port.send("p", []);
    await port.edit("p", { id: "a" } as never, "apply");
    await port.startAiReview("p");
    await port.outlines("p", ["main.tex"]);
    port.stopAiReview("p");
    expect(mocks.request.mock.calls.map(([projectId, command]) => [projectId, command.action])).toEqual([
      ["p", "annotations:locate"],
      ["p", "annotations:compiled-text"],
      ["p", "annotations:typeset-lines"],
      ["p", "annotations:comment-selection"],
      ["p", "annotations:send"],
      ["p", "annotations:apply"],
      ["p", "annotations:ai-review"],
      ["p", "annotations:outlines"],
    ]);
    expect(mocks.request.mock.calls[5][1]).toEqual({ action: "annotations:apply", annotation: { id: "a" }, mode: "apply" });
    expect(mocks.request.mock.calls[7][1]).toEqual({ action: "annotations:outlines", paths: ["main.tex"] });
    expect(mocks.request.mock.calls[2][1]).toEqual({ action: "annotations:typeset-lines", path: "main.tex", startLine: 2, endLine: 4, checkpoint });
    expect(mocks.send).toHaveBeenCalledWith("p", { action: "annotations:ai-stop" });
  });

  it("reads the AI review and the project name from what the main window publishes, for its own project only", () => {
    const status = { running: true, model: "GLM-5.3", failure: null };
    usePreviewWorkspace.setState({
      snapshot: { projectId: "p", projectName: "Thesis", aiReview: status, aiReviewDone: { seq: 2, added: 1, dropped: 0 } } as never,
    });
    expect(renderHook(() => port.useAiReview("p")).result.current).toEqual(status);
    expect(renderHook(() => port.useAiReviewDone("p")).result.current).toEqual({ seq: 2, added: 1, dropped: 0 });
    expect(renderHook(() => port.useAiReview("other")).result.current).toBeNull();
    expect(renderHook(() => port.usePlacesHere("p")).result.current).toBe(true);
    expect(port.projectName()).toBe("Thesis");
  });
});
