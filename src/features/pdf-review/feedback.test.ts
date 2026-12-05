import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const handoff = vi.hoisted(() => ({ handoffToAssistant: vi.fn(), revealAssistant: vi.fn() }));
const acp = vi.hoisted(() => ({
  state: {
    sessions: {} as Record<string, { status: string }>,
    setActive: vi.fn(),
    enqueue: vi.fn(),
    sendPrompt: vi.fn(async () => true),
  },
}));
const tasks = vi.hoisted(() => ({ sendResearchTaskFeedback: vi.fn(), receiveTask: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
const annotations = vi.hoisted(() => ({
  state: { projectId: "p", items: [] as unknown[], update: vi.fn(async () => true) },
}));

vi.mock("@/features/assistant-handoff", () => handoff);
vi.mock("@/store/acp-sessions", () => ({ useAcpSessionsStore: { getState: () => acp.state } }));
vi.mock("@/store/assistant-runtime", () => ({
  useAssistantRuntimeStore: { getState: () => ({ showCliForHandoff: vi.fn() }) },
}));
vi.mock("@/lib/research-tasks", () => ({ sendResearchTaskFeedback: tasks.sendResearchTaskFeedback }));
vi.mock("@/store/research-tasks", () => ({ useResearchTasksStore: { getState: () => ({ receiveTask: tasks.receiveTask }) } }));
vi.mock("@/store/pdf-annotations", () => ({ usePdfAnnotationsStore: { getState: () => annotations.state } }));
vi.mock("@/lib/toast", () => ({ toast, notifyError: vi.fn() }));
vi.mock("@/store/files", () => ({ useFilesStore: { getState: () => ({ tree: [] }) } }));

import { loadNamespace } from "@/i18n";
import { expandComposerContext } from "@/lib/composer-context";
import { feedbackCounts, feedbackSummary, sendFeedback } from "./feedback";
import type { ReviewChange } from "./model";
import { type ReviewSession, usePdfReviewStore } from "./store";

function change(key: string, overrides: Partial<ReviewChange> = {}): ReviewChange {
  return {
    key,
    number: 1,
    fileKey: "0",
    fileIndex: 0,
    path: "main.tex",
    unitIds: [key],
    whole: null,
    afterLines: [4, 4],
    beforeLines: [4, 4],
    afterBoxes: [],
    beforeBoxes: [],
    afterWords: [],
    beforeWords: [],
    removedAt: [],
    addedText: "",
    removedText: "",
    beforeSource: "the old sentence",
    afterSource: "the new sentence",
    state: "applied",
    noWordDifference: false,
    page: 1,
    y: 0,
    ...overrides,
  };
}

function session(overrides: Partial<ReviewSession> = {}): ReviewSession {
  return {
    id: 5,
    target: { kind: "turn", projectId: "p", snapshotId: "s", conversation: { kind: "chat", chatId: "chat-1" } },
    phase: "ready",
    failure: null,
    beforeMissing: false,
    buildLog: "",
    files: [],
    changes: [change("u1"), change("u2"), change("u3")],
    elsewhere: [],
    elsewhereState: "done",
    activeKey: "u1",
    panelOpen: true,
    showBefore: false,
    decisions: { u1: "keep", u2: "undo" },
    history: [],
    pending: null,
    mainDocument: "main.tex",
    mappedBuild: "b",
    afterDocument: null,
    sourceOnly: false,
    extraPaths: [],
    ...overrides,
  };
}

const note = (id: string, origin: string, status = "draft") => ({
  id,
  number: 1,
  kind: "comment",
  comment: "c",
  quote: { text: "q", before: "", after: "" },
  page: 1,
  source: null,
  boxes: [],
  build: null,
  origin,
  status,
  placement: "placed",
  createdAt: 0,
  updatedAt: 0,
});

beforeAll(async () => {
  await loadNamespace("annotations");
});

beforeEach(() => {
  handoff.handoffToAssistant.mockClear();
  acp.state.sendPrompt.mockClear();
  acp.state.enqueue.mockClear();
  tasks.sendResearchTaskFeedback.mockReset();
  tasks.receiveTask.mockClear();
  toast.success.mockClear();
  toast.error.mockClear();
  annotations.state.items = [note("c1", "review"), note("n1", "pdf"), note("r1", "pdf", "resolved")];
  usePdfReviewStore.setState({ session: session() });
});

describe("feedbackSummary", () => {
  it("lists what was kept and quotes what was undone", () => {
    const text = feedbackSummary(session(), 1, 1);
    expect(text).toContain("Kept: 1. Undone: 1. Not decided yet: 1.");
    expect(text).toContain("main.tex:4");
    expect(text).toContain("the new sentence");
    expect(text).toContain("the old sentence");
    expect(text).toContain("My comments on one change are attached");
    expect(text).toContain("One annotation is still open");
  });

  it("speaks of proposed changes for a task", () => {
    const text = feedbackSummary(session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } }), 2, 3);
    expect(text).toContain("this task proposed");
    expect(text).toContain("Leave these changes out");
    expect(text).toContain("2 changes are attached");
    expect(text).toContain("3 annotations are");
  });

  it("counts decisions and open annotations", () => {
    expect(feedbackCounts(session())).toEqual({ comments: 1, notes: 1, decided: 2 });
  });
});

describe("sendFeedback", () => {
  it("sends to the chat the turn came from", async () => {
    expect(await sendFeedback()).toBe(true);
    const [prompt, options] = handoff.handoffToAssistant.mock.calls[0];
    expect(prompt).toBe("Here's my review of your changes.");
    expect(options).toMatchObject({ autoSend: true, chatId: "chat-1" });
    expect(options.context.map((item: { kind: string }) => item.kind)).toEqual([
      "pdfReviewFeedback",
      "pdfAnnotation",
      "pdfAnnotation",
    ]);
    const expanded = await expandComposerContext("p", [options.context[0]]);
    expect(expanded[0].text).toContain("Kept: 1.");
  });

  it("sends to the CLI agent session, queueing behind a running turn", async () => {
    usePdfReviewStore.setState({
      session: session({ target: { kind: "turn", projectId: "p", snapshotId: "s", conversation: { kind: "acp", sessionId: "acp-1" } } }),
    });
    acp.state.sessions = { "acp-1": { status: "ready" } };
    expect(await sendFeedback()).toBe(true);
    expect(acp.state.sendPrompt).toHaveBeenCalledWith("p", "acp-1", expect.objectContaining({ text: "Here's my review of your changes." }));
    acp.state.sessions = { "acp-1": { status: "running" } };
    expect(await sendFeedback()).toBe(true);
    expect(acp.state.enqueue).toHaveBeenCalledWith("acp-1", expect.objectContaining({ context: expect.any(Array) }));
  });

  it("falls back to the assistant composer when the session is gone", async () => {
    usePdfReviewStore.setState({
      session: session({ target: { kind: "turn", projectId: "p", snapshotId: "s", conversation: { kind: "acp", sessionId: "gone" } } }),
    });
    acp.state.sessions = {};
    expect(await sendFeedback()).toBe(true);
    expect(handoff.handoffToAssistant).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ autoSend: false }));
  });

  it("resumes a task with the feedback and closes the review", async () => {
    usePdfReviewStore.setState({ session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } }) });
    tasks.sendResearchTaskFeedback.mockResolvedValue({ id: "t" });
    expect(await sendFeedback()).toBe(true);
    const [, text] = tasks.sendResearchTaskFeedback.mock.calls[0];
    expect(text).toContain("Leave these changes out");
    expect(tasks.receiveTask).toHaveBeenCalledWith({ id: "t" });
    expect(usePdfReviewStore.getState().session).toBeNull();
    expect(annotations.state.update).toHaveBeenCalled();
  });

  it("reports a failed send", async () => {
    usePdfReviewStore.setState({ session: session({ target: { kind: "task", projectId: "p", taskId: "t", generation: 1 } }) });
    tasks.sendResearchTaskFeedback.mockRejectedValue(new Error("busy"));
    expect(await sendFeedback()).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });

  it("does nothing without a review", async () => {
    usePdfReviewStore.setState({ session: null });
    expect(await sendFeedback()).toBe(false);
  });
});
