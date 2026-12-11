// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AcpConfigOption, AcpSession } from "@/lib/acp";

const KEY = "oleafly.acp.agentControls";

function select(id: string, category: string, current: string, values: string[]): AcpConfigOption {
  return {
    id, name: id, description: null, category,
    kind: { type: "select", currentValue: current, options: values.map((value) => ({ value, name: value.toUpperCase(), description: null, group: null, blocked: false })) },
  };
}

function controls(): AcpSession["controls"] {
  return {
    models: [{ modelId: "default", name: "Default" }, { modelId: "opus", name: "Opus" }],
    modelId: "default",
    modelConfigId: "model",
    options: [
      select("model", "model", "default", ["default", "opus"]),
      select("mode", "mode", "default", ["default", "plan"]),
      { id: "fast", name: "Fast", description: null, category: "model_config", kind: { type: "boolean", currentValue: false } },
    ],
  };
}

function session(overrides: Partial<AcpSession> = {}): AcpSession {
  return { id: "s", agentId: "claude", status: "ready", taskId: null, parentSessionId: null, controls: controls(), ...overrides } as AcpSession;
}

async function memory() {
  vi.resetModules();
  return import("./acp-agent-memory");
}

beforeEach(() => {
  localStorage.clear();
});

describe("the remembered controls of each CLI agent", () => {
  it("keeps the last controls a ready conversation reported, per agent and across restarts", async () => {
    const first = await memory();
    first.rememberAcpControls(session());
    first.rememberAcpControls(session({ agentId: "codex", controls: { models: [], modelId: null, modelConfigId: null, modes: [{ id: "auto", name: "Auto", description: null, blocked: false }] } }));

    const restarted = await memory();
    expect(Object.keys(restarted.useAcpAgentMemory.getState().controls)).toEqual(["claude", "codex"]);
    expect(restarted.useAcpAgentMemory.getState().controls.claude).toEqual(controls());
  });

  it("shows a new conversation what the agent starts with, not what another conversation switched to", async () => {
    const { MODE_CHOICE, MODEL_CHOICE, rememberAcpControls, rememberAcpPick, useAcpAgentMemory } = await memory();
    const values = () => {
      const { modelId, modeId, options } = useAcpAgentMemory.getState().controls.claude;
      return [modelId, modeId ?? null, ...(options ?? []).map(({ kind }) => (kind.type === "unsupported" ? null : kind.currentValue))];
    };
    const switched: AcpSession["controls"] = {
      ...controls(),
      models: [...controls().models, { modelId: "haiku", name: "Haiku" }],
      modelId: "opus",
      modeId: "plan",
      options: [
        select("model", "model", "opus", ["default", "opus", "haiku"]),
        select("mode", "mode", "plan", ["default", "plan"]),
        { id: "fast", name: "Fast", description: null, category: "model_config", kind: { type: "boolean", currentValue: true } },
        select("effort", "thought_level", "high", ["low", "high"]),
      ],
    };
    rememberAcpControls(session({ controls: { ...controls(), modeId: "default" } }), true);

    rememberAcpControls(session({ controls: switched }));
    expect(values()).toEqual(["default", "default", "default", "default", false, "high"]);
    expect(useAcpAgentMemory.getState().controls.claude.models.map((model) => model.modelId)).toContain("haiku");

    rememberAcpPick("claude", MODEL_CHOICE, "opus");
    rememberAcpPick("claude", MODE_CHOICE, "plan");
    rememberAcpPick("claude", "effort", "low");
    rememberAcpPick("claude", "fast", { type: "boolean", value: true });
    rememberAcpPick("codex", MODEL_CHOICE, "gpt");
    expect(values()).toEqual(["opus", "plan", "opus", "plan", false, "low"]);
    expect(Object.keys(useAcpAgentMemory.getState().controls)).toEqual(["claude"]);

    rememberAcpControls(session({ controls: switched }), true);
    expect(values()).toEqual(["opus", "plan", "opus", "plan", true, "high"]);
  });

  it("ignores sessions that are not ready, delegated, in a note, or report nothing", async () => {
    const { rememberAcpControls, useAcpAgentMemory } = await memory();
    rememberAcpControls(session({ status: "connecting" }));
    rememberAcpControls(session({ taskId: "task" }));
    rememberAcpControls(session({ parentSessionId: "parent" }));
    rememberAcpControls(session({ surface: "paper#note-n1" }));
    rememberAcpControls(session({ controls: { models: [], modelId: null, modelConfigId: null } }));
    expect(useAcpAgentMemory.getState().controls).toEqual({});
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("drops stored entries it cannot read", async () => {
    localStorage.setItem(KEY, JSON.stringify({ claude: controls(), broken: { models: "no" }, gone: null }));
    expect(Object.keys((await memory()).useAcpAgentMemory.getState().controls)).toEqual(["claude"]);
    localStorage.setItem(KEY, "[1,2]");
    expect((await memory()).useAcpAgentMemory.getState().controls).toEqual({});
  });

  it("holds a tab's choices for one agent until they are taken", async () => {
    const { chooseAcpControl, MODEL_CHOICE, slotChoices, takeAcpChoices, useAcpAgentMemory } = await memory();
    chooseAcpControl("slot", "claude", MODEL_CHOICE, "opus");
    chooseAcpControl("slot", "claude", "fast", { type: "boolean", value: true });
    expect(slotChoices(useAcpAgentMemory.getState(), "slot", "claude")).toEqual({ [MODEL_CHOICE]: "opus", fast: { type: "boolean", value: true } });
    expect(slotChoices(useAcpAgentMemory.getState(), "slot", "codex")).toBeNull();

    chooseAcpControl("slot", "codex", MODEL_CHOICE, "gpt");
    expect(takeAcpChoices("slot", "claude")).toBeNull();
    expect(useAcpAgentMemory.getState().chosen).toEqual({});
    chooseAcpControl("slot", "codex", MODEL_CHOICE, "gpt");
    expect(takeAcpChoices("slot", "codex")).toEqual({ [MODEL_CHOICE]: "gpt" });
    expect(takeAcpChoices("slot", "codex")).toBeNull();
  });

  it("shows the chosen values over the remembered ones until a live session reports its own", async () => {
    const { MODE_CHOICE, MODEL_CHOICE, shownAcpControls } = await memory();
    const choices = { [MODEL_CHOICE]: "opus", [MODE_CHOICE]: "plan", fast: { type: "boolean" as const, value: true } };
    const shown = shownAcpControls(undefined, controls(), choices);
    expect(shown?.modelId).toBe("opus");
    expect(shown?.options?.map((option) => option.kind.type === "unsupported" ? null : option.kind.currentValue)).toEqual(["opus", "plan", true]);
    expect(shownAcpControls(session({ status: "auth_required", controls: { models: [], modelId: null, modelConfigId: null } }), controls(), choices)?.modelId).toBe("opus");
    expect(shownAcpControls(session(), null, choices)).toEqual(controls());
    expect(shownAcpControls(undefined, null, choices)).toBeNull();
    expect(shownAcpControls(undefined, controls(), null)).toEqual(controls());
    expect(shownAcpControls(undefined, controls(), { fast: "yes", mode: { type: "boolean", value: true } })?.options).toEqual(controls().options);
  });

});
