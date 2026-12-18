// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createScreenAnchors } from "./screen-anchors";

function element({ boxes = 1, visible }: { boxes?: number; visible?: boolean } = {}): HTMLElement {
  const node = document.createElement("button");
  node.getClientRects = () => ({ length: boxes }) as DOMRectList;
  if (visible !== undefined) node.checkVisibility = () => visible;
  document.body.append(node);
  return node;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("createScreenAnchors", () => {
  it("returns the first registered element that is on screen", () => {
    const anchors = createScreenAnchors();
    const hidden = element({ visible: false });
    const shown = element({ visible: true });
    const later = element();
    anchors.register(hidden);
    anchors.register(shown);
    anchors.register(later);
    expect(anchors.shown()).toBe(shown);
  });

  it("passes over elements that are detached, have no box or are hidden", () => {
    const anchors = createScreenAnchors();
    const detached = element();
    detached.remove();
    anchors.register(detached);
    anchors.register(element({ boxes: 0 }));
    anchors.register(element({ visible: false }));
    expect(anchors.shown()).toBeNull();
  });

  it("treats an element as shown where the browser cannot check visibility", () => {
    const anchors = createScreenAnchors();
    const plain = element();
    Object.defineProperty(plain, "checkVisibility", { value: undefined });
    anchors.register(plain);
    expect(anchors.shown()).toBe(plain);
  });

  it("forgets an element when its registration is undone", () => {
    const anchors = createScreenAnchors();
    const first = element();
    const second = element();
    const undo = anchors.register(first);
    anchors.register(second);
    undo();
    expect(anchors.shown()).toBe(second);
  });

  it("ignores a missing element", () => {
    const anchors = createScreenAnchors();
    const undo = anchors.register(null);
    expect(() => undo()).not.toThrow();
    expect(anchors.shown()).toBeNull();
  });

  it("keeps separate lists for separate anchors", () => {
    const one = createScreenAnchors();
    const two = createScreenAnchors();
    one.register(element());
    expect(two.shown()).toBeNull();
  });
});
