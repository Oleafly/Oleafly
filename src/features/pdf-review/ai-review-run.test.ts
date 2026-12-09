import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensure: vi.fn(async () => true),
  reviewWithAi: vi.fn(),
  reviewModelName: vi.fn(async (): Promise<string | null> => "GLM-5.3"),
  reviewFailure: vi.fn((_error: unknown) => "The model took too long."),
  logError: vi.fn(),
}));

vi.mock("@/features/assistant-handoff", () => ({ ensureAiProviderOrOpenSettings: mocks.ensure }));
vi.mock("./ai-review", () => ({
  reviewWithAi: mocks.reviewWithAi,
  reviewModelName: mocks.reviewModelName,
  reviewFailure: mocks.reviewFailure,
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { startAiReview, stopAiReview, useAiReviewRun } from "./ai-review-run";

beforeEach(() => {
  vi.clearAllMocks();
  stopAiReview();
  useAiReviewRun.setState({ projectId: null, status: null, done: null });
});

describe("the AI review run in the main window", () => {
  it("answers as soon as it starts, shows the model while it runs, then the result", async () => {
    let finish: (outcome: { added: number; dropped: number }) => void = () => {};
    mocks.reviewWithAi.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));

    await expect(startAiReview("p")).resolves.toBe("started");
    expect(useAiReviewRun.getState()).toMatchObject({ projectId: "p", status: { running: true } });
    await vi.waitFor(() => expect(useAiReviewRun.getState().status).toEqual({ running: true, model: "GLM-5.3", failure: null }));
    await expect(startAiReview("p")).resolves.toBe("busy");

    const before = useAiReviewRun.getState().done?.seq ?? 0;
    finish({ added: 2, dropped: 1 });
    await vi.waitFor(() => expect(useAiReviewRun.getState().done).toEqual({ seq: before + 1, added: 2, dropped: 1 }));
    expect(useAiReviewRun.getState().status).toBeNull();
    expect(mocks.reviewWithAi).toHaveBeenCalledWith("p", expect.any(AbortSignal));
  });

  it("opens Settings in the main window and says so when no AI provider is set up", async () => {
    mocks.ensure.mockResolvedValueOnce(false);
    await expect(startAiReview("p")).resolves.toBe("noProvider");
    expect(mocks.reviewWithAi).not.toHaveBeenCalled();
    expect(useAiReviewRun.getState().status).toBeNull();
  });

  it("keeps the failure in the status for the list to show", async () => {
    const error = new Error("[timeout] slow");
    mocks.reviewWithAi.mockRejectedValueOnce(error);
    await startAiReview("p");
    await vi.waitFor(() =>
      expect(useAiReviewRun.getState().status).toEqual({ running: false, model: null, failure: "The model took too long." }),
    );
    expect(mocks.logError).toHaveBeenCalledWith("review the document with AI", error);
  });

  it("stops a running review and drops its late result", async () => {
    let signal: AbortSignal | undefined;
    let finish: (outcome: { added: number; dropped: number }) => void = () => {};
    mocks.reviewWithAi.mockImplementationOnce((_project: string, given: AbortSignal) => {
      signal = given;
      return new Promise((resolve) => (finish = resolve));
    });
    await startAiReview("p");
    await vi.waitFor(() => expect(signal).toBeDefined());
    const done = useAiReviewRun.getState().done;
    stopAiReview();
    expect(signal?.aborted).toBe(true);
    expect(useAiReviewRun.getState().status).toBeNull();
    finish({ added: 3, dropped: 0 });
    await Promise.resolve();
    expect(useAiReviewRun.getState().done).toBe(done);
    await expect(startAiReview("p")).resolves.toBe("started");
  });
});
