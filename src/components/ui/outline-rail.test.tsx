// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutlineRail, railMarks } from "./outline-rail";

interface Heading {
  readonly level: number;
  readonly title: string;
}

const TITLE = "Outline";

const heading = (level: number, title: string): Heading => ({ level, title });

function Rail({
  items,
  hidden,
  onSelect = () => undefined,
  onShownChange,
}: Readonly<{
  items: readonly Heading[];
  hidden?: boolean;
  onSelect?: (title: string) => void;
  onShownChange?: (shown: boolean) => void;
}>) {
  return (
    <OutlineRail
      items={items}
      row={(item) => ({ label: item.title, detail: "p.3" })}
      excerpt={(item) => `About ${item.title}`}
      onSelect={(item) => onSelect(item.title)}
      activeIndex={1}
      title={TITLE}
      hidden={hidden}
      top={24}
      onShownChange={onShownChange}
    />
  );
}

afterEach(cleanup);

describe("railMarks", () => {
  it("draws every heading, a level down as a shorter mark", () => {
    const rail = railMarks([heading(1, "A"), heading(2, "B"), heading(3, "C"), heading(4, "D")]);
    expect(rail.depths).toEqual([0, 1, 2, 2]);
    expect(rail.shown).toEqual([0, 1, 2, 3]);
  });

  it("keeps the upper levels when there are too many, lighting a hidden heading's section", () => {
    const items = [heading(2, "A"), heading(3, "A.1"), heading(3, "A.2"), heading(2, "B"), heading(3, "B.1")];
    expect(railMarks(items, 3)).toEqual({ depths: [0, 1, 1, 0, 1], shown: [0, 3], markOf: [0, 0, 0, 1, 1] });
    expect(railMarks(items, 1).shown).toEqual([0, 3]);
  });

  it("draws nothing for an empty outline", () => {
    expect(railMarks([])).toEqual({ depths: [], shown: [], markOf: [] });
  });
});

describe("OutlineRail", () => {
  it("never paints a background behind the marks, hovered or not", () => {
    render(<Rail items={[heading(1, "A"), heading(1, "B")]} />);
    expect(screen.getByRole("toolbar", { name: TITLE }).className).not.toMatch(/(?:^|[\s:])bg-/u);
  });

  const items = [heading(1, "Intro"), heading(2, "Methods"), heading(1, "Results")];

  it("names each mark, previews the one under the pointer and reports the chosen one", () => {
    const chosen = vi.fn();
    render(<Rail items={items} onSelect={chosen} />);
    expect(screen.getByTestId("outline-rail")).toHaveStyle({ top: "24px" });
    const marks = within(screen.getByRole("toolbar", { name: TITLE })).getAllByRole("button");
    expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual(["Intro", "Methods", "Results"]);
    expect(marks[1]).toHaveAttribute("aria-current", "location");
    expect(screen.queryByTestId("rail-preview")).toBeNull();

    fireEvent.mouseEnter(marks[2]);
    expect(screen.getByTestId("rail-preview")).toHaveTextContent("Resultsp.3About Results");
    fireEvent.mouseLeave(marks[2]);
    expect(screen.queryByTestId("rail-preview")).toBeNull();

    fireEvent.click(marks[2]);
    expect(chosen).toHaveBeenCalledWith("Results");
  });

  it("stays away with fewer than two marks, or when its host hides it", () => {
    const shown = vi.fn();
    render(<Rail items={[heading(1, "Only")]} />);
    expect(screen.queryByTestId("outline-rail")).toBeNull();
    cleanup();

    const { rerender } = render(<Rail items={items} onShownChange={shown} />);
    expect(shown).toHaveBeenLastCalledWith(true);
    rerender(<Rail items={items} hidden onShownChange={shown} />);
    expect(screen.queryByTestId("outline-rail")).toBeNull();
    expect(shown).toHaveBeenLastCalledWith(false);
  });
});
