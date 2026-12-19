// @vitest-environment jsdom
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { attachProofreadingCard } from "@oleafly/editor/diagnostic-card";
import { afterEach, describe, expect, it } from "vitest";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { NO_PROBLEMS } from "@/lib/compile-problems";
import type { CompileError } from "@/lib/tauri";
import {
  caretPosition,
  countWords,
  engineName,
  NO_RESERVE,
  positionReserve,
  reservedCaret,
  revealNextFinding,
  sameProblems,
  shownProblems,
  WORD_COUNT_LIMIT,
} from "./status-line-data";

function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");
}

function stateWith(doc: string, selection: EditorSelection): EditorState {
  return EditorState.create({ doc, selection, extensions: EditorState.allowMultipleSelections.of(true) });
}

describe("caretPosition", () => {
  it("gives the 1-based line and column of the caret", () => {
    const state = stateWith("first\nsecond line", EditorSelection.single(9));
    expect(caretPosition(state)).toEqual({ line: 2, column: 4 });
  });

});

describe("positionReserve", () => {
  it("reserves the widest line number of the file and three column digits", () => {
    expect(positionReserve(stateWith(lines(342), EditorSelection.single(0)))).toBe("999 999");
    expect(positionReserve(stateWith(lines(5), EditorSelection.single(0)))).toBe("9 999");
    expect(positionReserve(stateWith(lines(10_000), EditorSelection.single(0)))).toBe("99999 999");
  });

  it("widens the column for a caret past column 999", () => {
    const doc = "x".repeat(1_500);
    expect(positionReserve(stateWith(doc, EditorSelection.single(1_234)))).toBe("9 9999");
  });

  it("reads back as the widest caret", () => {
    expect(reservedCaret("999 9999")).toEqual({ line: 999, column: 9_999 });
    expect(reservedCaret(NO_RESERVE)).toEqual({ line: 9, column: 999 });
  });
});

describe("countWords", () => {
  it("counts the words of a file", () => {
    expect(countWords("One two three.", "notes.md")).toBe(3);
  });

  it("skips text over the size limit", () => {
    expect(countWords("a".repeat(WORD_COUNT_LIMIT + 1), "notes.md")).toBeNull();
    expect(countWords("word ".repeat(WORD_COUNT_LIMIT / 5), "notes.md")).toBe(WORD_COUNT_LIMIT / 5);
  });
});

describe("engineName", () => {
  it("names the LaTeX flavour latexmk runs", () => {
    expect(engineName({ ...LATEX_ENGINE, id: "latexmk", label: "LaTeX (latexmk)", tex_flavor: "xelatex" })).toBe("XeLaTeX");
    expect(engineName({ ...LATEX_ENGINE, id: "latexmk", label: "LaTeX (latexmk)", tex_flavor: "lualatex" })).toBe("LuaLaTeX");
  });

  it("shows the engine's label as given", () => {
    expect(engineName({ ...LATEX_ENGINE, id: "latexmk", label: "LaTeX (latexmk)" })).toBe("LaTeX (latexmk)");
    expect(engineName({ ...LATEX_ENGINE, id: "markdown", label: "Markdown (Pandoc)" })).toBe("Markdown (Pandoc)");
    expect(engineName({ ...LATEX_ENGINE, id: "typst", label: "Typst", tex_flavor: "xelatex" })).toBe("Typst");
  });
});

function compileError(kind: "error" | "warning", message: string): CompileError {
  return { kind, message, line: null, file: null, explanation: null };
}

describe("shownProblems", () => {
  const source = {
    status: "success" as const,
    log: "",
    mainDoc: "main.tex",
    errors: [compileError("error", "Undefined control sequence"), compileError("warning", "Label multiply defined")],
    diagnostics: [],
  };

  it("counts the cards of the last compile", () => {
    expect(shownProblems(source, false)).toEqual({ errors: 1, warnings: 1, info: 0 });
  });

  it("shows nothing after the log was cleared", () => {
    expect(shownProblems(source, true)).toBe(NO_PROBLEMS);
  });

  it("counts a failed compile that reported no error as one error", () => {
    expect(shownProblems({ ...source, status: "error", errors: [] }, false)).toEqual({ errors: 1, warnings: 0, info: 0 });
    expect(shownProblems({ ...source, status: "unavailable", errors: [] }, false)).toEqual({ errors: 1, warnings: 0, info: 0 });
    expect(shownProblems({ ...source, status: "error" }, false)).toEqual({ errors: 1, warnings: 1, info: 0 });
  });
});

describe("sameProblems", () => {
  it("compares the three counts", () => {
    expect(sameProblems({ errors: 1, warnings: 2, info: 3 }, { errors: 1, warnings: 2, info: 3 })).toBe(true);
    expect(sameProblems({ errors: 1, warnings: 2, info: 3 }, { errors: 0, warnings: 2, info: 3 })).toBe(false);
    expect(sameProblems({ errors: 1, warnings: 2, info: 3 }, { errors: 1, warnings: 0, info: 3 })).toBe(false);
    expect(sameProblems({ errors: 1, warnings: 2, info: 3 }, { errors: 1, warnings: 2, info: 0 })).toBe(false);
  });
});

describe("revealNextFinding", () => {
  const DOC = "teh cat is is here and thier dog";
  let view: EditorView | null = null;

  function finding(from: number, to: number, kind: string | undefined): Diagnostic {
    return attachProofreadingCard(
      { from, to, severity: "warning", message: kind ?? "finding" },
      { word: DOC.slice(from, to), suggestions: [], ignores: [], kind },
    );
  }

  function viewWith(diagnostics: Diagnostic[], caret = 0): EditorView {
    view = new EditorView({ state: EditorState.create({ doc: DOC, selection: { anchor: caret } }), parent: document.body });
    view.dispatch(setDiagnostics(view.state, diagnostics));
    return view;
  }

  afterEach(() => {
    view?.destroy();
    view = null;
  });

  const spelling = () => finding(0, 3, "Spelling");
  const repeated = () => finding(8, 13, "Repetition");
  const unmarked = () => ({ from: 14, to: 18, severity: "error" as const, message: "compile error" });
  const laterSpelling = () => finding(23, 28, undefined);

  it("selects the next spelling issue after the caret and focuses the editor", () => {
    const editor = viewWith([spelling(), repeated(), unmarked(), laterSpelling()], 5);
    expect(revealNextFinding(editor, "spelling", true)).toBe(true);
    expect(editor.state.selection.main).toMatchObject({ from: 23, to: 28 });
    expect(editor.hasFocus).toBe(true);
  });

  it("wraps round to the first issue after the last one", () => {
    const editor = viewWith([spelling(), repeated(), laterSpelling()], 30);
    expect(revealNextFinding(editor, "spelling", true)).toBe(true);
    expect(editor.state.selection.main).toMatchObject({ from: 0, to: 3 });
  });

  it("finds grammar and style issues apart from spelling", () => {
    const editor = viewWith([spelling(), repeated(), unmarked(), laterSpelling()], 0);
    expect(revealNextFinding(editor, "style", true)).toBe(true);
    expect(editor.state.selection.main).toMatchObject({ from: 8, to: 13 });
  });

  it("counts spelling findings as style while the spell checker is off", () => {
    const editor = viewWith([spelling()], 10);
    expect(revealNextFinding(editor, "spelling", false)).toBe(false);
    expect(revealNextFinding(editor, "style", false)).toBe(true);
    expect(editor.state.selection.main).toMatchObject({ from: 0, to: 3 });
  });

  it("says when there is nothing to go to", () => {
    const editor = viewWith([unmarked()], 0);
    expect(revealNextFinding(editor, "spelling", true)).toBe(false);
    expect(revealNextFinding(editor, "style", true)).toBe(false);
    expect(editor.state.selection.main.head).toBe(0);
  });
});
