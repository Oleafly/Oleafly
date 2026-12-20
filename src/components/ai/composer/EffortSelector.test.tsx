// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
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
  fireEvent.click(screen.getByTestId("ai-effort-selector"));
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

async function slide(value: string) {
  const { slideTo } = await import("@/components/ai/acp/tests/slide-to");
  return slideTo(value);
}

function stops() {
  return [...document.querySelectorAll("[data-level-stop]")].map((stop) => stop.getAttribute("data-level-stop"));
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

  it("starts at Auto, marked as the default, when the model's default level is unknown", async () => {
    const onChange = vi.fn();
    render((await control({ levels: ["low", "high"], value: "max", onChange })).render());
    open();
    expect(await screen.findByRole("slider", { name: en.effort.heading })).toHaveAttribute("aria-valuetext", en.effort.auto);
    expect(stops()).toEqual(["auto", "low", "high"]);
    expect(screen.getByRole("dialog")).toHaveTextContent(`${en.effort.auto}${common.state.default}`);
    await slide("high");
    expect(onChange).toHaveBeenLastCalledWith("high");
  });

  it("goes back to Auto from a chosen level", async () => {
    const onChange = vi.fn();
    render((await control({ levels: ["low", "medium", "high"], value: "high", onChange })).render());
    open();
    await slide("auto");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("offers GLM-5.3 Low, High and Max with Max as the default, and a lit slider at Max", async () => {
    const levels = effortChoicesFor("zai", "glm-5.3");
    const defaultLevel = defaultEffortFor("zai", "glm-5.3");
    expect(levels).toEqual(["low", "high", "max"]);
    expect(defaultLevel).toBe("max");
    const onChange = vi.fn();
    render((await control({ levels, defaultLevel, value: undefined, onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(en.effort.levels.max));
    open();
    await screen.findByRole("slider");
    expect(stops()).toEqual(["low", "high", "max"]);
    expect(document.querySelector("[data-level-bubbles]")).not.toBeNull();
    await slide("low");
    expect(onChange).toHaveBeenLastCalledWith("low");
    expect(document.querySelector("[data-level-bubbles]")).toBeNull();
  });

  it("offers older GLM models thinking Off and On, On by default", async () => {
    const levels = effortChoicesFor("zai", "glm-4.6");
    expect(levels).toEqual(["none"]);
    expect(defaultEffortFor("zai", "glm-4.6")).toBeNull();
    const onChange = vi.fn();
    const { unmount } = render((await control({ levels, value: undefined, onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(common.state.on));
    open();
    await slide("none");
    expect(onChange).toHaveBeenLastCalledWith("none");
    unmount();

    render((await control({ levels, value: "none", onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(common.state.off));
    open();
    await slide("auto");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
  });

  it("leaves Auto out when the caller gives Low as the default, and shows an explicit Auto at that default", async () => {
    const onChange = vi.fn();
    render((await control({ levels: ["low", "medium", "high"], defaultLevel: "low", value: "auto", onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(en.effort.levels.low));
    open();
    await screen.findByRole("slider");
    expect(stops()).toEqual(["low", "medium", "high"]);
    expect(screen.getByRole("dialog")).toHaveTextContent(`${en.effort.levels.low}${common.state.default}`);
    await slide("medium");
    expect(onChange).toHaveBeenLastCalledWith("medium");
  });

  it("marks Off as the default when the caller says so, and keeps an explicit On", async () => {
    const onChange = vi.fn();
    const { unmount } = render((await control({ levels: ["none"], defaultLevel: "none", value: undefined, onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(common.state.off));
    open();
    expect(screen.getByRole("dialog")).toHaveTextContent(`${common.state.off}${common.state.default}`);
    await slide("auto");
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    unmount();

    render((await control({ levels: ["none"], defaultLevel: "none", value: "auto", onChange })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(named(common.state.on));
  });

  it("shows the effort shortcut on its card unless the caller leaves it out", async () => {
    const { unmount } = render((await control({ levels: ["low", "high"], value: "low" })).render());
    open();
    await screen.findByRole("slider");
    expect(screen.getByRole("dialog").querySelector("kbd")).not.toBeNull();
    unmount();

    render((await control({ levels: ["low", "high"], value: "low", shortcut: false })).render());
    open();
    await screen.findByRole("slider");
    expect(screen.getByRole("dialog").querySelector("kbd")).toBeNull();
  });

  it("ignores a default the model does not offer", async () => {
    render((await control({ levels: ["low", "high"], defaultLevel: "max", value: undefined })).render());
    expect(screen.getByTestId("ai-effort-selector")).toHaveTextContent(en.effort.auto);
  });

  it("offers the same slider as a submenu once it folds into More", async () => {
    const onChange = vi.fn();
    const effort = await control({ levels: ["low", "high"], value: "high", onChange, foldOrder: 2 });
    expect(effort.foldOrder).toBe(2);
    render(<ToolbarOverflow label={"More controls"} controls={[effort]} />);
    fireEvent.click(screen.getByRole("button", { name: "More controls" }));
    fireEvent.click(screen.getByRole("menuitem", { name: named(en.effort.levels.high) }));
    await slide("auto");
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
