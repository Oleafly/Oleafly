// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpSetConfigOption: vi.fn(),
  acpSetMode: vi.fn(),
}));

import { acpSetConfigOption, acpSetMode, type AcpConfigOption, type AcpSession, type AcpSnapshot } from "@/lib/acp";
import {
  booleanOption, choice, claudeOptions, codexOptions, geminiControls, initTestI18n, piControls, selectOption, session,
} from "./tests/ui-fixtures";
import {
  acpAccessItems, acpEffortItems, acpEffortRequest, acpEffortValue, acpModeRequest, acpOptionControls, acpPickerModelParts,
  acpStatus,
} from "./acp-picker-controls";

beforeAll(async () => {
  await initTestI18n();
});

function modelParts(shown: AcpSession | undefined, ctx: Parameters<typeof acpPickerModelParts>[2]) {
  return acpPickerModelParts(shown, shown?.agentId === ctx.agentId ? shown.controls : null, ctx);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(acpSetConfigOption).mockResolvedValue({ session: session(), permissions: [] } as AcpSnapshot);
  vi.mocked(acpSetMode).mockResolvedValue({ session: session(), permissions: [] } as AcpSnapshot);
});

describe("the CLI agent's controls", () => {
  const claudeSession = session("saved", { controls: { models: [], modelId: "opus", modelConfigId: null, options: claudeOptions() } });

  it("offers the agent's effort levels", () => {
    expect(acpEffortItems(claudeSession.controls)).toEqual([
      { value: "low", label: "Low", testId: "acp-effort-low" },
      { value: "medium", label: "Medium", testId: "acp-effort-medium" },
      { value: "high", label: "High", testId: "acp-effort-high" },
      { value: "max", label: "Max", testId: "acp-effort-max" },
    ]);
    expect(acpEffortItems(session().controls)).toEqual([]);
    expect(acpEffortItems(undefined)).toEqual([]);
  });

  it("offers only the permission modes Oleafly allows and says why the others are missing", () => {
    expect(acpAccessItems(claudeSession.controls)).toEqual({
      items: [
        { value: "default", label: "Default", testId: "acp-mode-default" },
        { value: "acceptEdits", label: "Accept edits", testId: "acp-mode-acceptEdits" },
        { value: "plan", label: "Plan", testId: "acp-mode-plan" },
      ],
      value: "default",
      footer: "Oleafly keeps permission checks on, so this mode is not available.",
    });
    const gemini = acpAccessItems(geminiControls());
    expect(gemini.items.map((item) => [item.value, item.description])).toEqual([["default", undefined], ["plan", "Read only"]]);
    expect(gemini.value).toBe("default");
    expect(gemini.footer).toBeDefined();
    expect(acpAccessItems(piControls())).toEqual({ items: [], value: null });
    expect(acpAccessItems(undefined)).toEqual({ items: [], value: null });
    const allBlocked = acpAccessItems({
      models: [], modelId: null, modelConfigId: null, options: [selectOption("mode", "Mode", "mode", "yolo", [choice("yolo", "YOLO", { blocked: true })])],
    });
    expect(allBlocked).toMatchObject({ items: [], value: "yolo" });
    expect(allBlocked).not.toHaveProperty("fallback");
    expect(allBlocked.footer).toBeDefined();
  });

  it("turns the agent's other options into row toggles and dropdowns that fold first", async () => {
    const set = vi.fn<(option: AcpConfigOption, value: unknown) => void>();
    const extra = selectOption("speed", "Speed", "other", "steady", [
      choice("steady", "Steady"), choice("burst", "Burst", { description: "Uses more credits" }), choice("turbo", "Turbo", { blocked: true }),
    ]);
    const options = [...claudeOptions(), extra, booleanOption("hidden", "Hidden", "model", true)];
    const shown = session("saved", { controls: { models: [], modelId: null, modelConfigId: null, options } });
    const controls = acpOptionControls(shown.controls, set, { locked: false });

    expect(controls.map((control) => [control.id, control.foldOrder, Boolean(control.active)])).toEqual([
      ["option-fast", 1, false],
      ["option-speed", 1, false],
      ["option-hidden", 1, true],
    ]);
    const [fast, speed] = controls;
    const { unmount } = render(fast.render());
    const toggle = screen.getByTestId("acp-option-fast");
    expect(toggle).toHaveAccessibleName("Fast");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(set).toHaveBeenLastCalledWith(options[1], { type: "boolean", value: true });
    unmount();

    render(speed.render());
    const dropdown = screen.getByTestId("acp-option-speed");
    expect(dropdown).toHaveAccessibleName("Speed. Steady");
    expect(dropdown).toHaveTextContent("Steady");
    fireEvent.click(dropdown);
    expect(await screen.findByTestId("acp-option-speed-burst")).toHaveTextContent("BurstUses more credits");
    expect(screen.queryByTestId("acp-option-speed-turbo")).toBeNull();
    fireEvent.click(screen.getByTestId("acp-option-speed-burst"));
    expect(set).toHaveBeenLastCalledWith(extra, "burst");
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("locks the agent's options while it works, with the reason", () => {
    const set = vi.fn<(option: AcpConfigOption, value: unknown) => void>();
    const shown = session("saved", { controls: { models: [], modelId: null, modelConfigId: null, options: claudeOptions() } });
    const [fast] = acpOptionControls(shown.controls, set, { locked: true, reason: "Wait for the agent" });
    render(fast.render());
    const toggle = screen.getByTestId("acp-option-fast");
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(toggle);
    expect(set).not.toHaveBeenCalled();
    expect(acpOptionControls(undefined, set, { locked: false })).toEqual([]);
    const codex = session("saved", { controls: { models: [], modelId: null, modelConfigId: null, options: codexOptions() } });
    expect(acpOptionControls(codex.controls, set, { locked: false })).toEqual([]);
  });

  it("describes the conversation's status for the trigger's dot", () => {
    expect(acpStatus(session("saved", { status: "ready" }), "Research CLI", false)).toEqual({ tone: "ready", label: "Research CLI · ready" });
    expect(acpStatus(session("saved", { status: "running" }), "Research CLI", false)).toEqual({ tone: "busy", label: "Research CLI · running" });
    expect(acpStatus(session("saved", { status: "cancelling" }), "Research CLI", false).tone).toBe("busy");
    expect(acpStatus(session("saved", { status: "auth_required" }), "Research CLI", false)).toEqual({ tone: "attention", label: "Research CLI · auth required" });
    expect(acpStatus(session("saved", { status: "failed" }), "Research CLI", false)).toEqual({ tone: "error", label: "Research CLI · failed" });
    expect(acpStatus(session("saved", { status: "disconnected" }), "Research CLI", false).tone).toBe("idle");
    expect(acpStatus(session("saved", { status: "ready" }), "Research CLI", true)).toEqual({ tone: "busy", label: "Research CLI · connecting" });
    expect(acpStatus(undefined, "Research CLI", true).tone).toBe("busy");
    expect(acpStatus(undefined, "Research CLI", false)).toEqual({ tone: "idle", label: "Research CLI" });
  });

  it("names the selected agent, model and effort for the trigger", () => {
    const ctx = { agentId: "fixture", agentName: "Research CLI", connecting: false };
    const claudeModel = session("saved", {
      controls: {
        models: [], modelId: null, modelConfigId: null,
        options: claudeOptions().map((option) => (option.id === "model" && option.kind.type === "select"
          ? { ...option, kind: { ...option.kind, currentValue: "opus" } }
          : option)),
      },
    });
    expect(modelParts(claudeModel, ctx)).toMatchObject({
      runtime: "acp",
      selectedEntryId: "acp:fixture",
      selectedModelId: "opus",
      selectedLabel: "Opus",
      effortLabel: "Medium",
      status: { tone: "ready" },
      disabled: false,
    });
    expect(modelParts(claudeModel, ctx)).not.toHaveProperty("options");
    expect(modelParts(session(), ctx)).toMatchObject({ selectedModelId: "first", selectedLabel: "First model" });
    expect(modelParts(session("saved", { controls: { ...session().controls, modelId: "gone" } }), ctx).selectedLabel).toBe("gone");
    const without = modelParts(undefined, { ...ctx, connecting: true, disabled: true });
    expect(without).toMatchObject({ selectedEntryId: "acp:fixture", selectedModelId: null, selectedLabel: "Research CLI", disabled: true });
    expect(without).not.toHaveProperty("effortLabel");
    expect(without.status.tone).toBe("busy");
    expect(modelParts(session("saved", { agentId: "other" }), ctx).selectedModelId).toBeNull();
    expect(modelParts(undefined, { ...ctx, agentId: null }).selectedEntryId).toBeNull();
  });
});

describe("changing the CLI agent's controls", () => {
  const options = (list: AcpConfigOption[]) =>
    session("s", { controls: { models: [], modelId: null, modelConfigId: null, options: list } });

  it("changes effort through set_config_option, under each agent's own option", () => {
    expect(acpEffortValue(options(claudeOptions()).controls)).toBe("medium");
    void acpEffortRequest("paper", options(claudeOptions()), "high");
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "effort", "high");
    void acpEffortRequest("paper", options(codexOptions()), "low");
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "reasoning_effort", "low");
    expect(acpEffortRequest("paper", options(claudeOptions()), "medium")).toBeNull();
    expect(acpEffortRequest("paper", session("s"), "high")).toBeNull();
    expect(acpEffortValue(undefined)).toBeNull();
    expect(acpSetConfigOption).toHaveBeenCalledTimes(2);
  });

  it("changes the mode through set_config_option when the agent reports one, and through set_mode otherwise", () => {
    void acpModeRequest("paper", options(claudeOptions()), "plan");
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "mode", "plan");
    void acpModeRequest("paper", session("s", { controls: geminiControls() }), "plan");
    expect(acpSetMode).toHaveBeenCalledExactlyOnceWith("paper", "s", "plan");
    expect(acpModeRequest("paper", options(claudeOptions()), "default")).toBeNull();
    expect(acpModeRequest("paper", session("s", { controls: piControls() }), "high")).toBeNull();
    expect(acpSetConfigOption).toHaveBeenCalledOnce();
  });

  it("names the model the agent runs when it offers no list to pick from", () => {
    const ctx = { agentId: "fixture", agentName: "Research CLI", connecting: false };
    expect(modelParts(options([]), ctx)).toMatchObject({ selectedModelId: null, selectedLabel: "Research CLI" });
    const house = session("s", { controls: { models: [], modelId: "house-model", modelConfigId: null, options: [] } });
    expect(modelParts(house, ctx)).toMatchObject({ selectedModelId: "house-model", selectedLabel: "house-model" });
    const legacy = session("s", { controls: { ...geminiControls(), modelId: "gemini-experimental" } });
    expect(modelParts(legacy, ctx).selectedLabel).toBe("gemini-experimental");
  });
});
