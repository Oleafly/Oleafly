// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CheckBadge } from "./check-badge";

describe("CheckBadge", () => {
  it("draws every tick in the success colour, whatever it marks", () => {
    const { container } = render(<CheckBadge className="size-3.5" />);
    const badge = container.querySelector('[data-slot="check-badge"]');
    expect(badge).toHaveClass("bg-emerald-600", "size-3.5");
    expect(badge).not.toHaveClass("bg-primary");
  });
});
