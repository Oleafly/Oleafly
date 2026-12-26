// @vitest-environment jsdom
import { history } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/editor/wysiwyg/asset-url", () => ({ resolveVisualAssetUrl: vi.fn(async (path: string) => `data:${path}`) }));
vi.mock("@/lib/native-file-dialog", () => ({ pickTableImportPath: vi.fn(async () => "/tmp/results.csv") }));
vi.mock("@/lib/tauri", () => ({ readPickedFileBase64: vi.fn(), registerPickedFileForE2E: vi.fn() }));
vi.mock("@/features/table-import", async (original) => ({
  ...(await original<typeof import("@/features/table-import")>()),
  readTableFile: async () => ({ rows: [["Method", "Score"], ["A", "5"]], format: "csv", text: "Method,Score\n" }),
}));

import { setEditorView } from "@/components/editor/cm/controller";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useFigureDialogStore } from "@/store/figure-dialog";
import { useFilesStore } from "@/store/files";
import { useTableImportStore } from "@/store/table-import";
import { FigureDialog } from "./FigureDialog";
import { TableImportDialog } from "./TableImportDialog";
import { stubRangeGeometry } from "../../../packages/editor/src/test-geometry";

stubRangeGeometry();

const DOC = "\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\nText\n\\end{document}\n";
const OPENERS = ["the More menu", "a toolbar button"] as const;
type Opener = (typeof OPENERS)[number];

afterEach(() => {
  cleanup();
  setEditorView(null);
  document.body.replaceChildren();
});

function editor(): EditorView {
  const view = new EditorView({
    state: EditorState.create({ doc: DOC, selection: { anchor: DOC.indexOf("\\end{document}") }, extensions: [history()] }),
    parent: document.body.appendChild(document.createElement("div")),
  });
  useFilesStore.setState({
    projectId: "paper",
    mainDoc: "main.tex",
    activePath: "main.tex",
    manifestHome: "folder",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: [
      { path: "figures/plot.png", is_dir: false },
      { path: "main.tex", is_dir: false },
    ],
    files: { "main.tex": { content: DOC, dirty: false } },
  } as never);
  setEditorView(view);
  view.focus();
  return view;
}

function openFrom(opener: Opener, open: () => void): void {
  const element = document.createElement(opener === "a toolbar button" ? "button" : "div");
  if (opener === "the More menu") {
    element.setAttribute("role", "menuitem");
    element.tabIndex = -1;
  }
  document.body.append(element);
  element.focus();
  act(open);
  if (opener === "the More menu") element.remove();
}

function press(button: HTMLElement): void {
  button.focus();
  fireEvent.pointerDown(button);
  fireEvent.click(button);
}

describe("insert dialogs hand the keyboard back to the editor", () => {
  it.each(OPENERS)("selects the caption in the focused editor after Insert figure from %s", async (opener) => {
    const view = editor();
    render(<FigureDialog />);
    openFrom(opener, () => useFigureDialogStore.getState().setOpen(true));
    fireEvent.click(screen.getAllByTestId("figure-dialog-image")[0]);
    await screen.findByAltText("Preview of figures/plot.png");
    fireEvent.change(screen.getByTestId("figure-dialog-caption"), { target: { value: "Growth" } });
    press(screen.getByTestId("figure-dialog-insert"));
    await waitFor(() => expect(screen.queryByTestId("figure-dialog")).toBeNull());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    const { from, to } = view.state.selection.main;
    expect(view.state.sliceDoc(from, to)).toBe("Growth");
    expect(view.hasFocus).toBe(true);
  });

  it.each(OPENERS)("leaves the caret in the focused editor after Import table from %s", async (opener) => {
    const view = editor();
    render(<TableImportDialog />);
    openFrom(opener, () => useTableImportStore.setState({ open: true }));
    fireEvent.click(screen.getByRole("button", { name: /Choose (CSV|another)/u }));
    await screen.findByTestId("table-import-preview");
    press(screen.getByRole("button", { name: "Insert at cursor" }));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(view.state.doc.toString()).toContain("\\begin{tabular}");
    expect(view.hasFocus).toBe(true);
  });
});
