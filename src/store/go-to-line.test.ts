// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { anchorGoToLine, goToLineAnchor, toggleGoToLine, useGoToLineStore } from "./go-to-line";

afterEach(() => {
  useGoToLineStore.setState({ open: false });
  document.body.replaceChildren();
});

describe("useGoToLineStore", () => {
  it("opens and closes", () => {
    useGoToLineStore.getState().show();
    expect(useGoToLineStore.getState().open).toBe(true);
    useGoToLineStore.getState().close();
    expect(useGoToLineStore.getState().open).toBe(false);
  });

  it("toggles between open and closed", () => {
    toggleGoToLine();
    expect(useGoToLineStore.getState().open).toBe(true);
    toggleGoToLine();
    expect(useGoToLineStore.getState().open).toBe(false);
  });
});

describe("goToLineAnchor", () => {
  it("is the position item while it is on screen", () => {
    expect(goToLineAnchor()).toBeNull();
    const item = document.createElement("button");
    item.getClientRects = () => ({ length: 1 }) as DOMRectList;
    document.body.append(item);
    const undo = anchorGoToLine(item);
    expect(goToLineAnchor()).toBe(item);
    undo();
    expect(goToLineAnchor()).toBeNull();
  });
});
