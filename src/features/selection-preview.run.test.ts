// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setEditorView } from "@oleafly/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  compileIsolated: vi.fn(),
  cancelIsolatedCompile: vi.fn(async () => {}),
  readIsolatedPdf: vi.fn(async () => [1, 2, 3]),
  pdfPageToPng: vi.fn(async () => "data:image/png;base64,page"),
  pdfPageCount: vi.fn(async () => 1),
  logError: vi.fn(),
}));
vi.mock("@/lib/tauri", async (original) => ({
  ...(await original<typeof import("@/lib/tauri")>()),
  compileIsolated: mocks.compileIsolated,
  cancelIsolatedCompile: mocks.cancelIsolatedCompile,
  readIsolatedPdf: mocks.readIsolatedPdf,
}));
vi.mock("@/lib/pdf-image", () => ({ pdfPageToPng: mocks.pdfPageToPng, pdfPageCount: mocks.pdfPageCount }));
vi.mock("@/lib/log", async (original) => ({ ...(await original<typeof import("@/lib/log")>()), logError: mocks.logError }));

import { LATEX_ENGINE } from "@/lib/document-engine";
import { useFilesStore } from "@/store/files";
import { canPreviewSelection, closeSelectionPreview, previewSelection, useSelectionPreview } from "./selection-preview";

const DOC = "\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nBefore.\n\n\\begin{tabular}{l}\nCell\n\\end{tabular}\n\n\\[ x + y \\]\n\n\\end{document}\n";
const SIDE = 40;
let view: EditorView;
let ink: readonly (readonly [number, number])[] = [];

const preview = () => useSelectionPreview.getState().preview;
const cursorAt = (word: string) => view.dispatch({ selection: { anchor: DOC.indexOf(word) + 1 } });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.compileIsolated.mockResolvedValue({ ok: true, has_pdf: true, errors: [] });
  mocks.pdfPageCount.mockResolvedValue(1);
  ink = [
    [10, 12],
    [20, 18],
  ];
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = SIDE;
      naturalHeight = SIDE;
      decode = async () => {};
    },
  );
  HTMLCanvasElement.prototype.toDataURL = function (this: HTMLCanvasElement) {
    return `data:image/png;${this.width}x${this.height}`;
  };
  HTMLCanvasElement.prototype.getContext = (() => ({
    drawImage: vi.fn(),
    fillRect: vi.fn(),
    getImageData: () => {
      const data = new Uint8ClampedArray(SIDE * SIDE * 4).fill(255);
      for (const [x, y] of ink) data.set([0, 0, 0, 255], (y * SIDE + x) * 4);
      return { data, width: SIDE, height: SIDE };
    },
  })) as never;
  useFilesStore.setState({
    projectId: "p",
    mainDoc: "main.tex",
    activePath: "main.tex",
    engine: LATEX_ENGINE,
    files: { "main.tex": { content: DOC, dirty: false } },
  } as never);
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc: DOC }) });
  setEditorView(view);
});

afterEach(() => {
  closeSelectionPreview();
  setEditorView(null);
  view.destroy();
  vi.unstubAllGlobals();
});

describe("previewing the selected code", () => {
  it("compiles the environment around the cursor and cuts the picture to its ink", async () => {
    cursorAt("Cell");
    const done = previewSelection();
    expect(preview().status).toBe("compiling");
    await done;
    const [project, source] = mocks.compileIsolated.mock.calls[0];
    expect(project).toBe("p");
    expect(source).toContain("\\usepackage{amsmath}");
    expect(source).toContain("\\begin{tabular}{l}\nCell\n\\end{tabular}");
    expect(source).not.toContain("Before.");
    expect(preview()).toMatchObject({ status: "ready", more: false, problem: null, image: "data:image/png;59x55" });
  });

  it("keeps an empty page whole and says when there are more pages", async () => {
    ink = [];
    mocks.pdfPageCount.mockResolvedValue(3);
    cursorAt("Cell");
    await previewSelection();
    expect(preview()).toMatchObject({ status: "ready", more: true, image: "data:image/png;base64,page" });
  });

  it("names the line in the document when the code is wrong", async () => {
    mocks.compileIsolated.mockImplementation(async (_: string, source: string) => ({
      ok: false,
      has_pdf: false,
      errors: [
        { kind: "warning", message: "Overfull", line: 1 },
        { kind: "error", message: "Undefined control sequence.", line: source.split("\n").indexOf("Cell") + 1 },
      ],
    }));
    cursorAt("Cell");
    await previewSelection();
    expect(preview()).toMatchObject({ status: "failed", problem: { message: "Undefined control sequence.", line: 7 } });
    mocks.compileIsolated.mockResolvedValue({ ok: false, has_pdf: true, errors: [{ kind: "error", message: "Late.", line: 900 }] });
    await previewSelection();
    expect(preview()).toMatchObject({ status: "ready", problem: { message: "Late.", line: null } });
  });

  it("reports a compiler that can't start", async () => {
    mocks.compileIsolated.mockRejectedValue(new Error("no compiler"));
    cursorAt("Cell");
    await previewSelection();
    expect(preview()).toMatchObject({ status: "failed", problem: { line: null } });
    expect(mocks.logError).toHaveBeenCalledWith("preview the selection", expect.any(Error));
  });

  it("forgets an answer that comes after it was closed, and stops the compiler", async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.compileIsolated.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    cursorAt("Cell");
    const done = previewSelection();
    await vi.waitFor(() => expect(mocks.compileIsolated).toHaveBeenCalled());
    closeSelectionPreview();
    expect(mocks.cancelIsolatedCompile).toHaveBeenCalledTimes(1);
    finish({ ok: true, has_pdf: true, errors: [] });
    await done;
    expect(preview().status).toBe("idle");
  });

  it("does nothing on an empty line, or in a file that is not LaTeX", async () => {
    view.dispatch({ selection: { anchor: DOC.indexOf("Before.") + 8 } });
    await previewSelection();
    useFilesStore.setState({ activePath: "notes.md" } as never);
    expect(canPreviewSelection()).toBe(false);
    cursorAt("Cell");
    await previewSelection();
    expect(mocks.compileIsolated).not.toHaveBeenCalled();
    expect(preview().status).toBe("idle");
  });
});
