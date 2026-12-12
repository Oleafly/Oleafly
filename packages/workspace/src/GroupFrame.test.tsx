// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupFrame, groupMinimum } from "./GroupFrame";
import { group, split, type LayoutNode } from "./layout";

const MINIMUM = { width: 300, height: 200 };
const original = HTMLElement.prototype.getBoundingClientRect;

function box(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function geometry(boxes: Record<string, DOMRect>) {
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    const key = this.dataset.dockBody ? `body:${this.dataset.dockBody}` : this.dataset.split ? `split:${this.dataset.split}` : this.hasAttribute("data-group-frame") ? "frame" : null;
    return (key && boxes[key]) || box(0, 0, 0, 0);
  };
}

function frame(root: LayoutNode, onResize = vi.fn(), onRects = vi.fn()) {
  const view = render(
    <GroupFrame
      root={root}
      minimum={MINIMUM}
      resizeLabel="Resize chats"
      renderStrip={(node) => <div data-testid={`strip-${node.id}`}>{node.views.join(",")}</div>}
      onResize={onResize}
      onRects={onRects}
    />,
  );
  return { ...view, onResize, onRects };
}

const ROW = split("s1", "row", [group("g1", ["a", "b"]), group("g2", ["c"])]);

afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = original;
});

describe("GroupFrame", () => {
  it("draws each group's strip over an empty body, with a 1px line between groups", () => {
    frame(split("s1", "row", [group("g1", ["a"]), split("s2", "column", [group("g2", ["b"]), group("g3", ["c"])])]));

    expect(screen.getByTestId("strip-g1")).toHaveTextContent("a");
    expect([...document.querySelectorAll("[data-dock-body]")].map((body) => body.getAttribute("data-dock-body"))).toEqual(["g1", "g2", "g3"]);
    const lines = screen.getAllByRole("slider", { name: "Resize chats" });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveClass("w-px", "cursor-col-resize", "bg-border");
    expect(lines[1]).toHaveClass("h-px", "cursor-row-resize");
    expect(lines[0]).toHaveAttribute("aria-orientation", "horizontal");
    expect(lines[0]).toHaveAttribute("aria-valuenow", "50");
    expect(lines[0].className).not.toMatch(/\b(outline|ring)-/u);
  });

  it("reports each body's box inside the frame, and only when one changes", () => {
    geometry({ frame: box(100, 50, 900, 600), "body:g1": box(100, 86, 450, 564), "body:g2": box(551, 86, 449, 564) });
    const { onRects, rerender } = frame(ROW);

    expect(onRects).toHaveBeenCalledTimes(1);
    expect(onRects).toHaveBeenLastCalledWith({
      g1: { left: 0, top: 36, width: 450, height: 564 },
      g2: { left: 451, top: 36, width: 449, height: 564 },
    });

    rerender(
      <GroupFrame root={ROW} minimum={MINIMUM} resizeLabel="Resize chats" renderStrip={() => null} onResize={vi.fn()} onRects={onRects} />,
    );
    expect(onRects).toHaveBeenCalledTimes(1);
  });

  it("moves a line with the keys but never makes a group smaller than the minimum", () => {
    geometry({ "split:s1": box(0, 0, 1000, 600) });
    const { onResize } = frame(ROW);
    const line = screen.getByRole("slider");

    fireEvent.keyDown(line, { key: "ArrowRight" });
    expect(onResize).toHaveBeenLastCalledWith("s1", [0.52, 0.48]);

    fireEvent.keyDown(line, { key: "End" });
    expect(onResize.mock.lastCall?.[1][0]).toBeCloseTo(0.7);
    fireEvent.keyDown(line, { key: "Home" });
    expect(onResize.mock.lastCall?.[1][0]).toBeCloseTo(0.3);
  });

  it("evens two groups on a double click", () => {
    const { onResize } = frame(split("s1", "row", [group("g1", ["a"]), group("g2", ["b"])], [3, 1]));

    fireEvent.doubleClick(screen.getByRole("slider"));
    expect(onResize).toHaveBeenCalledWith("s1", [0.5, 0.5]);
  });

  it("counts nested groups when it works out how small a side may get", () => {
    const tree = split("s1", "row", [group("g1", ["a"]), split("s2", "column", [group("g2", ["b"]), group("g3", ["c"])])]);
    expect(groupMinimum(tree, true, MINIMUM)).toBe(600);
    expect(groupMinimum(tree, false, MINIMUM)).toBe(400);
    expect(groupMinimum(group("g1", []), false, MINIMUM)).toBe(200);
  });
});
