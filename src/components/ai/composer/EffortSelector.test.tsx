// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { defaultEffortFor, effortChoicesFor } from "@oleafly/ai-core";
import { beforeAll, describe, expect, it, vi } from "vitest";
import common from "@/i18n/locales/en/common.json" with { type: "json" };
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { ToolbarOverflow } from "@/components/ui/toolbar-overflow";
import { chosenEffortLabel, effortControl, type EffortControlInput } from "./EffortSelector";

beforeAll(async () => {
  const { initTestI18n } = await import("@/components/ai/acp/tests/ui-fixtures");
  await initTestI18n();
});

async function translate() {
  const { i18n } = await import("@/i18n");
  return i18n.getFixedT<["common", "ai"]>(null, ["common", "ai"]);
}

function open() {
  fireEvent.pointerDown(screen.getByTestId("ai-effort-selector"), { button: 0, ctrlKey: false, pointerType: "mouse" });
}

function named(level: string): string {
  return en.effort.ariaLabel.replace("{{level}}", level);
}

async function control(input: Omit<EffortControlInput, "t" | "onChange"> & { onChange?: EffortControlInput["onChange"] }) {
  const t = await translate();
  const built = effortControl({ t, onChange: vi.fn(), ...input });
  if (!built) throw new Error("expected an effort control");
  return built;
}

async function rows() {
  open();
  return screen.findAllByRole("menuitemradio");
}

describe("effortControl", () => {
  it("is absent when the model has no effort levels", async () => {
    const t = await translate();
    expect(effortControl({ t, levels: [], value: undefined, onChange: vi.fn() })).toBeNull();
  });

  it("shows the level word on the bar, the gauge when collapsed, and keeps its name and test id", async () => {
    const effort = await control({ levels: ["low", "medium", "high"], value: "medium" });
    if (!effort.collapsed) throw new Error("expected a collapsible control");
    const { unmount } = render(effort.render());
    const bar = screen.getByTestId("ai-effort-selector");
    expect(bar).toHaveTextContent(en.effort.levels.medium);
    expect(bar).toHaveAccessibleName(named(en.effort.levels.medium));
    unmount();
    render(effort.collapsed.render());
    const collapsed = screen.getByTestId("ai-effort-selector");
    expect(collapsed).not.toHaveTextContent(en.effort.levels.medium);
    expect(collapsed).toHaveAccessibleName(named(en.effort.levels.medium));
  });

  it("heads its menu Reasoning and lists Auto first with the Default badge when the default level is unknown", async () => {
    const onChange = vi.fn();
    render((await control({ levels: ["low", "high"], value: "max", onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveTextContent(en.effort.auto);
    const shown = await rows();
    expect(within(screen.getByRole("menu")).getByRole("group", { name: en.effort.heading })).toBeInTheDocument();
    expect(screen.getByRole("menu")).toHaveTextContent(en.effort.heading);
    expect(shown.map((row) => row.textContent)).toEqual([
      `${en.effort.auto}${en.effort.autoDescription}${common.state.default}`,
      en.effort.levels.low,
      en.effort.levels.high,
    ]);
    fireEvent.click(shown[2]);
    expect(onChange).toHaveBeenLastCalledWith("high");
  });

  it("goes back to Auto from a chosen level", async () => {
    const onChange = vi.fn();
    render((await control({ levels: ["low", "medium", "high"], value: "high", onChange })).render());
    fireEvent.click((await rows())[0]);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("offers GLM-5.3 Low, High and Max with Max as the default, and sends Max once it is picked", async () => {
    const levels = effortChoicesFor("zai", "glm-5.3");
    const defaultLevel = defaultEffortFor("zai", "glm-5.3");
    expect(levels).toEqual(["low", "high", "max"]);
    expect(defaultLevel).toBe("max");
    const onChange = vi.fn();
    const { unmount } = render((await control({ levels, defaultLevel, value: undefined, onChange })).render());
    const trigger = screen.getByTestId("ai-effort-selector");
    expect(trigger).toHaveTextContent(en.effort.levels.max);
    expect(trigger).toHaveAccessibleName(named(en.effort.levels.max));
    const shown = await rows();
    expect(shown.map((row) => row.textContent)).toEqual([
      en.effort.levels.low,
      en.effort.levels.high,
      `${en.effort.levels.max}${common.state.default}`,
    ]);
    expect(screen.getByTestId("ai-effort-max")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText(en.effort.auto)).toBeNull();
    fireEvent.click(screen.getByTestId("ai-effort-low"));
    expect(onChange).toHaveBeenLastCalledWith("low");
    unmount();

    render((await control({ levels, defaultLevel, value: "low", onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(en.effort.levels.low));
    open();
    fireEvent.click(await screen.findByTestId("ai-effort-max"));
    expect(onChange).toHaveBeenLastCalledWith("max");
  });

  it("reads a stored Max on GLM-5.3 as the default", async () => {
    render((await control({ levels: ["low", "high", "max"], defaultLevel: "max", value: "max" })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(en.effort.levels.max));
    await rows();
    expect(screen.getByTestId("ai-effort-max")).toHaveAttribute("aria-checked", "true");
  });

  it("offers older GLM models thinking On by default and Off", async () => {
    const levels = effortChoicesFor("zai", "glm-4.6");
    expect(levels).toEqual(["none"]);
    expect(defaultEffortFor("zai", "glm-4.6")).toBeNull();
    const onChange = vi.fn();
    const { unmount } = render((await control({ levels, value: undefined, onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(common.state.on));
    const shown = await rows();
    expect(shown.map((row) => row.textContent)).toEqual([`${common.state.on}${common.state.default}`, common.state.off]);
    fireEvent.click(screen.getByTestId("ai-effort-off"));
    expect(onChange).toHaveBeenLastCalledWith("none");
    unmount();

    render((await control({ levels, value: "none", onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(common.state.off));
    open();
    fireEvent.click(await screen.findByTestId("ai-effort-on"));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("ignores a default the model does not offer", async () => {
    render((await control({ levels: ["low", "high"], defaultLevel: "max", value: undefined })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveTextContent(en.effort.auto);
  });

  it("offers the same rows as a submenu once it folds into More", async () => {
    const onChange = vi.fn();
    const effort = await control({ levels: ["low", "high"], value: "high", onChange, foldOrder: 2 });
    expect(effort.foldOrder).toBe(2);
    render(<ToolbarOverflow label={"More controls"} controls={[effort]} />);
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("menuitem", { name: named(en.effort.levels.high) }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(en.effort.auto) }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("explains why it cannot change during a run", async () => {
    vi.useFakeTimers();
    try {
      render((await control({ levels: ["low"], value: "low", disabled: true })).render());
      const trigger = screen.getByTestId("ai-effort-selector");
      expect(trigger).toHaveAttribute("aria-disabled", "true");
      fireEvent.mouseEnter(trigger.parentElement as Element);
      act(() => vi.advanceTimersByTime(400));
      const tooltip = screen.getByRole("tooltip");
      expect(tooltip).toHaveTextContent(named(en.effort.levels.low));
      expect(tooltip).toHaveTextContent(en.effort.tooltip);
      expect(tooltip).toHaveTextContent(en.composer.lockedWhileRunning);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("chosenEffortLabel", () => {
  it("names a chosen level the model offers, Off for a model that can only stop thinking, and nothing for Auto", async () => {
    const t = await translate();
    expect(chosenEffortLabel(t, "high", ["low", "high", "max"])).toBe(en.effort.levels.high);
    expect(chosenEffortLabel(t, "none", ["none"])).toBe(common.state.off);
    expect(chosenEffortLabel(t, "none", ["none", "low", "high"])).toBe(en.effort.levels.none);
    expect(chosenEffortLabel(t, "max", ["low", "high"])).toBeUndefined();
    expect(chosenEffortLabel(t, undefined, ["low"])).toBeUndefined();
  });
});
