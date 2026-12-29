// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Checkbox } from "./checkbox";

describe("Checkbox", () => {
  it.each([
    [true, "true", "lucide-check"],
    ["indeterminate", "mixed", "lucide-minus"],
  ] as const)("marks the %s state with its own icon", (checked, state, icon) => {
    render(<Checkbox checked={checked} />);
    const box = screen.getByRole("checkbox");
    expect(box).toHaveAttribute("aria-checked", state);
    expect(box.querySelector("svg")).toHaveClass(icon);
  });

  it("fills the box when only some are picked", () => {
    render(<Checkbox checked="indeterminate" />);
    const box = screen.getByRole("checkbox");
    expect(box).toHaveClass("bg-primary", "text-primary-foreground");
    expect(box).not.toHaveClass("bg-background");
  });

  it("draws nothing when it is off", () => {
    render(<Checkbox checked={false} />);
    expect(screen.getByRole("checkbox").querySelector("svg")).toBeNull();
  });
});
