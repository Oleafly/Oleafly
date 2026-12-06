import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useSettingsStore } from "@/store/settings";
import { syncPdfReviewFlag } from "./pdf-review-flag";

beforeEach(() => {
  invoke.mockReset();
});

describe("syncPdfReviewFlag", () => {
  it("tells Rust whether PDF review is on, and shrugs off a failure", async () => {
    invoke.mockResolvedValue(undefined);
    useSettingsStore.setState({ pdfReview: true });
    await syncPdfReviewFlag();
    expect(invoke).toHaveBeenCalledWith("pdf_review_enable", { enabled: true });
    useSettingsStore.setState({ pdfReview: false });
    invoke.mockRejectedValue(new Error("no backend"));
    await expect(syncPdfReviewFlag()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenLastCalledWith("pdf_review_enable", { enabled: false });
  });
});
