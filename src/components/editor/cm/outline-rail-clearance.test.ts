// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { OUTLINE_RAIL_CLASS } from "@oleafly/editor/visual/appearance";
import { describe, expect, it } from "vitest";
import { isOutlineDocument, outlineRailClearance } from "./outline-rail-clearance";

describe("outline rail clearance", () => {
  it("marks the editor, so Visual mode keeps the rail's room on both sides", () => {
    const view = new EditorView({ state: EditorState.create({ doc: "\\section{A}", extensions: outlineRailClearance }) });
    expect(view.dom.classList.contains(OUTLINE_RAIL_CLASS)).toBe(true);
    view.destroy();
  });

  it("applies to documents that have an outline", () => {
    expect(isOutlineDocument("chapters/intro.tex")).toBe(true);
    expect(isOutlineDocument("notes.qmd")).toBe(true);
    expect(isOutlineDocument("refs.bib")).toBe(false);
  });
});
