// @vitest-environment jsdom
import { Profiler } from "react";
import { setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ProofreadingDiagnostic } from "@oleafly/editor";
import { attachProofreadingCard } from "@oleafly/editor/diagnostic-card";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/compile-preview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/compile-preview")>()),
  showCompileLog: vi.fn(),
  showCompileOptions: vi.fn(),
}));
const openProjectLocation = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/open-location", () => ({ openProjectLocation }));
const attention = vi.hoisted(() => ({ wanted: false }));
const visualEditor = vi.hoisted(() => ({ editor: null as object | null, reveal: vi.fn((_editor: object, _wanted: (kind: string) => boolean) => false) }));
vi.mock("@/components/editor/wysiwyg/controller", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/editor/wysiwyg/controller")>()),
  getWysiwygEditor: () => visualEditor.editor,
}));
vi.mock("@/components/editor/wysiwyg/proofreading", () => ({ revealNextVisualIssue: visualEditor.reveal }));
vi.mock("@/components/editor/ProjectInfo", () => ({
  ProjectInfoPanel: ({ surface }: { surface: string }) => <p data-testid="project-info-panel">{surface}</p>,
  useProjectInfoAttention: () => attention.wanted,
}));
vi.mock("@/components/ui/toolbar-overflow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/toolbar-overflow")>();
  return { ...actual, useToolbarFit: vi.fn(actual.useToolbarFit) };
});

import { setEditorView } from "@/components/editor/cm/controller";
import { cursorSignalExtension } from "@/components/editor/cm/cursor-signal";
import { textWidth } from "@/components/ui/text-width";
import { useToolbarFit } from "@/components/ui/toolbar-overflow";
import { LIVE_PAGES_OFF, useLivePagesStore } from "@/features/live-pages/store";
import { LATEX_ENGINE, UNKNOWN_ENGINE } from "@/lib/document-engine";
import { showCompileLog, showCompileOptions } from "@/lib/compile-preview";
import type { CompileError } from "@/lib/tauri";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useGoToLineStore } from "@/store/go-to-line";
import { useProjectInfoPanelStore } from "@/store/project-info-panel";
import { useProofreadingStore } from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import { StatusLine } from "./StatusLine";

const PATH = "chapter.tex";
const PROJECT = "project";
const LINE = '[data-testid="editor-status-line"]';
const DOC = Array.from({ length: 342 }, () => Array.from({ length: 10 }, () => "word").join(" ")).join("\n");
const bar = { width: 0 };
const fit = vi.mocked(useToolbarFit);
let view: EditorView | null = null;

function card(kind: "error" | "warning", index: number): CompileError {
  return { kind, message: `${kind} ${index}`, line: index, file: PATH, explanation: null };
}

function cards(errors: number, warnings: number): CompileError[] {
  return [
    ...Array.from({ length: errors }, (_, index) => card("error", index)),
    ...Array.from({ length: warnings }, (_, index) => card("warning", index)),
  ];
}

function finding(source: "hunspell" | "harper", index: number): ProofreadingDiagnostic {
  return {
    from: index * 5,
    to: index * 5 + 4,
    message: "finding",
    kind: source === "hunspell" ? "Spelling" : "Repetition",
    source,
    word: "word",
    suggestions: [],
    rule: null,
  };
}

function proofread(spelling: number, style: number, path = PATH, phase: "ready" | "idle" = "ready") {
  const diagnostics = [
    ...Array.from({ length: spelling }, (_, index) => finding("hunspell", index)),
    ...Array.from({ length: style }, (_, index) => finding("harper", spelling + index)),
  ];
  useProofreadingStore.setState({
    source: {
      phase,
      identity: { projectId: PROJECT, path, revision: 1, requestGeneration: 1, surface: "source" },
      message: null,
      diagnosticCount: diagnostics.length,
      diagnostics,
      truncated: false,
      activeDictionaryLocale: null,
      retryable: true,
    },
  });
}

function openEditor(doc = DOC) {
  view = new EditorView({
    state: EditorState.create({ doc, extensions: [cursorSignalExtension(), EditorState.allowMultipleSelections.of(true)] }),
    parent: document.body,
  });
  setEditorView(view);
  return view;
}

function editor(): EditorView {
  if (!view) throw new Error("no editor");
  return view;
}

function line(): HTMLElement {
  const element = document.querySelector<HTMLElement>(LINE);
  if (!element) throw new Error("no status line");
  return element;
}

function item(name: string | RegExp): HTMLElement {
  return within(line()).getByRole("button", { name });
}

function moveCaret(anchor: number, head = anchor) {
  act(() => {
    editor().dispatch({ selection: { anchor, head } });
  });
}

async function wordsShown(text: string) {
  await waitFor(() => expect(line()).toHaveTextContent(text), { timeout: 3_000 });
}

async function wordsCounted() {
  await waitFor(() => expect(fit.mock.lastCall?.[0].map((control) => control.id)).toContain("words"));
}

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches(LINE) ? bar.width : Reflect.get(Element.prototype, "clientWidth", this);
    },
  });
});

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

beforeEach(() => {
  bar.width = 0;
  openEditor();
  useFilesStore.setState({
    projectId: PROJECT,
    activePath: PATH,
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    files: { [PATH]: { content: DOC, dirty: false } },
  });
  useSettingsStore.setState({ editorTabSize: 4, spellcheck: true, harper: true, openSettingsAt: vi.fn() });
  useCompileStore.setState({ status: "success", log: "log", clearedLog: null, errors: cards(2, 5), diagnostics: [] });
  useGoToLineStore.setState({ open: false });
  useProjectInfoPanelStore.getState().close();
  attention.wanted = false;
  visualEditor.editor = null;
  visualEditor.reveal.mockReturnValue(false);
  proofread(3, 2);
  vi.clearAllMocks();
});

afterEach(() => {
  setEditorView(null);
  view?.destroy();
  view = null;
});

describe("StatusLine items", () => {
  it("links to dictionaries and calls out a missing language for the current file", async () => {
    const source = { ...useProofreadingStore.getState().source, activeDictionaryLocale: "en_GB" };
    useProofreadingStore.setState({ source });
    render(<StatusLine />);
    expect(item("Spell-check language · en_GB")).toHaveTextContent("en_GB");
    act(() => useProofreadingStore.setState({
      source: { ...source, phase: "partial", missingDictionaryLocales: ["ca_ES"] },
    }));
    await userEvent.click(item("ca_ES (not downloaded)"));
    expect(useSettingsStore.getState().openSettingsAt).toHaveBeenCalledWith("dictionary");
  });

  it("shows where the caret is, the problems, the words and the file's facts in three columns", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");

    const position = item("Line 1, column 1");
    expect(position).toHaveTextContent(/^Ln 1, Col 1$/);
    expect(item("2 errors, 5 warnings, and 0 info messages")).toHaveTextContent("250");
    expect(item("3 spelling issues")).toHaveTextContent(/^Spelling 3$/);
    expect(item("2 grammar or style issues")).toHaveTextContent(/^Proofreading 2$/);
    expect(item("LaTeX")).toBeInTheDocument();
    expect(item("Spaces: 4")).toBeInTheDocument();
    expect(within(line()).getByText("UTF-8")).toBeInTheDocument();
    expect(within(line()).queryByRole("button", { name: "UTF-8" })).toBeNull();
    expect(within(line()).queryByRole("button", { name: "More" })).toBeNull();

    const order = [...line().children].map((child) => child.textContent || "|");
    expect(order).toEqual(["Ln 1, Col 1", "250", "|", "3,420 words", "Spelling 3", "Proofreading 2", "|", "LaTeX", "Spaces: 4", "UTF-8"]);
  });

  it("shows the numbers in the foreground colour with even digits", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");
    for (const number of within(item("Line 1, column 1")).getAllByText("1")) {
      expect(number).toHaveClass("tabular-nums", "text-foreground");
    }
    expect(within(item("3 spelling issues")).getByText("3")).toHaveClass("tabular-nums", "text-foreground");
  });

  it("follows the caret, and a selection leaves the word count as it is", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");

    moveCaret(DOC.indexOf("\n") + 3);
    expect(item("Line 2, column 3")).toHaveTextContent(/^Ln 2, Col 3$/);

    moveCaret(0, 9);
    expect(item("Line 1, column 10")).toHaveTextContent(/^Ln 1, Col 10$/);
    expect(item("3,420 words")).toHaveTextContent(/^3,420 words$/);

    moveCaret(0, 1);
    expect(item("Line 1, column 2")).toHaveTextContent(/^Ln 1, Col 2$/);
  });

  it("says there are no problems with a green check when the last compile was clean", () => {
    useCompileStore.setState({ errors: [] });
    render(<StatusLine />);
    const clean = item("0 problems");
    expect(clean).toHaveTextContent("0 problems");
    expect(clean.querySelector("svg")).toHaveClass("text-success");
  });

  it("tints only the counts that are not zero", () => {
    useCompileStore.setState({ errors: cards(1, 0) });
    render(<StatusLine />);
    const [errors, warnings, info] = item("1 error, 0 warnings, and 0 info messages").querySelectorAll("svg");
    expect(errors).toHaveClass("text-red-500");
    expect(warnings).not.toHaveClass("text-amber-500");
    expect(info).not.toHaveClass("text-sky-500");
  });

  it("counts a failed compile that reported nothing as one error", () => {
    useCompileStore.setState({ status: "error", errors: [] });
    render(<StatusLine />);
    expect(item("1 error, 0 warnings, and 0 info messages")).toBeInTheDocument();
  });

  it("keeps the last counts while a compile runs", () => {
    render(<StatusLine />);
    act(() => useCompileStore.setState({ status: "compiling", log: "", errors: [] }));
    expect(item("2 errors, 5 warnings, and 0 info messages")).toBeInTheDocument();
    act(() => useCompileStore.setState({ status: "success", log: "done", errors: cards(0, 1) }));
    expect(item("0 errors, 1 warning, and 0 info messages")).toBeInTheDocument();
  });

  it("counts nothing before the first compile and after the log is cleared", () => {
    useCompileStore.setState({ status: "compiling", log: "" });
    const { unmount } = render(<StatusLine />);
    expect(item("0 problems")).toBeInTheDocument();
    unmount();

    useCompileStore.setState({ status: "success", log: "log", clearedLog: "log" });
    render(<StatusLine />);
    expect(item("0 problems")).toBeInTheDocument();
  });

  it("leaves spelling and proofreading out when they have nothing to report or are off", () => {
    proofread(0, 0);
    const { rerender } = render(<StatusLine />);
    expect(within(line()).queryByRole("button", { name: /spelling issue/ })).toBeNull();
    expect(within(line()).queryByRole("button", { name: /grammar or style/ })).toBeNull();

    act(() => {
      proofread(3, 2);
      useSettingsStore.setState({ spellcheck: false, harper: false });
    });
    rerender(<StatusLine />);
    expect(within(line()).queryByRole("button", { name: /spelling issue/ })).toBeNull();
    expect(within(line()).queryByRole("button", { name: /grammar or style/ })).toBeNull();

    act(() => useSettingsStore.setState({ harper: true }));
    expect(within(line()).queryByRole("button", { name: /spelling issue/ })).toBeNull();
    expect(item("2 grammar or style issues")).toBeInTheDocument();
  });

  it("ignores proofreading results that belong to another file or are not current", () => {
    proofread(3, 2, "other.tex");
    const { rerender } = render(<StatusLine />);
    expect(within(line()).queryByRole("button", { name: /spelling issue/ })).toBeNull();
    act(() => proofread(3, 2, PATH, "idle"));
    rerender(<StatusLine />);
    expect(within(line()).queryByRole("button", { name: /spelling issue/ })).toBeNull();
  });

  it("leaves the writing items out for a file that is not prose", async () => {
    useFilesStore.setState({ activePath: "refs.bib", files: { "refs.bib": { content: "@book{a, title={One two}}", dirty: false } } });
    proofread(3, 2, "refs.bib");
    render(<StatusLine />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(within(line()).queryByRole("button", { name: /words?$/ })).toBeNull();
    expect(within(line()).queryByRole("button", { name: /spelling issue/ })).toBeNull();
    expect(item("Spaces: 4")).toBeInTheDocument();
  });

  it("shows the engine once it is known, with its label as the engine gives it", () => {
    useFilesStore.setState({ engine: UNKNOWN_ENGINE, engineLoaded: false });
    const { rerender } = render(<StatusLine />);
    expect(within(line()).queryByRole("button", { name: "Unknown" })).toBeNull();

    act(() =>
      useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "markdown", label: "Markdown (Pandoc)" }, engineLoaded: true }),
    );
    rerender(<StatusLine />);
    expect(item("Markdown (Pandoc)")).toBeInTheDocument();

    act(() => useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "latexmk", label: "LaTeX (latexmk)", tex_flavor: "xelatex" } }));
    rerender(<StatusLine />);
    expect(item("XeLaTeX")).toBeInTheDocument();
  });

  it("leaves out the position and the spaces in Markdown visual mode", async () => {
    useFilesStore.setState({ activePath: "notes.md", files: { "notes.md": { content: "One two three", dirty: false } } });
    render(<StatusLine visual />);
    await wordsShown("3 words");
    expect(within(line()).queryByRole("button", { name: /^Line / })).toBeNull();
    expect(within(line()).queryByRole("button", { name: /^Spaces/ })).toBeNull();
    expect(item("2 errors, 5 warnings, and 0 info messages")).toBeInTheDocument();
    expect(item("LaTeX")).toBeInTheDocument();
    expect(within(line()).getByText("UTF-8")).toBeInTheDocument();
  });

  it("is never read out while the caret moves and draws no outlines or rings", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");
    expect(line().querySelector("[aria-live], [role=status], [role=log]")).toBeNull();
    expect(line().getAttribute("aria-label")).toBe("Editor status");
    expect(line().outerHTML).not.toMatch(/\b(?:outline|ring)-/);
  });
});

describe("StatusLine clicks", () => {
  it("counts the errors on the live pages while they are on screen, and goes to the first one", async () => {
    const user = userEvent.setup();
    const problem = { severity: "error" as const, path: "main.tex", line: 7, message: "Undefined control sequence." };
    useLivePagesStore.setState({ shown: true, status: "ready", problems: [problem, { ...problem, severity: "warning" }] });
    render(<StatusLine />);
    await user.click(item("1 error, 5 warnings, and 0 info messages"));
    await waitFor(() => expect(openProjectLocation).toHaveBeenCalledWith({ path: "main.tex", line: 7 }));
    expect(showCompileLog).not.toHaveBeenCalled();
    act(() => useLivePagesStore.setState(LIVE_PAGES_OFF));
    expect(item("2 errors, 5 warnings, and 0 info messages")).toBeInTheDocument();
  });

  it("opens the compile log from the problem counts and the compile options from the engine", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await user.click(item("2 errors, 5 warnings, and 0 info messages"));
    expect(showCompileLog).toHaveBeenCalledTimes(1);
    await user.click(item("LaTeX"));
    expect(showCompileOptions).toHaveBeenCalledTimes(1);
  });

  it("opens and closes Go to line from the position without taking focus from the editor", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    editor().focus();
    const position = item("Line 1, column 1");
    expect(position).toHaveAttribute("aria-expanded", "false");
    expect(position).toHaveAttribute("aria-haspopup", "dialog");

    await user.click(position);
    expect(useGoToLineStore.getState().open).toBe(true);
    expect(position).toHaveAttribute("aria-expanded", "true");
    expect(editor().hasFocus).toBe(true);

    await user.click(position);
    expect(useGoToLineStore.getState().open).toBe(false);
  });

  it("selects the next spelling or style issue in the editor", async () => {
    const user = userEvent.setup();
    act(() => {
      editor().dispatch(
        setDiagnostics(editor().state, [
          attachProofreadingCard({ from: 5, to: 9, severity: "warning", message: "s" }, { word: "word", suggestions: [], ignores: [], kind: "Spelling" }),
          attachProofreadingCard({ from: 15, to: 19, severity: "warning", message: "g" }, { word: "word", suggestions: [], ignores: [], kind: "Repetition" }),
        ]),
      );
    });
    render(<StatusLine />);

    await user.click(item("3 spelling issues"));
    expect(editor().state.selection.main).toMatchObject({ from: 5, to: 9 });
    await user.click(item("2 grammar or style issues"));
    expect(editor().state.selection.main).toMatchObject({ from: 15, to: 19 });
    expect(useSettingsStore.getState().openSettingsAt).not.toHaveBeenCalled();
  });

  it("opens the spelling settings when the editor has no issue to go to", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await user.click(item("3 spelling issues"));
    expect(useSettingsStore.getState().openSettingsAt).toHaveBeenCalledWith("general");
  });

  it("does not reach into the hidden source editor in visual mode", async () => {
    const user = userEvent.setup();
    useFilesStore.setState({ activePath: "notes.md", files: { "notes.md": { content: "One two", dirty: false } } });
    useProofreadingStore.setState({ visual: { ...useProofreadingStore.getState().source, identity: { projectId: PROJECT, path: "notes.md", revision: 1, requestGeneration: 1, surface: "visual" } } });
    act(() => {
      editor().dispatch(
        setDiagnostics(editor().state, [
          attachProofreadingCard({ from: 5, to: 9, severity: "warning", message: "s" }, { word: "word", suggestions: [], ignores: [], kind: "Spelling" }),
        ]),
      );
    });
    render(<StatusLine visual />);
    await user.click(item("3 spelling issues"));
    expect(editor().state.selection.main.head).toBe(0);
    await waitFor(() => expect(useSettingsStore.getState().openSettingsAt).toHaveBeenCalledWith("general"));
  });

  it("goes to the next spelling or style issue in the visual editor", async () => {
    const user = userEvent.setup();
    useFilesStore.setState({ activePath: "notes.md", files: { "notes.md": { content: "One two", dirty: false } } });
    useProofreadingStore.setState({ visual: { ...useProofreadingStore.getState().source, identity: { projectId: PROJECT, path: "notes.md", revision: 1, requestGeneration: 1, surface: "visual" } } });
    visualEditor.editor = {};
    visualEditor.reveal.mockReturnValue(true);
    render(<StatusLine visual />);

    await user.click(item("3 spelling issues"));
    await waitFor(() => expect(visualEditor.reveal).toHaveBeenCalledTimes(1));
    const [shown, wanted] = visualEditor.reveal.mock.calls[0];
    expect(shown).toBe(visualEditor.editor);
    expect(wanted("Spelling")).toBe(true);
    expect(wanted("Repetition")).toBe(false);
    expect(editor().state.selection.main.head).toBe(0);
    expect(useSettingsStore.getState().openSettingsAt).not.toHaveBeenCalled();
  });

  it("sets the indent size from a small menu and gives focus back to the editor", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await user.click(item("Spaces: 4"));

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Indent size")).toBeInTheDocument();
    const choices = within(menu).getAllByRole("menuitemcheckbox");
    expect(choices.map((choice) => choice.textContent)).toEqual(["2 spaces", "4 spaces", "8 spaces"]);
    expect(choices.map((choice) => choice.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(menu.className).toMatch(/\bbg-surface-raised/);

    await user.click(choices[2]);
    expect(useSettingsStore.getState().editorTabSize).toBe(8);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(editor().hasFocus).toBe(true);
    expect(item("Spaces: 8")).toBeInTheDocument();
  });

  it("explains the encoding in a tooltip", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await user.hover(within(line()).getByText("UTF-8"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Files are read and written as UTF-8");
  });

  it("opens the project info above the words", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await wordsShown("3,420 words");
    const words = item("3,420 words");
    expect(words).toHaveAttribute("aria-haspopup", "dialog");

    await user.click(words);
    expect(useProjectInfoPanelStore.getState().open).toBe(true);
    const dialog = await screen.findByRole("dialog", { name: "Project info" });
    expect(within(dialog).getByTestId("project-info-panel")).toHaveTextContent("source");
    expect(dialog).toHaveAttribute("data-glass");
    expect(words).toHaveAttribute("aria-expanded", "true");

    await user.click(words);
    expect(useProjectInfoPanelStore.getState().open).toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("marks the words while the project info needs attention", async () => {
    attention.wanted = true;
    render(<StatusLine />);
    await wordsShown("3,420 words");
    expect(within(item("3,420 words")).getByTestId("project-info-setup-marker")).toBeInTheDocument();
  });

  it("closes the project info with Escape and puts focus back on the words", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await wordsShown("3,420 words");
    const words = item("3,420 words");
    await user.click(words);
    await screen.findByRole("dialog", { name: "Project info" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(useProjectInfoPanelStore.getState().open).toBe(false);
    expect(words).toHaveFocus();
  });

  it("does not open the word count modal", async () => {
    const user = userEvent.setup();
    render(<StatusLine />);
    await wordsShown("3,420 words");
    await user.click(item("3,420 words"));
    expect(useSettingsStore.getState().wordCountOpen).toBe(false);
  });
});

const FRAME = 2 * (8 + 8 + 2);
const GAP = 2;
const MORE = 22;
const DECLARED: Readonly<Record<string, number>> = {
  position: 12 + textWidth("Ln 999, Col 999"),
  problems: 12 + 16 + 3 * (16 + textWidth("2")),
  words: 12 + textWidth("3,420 words"),
  spelling: 12 + textWidth("Spelling 3"),
  proofreading: 12 + textWidth("Proofreading 2"),
  engine: 12 + textWidth("LaTeX"),
  spaces: 12 + textWidth("Spaces: 4"),
  encoding: 12 + textWidth("UTF-8"),
};
const FOLD_ORDER = ["position", "problems", "words", "spelling", "proofreading", "engine", "spaces", "encoding"];

function used(ids: readonly string[]): number {
  const items = ids.reduce((sum, id) => sum + DECLARED[id], 0) + GAP * Math.max(0, ids.length - 1);
  const more = ids.length < FOLD_ORDER.length ? (ids.length > 0 ? GAP : 0) + MORE : 0;
  return FRAME + items + more;
}

function shownItems(): string[] {
  const names: Record<string, RegExp> = {
    position: /^Line /,
    problems: /errors?, /,
    words: /words$/,
    spelling: /spelling issues$/,
    proofreading: /grammar or style issues$/,
    engine: /^LaTeX$/,
    spaces: /^Spaces/,
  };
  const found = FOLD_ORDER.filter((id) =>
    id === "encoding"
      ? within(line()).queryByText("UTF-8") !== null
      : within(line()).queryAllByRole("button", { name: names[id] }).length > 0,
  );
  return found;
}

async function renderAt(width: number) {
  bar.width = width;
  render(<StatusLine />);
  await wordsCounted();
}

describe("StatusLine in a narrow pane", () => {
  it("keeps everything on the line while there is room", async () => {
    await renderAt(900);
    expect(shownItems()).toEqual(FOLD_ORDER);
    expect(used(FOLD_ORDER)).toBeLessThanOrEqual(900);
    expect(within(line()).queryByRole("button", { name: "More" })).toBeNull();
  });

  it("moves into More only what does not fit at 560 px", async () => {
    await renderAt(560);
    const shown = shownItems();
    expect(shown).toEqual(["position", "problems", "words", "spelling", "proofreading"]);
    expect(used(shown)).toBeLessThanOrEqual(560);
    expect(used(FOLD_ORDER.slice(0, shown.length + 1))).toBeGreaterThan(560);

    const user = userEvent.setup();
    await user.click(item("More"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "LaTeX" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Spaces: 4" })).toBeInTheDocument();
    expect(within(menu).getByText("Files are read and written as UTF-8")).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Proofreading 2" })).toBeNull();
    expect(menu.className).toMatch(/\bbg-surface-raised/);
  });

  it("keeps the position and the problems longest, with More at the end", async () => {
    await renderAt(336);
    const shown = shownItems();
    expect(shown).toEqual(["position", "problems"]);
    expect(used(shown)).toBeLessThanOrEqual(336);
    expect(used(FOLD_ORDER.slice(0, 3))).toBeGreaterThan(336);
    expect(within(line().lastElementChild as HTMLElement).getByRole("button", { name: "More" })).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(item("More"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((entry) => entry.textContent)).toEqual([
      "3,420 words",
      "Spelling 3",
      "Proofreading 2",
      "LaTeX",
      "Spaces: 4",
    ]);
  });

  it("folds in order from encoding to words as the pane narrows", async () => {
    const steps: string[][] = [];
    for (const width of [682, 681, 637, 585, 539, 450, 355, 269]) {
      bar.width = width;
      const { unmount } = render(<StatusLine />);
      await wordsCounted();
      steps.push(shownItems());
      unmount();
    }
    expect(steps.map((step) => step.length)).toEqual([8, 7, 6, 5, 5, 4, 3, 2]);
    for (const step of steps) expect(step).toEqual(FOLD_ORDER.slice(0, step.length));
  });

  it("runs the More menu's items like the line's own", async () => {
    const user = userEvent.setup();
    await renderAt(269);
    await user.click(item("More"));
    await user.click(await screen.findByRole("menuitem", { name: "LaTeX" }));
    expect(showCompileOptions).toHaveBeenCalledTimes(1);

    await user.click(item("More"));
    await user.click(await screen.findByRole("menuitem", { name: "3,420 words" }));
    expect(useProjectInfoPanelStore.getState().open).toBe(true);
    expect(await screen.findByRole("dialog", { name: "Project info" })).toBeInTheDocument();
  });

  it("opens Go to line from the More menu when the position is folded", async () => {
    const user = userEvent.setup();
    useCompileStore.setState({ errors: [] });
    useSettingsStore.setState({ spellcheck: false, harper: false });
    await renderAt(100);
    expect(shownItems()).toEqual([]);
    await user.click(item("More"));
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "Line 1, column 1" }));
    expect(useGoToLineStore.getState().open).toBe(true);
    await user.click(item("More"));
    await user.click(await screen.findByRole("menuitem", { name: "0 problems" }));
    expect(showCompileLog).toHaveBeenCalledTimes(1);
  });
});

describe("StatusLine render cost", () => {
  it("re-renders only the position while the caret moves and the text changes", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");
    fit.mockClear();

    moveCaret(25);
    moveCaret(DOC.indexOf("\n") + 1);
    moveCaret(0);
    act(() => {
      editor().dispatch({ changes: { from: 0, insert: "x" }, selection: { anchor: 1 } });
      useFilesStore.setState({ files: { [PATH]: { content: editor().state.doc.toString(), dirty: true } } });
    });

    expect(item("Line 1, column 2")).toBeInTheDocument();
    expect(fit).not.toHaveBeenCalled();
  });

  it("commits once per caret move", async () => {
    let commits = 0;
    render(
      <Profiler id="status" onRender={() => { commits += 1; }}>
        <StatusLine />
      </Profiler>,
    );
    await wordsShown("3,420 words");
    commits = 0;
    moveCaret(3);
    moveCaret(4);
    expect(commits).toBe(2);
  });

  it("renders the whole line again only when the position needs more room", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");
    act(() => {
      editor().dispatch({ changes: { from: 0, insert: "x".repeat(1_500) } });
    });
    fit.mockClear();

    moveCaret(1_234);
    expect(fit).toHaveBeenCalled();
    fit.mockClear();
    moveCaret(1_100);
    expect(fit).not.toHaveBeenCalled();
  });

  it("reserves the widest position of the file so the items beside it stay put", async () => {
    render(<StatusLine />);
    await wordsShown("3,420 words");
    const position = item("Line 1, column 1");
    expect(position.style.minWidth).toBe(`${(12 + textWidth("Ln 999, Col 999")) / 16}rem`);
    moveCaret(DOC.length);
    expect(item(/^Line 342, column 50$/).style.minWidth).toBe(`${(12 + textWidth("Ln 999, Col 999")) / 16}rem`);
  });

  it("keeps its layout to itself with a set height, so a caret move does not lay out the editor around it", () => {
    render(<StatusLine />);
    expect(line()).toHaveClass("contain-strict", "h-6.5", "shrink-0");
  });
});
