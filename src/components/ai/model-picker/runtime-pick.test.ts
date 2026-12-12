// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { codexOptions, session } from "@/components/ai/acp/tests/ui-fixtures";
import type { RuntimeTarget } from "@/components/ai/assistant-contracts";
import { WORKSPACE_ASSISTANT_SCOPE } from "@/components/ai/chat-run-registry";
import type { AssistantScopeModelMemory, ScopeModelChoice } from "@/components/ai/scope-model-memory";
import { type AcpSession, acpSetConfigOption, acpSetModel } from "@/lib/acp";
import { toast } from "@/lib/toast";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { selectScopeRuntime, useAssistantRuntimeStore, type AssistantRuntime } from "@/store/assistant-runtime";
import { draftText, useComposerDrafts } from "@/store/composer-drafts";
import { pickAgent, pickBuiltInModel } from "./runtime-pick";

vi.mock("@/lib/acp", async (original) => ({
  ...(await original<typeof import("@/lib/acp")>()),
  acpSetModel: vi.fn(),
  acpSetConfigOption: vi.fn(),
}));

vi.mock("@/lib/toast", async (original) => ({
  ...(await original<typeof import("@/lib/toast")>()),
  toast: { error: vi.fn() },
}));

function live(overrides: Partial<AcpSession> = {}): AcpSession {
  return session("live", { agentId: "codex", lastSequence: 1, ...overrides });
}

function showSession(slot: string, shown: AcpSession) {
  useAcpSessionsStore.setState({ sessions: { [shown.id]: shown }, activeByProject: { [slot]: shown.id } });
}

function memory(): AssistantScopeModelMemory & { saved: ScopeModelChoice | null } {
  const store = {
    saved: null as ScopeModelChoice | null,
    read: () => store.saved,
    save: (choice: ScopeModelChoice) => {
      store.saved = choice;
    },
  };
  return store;
}

function noteTarget(scope: string, overrides: Partial<RuntimeTarget> = {}): RuntimeTarget {
  return {
    setRuntime: (runtime: AssistantRuntime) => useAssistantRuntimeStore.getState().setScopeRuntime(scope, runtime),
    acpSlot: "project#note-1",
    ...overrides,
  };
}

beforeEach(() => {
  useComposerDrafts.setState({ drafts: {} });
  useAcpSessionsStore.setState({ composers: {}, sessions: {}, activeByProject: {} });
  useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
  vi.mocked(acpSetModel).mockReset();
  vi.mocked(acpSetConfigOption).mockReset();
  vi.mocked(toast.error).mockReset();
});

describe("pickAgent", () => {
  it("sets the slot's agent, carries the draft over and switches the runtime", () => {
    useComposerDrafts.getState().setText("project:builtin", "Summarise the intro");
    const setRuntime = vi.fn();
    pickAgent({ setRuntime, acpSlot: "project", fromComposerId: "project:builtin" }, "codex", "project:acp:codex");

    expect(useAcpSessionsStore.getState().composers.project?.agentId).toBe("codex");
    expect(draftText("project:acp:codex")).toBe("Summarise the intro");
    expect(draftText("project:builtin")).toBe("");
    expect(setRuntime).toHaveBeenCalledWith("acp");
  });

  it("leaves drafts alone when either composer is unknown", () => {
    useComposerDrafts.getState().setText("project:builtin", "Keep me");
    pickAgent({ setRuntime: vi.fn(), acpSlot: "project", fromComposerId: "project:builtin" }, "codex");
    pickAgent({ setRuntime: vi.fn(), acpSlot: "project" }, "codex", "project:acp:codex");
    expect(draftText("project:builtin")).toBe("Keep me");
    expect(draftText("project:acp:codex")).toBe("");
  });

  it("changes only the note's runtime when the target is a note", () => {
    pickAgent(noteTarget("note:1"), "codex");
    const state = useAssistantRuntimeStore.getState();
    expect(selectScopeRuntime("note:1")(state)).toBe("acp");
    expect(selectScopeRuntime(WORKSPACE_ASSISTANT_SCOPE)(state)).toBe("built-in");
    expect(useAcpSessionsStore.getState().composers["project#note-1"]?.agentId).toBe("codex");
  });

  it("puts the picked model on the agent's running session and keeps the session it sends back", async () => {
    showSession("project#note-1", live());
    const changed = live({ lastSequence: 2, controls: { ...live().controls, modelId: "chosen" } });
    vi.mocked(acpSetModel).mockResolvedValue({ session: changed, permissions: [] });
    pickAgent(noteTarget("note:1"), "codex", undefined, "chosen");
    await vi.waitFor(() => expect(useAcpSessionsStore.getState().sessions.live).toBe(changed));
    expect(acpSetModel).toHaveBeenCalledWith("project", "live", "chosen");
    expect(acpSetConfigOption).not.toHaveBeenCalled();
  });

  it("sets the agent's model option when the agent offers one", async () => {
    showSession("project", live({ controls: { ...live().controls, options: codexOptions() } }));
    vi.mocked(acpSetConfigOption).mockResolvedValue({ session: live({ lastSequence: 2 }), permissions: [] });
    pickAgent({ setRuntime: vi.fn(), acpSlot: "project" }, "codex", undefined, "gpt-5.5-mini");
    await vi.waitFor(() => expect(acpSetConfigOption).toHaveBeenCalledWith("project", "live", "model", "gpt-5.5-mini"));
    expect(acpSetModel).not.toHaveBeenCalled();
  });

  it("leaves the session alone for its current model, another agent's session or no model", async () => {
    showSession("project", live());
    const target = { setRuntime: vi.fn(), acpSlot: "project" };
    pickAgent(target, "codex", undefined, "first");
    pickAgent(target, "gemini", undefined, "chosen");
    pickAgent(target, "codex", undefined, null);
    await vi.dynamicImportSettled();
    await new Promise((settle) => setTimeout(settle, 0));
    expect(acpSetModel).not.toHaveBeenCalled();
    expect(acpSetConfigOption).not.toHaveBeenCalled();
    expect(useAcpSessionsStore.getState().composers.project?.agentId).toBe("codex");
  });

  it("sends no model when the slot shows no conversation, or the conversation closes before the change goes out", async () => {
    const target = { setRuntime: vi.fn(), acpSlot: "project" };
    pickAgent(target, "codex", undefined, "chosen");
    showSession("project", live());
    pickAgent(target, "codex", undefined, "chosen");
    useAcpSessionsStore.setState({ sessions: {}, activeByProject: {} });
    await vi.dynamicImportSettled();
    await new Promise((settle) => setTimeout(settle, 0));
    expect(acpSetModel).not.toHaveBeenCalled();
    expect(acpSetConfigOption).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says why when the agent turns the model down", async () => {
    showSession("project", live());
    vi.mocked(acpSetModel).mockRejectedValue(new Error("Wait for this turn to finish before changing the model."));
    pickAgent({ setRuntime: vi.fn(), acpSlot: "project" }, "codex", undefined, "chosen");
    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Wait for this turn to finish before changing the model."),
    );
    expect(useAcpSessionsStore.getState().sessions.live?.controls.modelId).toBe("first");
  });
});

describe("pickBuiltInModel", () => {
  it("remembers the model, carries the draft over and switches back to the built-in runtime", () => {
    useComposerDrafts.getState().setText("project:acp:codex", "Fix the figure");
    const saved = memory();
    const setRuntime = vi.fn();
    pickBuiltInModel(
      { setRuntime, acpSlot: "project", builtInMemory: saved, fromComposerId: "project:acp:codex" },
      { providerId: "openai", modelId: "gpt-6-luna" },
      "project:builtin",
    );

    expect(saved.saved).toEqual({ providerId: "openai", modelId: "gpt-6-luna" });
    expect(draftText("project:builtin")).toBe("Fix the figure");
    expect(setRuntime).toHaveBeenCalledWith("built-in");
  });

  it("switches without a memory, and only the note's runtime for a note", () => {
    useAssistantRuntimeStore.getState().setScopeRuntime("note:1", "acp");
    useAssistantRuntimeStore.getState().setRuntime("acp");
    pickBuiltInModel(noteTarget("note:1"), { providerId: "openai", modelId: "gpt-6-luna" });
    const state = useAssistantRuntimeStore.getState();
    expect(selectScopeRuntime("note:1")(state)).toBe("built-in");
    expect(selectScopeRuntime(WORKSPACE_ASSISTANT_SCOPE)(state)).toBe("acp");
  });
});
