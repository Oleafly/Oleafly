// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/acp", async (original) => ({
  ...await original<typeof import("@/lib/acp")>(),
  acpSetConfigOption: vi.fn(),
  acpSetMode: vi.fn(),
  acpSetModel: vi.fn(),
}));

import {
  acpSetConfigOption, acpSetMode, acpSetModel, type AcpConfigOption, type AcpSession, type AcpSnapshot,
} from "@/lib/acp";
import {
  booleanOption, choice, claudeOptions, codexOptions, geminiControls, initTestI18n, piControls, selectOption, session,
} from "./tests/ui-fixtures";
import { groupControls } from "./acp-controls";
import {
  acpAccessItems, acpAutoCompactControl, acpContextWindowControl, acpEffort, acpEffortControl, acpModeRequest,
  acpModelRequest, acpOptionControls, acpOptionRequest, acpPickerModelParts, acpStatus,
} from "./acp-picker-controls";

beforeAll(async () => {
  await initTestI18n();
});

type Controls = AcpSession["controls"];

const withOptions = (options: AcpConfigOption[]): Controls => ({ models: [], modelId: null, modelConfigId: null, options });
const groupsOf = (controls: Controls | null | undefined) => (controls ? groupControls(controls) : null);

function modelParts(shown: AcpSession | undefined, ctx: Parameters<typeof acpPickerModelParts>[3]) {
  const controls = shown?.agentId === ctx.agentId ? shown.controls : null;
  return acpPickerModelParts(shown, controls, groupsOf(controls), ctx);
}

function claudeWith(effort: string, levels = ["default", "low", "medium", "high", "xhigh", "max"]): Controls {
  return withOptions(claudeOptions().map((option) => (option.id === "effort"
    ? selectOption("effort", "Effort", "thought_level", effort, levels.map((level) => choice(level, level === "default" ? "Default" : level)))
    : option)));
}

function longContextModels(current: string): Controls {
  return withOptions([
    selectOption("model", "Model", "model", current, [
      choice("default", "Default (recommended)"), choice("opus", "Opus"), choice("opus[1m]", "Opus (1M context)"),
      choice("sonnet", "Sonnet"), choice("sonnet[1m]", "Sonnet (1M context)"), choice("haiku", "Haiku"),
    ]),
  ]);
}

async function openMenu(testId: string, role: "radio" | "menuitemradio"): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByTestId(testId), { button: 0, ctrlKey: false, pointerType: "mouse" });
  const menu = await screen.findByRole("menu");
  await within(menu).findAllByRole(role);
  return menu;
}

beforeEach(() => {
  vi.resetAllMocks();
  const snapshot = { session: session(), permissions: [] } as AcpSnapshot;
  vi.mocked(acpSetConfigOption).mockResolvedValue(snapshot);
  vi.mocked(acpSetMode).mockResolvedValue(snapshot);
  vi.mocked(acpSetModel).mockResolvedValue(snapshot);
});

describe("the CLI agent's effort card", () => {
  it("offers one stop per level in the agent's order, with Oleafly's level names", () => {
    const effort = acpEffort(groupsOf(claudeWith("medium")));
    expect(effort?.items).toEqual([
      { value: "low", label: "Low", testId: "acp-effort-low" },
      { value: "medium", label: "Medium", testId: "acp-effort-medium" },
      { value: "high", label: "High", testId: "acp-effort-high" },
      { value: "xhigh", label: "Extra high", testId: "acp-effort-xhigh" },
      { value: "max", label: "Max", testId: "acp-effort-max" },
    ]);
    expect(effort).toMatchObject({ value: "medium", defaultValue: "default", fast: { id: "fast" } });
    expect(acpEffort(groupsOf(withOptions(codexOptions())))).toMatchObject({ defaultValue: null, fast: null });
    expect(acpEffort(groupsOf(piControls()))?.items.map((item) => item.label)).toContain("Thinking: off");
    expect(acpEffort(groupsOf(session().controls))).toBeNull();
    expect(acpEffort(null)).toBeNull();
  });

  it("shows the level, Fast and the model default, and sends each pick", async () => {
    const onPick = vi.fn();
    const effort = acpEffort(groupsOf(claudeWith("high")));
    if (!effort) throw new Error("expected effort");
    const control = acpEffortControl({ effort, queued: null, lock: { locked: false }, onPick });
    render(control?.render());
    const trigger = screen.getByTestId("acp-effort-picker");
    expect(trigger).toHaveAccessibleName("Reasoning effort: High");
    const card = await openMenu("acp-effort-picker", "radio");
    const stops = within(card).getByRole("radiogroup", { name: "Reasoning" });
    expect(within(stops).getAllByRole("radio").map((stop) => stop.textContent)).toEqual(["Low", "Medium", "High", "Extra high", "Max"]);
    expect(within(stops).getByRole("radio", { name: "High" })).toHaveAttribute("aria-checked", "true");
    expect(card).toHaveTextContent("Reasoning: High");
    expect(card).not.toHaveTextContent("Applies after this turn.");

    fireEvent.click(within(stops).getByRole("radio", { name: "Max" }));
    expect(onPick).toHaveBeenLastCalledWith(effort.option, "max");
    fireEvent.click(within(card).getByRole("switch", { name: "Fast" }));
    expect(onPick).toHaveBeenLastCalledWith(effort.fast, { type: "boolean", value: true });
    fireEvent.click(within(card).getByRole("button", { name: "Use model default" }));
    expect(onPick).toHaveBeenLastCalledWith(effort.option, "default");
    expect(onPick).toHaveBeenCalledTimes(3);
  });

  it("names the model default on the closed control and turns the default button off there", async () => {
    const effort = acpEffort(groupsOf(claudeWith("default")));
    if (!effort) throw new Error("expected effort");
    render(acpEffortControl({ effort, queued: null, lock: { locked: false }, onPick: vi.fn() })?.render());
    const trigger = screen.getByTestId("acp-effort-picker");
    expect(trigger).toHaveTextContent("Default");
    const card = await openMenu("acp-effort-picker", "radio");
    expect(card).toHaveTextContent("Reasoning: Default");
    expect(within(card).getByRole("button", { name: "Use model default" })).toBeDisabled();
    expect(within(card).queryAllByRole("radio", { checked: true })).toEqual([]);
  });

  it("leaves out the default button and Fast when the agent has neither", async () => {
    const effort = acpEffort(groupsOf(withOptions(codexOptions())));
    if (!effort) throw new Error("expected effort");
    render(acpEffortControl({ effort, queued: null, lock: { locked: false }, onPick: vi.fn() })?.render());
    const card = await openMenu("acp-effort-picker", "radio");
    expect(within(card).queryByRole("button")).toBeNull();
    expect(within(card).queryByRole("switch")).toBeNull();
    expect(within(card).getAllByRole("radio")).toHaveLength(4);
  });

  it("shows a pick made during a turn as chosen, says when it applies, and names an unlisted level", async () => {
    const effort = acpEffort(groupsOf(claudeWith("medium")));
    if (!effort) throw new Error("expected effort");
    const queued = { effort: "high", fast: { type: "boolean" as const, value: true } };
    render(acpEffortControl({ effort, queued, lock: { locked: false }, onPick: vi.fn() })?.render());
    const card = await openMenu("acp-effort-picker", "radio");
    expect(within(card).getByRole("radio", { name: "High" })).toHaveAttribute("aria-checked", "true");
    expect(within(card).getByRole("switch", { name: "Fast" })).toHaveAttribute("aria-checked", "true");
    expect(card).toHaveTextContent("Applies after this turn.");

    const custom = acpEffort(groupsOf(claudeWith("turbo", ["low", "turbo"])));
    if (!custom) throw new Error("expected effort");
    expect(custom.items.map((item) => item.label)).toEqual(["Low", "turbo"]);
    const gone = acpEffortControl({ effort: { ...custom, value: "gone" }, queued: { fast: "on" }, lock: { locked: false }, onPick: vi.fn() });
    expect(gone?.id).toBe("effort");
  });

  it("locks the card while a change is sent, inside More too", async () => {
    const effort = acpEffort(groupsOf(claudeWith("medium")));
    if (!effort) throw new Error("expected effort");
    const onPick = vi.fn();
    const control = acpEffortControl({ effort, queued: null, lock: { locked: true, reason: "Wait for the agent" }, onPick });
    render(control?.render());
    expect(screen.getByTestId("acp-effort-picker")).toHaveAttribute("aria-disabled", "true");
    expect(control?.renderMenu()).not.toBeNull();
  });
});

describe("the context window and auto-compact rows", () => {
  it("offers 200k and 1M for a model with a long-context twin, through the model option", async () => {
    const onPick = vi.fn();
    const control = acpContextWindowControl(groupsOf(longContextModels("opus[1m]")), { locked: false }, onPick);
    render(control?.render());
    const trigger = screen.getByTestId("acp-context-window-picker");
    expect(trigger).toHaveAccessibleName("Context window: 1M tokens");
    const menu = await openMenu("acp-context-window-picker", "menuitemradio");
    expect(within(menu).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["200k tokens", "1M tokens"]);
    expect(menu).toHaveTextContent("1M tokens keeps more of a long manuscript in one conversation.");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "200k tokens" }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith("opus");
  });

  it("hides the context window for a model without a twin", () => {
    expect(acpContextWindowControl(groupsOf(longContextModels("haiku")), { locked: false }, vi.fn())).toBeNull();
    expect(acpContextWindowControl(groupsOf(geminiControls()), { locked: false }, vi.fn())).toBeNull();
    expect(acpContextWindowControl(null, { locked: false }, vi.fn())).toBeNull();
  });

  it("offers auto-compact at half, three quarters and nine tenths of the window, rounded", async () => {
    const onPick = vi.fn();
    const shown = session("s", {
      launch: { autoCompactTokens: null, autoCompactSupported: true, pending: false },
      usage: { contextSize: 200_700 },
    });
    render(acpAutoCompactControl(shown, "Claude Code", { locked: false }, onPick)?.render());
    const trigger = screen.getByTestId("acp-auto-compact-picker");
    expect(trigger).toHaveAccessibleName("Auto-compact: Automatic (Claude Code)");
    const menu = await openMenu("acp-auto-compact-picker", "menuitemradio");
    expect(within(menu).getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      "Automatic (Claude Code)", "At 100,000 tokens", "At 151,000 tokens", "At 181,000 tokens",
    ]);
    expect(menu).toHaveTextContent("Applies from your next message. Oleafly restarts Claude Code and resumes this conversation.");
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "At 151,000 tokens" }));
    expect(onPick).toHaveBeenLastCalledWith(151_000);
  });

  it("keeps a chosen threshold listed while it waits, and picks Automatic back", async () => {
    const onPick = vi.fn();
    const shown = session("s", {
      launch: { autoCompactTokens: 120_000, autoCompactSupported: true, pending: true },
      usage: { contextSize: 200_000 },
    });
    render(acpAutoCompactControl(shown, "Codex", { locked: false }, onPick)?.render());
    const trigger = screen.getByTestId("acp-auto-compact-picker");
    expect(trigger).toHaveAccessibleName("Auto-compact: At 120,000 tokens");
    const menu = await openMenu("acp-auto-compact-picker", "menuitemradio");
    expect(within(menu).getByRole("menuitemradio", { name: "At 120,000 tokens" })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getAllByRole("menuitemradio")).toHaveLength(5);
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Automatic (Codex)" }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });

  it("shows auto-compact only when the agent supports it and the window is known", () => {
    const launch = { autoCompactTokens: null, autoCompactSupported: true, pending: false };
    expect(acpAutoCompactControl(session("s", { launch }), "Codex", { locked: false }, vi.fn())).toBeNull();
    expect(acpAutoCompactControl(session("s", { launch: { ...launch, autoCompactSupported: false }, usage: { contextSize: 1000 } }), "Codex", { locked: false }, vi.fn())).toBeNull();
    expect(acpAutoCompactControl(undefined, "Codex", { locked: false }, vi.fn())).toBeNull();
    const tiny = acpAutoCompactControl(session("s", { launch, usage: { contextSize: 900 } }), "Codex", { locked: false }, vi.fn());
    render(tiny?.render());
    expect(screen.getByTestId("acp-auto-compact-picker")).toHaveTextContent("Automatic (Codex)");
  });
});

describe("the CLI agent's controls", () => {
  const claudeGroups = groupsOf(withOptions(claudeOptions()));

  it("offers only the permission modes Oleafly allows and says why the others are missing", () => {
    expect(acpAccessItems(claudeGroups)).toEqual({
      items: [
        { value: "default", label: "Default", testId: "acp-mode-default" },
        { value: "acceptEdits", label: "Accept edits", testId: "acp-mode-acceptEdits" },
        { value: "plan", label: "Plan", testId: "acp-mode-plan" },
      ],
      value: "default",
      footer: "Oleafly keeps permission checks on, so Bypass permissions is not offered.",
    });
    const gemini = acpAccessItems(groupsOf(geminiControls()));
    expect(gemini.items.map((item) => [item.value, item.description])).toEqual([["default", undefined], ["plan", "Read only"]]);
    expect(gemini.value).toBe("default");
    expect(gemini.footer).toBeDefined();
    expect(acpAccessItems(groupsOf(piControls()))).toEqual({ items: [], value: null });
    expect(acpAccessItems(null)).toEqual({ items: [], value: null });
    const allBlocked = acpAccessItems(groupsOf(withOptions([selectOption("mode", "Mode", "mode", "yolo", [choice("yolo", "YOLO", { blocked: true })])])));
    expect(allBlocked).toMatchObject({ items: [], value: "yolo" });
    expect(allBlocked.footer).toBeDefined();
  });

  it("turns the agent's other options into row toggles and dropdowns that fold first", async () => {
    const set = vi.fn<(option: AcpConfigOption, value: unknown) => void>();
    const extra = selectOption("speed", "Speed", "other", "steady", [
      choice("steady", "Steady"), choice("burst", "Burst", { description: "Uses more credits" }), choice("turbo", "Turbo", { blocked: true }),
    ]);
    const options = [...claudeOptions(), extra, booleanOption("hidden", "Hidden", "model", true)];
    const controls = acpOptionControls(groupsOf(withOptions(options)), set, { locked: false });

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
    fireEvent.click(dropdown);
    expect(await screen.findByTestId("acp-option-speed-burst")).toHaveTextContent("BurstUses more credits");
    expect(screen.queryByTestId("acp-option-speed-turbo")).toBeNull();
    fireEvent.click(screen.getByTestId("acp-option-speed-burst"));
    expect(set).toHaveBeenLastCalledWith(extra, "burst");
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("leaves Fast to the effort card that hosts it", () => {
    const groups = groupsOf(withOptions(claudeOptions()));
    const fast = acpEffort(groups)?.fast ?? null;
    expect(acpOptionControls(groups, vi.fn(), { locked: false }, fast)).toEqual([]);
  });

  it("locks the agent's options while it works, with the reason", () => {
    const set = vi.fn<(option: AcpConfigOption, value: unknown) => void>();
    const [fast] = acpOptionControls(claudeGroups, set, { locked: true, reason: "Wait for the agent" });
    render(fast.render());
    const toggle = screen.getByTestId("acp-option-fast");
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(toggle);
    expect(set).not.toHaveBeenCalled();
    expect(acpOptionControls(null, set, { locked: false })).toEqual([]);
    expect(acpOptionControls(groupsOf(withOptions(codexOptions())), set, { locked: false })).toEqual([]);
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
      controls: withOptions(claudeOptions().map((option) => (option.id === "model" && option.kind.type === "select"
        ? { ...option, kind: { ...option.kind, currentValue: "opus" } }
        : option))),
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
    expect(modelParts(session(), ctx)).toMatchObject({ selectedModelId: "first", selectedLabel: "First model" });
    expect(modelParts(session("saved", { controls: { ...session().controls, modelId: "gone" } }), ctx).selectedLabel).toBe("gone");
    const without = modelParts(undefined, { ...ctx, connecting: true, disabled: true });
    expect(without).toMatchObject({ selectedEntryId: "acp:fixture", selectedModelId: null, selectedLabel: "Research CLI", disabled: true });
    expect(without).not.toHaveProperty("effortLabel");
    expect(without.status.tone).toBe("busy");
    expect(modelParts(session("saved", { agentId: "other" }), ctx).selectedModelId).toBeNull();
    expect(modelParts(undefined, { ...ctx, agentId: null }).selectedEntryId).toBeNull();
  });

  it("names a long-context model by its plain row, and the default effort by name", () => {
    const ctx = { agentId: "fixture", agentName: "Claude Code", connecting: false };
    const long = session("saved", { controls: { ...longContextModels("sonnet[1m]"), options: [...(longContextModels("sonnet[1m]").options ?? []), ...(claudeWith("default").options ?? []).slice(1)] } });
    expect(modelParts(long, ctx)).toMatchObject({ selectedModelId: "sonnet", selectedLabel: "Sonnet", effortLabel: "Default" });
  });
});

describe("changing the CLI agent's controls", () => {
  it("sends an option only when its value changes", () => {
    const [, fast, effort] = claudeOptions();
    void acpOptionRequest("paper", "s", effort, "high");
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "effort", "high");
    void acpOptionRequest("paper", "s", fast, { type: "boolean", value: true });
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "fast", { type: "boolean", value: true });
    expect(acpOptionRequest("paper", "s", effort, "medium")).toBeNull();
    expect(acpOptionRequest("paper", "s", fast, { type: "boolean", value: false })).toBeNull();
    const codexEffort = codexOptions()[1];
    void acpOptionRequest("paper", "s", codexEffort, "low");
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "reasoning_effort", "low");
    expect(acpSetConfigOption).toHaveBeenCalledTimes(3);
  });

  it("changes the mode through set_config_option when the agent reports one, and through set_mode otherwise", () => {
    void acpModeRequest("paper", "s", groupsOf(withOptions(claudeOptions()))?.mode ?? null, "plan");
    expect(acpSetConfigOption).toHaveBeenLastCalledWith("paper", "s", "mode", "plan");
    void acpModeRequest("paper", "s", groupsOf(geminiControls())?.mode ?? null, "plan");
    expect(acpSetMode).toHaveBeenCalledExactlyOnceWith("paper", "s", "plan");
    expect(acpModeRequest("paper", "s", groupsOf(withOptions(claudeOptions()))?.mode ?? null, "default")).toBeNull();
    expect(acpModeRequest("paper", "s", null, "high")).toBeNull();
    expect(acpSetConfigOption).toHaveBeenCalledOnce();
  });

  it("changes the model through set_config_option or set_model", () => {
    void acpModelRequest("paper", "s", groupsOf(longContextModels("opus"))?.model ?? null, "opus[1m]");
    expect(acpSetConfigOption).toHaveBeenCalledExactlyOnceWith("paper", "s", "model", "opus[1m]");
    void acpModelRequest("paper", "s", groupsOf(geminiControls())?.model ?? null, "gemini-3-flash");
    expect(acpSetModel).toHaveBeenCalledExactlyOnceWith("paper", "s", "gemini-3-flash");
    expect(acpModelRequest("paper", "s", groupsOf(geminiControls())?.model ?? null, "gemini-3-pro")).toBeNull();
    expect(acpModelRequest("paper", "s", null, "x")).toBeNull();
  });

  it("names the model the agent runs when it offers no list to pick from", () => {
    const ctx = { agentId: "fixture", agentName: "Research CLI", connecting: false };
    expect(modelParts(session("s", { controls: withOptions([]) }), ctx)).toMatchObject({ selectedModelId: null, selectedLabel: "Research CLI" });
    const house = session("s", { controls: { models: [], modelId: "house-model", modelConfigId: null, options: [] } });
    expect(modelParts(house, ctx)).toMatchObject({ selectedModelId: "house-model", selectedLabel: "house-model" });
    const legacy = session("s", { controls: { ...geminiControls(), modelId: "gemini-experimental" } });
    expect(modelParts(legacy, ctx).selectedLabel).toBe("gemini-experimental");
  });
});
