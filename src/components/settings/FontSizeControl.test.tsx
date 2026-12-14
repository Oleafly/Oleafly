// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import { FontSizeControl } from "./FontSizeControl";

const RANGE = { min: 10, max: 40, step: 1 };
const LABEL = "Font size";
const clamp = (value: number) => Math.min(40, Math.max(10, value));

function setup(value: number) {
  const onChange = vi.fn();
  render(
    <FontSizeControl
      value={value}
      onChange={onChange}
      presets={[12, 14, 16]}
      range={RANGE}
      clamp={clamp}
      ariaLabel={LABEL}
      testId="size"
    />,
  );
  return { onChange };
}

function release(slider: HTMLElement, value: number) {
  fireEvent.input(slider, { target: { value: String(value) } });
  slider.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeAll(async () => {
  await loadNamespace("settings");
});

describe("FontSizeControl", () => {
  it("slides between the smallest and largest preset in half steps and saves on release", () => {
    const { onChange } = setup(14);
    const slider = screen.getByRole("slider", { name: LABEL });
    expect(slider).toHaveAttribute("min", "12");
    expect(slider).toHaveAttribute("max", "16");
    expect(slider).toHaveAttribute("step", "0.5");
    expect(slider).toHaveAttribute("aria-valuetext", "14px");

    release(slider, 15.5);
    expect(onChange).toHaveBeenLastCalledWith(15.5);
  });

  it("widens its range to show a size saved outside the presets", () => {
    setup(19);
    expect(screen.getByRole("slider", { name: LABEL })).toHaveAttribute("max", "19");
  });
});
