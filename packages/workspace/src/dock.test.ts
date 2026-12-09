// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { bodyDrop, dockGesture, DROP_BAR_PX, splitFits, stripDrop } from "./dock";

const MINIMUM = { width: 200, height: 150 };

function box(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function placed<T extends HTMLElement>(element: T, left: number, top: number, width: number, height: number): T {
  element.getBoundingClientRect = () => box(left, top, width, height);
  return element;
}

function element(attributes: Record<string, string>, children: HTMLElement[] = []): HTMLElement {
  const node = document.createElement("div");
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  for (const child of children) node.append(child);
  return node;
}

function pane(): HTMLElement {
  const root = placed(element({}), 100, 50, 900, 600);
  root.append(
    placed(
      element({ "data-dock-strip": "g1" }, [
        placed(element({ "data-reorder-item": "a" }), 100, 54, 120, 28),
        placed(element({ "data-reorder-item": "b" }), 224, 54, 120, 28),
      ]),
      100,
      50,
      450,
      36,
    ),
    placed(element({ "data-dock-body": "g1" }), 100, 86, 450, 564),
    placed(element({ "data-dock-strip": "g2" }, [placed(element({ "data-reorder-item": "c" }), 551, 54, 120, 28)]), 551, 50, 449, 36),
    placed(element({ "data-dock-body": "g2" }), 551, 86, 449, 564),
  );
  document.body.append(root);
  return root;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("stripDrop", () => {
  const strip = {
    groupId: "g2",
    box: { left: 0, top: 0, width: 300, height: 36 },
    tabs: [
      { left: 0, top: 4, width: 100, height: 28 },
      { left: 104, top: 4, width: 100, height: 28 },
    ],
  };

  it("targets the slot under the pointer with a thin bar at the gap", () => {
    expect(stripDrop(strip, 120, 10)).toEqual({
      target: { groupId: "g2", zone: "center", index: 1 },
      indicator: { left: 104 - DROP_BAR_PX / 2, top: 0, width: DROP_BAR_PX, height: 36 },
    });
    expect(stripDrop(strip, 280, 10)?.target.index).toBe(2);
    expect(stripDrop(strip, 10, 80)).toBeNull();
  });

  it("draws a tab-sized mark centred on the gap and kept inside the strip", () => {
    expect(stripDrop(strip, 5, 10, { width: 80, height: 28 })?.indicator).toEqual({ left: 0, top: 4, width: 80, height: 28 });
    expect(stripDrop(strip, 290, 10, { width: 80, height: 28 })?.indicator).toEqual({ left: 164, top: 4, width: 80, height: 28 });
  });
});

describe("bodyDrop and splitFits", () => {
  const body = { groupId: "g1", box: { left: 0, top: 0, width: 600, height: 400 } };

  it("splits at the edge nearest the pointer and moves in at the middle", () => {
    expect(bodyDrop(body, 20, 200)).toEqual({ target: { groupId: "g1", zone: "left" }, indicator: { left: 0, top: 0, width: 300, height: 400 } });
    expect(bodyDrop(body, 590, 200)?.target.zone).toBe("right");
    expect(bodyDrop(body, 300, 10)?.target.zone).toBe("top");
    expect(bodyDrop(body, 300, 390)?.target.zone).toBe("bottom");
    expect(bodyDrop(body, 300, 200)).toEqual({ target: { groupId: "g1", zone: "center" }, indicator: body.box });
    expect(bodyDrop(body, 700, 200)).toBeNull();
  });

  it("offers no edge whose halves would be smaller than a usable group", () => {
    expect(splitFits(body.box, "right", MINIMUM)).toBe(true);
    expect(splitFits(body.box, "bottom", MINIMUM)).toBe(true);
    expect(splitFits(body.box, "bottom", { width: 200, height: 250 })).toBe(false);
    expect(splitFits(body.box, "center", { width: 9999, height: 9999 })).toBe(true);
    expect(bodyDrop(body, 300, 390, { width: 200, height: 250 })?.target.zone).toBe("center");
    expect(bodyDrop(body, 590, 200, { width: 400, height: 100 })?.target.zone).toBe("center");
    expect(bodyDrop(body, 590, 200, MINIMUM)?.target.zone).toBe("right");
  });
});

describe("dockGesture", () => {
  function gesture(id: string) {
    const show = vi.fn();
    const land = vi.fn();
    const dock = dockGesture(pane(), id, { minimum: MINIMUM, show, land });
    return { dock, show, land };
  }

  it("leaves the pointer on the tab's own strip to the strip's reorder", () => {
    const { dock, show } = gesture("a");
    expect(dock.over({ clientX: 300, clientY: 60 })).toBe(false);
    expect(show).toHaveBeenLastCalledWith(null);
  });

  it("targets another group's strip at a place, with a mark the size of the dragged tab", () => {
    const { dock, show, land } = gesture("a");
    expect(dock.over({ clientX: 700, clientY: 60 })).toBe(true);
    expect(show).toHaveBeenLastCalledWith({ left: 451 + 120 - 60, top: 4, width: 120, height: 28 });
    dock.drop();
    expect(land).toHaveBeenCalledWith({ groupId: "g2", zone: "center", index: 1 });
  });

  it("splits a body at an edge and moves into another group's middle", () => {
    const { dock, show, land } = gesture("a");
    expect(dock.over({ clientX: 990, clientY: 400 })).toBe(true);
    expect(show).toHaveBeenLastCalledWith({ left: 451 + 449 / 2, top: 36, width: 449 / 2, height: 564 });
    dock.over({ clientX: 120, clientY: 400 });
    dock.drop();
    expect(land).toHaveBeenLastCalledWith({ groupId: "g1", zone: "left" });
    dock.over({ clientX: 775, clientY: 360 });
    dock.drop();
    expect(land).toHaveBeenLastCalledWith({ groupId: "g2", zone: "center" });
  });

  it("offers nothing in the middle of the tab's own group, nor an edge of a group it is alone in", () => {
    const own = gesture("a");
    expect(own.dock.over({ clientX: 320, clientY: 360 })).toBe(true);
    expect(own.show).toHaveBeenLastCalledWith(null);
    own.dock.drop();
    expect(own.land).not.toHaveBeenCalled();

    const alone = gesture("c");
    expect(alone.dock.over({ clientX: 990, clientY: 360 })).toBe(true);
    expect(alone.show).toHaveBeenLastCalledWith(null);
    alone.dock.over({ clientX: 120, clientY: 400 });
    alone.dock.drop();
    expect(alone.land).toHaveBeenCalledWith({ groupId: "g1", zone: "left" });
  });

  it("offers nothing outside the pane, so a release there leaves the tab where it was", () => {
    const { dock, show, land } = gesture("a");
    dock.over({ clientX: 990, clientY: 400 });
    expect(dock.over({ clientX: 1200, clientY: 400 })).toBe(true);
    expect(show).toHaveBeenLastCalledWith(null);
    dock.drop();
    expect(land).not.toHaveBeenCalled();
    dock.hide();
    expect(show).toHaveBeenLastCalledWith(null);
  });
});
