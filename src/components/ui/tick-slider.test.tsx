// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TickSlider } from "./tick-slider";

const LABEL = "Zoom";
const format = (value: number) => `${value}%`;

describe("TickSlider", () => {
  it("moves the thumb while dragging and saves once, on release, snapped to its step", () => {
    const onValueChange = vi.fn();
    render(
      <TickSlider label={LABEL} min={80} max={200} step={5} labelEvery={20} value={100} onValueChange={onValueChange} format={format} />,
    );
    const slider = screen.getByRole("slider", { name: LABEL });

    fireEvent.input(slider, { target: { value: "135" } });
    expect(screen.getByRole("status")).toHaveTextContent("135%");
    expect(onValueChange).not.toHaveBeenCalled();
    slider.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith(135);
  });

  it("labels every labelled stop and marks the rest with short ticks", () => {
    const { container } = render(
      <TickSlider label={LABEL} min={80} max={200} step={5} tickEvery={10} labelEvery={40} value={100} onValueChange={vi.fn()} format={format} />,
    );
    expect(screen.getByText("80%")).toBeInTheDocument();
    expect(screen.getByText("160%")).toBeInTheDocument();
    expect(screen.queryByText("90%")).not.toBeInTheDocument();
    expect(container.querySelectorAll("[aria-hidden] > span > span.w-px")).toHaveLength(13);
  });
});
