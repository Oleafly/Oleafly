// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LevelSlider, type LevelStop } from "./level-slider";

const LABEL = "Effort";
const STOPS: readonly LevelStop[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High", badge: "Slow" },
];

function stop(value: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-level-stop="${value}"]`);
}

function nearStops(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-near]")].map((element) => element.dataset.levelStop ?? "");
}

function slide(clientX: number, pointerType = "mouse") {
  fireEvent.pointerMove(screen.getByRole("slider", { name: LABEL }), { clientX, pointerType });
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, width: 228 } as DOMRect);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LevelSlider", () => {
  it("settles on the stop under a pointer that lands on a slider with nothing chosen", () => {
    const onValueChange = vi.fn();
    render(<LevelSlider label={LABEL} stops={STOPS} value={null} fallback="Default" onValueChange={onValueChange} />);
    const slider = screen.getByRole("slider", { name: LABEL });
    expect(slider).toHaveAttribute("aria-valuetext", "Default");
    fireEvent.pointerUp(slider);
    expect(slider).toHaveFocus();
    expect(onValueChange).toHaveBeenCalledWith("low");
  });

  it("leaves a chosen stop alone when the pointer is let go without a move", () => {
    const onValueChange = vi.fn();
    render(<LevelSlider label={LABEL} stops={STOPS} value="medium" onValueChange={onValueChange} />);
    const slider = screen.getByRole("slider", { name: LABEL });
    fireEvent.pointerUp(slider);
    expect(slider).toHaveFocus();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("marks the stop a pointer is close to and forgets it when the pointer leaves", () => {
    render(<LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={vi.fn()} />);
    slide(114);
    expect(nearStops()).toEqual(["medium"]);
    slide(222);
    expect(nearStops()).toEqual(["high"]);
    slide(164);
    expect(nearStops()).toEqual([]);
    slide(118);
    expect(nearStops()).toEqual(["medium"]);
    fireEvent.pointerLeave(screen.getByRole("slider", { name: LABEL }));
    expect(nearStops()).toEqual([]);
  });

  it("marks no stop for a finger or while the slider is disabled", () => {
    const { rerender } = render(<LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={vi.fn()} />);
    slide(114, "touch");
    expect(nearStops()).toEqual([]);
    rerender(<LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={vi.fn()} disabled />);
    slide(114);
    expect(stop("medium")).not.toHaveAttribute("data-near");
  });

  it("moves through the stops while dragging and reports the one it is let go on", () => {
    const onValueChange = vi.fn();
    render(<LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={onValueChange} />);
    const slider = screen.getByRole("slider", { name: LABEL });
    fireEvent.change(slider, { target: { value: "2" } });
    expect(slider).toHaveAttribute("aria-valuetext", "High");
    expect(screen.getByText("Slow")).toBeInTheDocument();
    expect(stop("medium")).toHaveAttribute("data-filled");
    expect(document.querySelector("[data-level-bubbles]")).not.toBeNull();
    expect(onValueChange).toHaveBeenCalledWith("high");
  });

  it("lays the colours across the whole track and shows more of them at each higher stop", () => {
    const colors = ["rgb(17, 17, 17)", "rgb(34, 34, 34)", "rgb(51, 51, 51)"];
    const { rerender } = render(
      <LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={vi.fn()} colors={colors} />,
    );
    const fill = () => document.querySelector<HTMLElement>("[data-level-fill]");
    expect(fill()?.style.backgroundImage).toBe(`linear-gradient(to right, ${colors.join(", ")})`);
    expect(fill()?.style.clipPath).toBe("inset(0 100% 0 0 round 9999px)");
    rerender(<LevelSlider label={LABEL} stops={STOPS} value="medium" onValueChange={vi.fn()} colors={colors} />);
    expect(fill()?.style.clipPath).toContain("var(--level)");
    const level = [...document.querySelectorAll<HTMLElement>("[style]")].map((node) => node.style.getPropertyValue("--level"));
    expect(level.filter(Boolean)).toEqual([String(1 / (STOPS.length - 1))]);
    expect(document.querySelector("[data-level-bubbles]")).toBeNull();
  });

  it("takes the focus from the menu it opens in, beside what trails it", async () => {
    render(
      <div role="menu" tabIndex={-1}>
        <LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={vi.fn()} trailing={<kbd>{"E"}</kbd>} />
      </div>,
    );
    const menu = screen.getByRole("menu");
    menu.focus();
    expect(screen.getByText("E")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("slider", { name: LABEL })).toHaveFocus());
  });

  it("ignores drags and keys other than Tab and Escape while disabled", () => {
    const onValueChange = vi.fn();
    render(<LevelSlider label={LABEL} stops={STOPS} value="low" onValueChange={onValueChange} disabled />);
    const slider = screen.getByRole("slider", { name: LABEL });
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider).toHaveAttribute("aria-valuetext", "Low");
    expect(onValueChange).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(slider, { key: "ArrowRight" })).toBe(false);
    expect(fireEvent.keyDown(slider, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(slider, { key: "Escape" })).toBe(true);
  });
});
