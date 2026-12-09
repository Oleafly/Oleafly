import { describe, expect, it } from "vitest";
import { MODE_CHOICE, MODEL_CHOICE } from "@/store/acp-agent-memory";
import { acpChoiceSteps } from "./acp-choices";
import { booleanOption, choice, claudeOptions, geminiControls, selectOption } from "./tests/ui-fixtures";

const claude = {
  models: [{ modelId: "default", name: "Default" }, { modelId: "opus", name: "Opus" }],
  modelId: "default",
  modelConfigId: "model",
  options: claudeOptions(),
};

describe("applying choices made before the session was ready", () => {
  it("sets only what differs from what the session reports, model first", () => {
    expect(acpChoiceSteps(claude, { effort: "high", [MODE_CHOICE]: "plan", [MODEL_CHOICE]: "opus", fast: { type: "boolean", value: true } })).toEqual([
      { kind: "model", value: "opus" },
      { kind: "mode", value: "plan" },
      { kind: "option", id: "effort", value: "high" },
      { kind: "option", id: "fast", value: { type: "boolean", value: true } },
    ]);
    expect(acpChoiceSteps(claude, { effort: "medium", [MODE_CHOICE]: "default", [MODEL_CHOICE]: "default" })).toEqual([]);
  });

  it("skips what the session does not offer or blocks", () => {
    const blocked = { ...claude, options: [selectOption("mode", "Mode", "mode", "default", [choice("default", "Default"), choice("yolo", "YOLO", { blocked: true })])] };
    expect(acpChoiceSteps(blocked, { [MODE_CHOICE]: "yolo", [MODEL_CHOICE]: "gone", missing: "x" })).toEqual([]);
    expect(acpChoiceSteps({ ...claude, options: [booleanOption("fast", "Fast", "model_config", true)] }, { fast: "yes" })).toEqual([]);
  });

  it("uses the legacy mode list when the agent reports no mode option", () => {
    expect(acpChoiceSteps(geminiControls(), { [MODE_CHOICE]: "plan" })).toEqual([{ kind: "mode", value: "plan" }]);
  });
});
