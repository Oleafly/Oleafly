// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  anchorProjectInfo,
  PROJECT_INFO_OPENER,
  projectInfoAnchorShown,
  takeProjectInfoOpener,
  useProjectInfoPanelStore,
} from "./project-info-panel";

afterEach(() => {
  useProjectInfoPanelStore.getState().close();
  takeProjectInfoOpener();
  document.body.replaceChildren();
});

function button(): HTMLButtonElement {
  const node = document.createElement("button");
  node.getClientRects = () => ({ length: 1 }) as DOMRectList;
  document.body.append(node);
  return node;
}

describe("useProjectInfoPanelStore", () => {
  it("opens in one place at a time", () => {
    useProjectInfoPanelStore.getState().show("toolbar");
    expect(useProjectInfoPanelStore.getState().place).toBe("toolbar");
    useProjectInfoPanelStore.getState().show("status");
    expect(useProjectInfoPanelStore.getState().place).toBe("status");
  });

  it("closes only the place it is asked to close", () => {
    useProjectInfoPanelStore.getState().show("toolbar");
    useProjectInfoPanelStore.getState().close("status");
    expect(useProjectInfoPanelStore.getState().place).toBe("toolbar");
    useProjectInfoPanelStore.getState().close("toolbar");
    expect(useProjectInfoPanelStore.getState().place).toBeNull();
  });

  it("counts each time it is shown, so a panel can load fresh numbers every time", () => {
    const before = useProjectInfoPanelStore.getState().shows;
    useProjectInfoPanelStore.getState().show("toolbar");
    useProjectInfoPanelStore.getState().close();
    useProjectInfoPanelStore.getState().show("toolbar");
    useProjectInfoPanelStore.getState().show("status");
    expect(useProjectInfoPanelStore.getState().shows).toBe(before + 3);
  });

  it("closes wherever it is open", () => {
    useProjectInfoPanelStore.getState().show("status");
    useProjectInfoPanelStore.getState().close();
    expect(useProjectInfoPanelStore.getState().place).toBeNull();
  });
});

describe("takeProjectInfoOpener", () => {
  it("hands back the element that opened the panel once", () => {
    const opener = button();
    useProjectInfoPanelStore.getState().show("status", opener);
    expect(takeProjectInfoOpener()).toBe(opener);
    expect(takeProjectInfoOpener()).toBeNull();
  });

  it("has nothing when the panel opened without an opener or the opener is gone", () => {
    useProjectInfoPanelStore.getState().show("toolbar");
    expect(takeProjectInfoOpener()).toBeNull();
    const opener = button();
    useProjectInfoPanelStore.getState().show("status", opener);
    opener.remove();
    expect(takeProjectInfoOpener()).toBeNull();
  });
});

describe("projectInfoAnchorShown", () => {
  it("follows the toolbar's info button", () => {
    expect(projectInfoAnchorShown()).toBe(false);
    const trigger = button();
    const undo = anchorProjectInfo(trigger);
    expect(projectInfoAnchorShown()).toBe(true);
    undo();
    expect(projectInfoAnchorShown()).toBe(false);
  });
});

describe("PROJECT_INFO_OPENER", () => {
  it("selects the elements that open the panel", () => {
    const opener = button();
    opener.dataset.projectInfoOpener = "";
    expect(document.querySelector(PROJECT_INFO_OPENER)).toBe(opener);
  });
});
