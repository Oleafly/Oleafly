// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { takeProjectInfoOpener, useProjectInfoPanelStore } from "./project-info-panel";

afterEach(() => {
  useProjectInfoPanelStore.getState().close();
  takeProjectInfoOpener();
  document.body.replaceChildren();
});

function button(): HTMLButtonElement {
  const node = document.createElement("button");
  document.body.append(node);
  return node;
}

describe("useProjectInfoPanelStore", () => {
  it("opens and closes", () => {
    useProjectInfoPanelStore.getState().show();
    expect(useProjectInfoPanelStore.getState().open).toBe(true);
    useProjectInfoPanelStore.getState().close();
    expect(useProjectInfoPanelStore.getState().open).toBe(false);
  });
});

describe("takeProjectInfoOpener", () => {
  it("hands back the element that opened the panel once", () => {
    const opener = button();
    useProjectInfoPanelStore.getState().show(opener);
    expect(takeProjectInfoOpener()).toBe(opener);
    expect(takeProjectInfoOpener()).toBeNull();
  });

  it("has nothing when the panel opened without an opener or the opener is gone", () => {
    useProjectInfoPanelStore.getState().show();
    expect(takeProjectInfoOpener()).toBeNull();
    const opener = button();
    useProjectInfoPanelStore.getState().show(opener);
    opener.remove();
    expect(takeProjectInfoOpener()).toBeNull();
  });
});
