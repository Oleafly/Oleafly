// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InfoNote } from "./info-hint";

describe("InfoNote", () => {
  it("puts an info icon before the text and keeps the caller's own attributes and classes", () => {
    render(
      <InfoNote data-testid="note" className="mt-2">
        {"Managed in the LaTeX Engine section."}
      </InfoNote>,
    );
    const note = screen.getByTestId("note");
    expect(note.tagName).toBe("P");
    expect(note).toHaveClass("flex", "items-start", "text-muted-foreground", "mt-2");
    const [icon, text] = [...note.children];
    expect(icon.tagName.toLowerCase()).toBe("svg");
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon).toHaveClass("size-3.5", "shrink-0");
    expect(text).toHaveTextContent("Managed in the LaTeX Engine section.");
  });
});
