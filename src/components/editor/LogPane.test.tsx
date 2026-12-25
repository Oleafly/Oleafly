// @vitest-environment jsdom
import { describe, expect, expectTypeOf, it, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import type { LogDiagnostic as LatexLogDiagnostic } from "@oleafly/latex";
import type { LogDiagnostic as PortLogDiagnostic } from "@oleafly/backend-port";

const openFileAndGotoLine = vi.fn();
vi.mock("@/features/synctex", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openFileAndGotoLine: (...args: unknown[]) => openFileAndGotoLine(...args),
}));

const parseLatexLogSpy = vi.hoisted(() => vi.fn());
vi.mock("@oleafly/latex", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@oleafly/latex")>();
  return {
    ...actual,
    parseLatexLog: (...args: Parameters<typeof actual.parseLatexLog>) => {
      parseLatexLogSpy(...args);
      return actual.parseLatexLog(...args);
    },
  };
});

import { resetDisplayHomes, setDisplayHomes } from "@/lib/display-path";
import editorCopy from "@/i18n/locales/en/editor.json" with { type: "json" };
import { LogPane } from "./LogPane";
import { renderInPreviewWindow } from "@/components/preview/preview-test-host";

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}
if (!Element.prototype.scrollTo) {
  Element.prototype.scrollTo = () => {};
}

const SUCCESS_LOG = "This is pdfTeX, Version 3.14\n(./main.tex\nOutput written on main.pdf.\n)";

const ERROR_LOG = [
  "This is pdfTeX, Version 3.14",
  "(./main.tex",
  "! Undefined control sequence.",
  "l.42 \\notacommand",
  "",
  "Your command was ignored.",
  ")",
].join("\n");

function setCompileState(overrides: Partial<ReturnType<typeof useCompileStore.getState>>) {
  useCompileStore.setState({
    status: "idle",
    phase: "idle",
    log: "",
    errors: [],
    diagnostics: null,
    pdfBytes: null,
    lastCompiledAt: null,
    compileTimeMs: null,
    autoCompile: false,
    ...overrides,
  } as unknown as ReturnType<typeof useCompileStore.getState>);
}

const REFERENCE_WARNING: PortLogDiagnostic = {
  severity: "warning",
  category: "undefined-reference",
  file: "./main.tex",
  line: 10,
  message: "Cannot find reference `fig:x`.",
};

const OVERFULL_BOX: PortLogDiagnostic = {
  severity: "typesetting",
  category: "overfull-box",
  file: "./main.tex",
  line: 21,
  message: "Overfull \\hbox (15.36pt too wide)",
};

const WARNING_LOG = [
  "(./main.tex",
  "LaTeX Warning: Reference `fig:x' on page 1 undefined on input line 10.",
  ")",
].join("\n");

describe("LogPane", () => {
  beforeEach(() => {
    openFileAndGotoLine.mockClear();
    parseLatexLogSpy.mockClear();
    useFilesStore.setState({ projectId: "p", activePath: "main.tex", mainDoc: "main.tex", tree: [] } as unknown as ReturnType<
      typeof useFilesStore.getState
    >);
  });

  it("keeps the backend and package diagnostic contracts identical", () => {
    expectTypeOf<PortLogDiagnostic>().toEqualTypeOf<LatexLogDiagnostic>();
  });

  it("renders grouped diagnostics from the store without parsing the log", () => {
    setCompileState({
      status: "error",
      log: WARNING_LOG,
      errors: [],
      diagnostics: [REFERENCE_WARNING, OVERFULL_BOX],
    });
    render(<LogPane />);
    expect(screen.getByText("Cannot find reference `fig:x`.")).toBeInTheDocument();
    expect(screen.getByText("Typesetting")).toBeInTheDocument();
    expect(parseLatexLogSpy).not.toHaveBeenCalled();
  });

  it("parses the finished log once when the backend sent no diagnostics", () => {
    setCompileState({ status: "error", log: WARNING_LOG, errors: [], diagnostics: null });
    render(<LogPane />);
    expect(screen.getByText("Cannot find reference `fig:x`.")).toBeInTheDocument();
    expect(parseLatexLogSpy).toHaveBeenCalledTimes(1);
    expect(parseLatexLogSpy).toHaveBeenCalledWith(WARNING_LOG, "main.tex");
    act(() => {
      useCompileStore.setState({ lastCompiledAt: 5 });
    });
    expect(parseLatexLogSpy).toHaveBeenCalledTimes(1);
  });

  it("does not parse the streaming log while a compile is running", () => {
    setCompileState({ status: "compiling", log: "(./main.tex", errors: [], diagnostics: null });
    render(<LogPane />);
    act(() => {
      useCompileStore.setState({ log: WARNING_LOG });
    });
    expect(parseLatexLogSpy).not.toHaveBeenCalled();
    expect(screen.queryByText("Cannot find reference `fig:x`.")).not.toBeInTheDocument();
    act(() => {
      useCompileStore.setState({ status: "error", diagnostics: [REFERENCE_WARNING] });
    });
    expect(screen.getByText("Cannot find reference `fig:x`.")).toBeInTheDocument();
    expect(parseLatexLogSpy).not.toHaveBeenCalled();
  });

  it("shows the raw log immediately for a successful compile with no errors", () => {
    setCompileState({ status: "success", log: SUCCESS_LOG, errors: [] });
    render(<LogPane />);
    expect(screen.getByText(/Output written on main\.pdf/)).toBeInTheDocument();
  });

  it("shows scroll-to-top and scroll-to-bottom buttons when the raw log is open", () => {
    setCompileState({ status: "success", log: SUCCESS_LOG, errors: [] });
    render(<LogPane />);
    expect(screen.getByLabelText("Scroll to top")).toBeInTheDocument();
    expect(screen.getByLabelText("Scroll to bottom")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Scroll to bottom"));
    fireEvent.click(screen.getByLabelText("Scroll to top"));
  });

  it("never scrolls the streaming log into the blank region below its content", async () => {
    setCompileState({ status: "compiling", log: "first chunk", errors: [] });
    render(<LogPane />);
    const box = screen.getByTestId("compile-log-scroll");
    let scrollTop = 0;
    Object.defineProperties(box, {
      clientHeight: { configurable: true, get: () => 400 },
      scrollHeight: { configurable: true, get: () => 1_200 },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      },
    });

    act(() => {
      useCompileStore.setState({ log: "first chunk\nsecond chunk" });
    });

    await waitFor(() => expect(scrollTop).toBe(800));
  });

  it("does not yank the viewport away when the user scrolls up during a compile", async () => {
    setCompileState({ status: "compiling", log: "first chunk", errors: [] });
    render(<LogPane />);
    const box = screen.getByTestId("compile-log-scroll");
    let scrollTop = 800;
    let scrollHeight = 1_200;
    Object.defineProperties(box, {
      clientHeight: { configurable: true, get: () => 400 },
      scrollHeight: { configurable: true, get: () => scrollHeight },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      },
    });

    scrollTop = 200;
    fireEvent.scroll(box);
    scrollHeight = 1_300;
    act(() => {
      useCompileStore.setState({ log: "first chunk\nsecond chunk" });
    });

    await waitFor(() => expect(scrollTop).toBe(200));
  });

  it("opens a finished compile with warnings at its cards, then follows the next compile's stream", async () => {
    setCompileState({ status: "compiling", log: "first chunk", errors: [] });
    render(<LogPane />);
    const box = screen.getByTestId("compile-log-scroll");
    let scrollTop = 0;
    Object.defineProperties(box, {
      clientHeight: { configurable: true, get: () => 400 },
      scrollHeight: { configurable: true, get: () => 1_200 },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      },
    });
    act(() => {
      useCompileStore.setState({ log: "first chunk\nsecond chunk" });
    });
    await waitFor(() => expect(scrollTop).toBe(800));

    act(() => {
      useCompileStore.setState({ status: "success", log: WARNING_LOG, diagnostics: [REFERENCE_WARNING] });
    });
    await waitFor(() => expect(scrollTop).toBe(0));
    expect(screen.getByText("Cannot find reference `fig:x`.")).toBeInTheDocument();

    act(() => {
      useCompileStore.setState({ status: "compiling", log: "next chunk", diagnostics: null });
    });
    await waitFor(() => expect(scrollTop).toBe(800));
  });

  it("shows an error card with the explanation, location, and a collapsed raw log by default when there are errors", () => {
    setCompileState({
      status: "error",
      log: ERROR_LOG,
      errors: [
        {
          line: 42,
          file: "main.tex",
          message: "Undefined control sequence.",
          kind: "error",
          explanation: "LaTeX does not recognize this command.",
        },
      ],
    });
    render(<LogPane />);
    expect(screen.getByText("LaTeX does not recognize this command.")).toBeInTheDocument();
    expect(screen.getByText("main.tex · line 42")).toBeInTheDocument();
    expect(screen.queryByText("This is pdfTeX, Version 3.14")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Raw logs"));
    expect(screen.getByText("This is pdfTeX, Version 3.14")).toBeInTheDocument();
  });

  it("expands the error card's raw excerpt by default and shows the offending line", () => {
    setCompileState({
      status: "error",
      log: ERROR_LOG,
      errors: [
        {
          line: 42,
          file: "main.tex",
          message: "Undefined control sequence.",
          kind: "error",
          explanation: "LaTeX does not recognize this command.",
          log_excerpt: "! Undefined control sequence.\nl.42 \\notacommand",
        },
      ],
    });
    render(<LogPane />);
    expect(screen.getByText(/\\notacommand/)).toBeInTheDocument();
  });

  it("jumps to the code location when the crosshair button is clicked", async () => {
    setCompileState({
      status: "error",
      log: ERROR_LOG,
      errors: [
        {
          line: 42,
          file: "main.tex",
          message: "Undefined control sequence.",
          kind: "error",
          explanation: "LaTeX does not recognize this command.",
        },
      ],
    });
    render(<LogPane />);
    fireEvent.click(screen.getByLabelText("Go to code location"));
    await waitFor(() => expect(openFileAndGotoLine).toHaveBeenCalledWith("main.tex", 42));
  });

  it("shows home paths in the log as ~ but copies the real log", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setDisplayHomes(["/Users/ada"]);
    const sty = "/Users/ada/.oleafly/tinytex/texmf-dist/tex/latex/base/article.cls";
    const log = [
      "This is pdfTeX, Version 3.14",
      `(./main.tex (${sty}`,
      "! Undefined control sequence.",
      "l.42 \\notacommand",
      "",
      "))",
    ].join("\n");
    setCompileState({
      status: "error",
      log,
      errors: [
        { line: 42, file: sty, message: `Undefined control sequence in ${sty}.`, kind: "error", explanation: null },
      ],
    });
    try {
      render(<LogPane />);
      fireEvent.click(screen.getByText("Raw logs"));
      const shown = "~/.oleafly/tinytex/texmf-dist/tex/latex/base/article.cls";
      expect(document.body.textContent).toContain(shown);
      expect(document.body.textContent).not.toContain("/Users/ada");
      fireEvent.click(screen.getByText("Copy log"));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith(log));
    } finally {
      resetDisplayHomes();
    }
  });

  it("clears the shown log and cards while the store keeps them for Preflight", async () => {
    const log = ERROR_LOG;
    setCompileState({
      status: "error",
      log,
      clearedLog: null,
      errors: [{ line: 42, file: "main.tex", message: "Undefined control sequence.", kind: "error", explanation: null }],
      diagnostics: [REFERENCE_WARNING],
    });
    render(<LogPane />);
    expect(screen.getByText("Undefined control sequence.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: editorCopy.log.clearAria }));

    expect(await screen.findByText(editorCopy.log.clearedTitle)).toBeInTheDocument();
    expect(screen.queryByText("Undefined control sequence.")).not.toBeInTheDocument();
    expect(screen.queryByText(REFERENCE_WARNING.message)).not.toBeInTheDocument();
    expect(screen.queryByTestId("compile-log-clear")).not.toBeInTheDocument();
    expect(useCompileStore.getState().log).toBe(log);
    expect(useCompileStore.getState().errors).toHaveLength(1);
  });

  it("shows a new log after Clear", () => {
    setCompileState({ status: "success", log: SUCCESS_LOG, clearedLog: SUCCESS_LOG });
    render(<LogPane />);
    expect(screen.getByText(editorCopy.log.clearedTitle)).toBeInTheDocument();

    act(() => useCompileStore.setState({ log: `${SUCCESS_LOG}\nnext run` }));

    expect(screen.queryByText(editorCopy.log.clearedTitle)).not.toBeInTheDocument();
    expect(screen.getByTestId("compile-log-clear")).toBeInTheDocument();
  });

  it("offers no Clear while a compile is running", () => {
    setCompileState({ status: "compiling", log: "running", clearedLog: null });
    render(<LogPane />);
    expect(screen.getByRole("button", { name: editorCopy.log.clearAria })).toBeDisabled();
  });

  it("sends Clear to the main window from the detached window and honours its answer", () => {
    const view = renderInPreviewWindow(<LogPane />, { log: SUCCESS_LOG, status: "success", mainDoc: "main.tex" });

    fireEvent.click(screen.getByRole("button", { name: editorCopy.log.clearAria }));
    expect(view.host.send).toHaveBeenCalledExactlyOnceWith({ action: "clear-log" });

    view.update({ logCleared: true });
    expect(screen.getByText(editorCopy.log.clearedTitle)).toBeInTheDocument();
  });

  it("still shows Copy log (on the raw logs section) for a failed compile", () => {
    setCompileState({
      status: "error",
      log: ERROR_LOG,
      errors: [
        { line: 42, file: "main.tex", message: "Undefined control sequence.", kind: "error", explanation: null },
      ],
    });
    render(<LogPane />);
    expect(screen.getByText("Copy log")).toBeInTheDocument();
  });

  it("copies an individual error's text when its copy button is clicked", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setCompileState({
      status: "error",
      log: ERROR_LOG,
      errors: [
        {
          line: 42,
          file: "main.tex",
          message: "Undefined control sequence.",
          kind: "error",
          explanation: "LaTeX does not recognize this command.",
        },
      ],
    });
    render(<LogPane />);
    fireEvent.click(screen.getByLabelText("Copy error"));
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0][0]).toContain("LaTeX does not recognize this command.");
  });

  it("shows one card for a LaTeX or package error that both parsers report", () => {
    const diagnostic = (line: number | null, message: string): PortLogDiagnostic => ({
      severity: "error",
      category: "error",
      file: "./main.tex",
      line,
      message,
    });
    setCompileState({
      status: "error",
      log: SUCCESS_LOG,
      errors: [
        {
          line: 4,
          file: "main.tex",
          message: "LaTeX Error: \\begin{itemize} on input line 2 ended by \\end{enumerate}.",
          kind: "error",
          explanation: null,
        },
        {
          line: 7,
          file: "main.tex",
          message: "Package babel Error: Unknown option `xyz'.",
          kind: "error",
          explanation: null,
        },
        { line: 9, file: "main.tex", message: "Undefined control sequence.", kind: "error", explanation: null },
      ],
      diagnostics: [
        diagnostic(4, "\\begin{itemize} on input line 2 ended by \\end{enumerate}."),
        diagnostic(null, "Package babel: Unknown option `xyz'."),
        diagnostic(12, "Undefined control sequence."),
      ],
    });
    const { container } = render(<LogPane />);
    const text = container.textContent ?? "";
    expect(text.split("ended by").length - 1).toBe(1);
    expect(text.split("Unknown option").length - 1).toBe(1);
    expect(text.split("Undefined control sequence").length - 1).toBe(2);
  });
});

describe("LogPane with Typst diagnostics", () => {
  const TYPST_LOG = [
    "error: unknown variable: foo",
    "  ┌─ chapters/intro.typ:3:7",
    "  │",
    "3 │ Hello #foo world.",
    "  │        ^^^",
    "",
  ].join("\n");

  const typstError = {
    line: 3,
    file: "chapters/intro.typ",
    message: "unknown variable: foo",
    kind: "error",
    explanation: "Typst does not know this name.",
    column: 8,
    end_column: 11,
    source_line: "Hello #foo world.",
    hints: [
      "if you meant to display multiple letters as is, try adding spaces between each letter: `f o o`",
      "or if you meant to display this as text, try placing it in quotes: `\"foo\"`",
    ],
  };
  const typstLabel = {
    line: 1,
    file: "main.typ",
    message: "label `<intro>` does not exist in the document",
    kind: "error",
    explanation: "Nothing in the document has this label.",
    column: 5,
    end_column: 11,
    source_line: "See @intro.",
  };
  const typstWarning = {
    line: 2,
    file: "main.typ",
    message: "unknown font family: nosuchfont",
    kind: "warning",
    explanation: "Typst cannot find this font.",
    column: 17,
    end_column: 29,
    source_line: '#set text(font: "NoSuchFont")',
  };
  const structured: PortLogDiagnostic[] = [
    { severity: "error", category: "error", file: "chapters/intro.typ", line: 3, message: typstError.message },
    { severity: "error", category: "undefined-reference", file: "main.typ", line: 1, message: typstLabel.message },
    { severity: "warning", category: "package-warning", file: "main.typ", line: 2, message: typstWarning.message },
  ];

  beforeEach(() => {
    openFileAndGotoLine.mockClear();
    parseLatexLogSpy.mockClear();
    useFilesStore.setState({ projectId: "p", activePath: "main.typ", mainDoc: "main.typ", tree: [] } as unknown as ReturnType<
      typeof useFilesStore.getState
    >);
  });

  it("shows the source line with a caret under the span, then the hints", async () => {
    setCompileState({ status: "error", log: TYPST_LOG, errors: [typstError], diagnostics: [structured[0]] });
    render(<LogPane />);
    const [excerpt] = await screen.findAllByTestId("compile-error-excerpt");
    expect(excerpt.textContent).toContain("Hello #foo world.");
    const caret = excerpt.querySelector("[data-caret]");
    expect(caret?.textContent).toBe("^^^");
    expect(caret?.previousElementSibling?.textContent).toBe("Hello #");
    expect(screen.getByText(/try adding spaces between each letter/)).toBeInTheDocument();
    expect(screen.getByText(/try placing it in quotes/)).toBeInTheDocument();
    expect(screen.getByText("chapters/intro.typ · line 3, column 8")).toBeInTheDocument();
  });

  it("opens the exact line and column of a Typst error", async () => {
    setCompileState({ status: "error", log: TYPST_LOG, errors: [typstError], diagnostics: [structured[0]] });
    render(<LogPane />);
    fireEvent.click(screen.getByLabelText("Go to code location"));
    await waitFor(() => expect(openFileAndGotoLine).toHaveBeenCalledWith("chapters/intro.typ", 3, 8));
  });

  it("summarizes errors, warnings and unresolved references and shows each diagnostic once", async () => {
    setCompileState({
      status: "error",
      log: TYPST_LOG,
      errors: [typstError, typstLabel, typstWarning],
      diagnostics: structured,
    });
    const { container } = render(<LogPane />);
    const summary = await screen.findByTestId("compile-log-summary");
    expect(summary.textContent).toContain("2 errors");
    expect(summary.textContent).toContain("1 warning");
    expect(summary.textContent).toContain("1 unresolved reference");
    const text = container.textContent ?? "";
    expect(text.split("Typst cannot find this font.").length - 1).toBe(1);
    expect(text.split("unknown font family").length - 1).toBe(0);
    expect(text.split("Nothing in the document has this label.").length - 1).toBe(1);
  });

  it("copies the excerpt and the hints with the error", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    setCompileState({ status: "error", log: TYPST_LOG, errors: [typstError], diagnostics: [structured[0]] });
    render(<LogPane />);
    fireEvent.click(screen.getByLabelText("Copy error"));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("3 | Hello #foo world.");
    expect(copied).toContain("  |        ^^^");
    expect(copied).toContain("Hint: if you meant to display multiple letters as is");
  });

  it("folds missing characters into one group behind the warning card", async () => {
    const glyph = (message: string): LatexLogDiagnostic => ({
      severity: "warning",
      category: "missing-character",
      file: "./main.tex",
      line: null,
      message,
    });
    setCompileState({
      status: "success",
      log: "(./main.tex\n)",
      errors: [
        {
          line: null,
          file: "main.tex",
          message: "2 characters are missing from the PDF",
          kind: "warning",
          explanation: "2 Hangul characters are missing from the PDF.",
          hints: ["\\usepackage{kotex}"],
          code: "tex.missing_characters_cjk",
        },
      ],
      diagnostics: [
        glyph("Missing character: There is no ㄱ (U+3131) in font [lmroman10-regular]:mapping=tex-text;!"),
        glyph("Missing character: There is no ㅊ (U+314A) in font [lmroman10-regular]:mapping=tex-text;!"),
        glyph('Missing character: There is no r ("72) in font nullfont!'),
      ],
    });
    render(<LogPane />);
    const summary = await screen.findByTestId("compile-log-summary");
    expect(summary.textContent).toContain("1 warning");
    expect(screen.getByText("2 Hangul characters are missing from the PDF.")).toBeInTheDocument();
    expect(screen.queryByText(/There is no ㄱ/)).not.toBeInTheDocument();
    const group = screen.getByRole("button", { name: /Missing characters/ });
    expect(group).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /Info/ })).toHaveTextContent("1");
    fireEvent.click(group);
    expect(await screen.findByText(/There is no ㄱ/)).toBeInTheDocument();
    expect(screen.queryByText(/nullfont/)).not.toBeInTheDocument();
  });

  it("does not run the LaTeX log parser over a Typst log", () => {
    setCompileState({ status: "error", log: TYPST_LOG, errors: [typstError], diagnostics: null });
    render(<LogPane />);
    expect(parseLatexLogSpy).not.toHaveBeenCalled();
  });
});
