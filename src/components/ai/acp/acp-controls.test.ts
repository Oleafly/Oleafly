import { describe, expect, it } from "vitest";
import type { AcpModelCatalog, AcpSession } from "@/lib/acp";
import { booleanOption, choice, claudeOptions, codexOptions, geminiControls, piControls, selectOption } from "./tests/ui-fixtures";
import {
  contextWindow,
  currentModeId,
  currentModelId,
  currentName,
  groupControls,
  keepContextWindow,
  modeChoices,
  modelConfigOption,
  type ModeControl,
  type ModelControl,
  modelIds,
  probedControls,
  shownModelId,
  standardContextWindow,
} from "./acp-controls";

const controls = (options: AcpSession["controls"]["options"]): AcpSession["controls"] => ({
  models: [],
  modelId: null,
  modelConfigId: null,
  options,
});

describe("agent controls", () => {
  it("groups Claude's options by category, never by id", () => {
    const groups = groupControls(controls(claudeOptions()));
    expect(groups.model).toMatchObject({ kind: "config", option: { id: "model" } });
    expect(groups.effort?.id).toBe("effort");
    expect(groups.mode).toMatchObject({ kind: "config", option: { id: "mode" } });
    expect(groups.modelConfig.map((option) => option.id)).toEqual(["fast"]);
    expect(groups.more).toEqual([]);
  });

  it("finds Codex's effort under its own id", () => {
    const groups = groupControls(controls(codexOptions()));
    expect(groups.effort?.id).toBe("reasoning_effort");
    expect(groups.mode).toMatchObject({ kind: "config", option: { id: "mode", name: "Approval preset" } });
    expect(groups.modelConfig).toEqual([]);
  });

  it("falls back to legacy models and modes", () => {
    const groups = groupControls(geminiControls());
    expect(groups.model).toEqual({
      kind: "legacy",
      models: [{ modelId: "gemini-3-pro", name: "Gemini 3 Pro" }, { modelId: "gemini-3-flash", name: "Gemini 3 Flash" }],
      current: "gemini-3-pro",
    });
    expect(groups.mode).toMatchObject({ kind: "legacy", current: "default" });
    expect(groups.mode?.kind === "legacy" && groups.mode.modes.map((mode) => mode.id)).toEqual(["default", "plan", "yolo"]);
    expect(groups.effort).toBeNull();
  });

  it("shows Pi's thinking levels once, as effort, when its modes only repeat them", () => {
    const groups = groupControls(piControls());
    expect(groups.effort?.id).toBe("thought_level");
    expect(groups.mode).toBeNull();
    expect(groups.model).toMatchObject({ kind: "config", option: { id: "model" } });
    expect(groups.more).toEqual([]);
  });

  it("keeps modes that are not just the effort levels", () => {
    const pi = piControls();
    const withPlan = groupControls({
      ...pi,
      modes: [...(pi.modes ?? []), { id: "plan", name: "Plan", description: null, blocked: false }],
    });
    expect(withPlan.mode).toMatchObject({ kind: "legacy" });
    const byName = groupControls({
      ...pi,
      modes: (pi.modes ?? []).map((mode) => ({ ...mode, id: `mode-${mode.id}` })),
    });
    expect(byName.mode).toBeNull();
    const noEffort = groupControls({ ...pi, options: pi.options?.filter((option) => option.category !== "thought_level") });
    expect(noEffort.mode).toMatchObject({ kind: "legacy", current: "medium" });
    const claude = groupControls(controls(claudeOptions()));
    expect(claude.mode).toMatchObject({ kind: "config", option: { id: "mode" } });
  });

  it("reports no model or mode when the agent has none", () => {
    const groups = groupControls({ models: [], modelId: null, modelConfigId: null });
    expect(groups).toEqual({ model: null, modelConfig: [], effort: null, mode: null, more: [] });
    const noModeId = groupControls({ ...geminiControls(), modeId: undefined });
    expect(noModeId.mode).toMatchObject({ kind: "legacy", current: null });
  });

  it("puts unknown categories under More and drops unsupported kinds", () => {
    const groups = groupControls(controls([
      ...claudeOptions(),
      selectOption("effort2", "Second effort", "thought_level", "low", [choice("low", "Low")]),
      selectOption("model2", "Second model", "model", "a", [choice("a", "A")]),
      booleanOption("model_switch", "Model switch", "model", true),
      selectOption("mode2", "Second mode", "mode", "x", [choice("x", "X")]),
      booleanOption("sandbox", "Sandbox", "_oleafly_custom", true),
      selectOption("verbosity", "Verbosity", null, "low", [choice("low", "Low"), choice("high", "High")]),
      { id: "matrix", name: "Matrix", description: null, category: "other", kind: { type: "unsupported", rawType: "matrix" } },
    ]));
    expect(groups.model).toMatchObject({ option: { id: "model" } });
    expect(groups.effort?.id).toBe("effort");
    expect(groups.mode).toMatchObject({ option: { id: "mode" } });
    expect(groups.more.map((option) => option.id)).toEqual([
      "effort2", "model2", "model_switch", "mode2", "sandbox", "verbosity",
    ]);
  });

  it("names the current choice of an option", () => {
    const [model, fast] = claudeOptions();
    expect(currentName(model)).toBe("Default (recommended)");
    expect(currentName(selectOption("m", "M", "model", "custom-id", [choice("a", "A")]))).toBe("custom-id");
    expect(currentName(selectOption("m", "M", "model", null, [choice("a", "A")]))).toBeNull();
    expect(currentName(fast)).toBeNull();
    expect(currentName(booleanOption("fast", "Fast", "model_config", true))).toBe("Fast");
    expect(currentName({ id: "x", name: "X", description: null, category: null, kind: { type: "unsupported", rawType: "x" } })).toBeNull();
  });
});

describe("model and mode choices", () => {
  it("names the current model of a config option and of a legacy list", () => {
    const { model } = groupControls(
      controls([
        selectOption("model", "Model", "model", "b", [
          choice("a", "A", { group: "Fast" }),
          choice("b", "B", { blocked: true }),
        ]),
      ]),
    );
    expect(currentModelId(model)).toBe("b");
    expect(currentModelId(groupControls(geminiControls()).model)).toBe("gemini-3-pro");
  });

  it("names no model when there is no list, or the option is not a select", () => {
    expect(currentModelId(null)).toBeNull();
    const toggle: ModelControl = { kind: "config", option: booleanOption("model", "Model", "model", true) };
    expect(currentModelId(toggle)).toBeNull();
  });

  it("lists a config agent's modes and the current one", () => {
    const { mode } = groupControls(
      controls([selectOption("mode", "Mode", "mode", "plan", [choice("default", "Default"), choice("plan", "Plan")])]),
    );
    if (!mode) throw new Error("expected a mode");
    expect(modeChoices(mode)).toEqual([
      { id: "default", name: "Default", description: null, blocked: false },
      { id: "plan", name: "Plan", description: null, blocked: false },
    ]);
    expect(currentModeId(mode)).toBe("plan");
  });

  it("lists a legacy agent's modes and the current one", () => {
    const { mode } = groupControls(geminiControls());
    if (!mode) throw new Error("expected a mode");
    expect(modeChoices(mode).map((entry) => entry.id)).toEqual(["default", "plan", "yolo"]);
    expect(currentModeId(mode)).toBe("default");
  });

  it("offers no modes when the mode option is not a select", () => {
    const toggle: ModeControl = { kind: "config", option: booleanOption("mode", "Mode", "mode", true) };
    expect(modeChoices(toggle)).toEqual([]);
    expect(currentModeId(toggle)).toBeNull();
  });
});

describe("Claude Code's long-context models", () => {
  const ids = ["default", "opus", "opus[1m]", "sonnet", "sonnet[1M]", "haiku", "lab[1m]"];
  const models = (current: string | null) => controls([
    selectOption("model", "Model", "model", current, ids.map((id) => choice(id, id))),
  ]);

  it("pairs a model with its [1m] twin, either way round", () => {
    expect(contextWindow(ids, "opus")).toEqual({ standard: "opus", long: "opus[1m]", current: "opus" });
    expect(contextWindow(ids, "sonnet[1M]")).toEqual({ standard: "sonnet", long: "sonnet[1M]", current: "sonnet[1M]" });
    expect(contextWindow(ids, "haiku")).toBeNull();
    expect(contextWindow(ids, "lab[1m]")).toBeNull();
    expect(contextWindow(ids, null)).toBeNull();
  });

  it("shows a twin under its plain row and leaves a lone or renamed value as it is", () => {
    expect(shownModelId(ids, "opus[1m]")).toBe("opus");
    expect(shownModelId(ids, "opus")).toBe("opus");
    expect(shownModelId(ids, "lab[1m]")).toBe("lab[1m]");
    expect(shownModelId(["opus", "opus-1m"], "opus-1m")).toBe("opus-1m");
  });

  it("keeps the long window when switching to a model that has one", () => {
    expect(keepContextWindow(ids, "opus[1m]", "sonnet")).toBe("sonnet[1M]");
    expect(keepContextWindow(ids, "opus[1m]", "haiku")).toBe("haiku");
    expect(keepContextWindow(ids, "opus", "sonnet")).toBe("sonnet");
    expect(keepContextWindow(ids, "haiku", "sonnet")).toBe("sonnet");
  });

  it("lists the model ids a picker can choose", () => {
    const blocked = controls([selectOption("model", "Model", "model", "a", [choice("a", "A"), choice("b", "B", { blocked: true })])]);
    expect(modelIds(groupControls(blocked).model)).toEqual(["a"]);
    expect(modelIds(groupControls(geminiControls()).model)).toEqual(["gemini-3-pro", "gemini-3-flash"]);
    expect(modelIds(null)).toEqual([]);
    expect(modelIds({ kind: "config", option: booleanOption("model", "Model", "model", true) })).toEqual([]);
  });

  it("starts a new conversation on the standard window", () => {
    const long = standardContextWindow({ ...models("opus[1m]"), modelId: "opus[1m]" });
    expect(modelConfigOption(long)?.kind).toMatchObject({ currentValue: "opus" });
    expect(long.modelId).toBe("opus");
    const plain = models("opus");
    expect(standardContextWindow(plain)).toBe(plain);
    const legacy = { models: [{ modelId: "opus", name: "Opus" }, { modelId: "opus[1m]", name: "Opus 1M" }], modelId: "opus[1m]", modelConfigId: null };
    expect(standardContextWindow(legacy)).toEqual({ ...legacy, modelId: "opus" });
    const none = { models: [], modelId: null, modelConfigId: null };
    expect(standardContextWindow(none)).toBe(none);
  });
});

describe("the model list read before an agent runs", () => {
  const catalog = (extra: Partial<AcpModelCatalog> = {}): AcpModelCatalog => ({
    agentId: "claude",
    models: [{ modelId: "default", name: "Default" }, { modelId: "opus", name: "Opus" }, { modelId: "sonnet", name: "Sonnet" }],
    options: claudeOptions(),
    checkedAt: 1_000,
    error: null,
    ...extra,
  });

  it("uses the catalog's models and options", () => {
    expect(probedControls(catalog(), null)).toEqual({
      models: catalog().models, modelId: "default", modelConfigId: "model", options: claudeOptions(),
    });
  });

  it("keeps the remembered choices the catalog still offers", () => {
    const remembered = controls(claudeOptions().map((option) => {
      if (option.kind.type === "boolean") return { ...option, kind: { ...option.kind, currentValue: true } };
      if (option.id === "model") return { ...option, kind: { ...option.kind, currentValue: "sonnet" } } as typeof option;
      if (option.id === "effort") return { ...option, kind: { ...option.kind, currentValue: "ultra" } } as typeof option;
      return { ...option, kind: { ...option.kind, currentValue: "plan" } } as typeof option;
    }));
    const kept = probedControls(catalog(), remembered);
    expect(kept?.modelId).toBe("sonnet");
    expect(kept?.options?.map((option) => option.kind.type === "unsupported" ? null : option.kind.currentValue)).toEqual(["sonnet", true, "medium", "plan"]);
    const legacy = probedControls(catalog({ options: [] }), { models: [{ modelId: "opus", name: "Opus" }], modelId: "opus", modelConfigId: null });
    expect(legacy).toMatchObject({ modelId: "opus", modelConfigId: null, options: [] });
    const unknown = probedControls(catalog({ options: [] }), { models: [{ modelId: "gone", name: "Gone" }], modelId: "gone", modelConfigId: null });
    expect(unknown?.modelId).toBeNull();
  });

  it("falls back to what is remembered when the catalog lists nothing", () => {
    const remembered = controls(codexOptions());
    expect(probedControls(catalog({ models: [], options: [] }), remembered)).toBe(remembered);
    expect(probedControls(undefined, remembered)).toBe(remembered);
    expect(probedControls(undefined, null)).toBeNull();
  });
});
