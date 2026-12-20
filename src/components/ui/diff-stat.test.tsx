// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { formatCompactNumber } from "@/lib/intl";
import { DiffStat } from "./diff-stat";

afterEach(cleanup);

function counts(container: HTMLElement) {
  return {
    added: container.querySelector<HTMLElement>('[data-diff-stat="added"]'),
    removed: container.querySelector<HTMLElement>('[data-diff-stat="removed"]'),
  };
}

describe("DiffStat", () => {
  it("shows the added and removed lines in compact numbers and says them in full sentences", () => {
    const { container } = render(<DiffStat added={1234} removed={12_345} />);
    const { added, removed } = counts(container);
    expect(added).toHaveTextContent(`+${formatCompactNumber(1234)}`);
    expect(added).toHaveTextContent("+1.2K");
    expect(removed).toHaveTextContent("-12.3K");
    expect(added).toHaveAttribute("aria-hidden", "true");
    expect(removed).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".sr-only")).toHaveTextContent("Lines added: 1234. Lines removed: 12345.");
  });

  it("says words instead of lines when it counts words", () => {
    const { container } = render(<DiffStat added={9} removed={10} unit="words" />);
    expect(container.querySelector(".sr-only")).toHaveTextContent("Words added: 9. Words removed: 10.");
  });

  it("draws zero counts muted and the others in the contrast-safe diff text colours", () => {
    const { container, rerender } = render(<DiffStat added={0} removed={3} />);
    const { added, removed } = counts(container);
    expect(added).toHaveTextContent("+0");
    expect(added).toHaveClass("text-muted-foreground");
    expect(added).not.toHaveClass("text-diff-insert-text");
    expect(removed).toHaveClass("text-diff-delete-text");
    expect(removed).not.toHaveClass("text-muted-foreground");
    rerender(<DiffStat added={2} removed={0} />);
    expect(counts(container).added).toHaveClass("text-diff-insert-text");
    expect(counts(container).removed).toHaveClass("text-muted-foreground");
  });

  it("hides a side nobody measured and renders nothing when neither side is known", () => {
    const { container, rerender } = render(<DiffStat added={null} removed={4} />);
    expect(counts(container).added).toBeNull();
    expect(container.querySelector(".sr-only")).toHaveTextContent(/^Lines removed: 4\.$/);
    rerender(<DiffStat added={null} removed={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lines the numbers up in two columns in the aligned layout", () => {
    const { container } = render(<DiffStat added={9} removed={10} layout="aligned" />);
    const { added, removed } = counts(container);
    expect(added).toHaveClass("min-w-[4ch]", "text-right");
    expect(removed).toHaveClass("min-w-[4ch]", "text-right");
    expect(container.firstElementChild).toHaveClass("gap-2", "font-mono", "tabular-nums");
  });
});
