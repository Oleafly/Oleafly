// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { inSourceTable } from "../../table-range";
import { copyColumns, pasteColumns, runTableCommand, type TableCommand } from "./source";

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

const wrap = (spec: string, body: string) =>
  `Before\n\\begin{table}\n  \\begin{tabular}{${spec}}\n${body}\n  \\end{tabular}\n\\end{table}\nAfter`;
const SMALL = "    a¦ & b \\\\\n    c & d \\\\";

function editor(text: string): EditorView {
  const parts = text.split("‸");
  const [doc, anchor, head] =
    parts.length === 3
      ? [parts.join(""), parts[0].length, parts[0].length + parts[1].length]
      : [text.replace("¦", ""), text.indexOf("¦"), text.indexOf("¦")];
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc, selection: { anchor, head } }) });
  views.push(view);
  return view;
}

function body(view: EditorView): string {
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  const marked = `${text.slice(0, head)}¦${text.slice(head)}`;
  return marked.slice(marked.indexOf("{tabular}") + 9, marked.indexOf("\\end{tabular}")).trimEnd();
}

function after(command: TableCommand, spec: string, rows: string): string {
  const view = editor(wrap(spec, rows));
  const result = runTableCommand(view, command);
  if (!result.ok) return result.problem;
  expect(view.state.doc.toString().startsWith("Before\n")).toBe(true);
  expect(view.state.doc.toString().endsWith("\\end{table}\nAfter")).toBe(true);
  return body(view);
}

describe("table tools in Code view", () => {
  it.each<[TableCommand, string]>([
    ["rowBelow", "{ll}\n    a & b \\\\\n    ¦& \\\\\n    c & d \\\\"],
    ["rowAbove", "{ll}\n    ¦& \\\\\n    a & b \\\\\n    c & d \\\\"],
    ["deleteRow", "{ll}\n    c¦ & d \\\\"],
    ["moveRowDown", "{ll}\n    c & d \\\\\n    a¦ & b \\\\"],
    ["columnRight", "{lll}\n    a & ¦& b \\\\\n    c & & d \\\\"],
    ["deleteColumn", "{l}\n    b¦ \\\\\n    d \\\\"],
    ["moveColumnRight", "{ll}\n    b & a¦ \\\\\n    d & c \\\\"],
    ["moveRowUp", "edge"],
    ["moveColumnLeft", "edge"],
  ])("%s", (command, expected) => {
    expect(after(command, "ll", SMALL)).toBe(expected);
  });

  it("leaves one space where a middle or last column was", () => {
    const rows = "    a & b¦ & c \\\\\n    long & x & y \\\\";
    expect(after("deleteColumn", "lrl", rows).replace("¦", "")).toBe("{ll}\n    a & c \\\\\n    long & y \\\\");
    const last = "    a & b & c¦ \\\\\n    d & e & f \\\\";
    expect(after("deleteColumn", "lrl", last).replace("¦", "")).toBe("{lr}\n    a & b \\\\\n    d & e \\\\");
    const lined = "    a    & b¦ & c \\\\\n    long & x & y \\\\";
    expect(after("deleteColumn", "lrl", lined).replace("¦", "")).toBe("{ll}\n    a    & c \\\\\n    long & y \\\\");
  });

  it("moves a column with its alignment and leaves the borders where they are", () => {
    expect(after("moveColumnRight", "|l|r|", SMALL)).toMatch(/^\{\|r\|l\|\}/u);
  });

  it("lines the cells up, with merged cells and wide letters", () => {
    expect(after("alignCells", "lrl", "    a¦ & 10 & 表格 \\\\\n    \\multicolumn{2}{c}{both} & x \\\\\n    long & 2 & yy \\\\")).toBe(
      "{lrl}\n    a¦    & 10 & 表格 \\\\\n    \\multicolumn{2}{c}{both} & x    \\\\\n    long &  2 & yy   \\\\",
    );
  });

  it("restyles from a preset and changes a column's alignment", () => {
    const rules = after("bordersBooktabs", "|l|l|", `    \\hline\n${SMALL}\n    \\hline`);
    expect(rules).toContain("\\toprule");
    expect(rules).toContain("\\bottomrule");
    expect(rules).toMatch(/^\{ll\}/u);
    expect(after("alignRight", "ll", SMALL)).toMatch(/^\{rl\}/u);
  });

  it("works on every row that is selected", () => {
    const view = editor(wrap("ll", "    ‸a & b \\\\\n    c ‸& d \\\\\n    e & f \\\\"));
    expect(runTableCommand(view, "deleteRow").ok).toBe(true);
    expect(body(view)).toBe("{ll}\n    e¦ & f \\\\");
  });

  it("says when it cannot help", () => {
    const outside = editor("text¦ \\begin{tabular}{l} a \\end{tabular}");
    expect(inSourceTable(outside.state)).toBe(false);
    expect(runTableCommand(outside, "rowBelow")).toEqual({ ok: false, problem: "none" });
    expect(after("rowBelow", "ll", "    a¦ & b & c \\\\")).toBe("unreadable");
    expect(after("moveColumnRight", "lll", "    a¦ & b & c \\\\\n    \\multicolumn{2}{c}{x} & y \\\\")).toBe("merged");
    const comment = editor("% \\begin{tabular}{l}\n a¦\n% \\end{tabular}");
    expect(inSourceTable(comment.state)).toBe(false);
  });

  it("cuts a column and pastes it somewhere else with its alignment", () => {
    const view = editor(wrap("lcr", "    a¦ & b & c \\\\\n    d & e & f \\\\"));
    const { result, copied } = copyColumns(view, true);
    expect(result.ok).toBe(true);
    expect(copied?.text).toBe("a\nd");
    expect(body(view)).toBe("{cr}\n    b¦ & c \\\\\n    e & f \\\\");
    const cell = view.state.doc.toString().indexOf("c \\\\");
    view.dispatch({ selection: { anchor: cell } });
    expect(pasteColumns(view, copied!.text, copied).ok).toBe(true);
    expect(body(view)).toBe("{crl}\n    b & c & a¦ \\\\\n    e & f & d \\\\");
  });

  it("pastes columns from a spreadsheet and adds the rows it needs", () => {
    const view = editor(wrap("l", "    a¦ \\\\"));
    expect(pasteColumns(view, "1\tR&D\r\n2\t4\r\n", null).ok).toBe(true);
    expect(body(view)).toBe("{lll}\n    a & 1¦ & R\\&D \\\\\n    & 2 & 4 \\\\");
  });

  it("lines up a last row without a break, and rows that share a line stay as they are", () => {
    expect(after("alignCells", "lr", "    a¦ & 1 \\\\\n    long & 200")).toBe("{lr}\n    a¦    &   1 \\\\\n    long & 200");
    expect(after("alignCells", "ll", "    a¦ & b \\\\ long & d \\\\")).toContain("a¦");
  });

  it("empties cells, draws every border and none", () => {
    expect(after("bordersAll", "ll", SMALL)).toMatch(/^\{\|l\|l\|\}/u);
    expect(after("bordersNone", "|l|l|", `    \\hline\n${SMALL}\n    \\hline`)).not.toMatch(/hline|\|/u);
    expect(after("columnLeft", "ll", "    a & b¦ \\\\\n    c & d \\\\").replace("¦", "")).toMatch(/^\{lll\}\n {4}a & +& b \\\\/u);
  });

  it("does not touch a table it cannot read, or a column with merged cells", () => {
    const merged = "    a¦ & b \\\\\n    \\multicolumn{2}{c}{both} \\\\";
    const view = editor(wrap("ll", merged));
    const before = view.state.doc.toString();
    expect(copyColumns(view, true)).toEqual({ result: { ok: false, problem: "merged" }, copied: null });
    expect(pasteColumns(view, "x\ty", null)).toMatchObject({ ok: false });
    expect(view.state.doc.toString()).toBe(before);
    const outside = editor("no ¦ table");
    expect(copyColumns(outside, false)).toEqual({ result: { ok: false, problem: "none" }, copied: null });
    expect(pasteColumns(outside, "x", null)).toEqual({ ok: false, problem: "none" });
  });

  it("reads tabularx and longtable too", () => {
    for (const [begin, end] of [["tabularx}{\\linewidth}{lX}", "tabularx"], ["longtable}{ll}", "longtable"], ["tabular*}{5cm}{ll}", "tabular*"]]) {
      const view = editor(`\\begin{${begin}\na¦ & b \\\\\n\\end{${end}}`);
      expect(runTableCommand(view, "rowBelow")).toEqual({ ok: true });
    }
  });
});
