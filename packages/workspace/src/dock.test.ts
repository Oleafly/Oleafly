// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { bodyDrop, dockGesture, splitFits, stripDrop } from "./dock";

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
    own: -1,
  };
  const size = { width: 80, height: 28 };

  it("takes the place of the tab under the pointer and marks that whole tab", () => {
    for (const x of [104, 150, 203]) {
      expect(stripDrop(strip, x, 10, size)).toEqual({
        target: { groupId: "g2", zone: "center", index: 1 },
        indicator: strip.tabs[1],
      });
    }
    expect(stripDrop(strip, 5, 10, size)?.indicator).toEqual(strip.tabs[0]);
    expect(stripDrop(strip, 10, 80, size)).toBeNull();
  });

  it("marks a tab's own room right after the last tab, never over it", () => {
    expect(stripDrop(strip, 250, 10, size)).toEqual({
      target: { groupId: "g2", zone: "center", index: 2 },
      indicator: { left: 208, top: 4, width: 80, height: 28 },
    });
    const full = { ...strip, box: { ...strip.box, width: 240 } };
    expect(stripDrop(full, 230, 10, size)?.indicator).toEqual({ left: 208, top: 4, width: 32, height: 28 });
  });

  it("marks the start of an empty strip", () => {
    expect(stripDrop({ ...strip, tabs: [] }, 250, 10, size)).toEqual({
      target: { groupId: "g2", zone: "center", index: 0 },
      indicator: { left: 0, top: 4, width: 80, height: 28 },
    });
  });

  it("shows no destination over the dragged tab itself and counts past it when it moves right", () => {
    const own = { ...strip, own: 0 };
    expect(stripDrop(own, 50, 10)).toEqual({ target: { groupId: "g2", zone: "center", index: 0 }, indicator: null });
    expect(stripDrop(own, 290, 10)).toEqual({ target: { groupId: "g2", zone: "center", index: 2 }, indicator: strip.tabs[1] });
    expect(stripDrop({ ...strip, own: 1 }, 50, 10)).toEqual({ target: { groupId: "g2", zone: "center", index: 0 }, indicator: strip.tabs[0] });
  });
});

describe("bodyDrop and splitFits", () => {
  const body = { groupId: "g1", box: { left: 0, top: 0, width: 600, height: 400 } };

  it("splits at the edge nearest the pointer and moves in at the middle", () => {
    expect(bodyDrop(body, 20, 200)).toEqual({ target: { groupId: "g1", zone: "left" }, indicator: { left: 4, top: 4, width: 292, height: 392 } });
    expect(bodyDrop(body, 590, 200)?.target.zone).toBe("right");
    expect(bodyDrop(body, 300, 10)?.target.zone).toBe("top");
    expect(bodyDrop(body, 300, 390)?.target.zone).toBe("bottom");
    expect(bodyDrop(body, 300, 200)).toEqual({ target: { groupId: "g1", zone: "center" }, indicator: { left: 4, top: 4, width: 592, height: 392 } });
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
    expect(show).toHaveBeenLastCalledWith({ left: 451 + 120 + 4, top: 4, width: 120, height: 28 });
    dock.drop();
    expect(land).toHaveBeenCalledWith({ groupId: "g2", zone: "center", index: 1 });
  });

  it("marks only the part of a tab that shows when its list is scrolled", () => {
    const root = pane();
    const strip = root.querySelector<HTMLElement>('[data-dock-strip="g2"]') as HTMLElement;
    const list = placed(element({}, [
      placed(element({ "data-reorder-item": "c" }), 500, 54, 120, 28),
      placed(element({ "data-reorder-item": "d" }), 624, 54, 120, 28),
    ]), 551, 50, 150, 36);
    strip.replaceChildren(list);
    const show = vi.fn();
    const dock = dockGesture(root, "a", { minimum: MINIMUM, show, land: vi.fn() });
    dock.over({ clientX: 560, clientY: 60 });
    expect(show).toHaveBeenLastCalledWith({ left: 451, top: 4, width: 69, height: 28 });
    dock.over({ clientX: 720, clientY: 60 });
    expect(show).toHaveBeenLastCalledWith({ left: 605, top: 4, width: 120, height: 28 });
  });

  it("splits a body at an edge and moves into another group's middle", () => {
    const { dock, show, land } = gesture("a");
    expect(dock.over({ clientX: 990, clientY: 400 })).toBe(true);
    expect(show).toHaveBeenLastCalledWith({ left: 451 + 449 / 2 + 4, top: 40, width: 449 / 2 - 8, height: 556 });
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
