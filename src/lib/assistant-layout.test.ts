import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assistantMinimumWidth,
  editorMinimumWidth,
  fileSidebarWidth,
  panelAreaWidth,
  previewMinimumWidth,
  sidebarPanelGroupWidth,
  sidebarMinimumPercent,
} from "./assistant-layout";

const overlaySource = readFileSync(
  new URL("../components/ai/CopilotOverlay.tsx", import.meta.url),
  "utf8",
);

describe("assistant layout minimums", () => {
  it("keeps the docked assistant wide enough for the one-line footer", () => {
    expect(sidebarMinimumPercent(840, true, 16)).toBeCloseTo((480 / 840) * 100);
    expect(sidebarMinimumPercent(1000, true, 20)).toBeCloseTo((600 / 1000) * 100);
    expect(sidebarMinimumPercent(825, false, 20)).toBeCloseTo((fileSidebarWidth(20) / 825) * 100);
  });

  it("fits seven rail buttons in the file sidebar at every app font size", () => {
    expect(fileSidebarWidth(16)).toBe(266);
    expect(fileSidebarWidth(20)).toBe(330);
    expect(fileSidebarWidth(Number.NaN)).toBe(266);
  });

  it("keeps the editor at 21rem and the PDF at 16rem, and never under their widths at the base size", () => {
    expect([editorMinimumWidth(16), previewMinimumWidth(16)]).toEqual([336, 256]);
    expect([editorMinimumWidth(20), previewMinimumWidth(20)]).toEqual([420, 320]);
    expect([editorMinimumWidth(13), previewMinimumWidth(13)]).toEqual([336, 256]);
    expect([editorMinimumWidth(Number.NaN), previewMinimumWidth(0)]).toEqual([336, 256]);
  });

  it("adds the separators back to the width a row of panes needs", () => {
    expect(panelAreaWidth(592)).toBe(594);
    expect(sidebarPanelGroupWidth(panelAreaWidth(592))).toBe(592);
  });

  it("subtracts the two 1px column separators whatever the app font size", () => {
    expect(sidebarPanelGroupWidth(900)).toBe(898);
    expect(sidebarPanelGroupWidth(1)).toBe(0);
  });

  it("scales the assistant floor with the supported app font size", () => {
    expect(assistantMinimumWidth(13)).toBe(480);
    expect(assistantMinimumWidth(16)).toBe(480);
    expect(assistantMinimumWidth(18)).toBe(540);
    expect(assistantMinimumWidth(20)).toBe(600);
  });

  it("caps a sidebar floor when the remaining workspace would become too small", () => {
    expect(sidebarMinimumPercent(400, true, 20)).toBe(65);
    expect(sidebarMinimumPercent(0, true, 20)).toBe(15);
  });

  it("applies the scaled floor to floating assistant clamps", () => {
    expect(overlaySource).toContain(
      "const minimumWidth = assistantMinimumWidth(appFontSize);",
    );
    expect(overlaySource).toMatch(/clampRect\(next, vp, minimumWidth\)/u);
    expect(overlaySource).toContain("[floating, minimumWidth]");
  });
});
