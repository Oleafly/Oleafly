// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setEditorDocumentPath, setEditorView } from "@oleafly/editor";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/project-intelligence/navigation", () => ({ navigateToProjectRange: navigate }));

import { bumpEditorCursorRevision } from "@/components/editor/cm/cursor-signal";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enEditor from "@/i18n/locales/en/editor.json" with { type: "json" };
import { useBibViewStore } from "@/store/bib-view";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { BibEntryPanel } from "./BibEntryPanel";

const copy = enEditor.bibList;
const PATH = "refs.bib";
const BIB = [
  "@book{knuth,",
  "  title = {The TeXbook},",
  "  author = {Knuth, Donald},",
  "  year = {1984}",
  "}",
  "",
  "@article{shannon,",
  "  title = {A Mathematical Theory of Communication},",
  "  author = {Claude Shannon},",
  "  year = {1948}",
  "}",
  "",
].join("\n");
const MAIN = Array.from({ length: 6 }, (_, index) => `Line ${index + 1} cites \\cite{shannon}.`).join("\n");

function use(line: number) {
  const from = MAIN.split("\n").slice(0, line - 1).join("\n").length + 1;
  return {
    id: `use-${line}`,
    kind: "citation",
    name: "shannon",
    location: { file: "main.tex", range: { from, to: from + 7, startLine: line, startColumn: 0, endLine: line, endColumn: 7 } },
  };
}

function seed(uses: readonly ReturnType<typeof use>[], diagnostics: readonly unknown[] = []) {
  act(() => {
    useFilesStore.setState({ projectId: "p", files: { [PATH]: { content: BIB, dirty: false } } } as never);
    useIndexStore.setState({
      texts: { "main.tex": MAIN, [PATH]: BIB },
      intelligenceState: {
        status: "success",
        identity: null,
        stale: false,
        data: { identity: { projectId: "p" }, uses, diagnostics },
      },
    } as never);
  });
}

let view: EditorView | null = null;

function editorAt(head: number, path = PATH): EditorView {
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc: BIB, selection: EditorSelection.cursor(head) }) });
  setEditorView(view);
  setEditorDocumentPath(path);
  return view;
}

function moveTo(head: number) {
  act(() => {
    view?.dispatch({ selection: EditorSelection.cursor(head) });
    bumpEditorCursorRevision();
  });
}

beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(() => {
  view?.destroy();
  view = null;
  setEditorView(null);
  setEditorDocumentPath(null);
  navigate.mockReset();
  useBibViewStore.setState({ searches: {} });
  useIndexStore.setState({ intelligenceState: { status: "idle", identity: null, data: null, stale: false } } as never);
});

describe("BibEntryPanel", () => {
  it("shows the entry under the cursor, says it is not cited and removes it on request", () => {
    seed([use(1)]);
    const editor = editorAt(BIB.indexOf("1984"));
    render(<BibEntryPanel path={PATH} onReveal={vi.fn()} />);
    const card = screen.getByTestId("bib-entry-card");
    expect(within(card).getByText("The TeXbook")).toBeInTheDocument();
    expect(within(card).getByText("Knuth · 1984")).toBeInTheDocument();
    expect(within(card).getByText(copy.notCitedTitle)).toBeInTheDocument();
    expect(within(card).getByText(copy.notCitedBody.replace("{{key}}", "knuth"))).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: enCommon.actions.remove }));
    expect(editor.state.doc.toString()).toBe(BIB.slice(BIB.indexOf("@article")));
  });

  it("removes the last entry with the blank line above it so the file ends with one line break", () => {
    seed([]);
    const editor = editorAt(BIB.indexOf("1948"));
    render(<BibEntryPanel path={PATH} onReveal={vi.fn()} />);
    fireEvent.click(within(screen.getByTestId("bib-entry-card")).getByRole("button", { name: enCommon.actions.remove }));
    expect(editor.state.doc.toString()).toBe(BIB.slice(0, BIB.indexOf("\n\n@article") + 1));
  });

  it("lists where a cited entry is used and opens a place when it is picked", () => {
    seed([1, 2, 3, 4, 5].map(use));
    editorAt(BIB.indexOf("1948"));
    render(<BibEntryPanel path={PATH} onReveal={vi.fn()} />);
    const card = screen.getByTestId("bib-entry-card");
    expect(within(card).queryByText(copy.notCitedTitle)).toBeNull();
    expect(within(card).getByText(copy.citedIn)).toBeInTheDocument();
    expect(within(card).getAllByText("main.tex")).toHaveLength(4);
    expect(within(card).getByText("Line 2 cites \\cite{shannon}.")).toBeInTheDocument();

    fireEvent.click(within(card).getByText(copy.showAllCites.replace("{{count}}", "5")));
    expect(within(card).getAllByText("main.tex")).toHaveLength(5);

    fireEvent.click(within(card).getByText(copy.atLine.replace("{{line}}", "3")));
    expect(navigate).toHaveBeenCalledWith({ path: "main.tex", range: use(3).location.range, source: "references" });
  });

  it("shows the analysis findings inside the entry", () => {
    const at = BIB.indexOf("@article");
    seed([use(1)], [
      {
        id: "missing",
        severity: "error",
        code: "bibtex-validation",
        message: { key: "missingRequiredField", params: { entry: "@article{shannon}", fields: "journal" } },
        location: { file: PATH, range: { from: at, to: at + 8 } },
      },
      {
        id: "elsewhere",
        severity: "warning",
        code: "bibtex-validation",
        message: { key: "invalidYear", params: { year: "x" } },
        location: { file: "other.bib", range: { from: at, to: at + 8 } },
      },
    ]);
    editorAt(at + 3);
    render(<BibEntryPanel path={PATH} onReveal={vi.fn()} />);
    const alerts = within(screen.getByTestId("bib-entry-card")).getAllByText(/journal/u);
    expect(alerts).toHaveLength(1);
  });

  it("follows the cursor and asks for an entry when the editor is elsewhere", () => {
    seed([use(1)]);
    editorAt(BIB.indexOf("1984"));
    render(<BibEntryPanel path={PATH} onReveal={vi.fn()} />);
    moveTo(BIB.indexOf("1948"));
    expect(within(screen.getByTestId("bib-entry-card")).getByText("A Mathematical Theory of Communication")).toBeInTheDocument();
    act(() => setEditorDocumentPath("main.tex"));
    moveTo(0);
    expect(screen.queryByTestId("bib-entry-card")).toBeNull();
    expect(screen.getByText(copy.noEntryHere)).toBeInTheDocument();
  });

  it("lists every entry with its count, filters with the search and moves to the one picked", () => {
    seed([use(1), use(2)]);
    editorAt(0);
    const onReveal = vi.fn();
    render(<BibEntryPanel path={PATH} onReveal={onReveal} />);
    const rows = screen.getAllByRole("button").filter((button) => button.getAttribute("aria-current") !== null || button.textContent?.includes("19"));
    expect(rows.map((row) => row.textContent)).toEqual([`The TeXbook1984${copy.notCited}`, "A Mathematical Theory of Communication19482"]);
    expect(rows[0]).toHaveAttribute("aria-current", "true");

    fireEvent.click(rows[1]);
    expect(onReveal).toHaveBeenCalledWith(BIB.indexOf("@article"));

    act(() => useBibViewStore.getState().setSearch(`p\n${PATH}`, "shannon"));
    expect(screen.queryByText("The TeXbook", { selector: "button span" })).toBeNull();
  });

  it("leaves out counts until the project has been analysed", () => {
    seed([]);
    act(() => useIndexStore.setState({ intelligenceState: { status: "idle", identity: null, data: null, stale: false } } as never));
    editorAt(0);
    render(<BibEntryPanel path={PATH} onReveal={vi.fn()} />);
    expect(screen.queryByText(copy.notCited)).toBeNull();
    expect(screen.queryByText(copy.notCitedTitle)).toBeNull();
  });
});
