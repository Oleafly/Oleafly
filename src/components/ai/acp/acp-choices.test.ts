import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpSession } from "@/lib/acp";

const mocks = vi.hoisted(() => ({
  acpSetModel: vi.fn(),
  acpSetMode: vi.fn(),
  acpSetConfigOption: vi.fn(),
  acpPrompt: vi.fn(),
  acpEvents: vi.fn(),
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

import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { chooseAcpControl, MODE_CHOICE, MODEL_CHOICE, useAcpAgentMemory } from "@/store/acp-agent-memory";
import { acpSlot, useAcpSessionsStore } from "@/store/acp-sessions";
import { acpChoiceState, settleAcpChoices } from "./acp-choices";
import { choice, claudeOptions, deferred, geminiControls, initTestI18n, selectOption } from "./tests/ui-fixtures";

type Controls = AcpSession["controls"];

const SLOT = acpSlot("paper", "tab-t1");
const DRAFT = { text: "Hello", attachments: [], mentions: [], selections: [], skill: null };

const claude: Controls = {
  models: [{ modelId: "default", name: "Default" }, { modelId: "opus", name: "Opus" }],
  modelId: "default",
  modelConfigId: "model",
  options: claudeOptions(),
};

function session(controls: Controls, lastSequence = 0): AcpSession {
  return {
    id: "s1", projectId: "paper", projectPath: "/paper", agentId: "claude", agentVersion: null, nativeSessionId: "s1",
    parentSessionId: null, taskId: null, title: "", status: "ready", createdAt: 1, updatedAt: 1, turnId: null,
    lastSequence, error: null, authMethods: [],
    capabilities: { loadSession: true, resume: false, image: false, audio: false, embeddedContext: false, additionalDirectories: false, mcpHttp: true },
    controls,
  } as AcpSession;
}

function snapshot(controls: Controls, lastSequence = 1) {
  return { session: session(controls, lastSequence), permissions: [] };
}

function store() {
  return useAcpSessionsStore.getState();
}

function send(): Promise<boolean> {
  return store().sendPrompt(SLOT, "s1", DRAFT);
}

function unavailable(name: string): string {
  return enAi.models.railUnavailable.replace("{{name}}", name);
}

beforeAll(async () => {
  await initTestI18n();
});

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.acpEvents.mockResolvedValue({ events: [], hasMore: false });
  mocks.acpPrompt.mockImplementation(async () => ({ session: store().sessions.s1, permissions: [] }));
  useAcpAgentMemory.setState({ chosen: {}, controls: {} });
  useAcpSessionsStore.setState({
    sessions: { s1: session(geminiControls()) }, activeByProject: { [SLOT]: "s1" }, events: {}, queues: {}, sending: {}, errors: {},
    sessionErrors: {}, warm: {},
  });
});

describe("what a choice made before the session was ready needs", () => {
  it("tells what differs from what the session reports from what it already uses", () => {
    expect(acpChoiceState(claude, MODEL_CHOICE, "opus")).toBe("offered");
    expect(acpChoiceState(claude, MODE_CHOICE, "plan")).toBe("offered");
    expect(acpChoiceState(claude, "effort", "high")).toBe("offered");
    expect(acpChoiceState(claude, "fast", { type: "boolean", value: true })).toBe("offered");
    for (const [key, value] of [[MODEL_CHOICE, "default"], [MODE_CHOICE, "default"], ["effort", "medium"], ["fast", { type: "boolean", value: false }]] as const) {
      expect(acpChoiceState(claude, key, value)).toBe("current");
    }
  });

  it("spots what the session does not offer or blocks", () => {
    const blocked = { ...claude, options: [selectOption("mode", "Mode", "mode", "default", [choice("default", "Default"), choice("yolo", "YOLO", { blocked: true })])] };
    expect(acpChoiceState(blocked, MODE_CHOICE, "yolo")).toBe("missing");
    expect(acpChoiceState(blocked, MODEL_CHOICE, "gone")).toBe("missing");
    expect(acpChoiceState(blocked, "effort", "high")).toBe("missing");
    expect(acpChoiceState(claude, "fast", "yes")).toBe("missing");
    expect(acpChoiceState(blocked, "fast", { type: "boolean", value: true })).toBe("missing");
    expect(acpChoiceState(blocked, "fast", { type: "boolean", value: false })).toBe("current");
  });

  it("uses the legacy mode list when the agent reports no mode option", () => {
    expect(acpChoiceState(geminiControls(), MODE_CHOICE, "plan")).toBe("offered");
    expect(acpChoiceState({ ...geminiControls(), modes: [] }, MODE_CHOICE, "plan")).toBe("missing");
  });
});

describe("applying the choices before a prompt", () => {
  it("sets the model first, then what that model offers", async () => {
    const plain = { ...claude, options: claudeOptions().filter((option) => option.id !== "effort") };
    useAcpSessionsStore.setState({ sessions: { s1: session(plain) } });
    chooseAcpControl(SLOT, "claude", "effort", "high");
    chooseAcpControl(SLOT, "claude", MODEL_CHOICE, "opus");
    mocks.acpSetModel.mockResolvedValue(snapshot({ ...claude, modelId: "opus" }));
    mocks.acpSetConfigOption.mockResolvedValue(snapshot({ ...claude, modelId: "opus" }, 2));

    expect(await send()).toBe(true);

    expect(mocks.acpSetModel).toHaveBeenCalledExactlyOnceWith("paper", "s1", "opus");
    expect(mocks.acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "s1", "effort", "high");
    expect(store().sessionErrors.s1 ?? null).toBeNull();
  });

  it("sends nothing in another access mode than the one picked, says why, and sends once the user sends again", async () => {
    chooseAcpControl(SLOT, "claude", MODE_CHOICE, "plan");
    mocks.acpSetMode.mockRejectedValue(new Error("Plan is not allowed here."));

    expect(await send()).toBe(false);
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
    expect(store().sessionErrors.s1).toBe("Plan is not allowed here.");

    expect(await send()).toBe(true);
    expect(mocks.acpSetMode).toHaveBeenCalledOnce();
    expect(mocks.acpPrompt).toHaveBeenCalledOnce();
  });

  it("keeps a prompt that was queued for the start instead of sending it in another access mode", async () => {
    chooseAcpControl(SLOT, "claude", MODE_CHOICE, "plan");
    mocks.acpSetMode.mockRejectedValue(new Error("Plan is not allowed here."));
    store().enqueue("s1", DRAFT);
    await store().dispatchQueued(SLOT, "s1");
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
    expect(store().queues.s1).toEqual([expect.objectContaining({ text: "Hello", failed: true })]);
  });

  it("stops the prompt for an access mode the session no longer offers or blocks", async () => {
    chooseAcpControl(SLOT, "claude", MODE_CHOICE, "acceptEdits");
    expect(await send()).toBe(false);
    expect(store().sessionErrors.s1).toBe(unavailable("acceptEdits"));

    chooseAcpControl(SLOT, "claude", MODE_CHOICE, "yolo");
    expect(await send()).toBe(false);
    expect(store().sessionErrors.s1).toBe(enAi.acp.controls.blockedModeHint.replace("{{mode}}", "YOLO"));
    expect(mocks.acpSetMode).not.toHaveBeenCalled();
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
  });

  it("says a model is gone, and sends with the model in use", async () => {
    chooseAcpControl(SLOT, "claude", MODEL_CHOICE, "gemini-1");
    expect(await send()).toBe(true);
    expect(store().sessionErrors.s1).toBe(unavailable("gemini-1"));
  });

  it("waits for choices that are already being applied, and stops when the access mode among them fails", async () => {
    chooseAcpControl(SLOT, "claude", MODE_CHOICE, "plan");
    const answer = deferred<ReturnType<typeof snapshot>>();
    mocks.acpSetMode.mockReturnValue(answer.promise);
    const settling = settleAcpChoices(SLOT);
    const sent = send();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.acpPrompt).not.toHaveBeenCalled();

    answer.reject(new Error("Plan is not allowed here."));
    await settling;
    expect(await sent).toBe(false);
    expect(mocks.acpPrompt).not.toHaveBeenCalled();
    expect(store().sessionErrors.s1).toBe("Plan is not allowed here.");
  });

  it("forgets a refused access mode once the user picks one that works", async () => {
    chooseAcpControl(SLOT, "claude", MODE_CHOICE, "plan");
    mocks.acpSetMode.mockRejectedValueOnce(new Error("Plan is not allowed here."));
    await settleAcpChoices(SLOT);
    expect(store().sessionErrors.s1).toBe("Plan is not allowed here.");
    store().setSnapshot(snapshot({ ...geminiControls(), modeId: "plan" }));

    expect(await send()).toBe(true);
    expect(store().sessionErrors.s1).toBeNull();
  });
});
