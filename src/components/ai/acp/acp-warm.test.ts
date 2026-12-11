import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpSession } from "@/lib/acp";

const mocks = vi.hoisted(() => ({
  acpCancelStart: vi.fn(),
  acpDisconnect: vi.fn(),
  acpStart: vi.fn(),
  acpEvents: vi.fn(),
  acpPrompt: vi.fn(),
  acpSessionDelete: vi.fn(),
  acpSetModel: vi.fn(),
  acpSnapshot: vi.fn(),
}));

vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  ...mocks,
}));
vi.mock("@/lib/external-file-changes", () => ({
  refreshOpenFilesFromDisk: vi.fn(),
  flushOpenFilesToDisk: vi.fn(async () => {}),
}));
vi.mock("@/lib/pdf-review-flag", () => ({ syncPdfReviewFlag: vi.fn(async () => {}) }));
vi.mock("@/components/ai/acp/acp-attachments", () => ({
  toPromptInput: vi.fn(async (draft: { text: string }) => ({ text: draft.text, images: [], files: [], selections: [], skillId: null })),
  promptErrorMessage: vi.fn(() => null),
}));

import { chooseAcpControl, MODEL_CHOICE, useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpComposerId, acpSlot, useAcpSessionsStore } from "@/store/acp-sessions";
import { useComposerDrafts } from "@/store/composer-drafts";
import "./acp-choices";
import { dropWarm, restartWarm, startConversation, startWarm } from "./acp-warm";

const SLOT = acpSlot("paper", "tab-t1");
const TREE = "paper~tree-1";
const DRAFT = { text: "Hello", attachments: [], mentions: [], selections: [], skill: null };

function session(id: string, overrides: Partial<AcpSession> = {}): AcpSession {
  return {
    id, projectId: "paper", projectPath: "/paper", agentId: "claude", agentVersion: null, nativeSessionId: id,
    parentSessionId: null, taskId: null, title: "", status: "ready", createdAt: 1, updatedAt: 1, turnId: null,
    lastSequence: 0, error: null, authMethods: [],
    capabilities: { loadSession: true, resume: false, image: false, audio: false, embeddedContext: false, additionalDirectories: false, mcpHttp: true },
    controls: { modelId: "default", modelConfigId: null, models: [{ modelId: "default", name: "Default" }, { modelId: "opus", name: "Opus" }] },
    ...overrides,
  } as AcpSession;
}

function store() {
  return useAcpSessionsStore.getState();
}

function active(): string | null {
  return store().activeByProject[SLOT] ?? null;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.acpEvents.mockResolvedValue({ events: [], hasMore: false });
  mocks.acpSessionDelete.mockResolvedValue({ agentDeleted: false, agentError: null });
  mocks.acpDisconnect.mockResolvedValue(undefined);
  mocks.acpCancelStart.mockResolvedValue(true);
  let started = 0;
  mocks.acpStart.mockImplementation(async () => ({ session: session(`s${++started}`), permissions: [] }));
  dropWarm(SLOT);
  useAcpSessionsStore.setState({
    sessions: {}, activeByProject: {}, events: {}, queues: {}, sending: {}, errors: {}, sessionErrors: {}, starting: {},
    warm: {}, composers: { [SLOT]: { agentId: "claude" } },
  });
  useAcpAgentMemory.setState({ chosen: {} });
  useComposerDrafts.setState({ drafts: {} });
});

describe("starting a CLI agent's session before the first message", () => {
  it("starts the session in the background without making it a conversation, and keeps the typed draft", async () => {
    useComposerDrafts.getState().setText(acpComposerId(SLOT, "claude"), "Half a question");

    await startWarm(SLOT, "claude", "paper");

    expect(mocks.acpStart).toHaveBeenCalledExactlyOnceWith("paper", "claude", undefined, SLOT);
    expect(active()).toBe("s1");
    expect(store().warm).toEqual({ s1: "paper" });
    expect(useComposerDrafts.getState().drafts[acpComposerId(SLOT, "claude", "s1")]?.text).toBe("Half a question");
    expect(useComposerDrafts.getState().drafts[acpComposerId(SLOT, "claude")]).toBeUndefined();
  });

  it("replaces a background session of the agent whose launch settings changed, and leaves other agents alone", async () => {
    await startWarm(SLOT, "claude", "paper");
    expect(active()).toBe("s1");

    restartWarm("codex");
    expect(active()).toBe("s1");

    restartWarm("claude");
    await flush();

    expect(mocks.acpStart).toHaveBeenCalledTimes(2);
    expect(mocks.acpSessionDelete).toHaveBeenCalledWith("paper", "s1", false);
    expect(active()).toBe("s2");
    expect(store().warm).toEqual({ s2: "paper" });
  });

  it("reuses the started session for the first message in the same folder", async () => {
    await startWarm(SLOT, "claude", "paper");
    mocks.acpPrompt.mockResolvedValue({ session: session("s1", { status: "running" }), permissions: [] });

    await startConversation(SLOT, "claude", "paper", DRAFT);

    expect(mocks.acpStart).toHaveBeenCalledOnce();
    expect(store().warm).toEqual({});
    expect(active()).toBe("s1");
    expect(mocks.acpPrompt).toHaveBeenCalledWith("paper", "s1", expect.objectContaining({ text: "Hello" }));
  });

  it("waits for a background start under way and then reuses it", async () => {
    const warming = startWarm(SLOT, "claude", "paper");
    await Promise.all([warming, startConversation(SLOT, "claude", null)]);

    expect(mocks.acpStart).toHaveBeenCalledOnce();
    expect(active()).toBe("s1");
    expect(store().warm).toEqual({});
  });

  it("does not wait for an agent that never finishes starting when another one is picked", async () => {
    let stop: () => void = () => {};
    mocks.acpStart.mockImplementationOnce(() => new Promise((_resolve, reject) => {
      stop = () => reject(new Error("The start was cancelled."));
    }));
    mocks.acpCancelStart.mockImplementation(async () => {
      stop();
      throw new Error("The runtime is closing.");
    });
    const stuck = startWarm(SLOT, "claude", "paper");
    await flush();
    useAcpSessionsStore.setState({ composers: { [SLOT]: { agentId: "codex" } } });
    mocks.acpStart.mockResolvedValue({ session: session("c1", { agentId: "codex" }), permissions: [] });
    await startWarm(SLOT, "codex", "paper");

    expect(mocks.acpCancelStart).toHaveBeenCalledExactlyOnceWith("paper", SLOT);
    await expect(stuck).resolves.toBeUndefined();
    expect(active()).toBe("c1");
  });

  it("reports a start that fails while the tab still wants it", async () => {
    mocks.acpStart.mockRejectedValue(new Error("No agent."));
    await expect(startWarm(SLOT, "claude", "paper")).rejects.toThrow("No agent.");
    expect(active()).toBeNull();
  });

  it("starts the conversation in its own worktree and removes the session it started in the project folder", async () => {
    await startWarm(SLOT, "claude", "paper");

    await startConversation(SLOT, "claude", TREE);
    await flush();

    expect(mocks.acpStart).toHaveBeenLastCalledWith(TREE, "claude", undefined, SLOT);
    expect(mocks.acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "s1", false);
    expect(active()).toBe("s2");
    expect(store().sessions.s1).toBeUndefined();
    expect(store().warm).toEqual({});
  });

  it("removes a background session the tab no longer wants, and gives its draft back", async () => {
    await startWarm(SLOT, "claude", "paper");
    useComposerDrafts.getState().setText(acpComposerId(SLOT, "claude", "s1"), "Draft");

    dropWarm(SLOT);
    await flush();

    expect(active()).toBeNull();
    expect(mocks.acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "s1", false);
    expect(useComposerDrafts.getState().drafts[acpComposerId(SLOT, "claude")]?.text).toBe("Draft");
    expect(store().sessions.s1).toBeUndefined();
  });

  it("disconnects a background session the agent would not delete", async () => {
    await startWarm(SLOT, "claude", "paper");
    mocks.acpSessionDelete.mockRejectedValueOnce(new Error("busy"));

    dropWarm(SLOT);
    await flush();

    expect(mocks.acpDisconnect).toHaveBeenCalledExactlyOnceWith("paper", "s1");
    expect(store().sessions.s1).toBeUndefined();
  });

  it("removes a session that finished starting after the tab stopped wanting it", async () => {
    let finish: () => void = () => {};
    mocks.acpStart.mockImplementation(() => new Promise((resolve) => {
      finish = () => resolve({ session: session("late"), permissions: [] });
    }));
    const warming = startWarm(SLOT, "claude", "paper");
    await flush();
    dropWarm(SLOT);
    finish();
    await warming;

    expect(active()).toBeNull();
    expect(store().sessions.late).toBeUndefined();
    expect(mocks.acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "late", false);
  });

  it("removes the background session when the tab opens another conversation", async () => {
    await startWarm(SLOT, "claude", "paper");
    useAcpSessionsStore.setState((state) => ({ sessions: { ...state.sessions, saved: session("saved") } }));

    store().setActive(SLOT, "saved");
    await flush();

    expect(active()).toBe("saved");
    expect(mocks.acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "s1", false);
  });

  it("sends nothing once the tab closes while the first message waits for a background start", async () => {
    let finish: () => void = () => {};
    mocks.acpStart.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ session: session("slow"), permissions: [] });
    }));
    const warming = startWarm(SLOT, "claude", "paper");
    await flush();
    const started = startConversation(SLOT, "claude", "paper", DRAFT);

    await store().closeSlot(SLOT);
    dropWarm(SLOT);
    finish();
    await Promise.all([warming, started]);

    expect(mocks.acpStart).toHaveBeenCalledOnce();
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
    expect(mocks.acpSessionDelete).toHaveBeenCalledExactlyOnceWith("paper", "slow", false);
    expect(active()).toBeNull();
  });

  it("leaves a real conversation alone when the tab no longer shows it", async () => {
    await startConversation(SLOT, "claude", null);

    dropWarm(SLOT);
    store().setActive(SLOT, null);

    expect(mocks.acpSessionDelete).not.toHaveBeenCalled();
  });

  it("applies a model chosen before the session was ready before the first prompt", async () => {
    chooseAcpControl(SLOT, "claude", MODEL_CHOICE, "opus");
    await startWarm(SLOT, "claude", "paper");
    const order: string[] = [];
    mocks.acpSetModel.mockImplementation(async () => {
      order.push("model");
      return { session: session("s1", { controls: { ...session("s1").controls, modelId: "opus" } }), permissions: [] };
    });
    mocks.acpPrompt.mockImplementation(async () => {
      order.push("prompt");
      return { session: session("s1", { status: "running" }), permissions: [] };
    });

    await startConversation(SLOT, "claude", null, DRAFT);

    expect(mocks.acpSetModel).toHaveBeenCalledExactlyOnceWith("paper", "s1", "opus");
    expect(order).toEqual(["model", "prompt"]);
    expect(useAcpAgentMemory.getState().chosen).toEqual({});
  });

  it("still sends the first prompt when the agent refuses a model chosen before it was ready, and says so", async () => {
    chooseAcpControl(SLOT, "claude", MODEL_CHOICE, "opus");
    await startWarm(SLOT, "claude", "paper");
    mocks.acpSetModel.mockRejectedValue(new Error("Opus is not available on this plan."));
    mocks.acpPrompt.mockResolvedValue({ session: session("s1", { status: "running" }), permissions: [] });

    await startConversation(SLOT, "claude", null, DRAFT);

    expect(mocks.acpPrompt).toHaveBeenCalledOnce();
    expect(store().sessionErrors.s1).toBe("Opus is not available on this plan.");
  });
});
