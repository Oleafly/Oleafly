import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  pdfReviewBuild,
  pdfReviewDecide,
  pdfReviewDecisions,
  pdfReviewForward,
  pdfReviewReadStored,
  pdfReviewStored,
  synctexForwardLines,
} from "./pdf-review";

const turn = { kind: "turn", snapshotId: "s" } as const;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
});

describe("PDF review commands", () => {
  it("names each command and its arguments", async () => {
    await pdfReviewStored("p", turn);
    await pdfReviewBuild("p", turn, "main.tex");
    await pdfReviewForward("p", turn, "main.tex", [1, 2]);
    await synctexForwardLines("p", "main.tex", "ch.tex", [3]);
    await pdfReviewDecisions("p", turn);
    await pdfReviewDecide("p", turn, [{ id: "u", decision: "accept" }]);
    expect(invoke.mock.calls).toEqual([
      ["pdf_review_stored", { projectId: "p", review: turn }],
      ["pdf_review_build", { projectId: "p", review: turn, mainDocument: "main.tex" }],
      ["pdf_review_forward", { projectId: "p", review: turn, file: "main.tex", lines: [1, 2] }],
      ["synctex_forward_lines", { projectId: "p", mainDoc: "main.tex", file: "ch.tex", lines: [3] }],
      ["pdf_review_decisions", { projectId: "p", review: turn }],
      ["pdf_review_decide", { projectId: "p", review: turn, changes: [{ id: "u", decision: "accept" }] }],
    ]);
  });

  it("reads the second PDF as bytes", async () => {
    invoke.mockResolvedValue(new Uint8Array([37, 80]).buffer);
    expect(await pdfReviewReadStored("p", turn)).toEqual(new Uint8Array([37, 80]));
  });
});
