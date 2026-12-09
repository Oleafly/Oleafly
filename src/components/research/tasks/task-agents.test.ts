import { describe, expect, it } from "vitest";
import type { ResearchTaskAgentOption } from "./ResearchTasksPanel";
import { taskAgentChoices, taskAgentKey } from "./task-agents";

const model: ResearchTaskAgentOption = { runtimeId: "builtin", agentId: "zai", modelId: "glm-5.3", label: "GLM-5.3", agentName: "Z.ai", modelLabel: "Oleafly · Z.ai" };
const codex: ResearchTaskAgentOption = { runtimeId: "acp", agentId: "codex", modelId: "", label: "Codex", modelLabel: "CLI agent", available: false, unavailableReason: "Codex tasks stay off." };
const claude: ResearchTaskAgentOption = { runtimeId: "acp", agentId: "claude", modelId: "", label: "Claude Code", modelLabel: "CLI agent" };

describe("taskAgentChoices", () => {
  it("keeps the agents that can run, once each, and sets the others apart", () => {
    const choices = taskAgentChoices([model, codex, claude, { ...model }, { ...codex }], "");
    expect(choices.usable).toEqual([model, claude]);
    expect(choices.shown).toEqual([model, claude]);
    expect(choices.hidden).toEqual([codex]);
  });

  it("matches every typed word against the label, provider and detail, ignoring case", () => {
    expect(taskAgentChoices([model, codex, claude], "z.AI glm").shown).toEqual([model]);
    expect(taskAgentChoices([model, codex, claude], "cli").shown).toEqual([claude]);
    expect(taskAgentChoices([model, codex, claude], "  ").shown).toEqual([model, claude]);
    expect(taskAgentChoices([model, codex, claude], "codex").shown).toEqual([]);
  });

  it("keys an agent by its runtime, agent and model", () => {
    expect(taskAgentKey(model)).toBe("builtin\u0000zai\u0000glm-5.3");
    expect(taskAgentKey({ ...model, modelId: "glm-4.6" })).not.toBe(taskAgentKey(model));
  });
});
