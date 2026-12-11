// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installIntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };

const mocks = vi.hoisted(() => ({ read: vi.fn(), acpEvents: vi.fn() }));

vi.mock("@/lib/agent-backend", () => ({
  agentThreadRead: (id: string) => mocks.read(id),
}));

vi.mock("@/lib/acp", () => ({
  acpEvents: (...args: unknown[]) => mocks.acpEvents(...args),
}));

import { SessionTranscriptDialog } from "./SessionTranscriptDialog";

const copy = enAi.transcript;

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

beforeEach(() => {
  mocks.read.mockReset();
  mocks.acpEvents.mockReset();
});

function acpEvent(sequence: number, kind: string, data: Record<string, unknown>) {
  return { sequence, kind, data, turnId: "turn-1", sessionId: "record-7", projectId: "p1", agentId: "opencode", modelId: null, taskId: "t1", timestamp: sequence };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("SessionTranscriptDialog", () => {
  it("stays closed and reads nothing without a thread", () => {
    render(<SessionTranscriptDialog threadId={null} onClose={vi.fn()} />);

    expect(screen.queryByTestId("session-transcript-dialog")).toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("loads the delegated thread and shows its messages", async () => {
    const pending = deferred<unknown[]>();
    mocks.read.mockReturnValue(pending.promise);
    render(<SessionTranscriptDialog threadId="thread-1" onClose={vi.fn()} />);

    expect(screen.getByText(copy.dialogTitle)).toBeInTheDocument();
    expect(screen.getByText(copy.loading)).toBeInTheDocument();
    pending.resolve([
      {
        turnId: "t1",
        clientTurnId: null,
        status: "completed",
        usage: { input: 0, output: 0 },
        error: null,
        stoppedAtCap: false,
        items: [
          { id: "u", item: { type: "userMessage", text: "Check the proofs" }, completed: true },
          { id: "a", item: { type: "agentMessage", text: "The proofs hold." }, completed: true },
        ],
      },
    ]);

    expect(await screen.findByText("The proofs hold.")).toBeInTheDocument();
    expect(screen.getByText("Check the proofs")).toBeInTheDocument();
    expect(mocks.read).toHaveBeenCalledWith("thread-1");
  });

  it("says when the thread recorded nothing", async () => {
    mocks.read.mockResolvedValue([]);
    render(<SessionTranscriptDialog threadId="thread-2" onClose={vi.fn()} />);

    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
  });

  it("says when the thread cannot be read", async () => {
    mocks.read.mockRejectedValue(new Error("missing"));
    render(<SessionTranscriptDialog threadId="thread-3" onClose={vi.fn()} />);

    expect(await screen.findByText(copy.failed)).toBeInTheDocument();
  });

  it("drops a read that finishes after the dialog moved on", async () => {
    const first = deferred<unknown[]>();
    const second = deferred<unknown[]>();
    mocks.read.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const view = render(<SessionTranscriptDialog threadId="thread-a" onClose={vi.fn()} />);
    view.rerender(<SessionTranscriptDialog threadId="thread-b" onClose={vi.fn()} />);

    first.reject(new Error("late"));
    second.resolve([]);

    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
    expect(screen.queryByText(copy.failed)).toBeNull();
  });

  it("drops a successful read for a thread that is no longer shown", async () => {
    const first = deferred<unknown[]>();
    mocks.read.mockReturnValueOnce(first.promise).mockReturnValueOnce(new Promise(() => {}));
    const view = render(<SessionTranscriptDialog threadId="thread-a" onClose={vi.fn()} />);
    view.rerender(<SessionTranscriptDialog threadId="thread-b" onClose={vi.fn()} />);

    first.resolve([]);

    await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText(copy.empty)).toBeNull();
    expect(screen.getByText(copy.loading)).toBeInTheDocument();
  });

  it("pages through a saved CLI agent session and shows it read only", async () => {
    mocks.acpEvents
      .mockResolvedValueOnce({ events: [acpEvent(1, "agent_message_chunk", { content: { type: "text", text: "Found three " } })], hasMore: true })
      .mockResolvedValueOnce({ events: [acpEvent(2, "agent_message_chunk", { content: { type: "text", text: "papers." } })], hasMore: false });
    render(<SessionTranscriptDialog acp={{ projectId: "p1", sessionId: "record-7" }} onClose={vi.fn()} />);

    expect(await screen.findByText("Found three papers.")).toBeInTheDocument();
    expect(mocks.acpEvents).toHaveBeenNthCalledWith(1, "p1", "record-7", 0, 300);
    expect(mocks.acpEvents).toHaveBeenNthCalledWith(2, "p1", "record-7", 1, 300);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(screen.queryByTestId("ai-composer-input")).toBeNull();
  });

  describe("a session longer than one read", () => {
    const LAST = 45;
    let observer: ReturnType<typeof installIntersectionObserverStub>;

    beforeEach(() => {
      observer = installIntersectionObserverStub(() => false);
      mocks.acpEvents.mockImplementation(async (_project: string, _session: string, after: number) => ({
        events: [acpEvent(after + 1, "agent_message_chunk", { content: { type: "text", text: `part${after + 1}. ` } })],
        hasMore: after + 1 < LAST,
      }));
    });

    afterEach(() => observer.restore());

    it("reads on as the reader reaches the end, until it has all of it", async () => {
      render(<SessionTranscriptDialog acp={{ projectId: "p1", sessionId: "record-7" }} onClose={vi.fn()} />);

      expect(await screen.findByText(/part20\.$/u)).toBeInTheDocument();
      expect(mocks.acpEvents).toHaveBeenCalledTimes(20);
      expect(screen.getByText(copy.loading)).toBeInTheDocument();

      act(() => observer.setVisible(() => true));
      expect(await screen.findByText(/^part1\. .*part45\.$/u)).toBeInTheDocument();
      expect(mocks.acpEvents).toHaveBeenCalledTimes(LAST);
      expect(screen.queryByText(copy.loading)).toBeNull();
    });

    it("keeps what it read when the rest fails, and tries again", async () => {
      render(<SessionTranscriptDialog acp={{ projectId: "p1", sessionId: "record-7" }} onClose={vi.fn()} />);
      await screen.findByText(/part20\.$/u);
      mocks.acpEvents.mockRejectedValueOnce(new Error("busy"));

      act(() => observer.setVisible(() => true));
      expect(await screen.findByText(copy.failed)).toBeInTheDocument();
      expect(screen.getByText(/part20\.$/u)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: enCommon.actions.retry }));
      expect(await screen.findByText(/part45\.$/u)).toBeInTheDocument();
      expect(screen.queryByText(copy.failed)).toBeNull();
    });
  });

  it("says when a saved CLI agent session cannot be read", async () => {
    mocks.acpEvents.mockRejectedValue(new Error("This ACP session was not found."));
    render(<SessionTranscriptDialog acp={{ projectId: "p1", sessionId: "record-7" }} onClose={vi.fn()} />);

    expect(await screen.findByText(copy.failed)).toBeInTheDocument();
  });

  it("closes from the dialog's own controls", async () => {
    mocks.read.mockResolvedValue([]);
    const onClose = vi.fn();
    render(<SessionTranscriptDialog threadId="thread-4" onClose={onClose} />);
    await screen.findByText(copy.empty);

    fireEvent.keyDown(screen.getByTestId("session-transcript-dialog"), { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });
});
