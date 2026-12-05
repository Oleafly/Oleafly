import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ show: vi.fn(), open: vi.fn(async () => {}), log: vi.fn() }));
vi.mock("@/lib/compile-preview", () => ({ showPreviewInWindow: calls.show }));
vi.mock("@/lib/log", () => ({ logError: calls.log }));
vi.mock("./store", () => ({ usePdfReviewStore: { getState: () => ({ open: calls.open }) } }));

import { openPdfReview } from "./open";

const request = { kind: "turn", projectId: "p", snapshotId: "s", files: [], conversation: null } as const;

beforeEach(() => {
  for (const call of Object.values(calls)) call.mockClear();
});

describe("openPdfReview", () => {
  it("shows the PDF in the window, then opens the review", async () => {
    await openPdfReview(request);
    expect(calls.show).toHaveBeenCalledOnce();
    expect(calls.open).toHaveBeenCalledWith(request);
    expect(calls.show.mock.invocationCallOrder[0]).toBeLessThan(calls.open.mock.invocationCallOrder[0]);
  });

  it("logs a review that fails to open", async () => {
    const error = new Error("no snapshot");
    calls.open.mockRejectedValueOnce(error);
    await openPdfReview(request);
    expect(calls.log).toHaveBeenCalledWith("open the PDF review", error);
  });
});
