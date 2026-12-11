import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiReviewOutcome, AiReviewProgress } from "./ai-review";

type Review = (projectId: string, signal: AbortSignal, onProgress: (progress: AiReviewProgress) => void) => Promise<AiReviewOutcome>;

const mocks = vi.hoisted(() => ({
  ensure: vi.fn(async () => true),
  reviewWithAi: vi.fn<Review>(),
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

import { useFilesStore } from "@/store/files";
import { startAiReview, stopAiReview, useAiReviewRun } from "./ai-review-run";

function held() {
  const run: {
    signal?: AbortSignal;
    progress: (progress: AiReviewProgress) => void;
    finish: (outcome: AiReviewOutcome) => void;
    fail: (error: unknown) => void;
  } = { progress: () => {}, finish: () => {}, fail: () => {} };
  mocks.reviewWithAi.mockImplementationOnce((_project, signal, progress) => {
    run.signal = signal;
    run.progress = progress;
    return new Promise((resolve, reject) => {
      run.finish = resolve;
      run.fail = reject;
    });
  });
  return run;
}

beforeEach(() => {
  vi.clearAllMocks();
  stopAiReview();
  useFilesStore.setState({ projectId: "p" });
  useAiReviewRun.setState({ projectId: null, status: null, done: null });
});

describe("the AI review run in the main window", () => {
  it("answers as soon as it starts, shows the model and the progress while it runs, then the result", async () => {
    const run = held();
    await expect(startAiReview("p")).resolves.toBe("started");
    expect(useAiReviewRun.getState()).toMatchObject({
      projectId: "p",
      status: { running: true, model: null, failure: null, files: 0, findings: 0 },
    });
    await vi.waitFor(() => expect(useAiReviewRun.getState().status?.model).toBe("GLM-5.3"));
    await expect(startAiReview("p")).resolves.toBe("busy");

    run.progress({ files: 3, findings: 0 });
    run.progress({ files: 3, findings: 2 });
    expect(useAiReviewRun.getState().status).toEqual({ running: true, model: "GLM-5.3", failure: null, files: 3, findings: 2 });

    const before = useAiReviewRun.getState().done?.seq ?? 0;
    run.finish({ added: 2, dropped: 1, files: 3, total: 4 });
    await vi.waitFor(() =>
      expect(useAiReviewRun.getState().done).toEqual({ seq: before + 1, added: 2, dropped: 1, files: 3, total: 4, model: "GLM-5.3" }),
    );
    expect(useAiReviewRun.getState().status).toBeNull();
    expect(mocks.reviewWithAi).toHaveBeenCalledWith("p", expect.any(AbortSignal), expect.any(Function));
  });

  it("keeps the model out of the result when it is not known", async () => {
    mocks.reviewModelName.mockResolvedValueOnce(null);
    mocks.reviewWithAi.mockResolvedValueOnce({ added: 0, dropped: 0, files: 1, total: 1 });
    await startAiReview("p");
    await vi.waitFor(() => expect(useAiReviewRun.getState().done).toMatchObject({ files: 1, total: 1, model: null }));
  });

  it("opens Settings in the main window and says so when no AI provider is set up", async () => {
    mocks.ensure.mockResolvedValueOnce(false);
    await expect(startAiReview("p")).resolves.toBe("noProvider");
    expect(mocks.reviewWithAi).not.toHaveBeenCalled();
    expect(useAiReviewRun.getState().status).toBeNull();
  });

  it("logs a failed provider check and treats it as no provider", async () => {
    const error = new Error("settings are broken");
    mocks.ensure.mockRejectedValueOnce(error);
    await expect(startAiReview("p")).resolves.toBe("noProvider");
    expect(mocks.logError).toHaveBeenCalledWith("check the AI provider for a review", error);
    await expect(startAiReview("p")).resolves.toBe("started");
  });

  it("starts nothing when stopped while it checks the provider", async () => {
    let answer: (configured: boolean) => void = () => {};
    mocks.ensure.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const started = startAiReview("p");
    await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalled());
    stopAiReview();
    answer(true);
    await expect(started).resolves.toBe("started");
    expect(mocks.reviewWithAi).not.toHaveBeenCalled();
    expect(useAiReviewRun.getState().status).toBeNull();
  });

  it("stops when the main window opens another project, which can then start its own", async () => {
    const run = held();
    await startAiReview("p");
    await vi.waitFor(() => expect(run.signal).toBeDefined());
    useFilesStore.setState({ projectName: "Renamed" });
    expect(run.signal?.aborted).toBe(false);
    useFilesStore.setState({ projectId: "q" });
    expect(run.signal?.aborted).toBe(true);
    expect(useAiReviewRun.getState().status).toBeNull();

    const second = held();
    await expect(startAiReview("q")).resolves.toBe("started");
    await vi.waitFor(() => expect(second.signal).toBeDefined());
    second.finish({ added: 0, dropped: 0, files: 1, total: 1 });
    await vi.waitFor(() => expect(useAiReviewRun.getState().done).toMatchObject({ files: 1 }));
    const done = useAiReviewRun.getState();
    useFilesStore.setState({ projectId: "p" });
    expect(useAiReviewRun.getState()).toBe(done);
  });

  it("starts nothing when another project opens while it checks the provider", async () => {
    let answer: (configured: boolean) => void = () => {};
    mocks.ensure.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const started = startAiReview("p");
    await vi.waitFor(() => expect(mocks.ensure).toHaveBeenCalled());
    useFilesStore.setState({ projectId: "q" });
    answer(true);
    await started;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.reviewWithAi).not.toHaveBeenCalled();
    expect(useAiReviewRun.getState().status).toBeNull();
  });

  it("keeps the failure in the status for the list to show, with what it saved before", async () => {
    const run = held();
    const error = new Error("[timeout] slow");
    await startAiReview("p");
    await vi.waitFor(() => expect(useAiReviewRun.getState().status?.model).toBe("GLM-5.3"));
    run.progress({ files: 2, findings: 1 });
    run.fail(error);
    await vi.waitFor(() =>
      expect(useAiReviewRun.getState().status).toEqual({
        running: false,
        model: "GLM-5.3",
        failure: "The model took too long.",
        files: 2,
        findings: 1,
      }),
    );
    expect(mocks.logError).toHaveBeenCalledWith("review the document with AI", error);
    expect(mocks.reviewFailure).toHaveBeenCalledWith(error);
  });

  it("stops a running review and drops its late progress, failure and result", async () => {
    const run = held();
    await startAiReview("p");
    await vi.waitFor(() => expect(run.signal).toBeDefined());
    const done = useAiReviewRun.getState().done;
    stopAiReview();
    expect(run.signal?.aborted).toBe(true);
    expect(useAiReviewRun.getState().status).toBeNull();
    run.progress({ files: 1, findings: 1 });
    expect(useAiReviewRun.getState().status).toBeNull();
    run.finish({ added: 3, dropped: 0, files: 1, total: 1 });
    await Promise.resolve();
    expect(useAiReviewRun.getState().done).toBe(done);

    const second = held();
    await expect(startAiReview("p")).resolves.toBe("started");
    await vi.waitFor(() => expect(second.signal).toBeDefined());
    stopAiReview();
    second.fail(new Error("[provider] late"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useAiReviewRun.getState().status).toBeNull();
    expect(mocks.logError).not.toHaveBeenCalled();
  });
});
