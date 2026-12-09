// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AiChrome, AiMark } from "./AiChrome";

describe("AiChrome", () => {
  it("frames its content on the prompt surface with a solid primary border", () => {
    render(
      <AiChrome className="w-80" contentClassName="p-3">
        <p>{"Rewrite the abstract"}</p>
      </AiChrome>,
    );

    const surface = screen.getByText("Rewrite the abstract").parentElement;
    expect(surface).toHaveClass("ai-prompt-surface", "rounded-[10px]", "p-3");
    const frame = surface?.parentElement;
    expect(frame).toHaveClass("rounded-xl", "bg-primary", "w-80");
  });
});

describe("AiMark", () => {
  it("shows the wand icon hidden from screen readers, sized by the caller", () => {
    const { container } = render(<AiMark className="mt-0.5" />);

    const mark = container.firstElementChild;
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark).toHaveClass("size-7", "mt-0.5");
    expect(mark?.querySelector("svg.lucide-wand-sparkles")).not.toBeNull();
  });
});
