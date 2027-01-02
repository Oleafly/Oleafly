// @vitest-environment jsdom

import { history, undo } from "@codemirror/commands";
import { codeFolding, foldEffect } from "@codemirror/language";
import { type Extension, EditorState, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { documentLoad, remoteChange } from "./collaboration";
import { gutterRail, type GutterRailOptions, type LineChange } from "./gutter-rail";
import { latexIgnoredRangesField } from "./latex-lexical";
import type { BlockLanguage } from "./rail-blocks";
import { stubRangeGeometry } from "./test-geometry";
import { installEnglishEditorMessages } from "./test-messages";
import { loadTypstParser, typstLanguage } from "./typst";
import { parsedState } from "./visual/test-document";

const views: EditorView[] = [];

beforeAll(() => {
  stubRangeGeometry();
  installEnglishEditorMessages();
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  while (views.length > 0) views.pop()?.destroy();
  document.body.replaceChildren();
  vi.useRealTimers();
});

function open(options: GutterRailOptions, state: EditorState): EditorView {
  const view = new EditorView({ parent: document.body, state });
  views.push(view);
  expect(view.dom.querySelectorAll(".cm-gutterRail")).toHaveLength(options.blocks || options.changes ? 1 : 0);
  return view;
}

function mount(options: GutterRailOptions, lines: readonly string[], extensions: Extension[] = []): EditorView {
  const source = lines.join("\n");
  const cursor = source.indexOf("|");
  const doc = source.replaceAll("|", "");
  return open(
    options,
    EditorState.create({
      doc,
      selection: { anchor: Math.max(0, cursor) },
      extensions: [gutterRail(options), codeFolding(), history(), latexIgnoredRangesField, ...extensions],
    }),
  );
}

const blocks = (language: BlockLanguage = "latex", parent = true): GutterRailOptions => ({ blocks: { language, parent } });
const lineOf = (view: EditorView, kind: "current" | "parent") =>
  view.dom.querySelector<HTMLElement>(`.cm-railLine-${kind}`) as HTMLElement;
const labels = () => [...document.querySelectorAll(".cm-fold-label")].map((label) => label.textContent);

function rows(view: EditorView, kind: "current" | "parent" = "current"): [number, number] | null {
  const { style } = lineOf(view, kind);
  if (style.display === "none") return null;
  const top = Number.parseFloat(style.top) - view.documentPadding.top;
  const row = view.defaultLineHeight;
  return [Math.round(top / row) + 1, Math.round((top + Number.parseFloat(style.height)) / row)];
}

function moveTo(view: EditorView, line: number, column = 0): void {
  view.dispatch({ selection: { anchor: view.state.doc.line(line).from + column } });
}

const cursorLine = (view: EditorView) => view.state.doc.lineAt(view.state.selection.main.head).number;

describe("current block", () => {
  const PROOF = [
    "text",
    "\\begin{proof}",
    "  before",
    "  \\begin{align*}",
    "    a|",
    "  \\end{align*}",
    "  after",
    "\\end{proof}",
    "text",
  ];

  it("follows the cursor to the innermost environment, with its parent behind it", () => {
    const view = mount(blocks(), PROOF);
    expect([rows(view), rows(view, "parent")]).toEqual([[4, 6], [2, 8]]);
    moveTo(view, 7);
    expect([rows(view), rows(view, "parent")]).toEqual([[2, 8], null]);
    moveTo(view, 9);
    expect([rows(view), rows(view, "parent")]).toEqual([null, null]);
  });

  it("belongs to the environment that starts or ends on the cursor's line", () => {
    const view = mount(blocks(), PROOF);
    for (const [line, column] of [[4, 0], [4, 16], [6, 0], [6, 14]]) {
      moveTo(view, line, column);
      expect(rows(view)).toEqual([4, 6]);
    }
  });

  it("leaves the parent out when only the current block is wanted", () => {
    const view = mount(blocks("latex", false), PROOF);
    expect([rows(view), rows(view, "parent")]).toEqual([[4, 6], null]);
  });

  it("tells nested environments of the same name apart", () => {
    const view = mount(blocks(), [
      "\\begin{itemize}",
      "\\item a",
      "\\begin{itemize}",
      "\\item b|",
      "\\end{itemize}",
      "\\item c",
      "\\end{itemize}",
    ]);
    expect([rows(view), rows(view, "parent")]).toEqual([[3, 5], [1, 7]]);
    moveTo(view, 6);
    expect(rows(view)).toEqual([1, 7]);
  });

  it("does not repeat a parent that covers the same lines", () => {
    const view = mount(blocks(), [
      "\\begin{document}",
      "\\begin{proof}",
      "\\begin{center}\\begin{tabular}{c}",
      "a|",
      "\\end{tabular}\\end{center}",
      "\\end{proof}",
      "\\end{document}",
    ]);
    expect([rows(view), rows(view, "parent")]).toEqual([[3, 5], [2, 6]]);
  });

  it("draws an environment that is never closed as a line that ends shortly after the cursor", () => {
    const body = Array.from({ length: 40 }, () => "text");
    const view = mount(blocks(), ["\\begin{proof}", "\\begin{figure}", "|", ...body, "\\end{proof}"]);
    expect(rows(view)).toEqual([2, 9]);
    expect(lineOf(view, "current").classList).toContain("cm-railLine-unclosed");
    expect(lineOf(view, "parent").classList).not.toContain("cm-railLine-unclosed");
    moveTo(view, 30);
    expect(rows(view)).toEqual([2, 36]);
    moveTo(view, 42);
    expect(rows(view)).toEqual([2, 43]);
    lineOf(view, "current").click();
    expect(cursorLine(view)).toBe(2);
  });

  it("turns whole again as soon as the missing end is typed", () => {
    const view = mount(blocks(), ["\\begin{figure}", "a|", ""]);
    expect(lineOf(view, "current").classList).toContain("cm-railLine-unclosed");
    view.dispatch({ changes: { from: view.state.doc.length, insert: "\\end{figure}" } });
    expect(rows(view)).toEqual([1, 3]);
    expect(lineOf(view, "current").classList).not.toContain("cm-railLine-unclosed");
  });

  it("names the block after a moment and stops when the pointer leaves, the text scrolls or changes", () => {
    const view = mount(blocks(), PROOF);
    const hover = (kind: "current" | "parent") =>
      lineOf(view, kind).dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: 60 }));
    hover("current");
    expect(labels()).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual(["align* · lines 4–6"]);
    hover("parent");
    expect(labels()).toEqual(["proof · lines 2–8"]);
    view.dom.querySelector(".cm-railLines")?.dispatchEvent(new MouseEvent("mouseleave"));
    expect(labels()).toEqual([]);

    hover("current");
    view.scrollDOM.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual([]);

    hover("current");
    vi.advanceTimersByTime(300);
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(labels()).toEqual([]);

    hover("current");
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual(["align* · lines 4–6"]);
    moveTo(view, 9);
    expect(labels()).toEqual([]);

    moveTo(view, 5);
    hover("current");
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual(["align* · lines 4–6"]);
    window.dispatchEvent(new Event("blur"));
    expect(labels()).toEqual([]);
  });

  it("keeps the hover label inside the viewport", () => {
    const view = mount(blocks(), PROOF);
    lineOf(view, "current").dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: -50 }));
    vi.advanceTimersByTime(300);
    const tooltip = document.querySelector<HTMLElement>(".cm-fold-label");
    expect(Number.parseFloat(tooltip?.style.top ?? "0")).toBeGreaterThanOrEqual(4);
    expect(Number.parseFloat(tooltip?.style.left ?? "0")).toBeGreaterThanOrEqual(4);
  });

  it("says that a block is not closed", () => {
    const view = mount(blocks(), ["text", "\\begin{figure}", "a|"]);
    lineOf(view, "current").dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual(["figure · line 2 · not closed"]);
  });

  it("jumps to the end on a click, and back to the start on the next one", () => {
    const view = mount(blocks(), PROOF);
    lineOf(view, "current").click();
    expect(view.state.selection.main.head).toBe(view.state.doc.line(6).from + 2);
    lineOf(view, "current").click();
    expect(view.state.selection.main.head).toBe(view.state.doc.line(4).from + 2);
    lineOf(view, "parent").click();
    expect(cursorLine(view)).toBe(8);
    expect(view.hasFocus).toBe(true);
  });

  it("does not take the focus away while it is pressed", () => {
    const view = mount(blocks(), PROOF);
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    lineOf(view, "current").dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it("stays in one piece over a folded block", () => {
    const view = mount(blocks(), PROOF);
    moveTo(view, 3);
    const { doc } = view.state;
    view.dispatch({ effects: foldEffect.of({ from: doc.line(4).to, to: doc.line(6).from }) });
    const { style } = lineOf(view, "current");
    const end = view.lineBlockAt(doc.line(8).from);
    expect(Number.parseFloat(style.top) + Number.parseFloat(style.height)).toBe(end.bottom + view.documentPadding.top);
  });

  it("treats a BibTeX entry as a block, in its own file and inside filecontents", () => {
    const entry = ["@article{doe,", "  title = {A {B}},|", "  year = 2024,", "}"];
    const bib = mount(blocks("bibtex"), ["", ...entry, "", "@book{open,", "  title = {x"]);
    expect(rows(bib)).toEqual([2, 5]);
    moveTo(bib, 6);
    expect(rows(bib)).toBeNull();
    moveTo(bib, 8);
    expect(rows(bib)).toEqual([7, 8]);
    expect(lineOf(bib, "current").classList).toContain("cm-railLine-unclosed");
    lineOf(bib, "current").dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual(["open · line 7 · not closed"]);

    const tex = mount(blocks(), ["\\begin{filecontents}{refs.bib}", ...entry, "\\end{filecontents}"]);
    expect([rows(tex), rows(tex, "parent")]).toEqual([[2, 5], [1, 6]]);
    moveTo(tex, 6);
    expect(rows(tex)).toEqual([1, 6]);
  });

  it("falls back to the entry's type when it has no key, and skips entries on one line", () => {
    const view = mount(blocks("bibtex"), ["@comment{", "  a note|", "}", "@string{a = {b}}"]);
    lineOf(view, "current").dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(300);
    expect(labels()).toEqual(["@comment · lines 1–3"]);
    moveTo(view, 4);
    expect(rows(view)).toBeNull();
  });

  it("moves with edits in a long document until the document is read again", () => {
    const filler = Array.from({ length: 6_000 }, () => "text");
    const view = mount(blocks(), ["\\begin{proof}", "a|", "\\end{proof}", ...filler]);
    expect(rows(view)).toEqual([1, 3]);
    view.dispatch({ changes: { from: 0, insert: "\n\n" } });
    expect(rows(view)).toEqual([3, 5]);
    view.dispatch({ changes: { from: view.state.doc.line(5).from, insert: "\\begin{center}\n\\end{center}\n" } });
    expect(rows(view)).toEqual([3, 7]);
    moveTo(view, 5);
    expect(rows(view)).toEqual([3, 7]);
    vi.advanceTimersByTime(300);
    expect([rows(view), rows(view, "parent")]).toEqual([[5, 6], [3, 7]]);
  });

  it("reads another file as soon as it opens, however long it is", () => {
    const text = Array.from({ length: 6_000 }, () => "text");
    const view = mount(blocks(), [String.raw`\begin{abstract}|`, ...text, String.raw`\end{abstract}`]);
    expect(rows(view)).toEqual([1, 6_002]);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text.join("\n") },
      annotations: documentLoad.of(true),
    });
    expect(rows(view)).toBeNull();
  });

  it("covers the calls, functions and content blocks of a Typst file", async () => {
    vi.useRealTimers();
    await loadTypstParser();
    const source = [
      "#let note(body) = {",
      "  body",
      "}",
      "#grid(",
      "  [",
      "    #note[",
      "      text",
      "    ]",
      "  ],",
      ")",
      "#figure(",
      "  image(\"a.png\"),",
    ].join("\n");
    const options = blocks("typst");
    const state = EditorState.create({ doc: source, extensions: [gutterRail(options), typstLanguage()] });
    const view = open(options, parsedState(state));
    moveTo(view, 2);
    expect(rows(view)).toEqual([1, 3]);
    moveTo(view, 7);
    expect([rows(view), rows(view, "parent")]).toEqual([[6, 8], [4, 10]]);
    moveTo(view, 12);
    expect(rows(view)).toEqual([11, 12]);
    expect(lineOf(view, "current").classList).toContain("cm-railLine-unclosed");
  });
});

describe("changed lines", () => {
  const listeners = new Set<() => void>();
  let opened = "";
  let comparisons = 0;
  let costMs = 0;

  function compared(before: string, doc: Text): LineChange[] {
    comparisons += 1;
    vi.setSystemTime(Date.now() + costMs);
    vi.advanceTimersByTime(costMs);
    const old = before.split("\n");
    const now = doc.toString().split("\n");
    return now.flatMap((text, index): LineChange[] => {
      if (index >= old.length) return [{ kind: "added", line: index + 1, lines: 1 }];
      return text === old[index] ? [] : [{ kind: "modified", line: index + 1, lines: 1 }];
    });
  }

  function changesSince(text: string, fixed?: readonly LineChange[]): GutterRailOptions {
    opened = text;
    return {
      changes: {
        forOpenFile() {
          const before = opened;
          return (doc) => fixed ?? compared(before, doc);
        },
        subscribe(onChange) {
          listeners.add(onChange);
          return () => listeners.delete(onChange);
        },
      },
    };
  }

  function marks(view: EditorView): string[] {
    return [...view.dom.querySelectorAll(".cm-gutterRail .cm-changeMark")].map((mark) =>
      [...mark.children].map((child) => (child.getAttribute("class") ?? "").replaceAll("cm-changeMark-", "")).join(" + "),
    );
  }

  beforeEach(() => {
    comparisons = 0;
    costMs = 0;
  });

  it("gives added, modified and deleted lines a shape of their own", () => {
    const changes: LineChange[] = [
      { kind: "deleted", line: 0, lines: 2 },
      { kind: "added", line: 2, lines: 2 },
      { kind: "modified", line: 4, lines: 1 },
      { kind: "deleted", line: 4, lines: 1 },
      { kind: "deleted", line: 5, lines: 1 },
    ];
    const view = mount(changesSince("", changes), ["a", "b", "c", "d", "e", "f"]);
    expect(marks(view)).toEqual(["deleted above", "added", "added", "modified + deleted below", "deleted below"]);
    const paths = [...view.dom.querySelectorAll(".cm-changeMark path")].map((path) => path.getAttribute("d"));
    expect(new Set(paths).size).toBe(2);
  });

  it("follows typing at once and loses the mark when the change is undone", () => {
    const view = mount(changesSince("a\nb"), ["a", "b"]);
    expect(marks(view)).toEqual([]);
    view.dispatch({ changes: { from: 3, insert: "!" }, userEvent: "input.type" });
    expect(marks(view)).toEqual(["modified"]);
    view.dispatch({ changes: { from: 4, insert: "\nc" }, userEvent: "input.type" });
    expect(marks(view)).toEqual(["modified", "added"]);
    undo(view);
    expect(marks(view)).toEqual([]);
  });

  it("compares after a pause in a text that takes long to compare", () => {
    costMs = 5;
    const view = mount(changesSince("a\nb"), ["a", "b!"]);
    view.dispatch({ changes: { from: 4, insert: "\nc" } });
    view.dispatch({ changes: { from: 6, insert: "d" } });
    expect(comparisons).toBe(1);
    vi.advanceTimersByTime(150);
    expect(comparisons).toBe(2);
    expect(marks(view)).toEqual(["modified", "added"]);
    view.dispatch({ changes: { from: 3, to: 4 } });
    vi.advanceTimersByTime(150);
    expect(marks(view)).toEqual(["added"]);
  });

  it("waits for the opened text to follow a co-author's edit before it compares", () => {
    let before = "a\nb";
    const view = mount(
      { changes: { ...changesSince("").changes!, forOpenFile: () => (doc) => compared(before, doc) } },
      ["a", "b"],
    );
    view.dispatch({ changes: { from: 3, insert: "\nc" }, annotations: remoteChange.of(true) });
    expect(marks(view)).toEqual([]);
    before = "a\nb\nc";
    vi.advanceTimersByTime(150);
    expect(marks(view)).toEqual([]);
  });

  it("keeps a mark on its line until the comparison when lines above it move", () => {
    costMs = 5;
    const view = mount(changesSince("a\nb\nc!"), ["a", "b", "c"]);
    const linesAbove = () => {
      const row = view.dom.querySelector(".cm-gutterRail .cm-changeMark")?.closest<HTMLElement>(".cm-gutterElement");
      return Math.round(Number.parseFloat(row?.style.marginTop ?? "") / view.defaultLineHeight);
    };
    expect(linesAbove()).toBe(2);
    view.dispatch({ changes: { from: 0, insert: "\n" } });
    expect(linesAbove()).toBe(3);
  });

  it("does not touch the editor when the comparison finds the same marks", () => {
    costMs = 5;
    const dispatched = vi.fn();
    const view = mount(changesSince("a\nb"), ["a!", "b"], [EditorView.updateListener.of(dispatched)]);
    view.dispatch({ changes: { from: 2, insert: "!" } });
    dispatched.mockClear();
    vi.advanceTimersByTime(150);
    expect(comparisons).toBe(2);
    expect(dispatched).not.toHaveBeenCalled();
    expect(marks(view)).toEqual(["modified"]);
  });

  it("compares again when the opened text itself changes", () => {
    const options = changesSince("a\nb");
    let changes: LineChange[] = [];
    const view = mount({ changes: { ...options.changes, forOpenFile: () => () => changes, subscribe: options.changes?.subscribe ?? (() => () => {}) } }, ["a", "b"]);
    changes = [{ kind: "modified", line: 2, lines: 1 }];
    for (const listener of listeners) listener();
    vi.advanceTimersByTime(150);
    expect(marks(view)).toEqual(["modified"]);
    view.destroy();
    expect(listeners.size).toBe(0);
  });

  it("compares each file with its own opened text, even when the switch comes right after an edit", () => {
    const view = mount(changesSince("a"), ["a"]);
    view.dispatch({ changes: { from: 1, insert: "!" } });
    opened = "other\nfile";
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "other\nfile" },
      annotations: documentLoad.of(true),
    });
    expect(marks(view)).toEqual([]);
    vi.advanceTimersByTime(150);
    expect(marks(view)).toEqual([]);
  });

  it("lets go of an emptied file's marks when an empty file opens in its place", () => {
    const view = mount(changesSince("a"), [""]);
    expect(marks(view)).toEqual(["modified"]);
    opened = "";
    view.dispatch({ changes: { from: 0, to: 0, insert: "" }, annotations: documentLoad.of(true) });
    expect(marks(view)).toEqual([]);
  });

  it("shows one mark for the changes inside a fold", () => {
    const changes: LineChange[] = [{ kind: "added", line: 2, lines: 2 }];
    const view = mount(changesSince("", changes), ["a", "b", "c", "d"]);
    expect(marks(view)).toEqual(["added", "added"]);
    const { doc } = view.state;
    view.dispatch({ effects: foldEffect.of({ from: doc.line(1).to, to: doc.line(4).from }) });
    expect(marks(view)).toEqual(["modified"]);
  });

  it("shares one gutter with the block line", () => {
    const view = mount({ ...blocks(), ...changesSince("\\begin{proof}\na\n\\end{proof}") }, ["\\begin{proof}", "a!|", "\\end{proof}"]);
    expect(view.dom.querySelectorAll(".cm-gutterRail")).toHaveLength(1);
    expect(rows(view)).toEqual([1, 3]);
    expect(marks(view)).toEqual(["modified"]);
  });
});

it("adds nothing when neither part is on", () => {
  expect(gutterRail({})).toEqual([]);
});
