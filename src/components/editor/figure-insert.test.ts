// @vitest-environment jsdom
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, expect, it } from "vitest";
import { setEditorView } from "@/components/editor/cm/controller";
import { useFilesStore } from "@/store/files";
import { insertWithPackages, warmPackageIndex } from "./figure-edit";
import { stubRangeGeometry } from "../../../packages/editor/src/test-geometry";

stubRangeGeometry();

const DOC = "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nText\n\\end{document}\n";
const FIGURE = "\\begin{figure}\n  \\includegraphics{x}\n\\end{figure}\n";

beforeAll(async () => {
  warmPackageIndex();
  await import("@/lib/latex-package-index");
  await new Promise((resolve) => setTimeout(resolve, 0));
});

afterEach(() => setEditorView(null));

function mount(doc: string, at: number, path = "main.tex"): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc, selection: { anchor: at }, extensions: [history()] }),
    parent: document.body,
  });
  setEditorView(view);
  useFilesStore.setState({ activePath: path, mainDoc: "main.tex" } as never);
  return view;
}

it("adds a missing package in the same undo step as the insert", () => {
  const at = DOC.indexOf("\\end{document}");
  const view = mount(DOC, at);
  insertWithPackages(FIGURE, FIGURE.indexOf("{x}") + 1, FIGURE.indexOf("{x}") + 2, ["graphicx"]);
  const text = view.state.doc.toString();
  expect(text.indexOf("\\usepackage{graphicx}")).toBeGreaterThan(text.indexOf("\\usepackage{amsmath}"));
  expect(text.indexOf("\\usepackage{graphicx}")).toBeLessThan(text.indexOf("\\begin{document}"));
  expect(text).toContain(`Text\n${FIGURE}\\end{document}`);
  const { from, to } = view.state.selection.main;
  expect(view.state.sliceDoc(from, to)).toBe("x");
  undo(view);
  expect(view.state.doc.toString()).toBe(DOC);
});

it("adds nothing when the package is already loaded", () => {
  const loaded = DOC.replace("amsmath", "graphicx");
  const view = mount(loaded, loaded.indexOf("\\end{document}"));
  insertWithPackages(FIGURE, 0, 0, ["graphicx"]);
  expect(view.state.doc.toString()).toBe(loaded.replace("\\end{document}", `${FIGURE}\\end{document}`));
});
