import { ensureSyntaxTree } from "@codemirror/language";
import { ChangeSet, type ChangeSpec, EditorSelection, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { latexTreeLanguage } from "../../latex-tree";
import { sourceTableRange } from "../../table-range";
import { type ColumnAlignment, type ColumnSpec, parseColumnSpec, plainColumn, serializeColumnSpec } from "./column-spec";
import {
  alignmentEdit,
  borderPresetEdit,
  clearCellsEdit,
  deleteSelectionEdit,
  insertColumnsEdit,
  insertRowsEdit,
  type TableEdit,
} from "./commands";
import { type BorderPreset, type CellData, cellSpan, type ParsedTable, type TableModel } from "./model";
import { isRenderableTable, parseTabular } from "./parse";
import type { SyntaxNode, TextRange } from "./syntax";
import { CellSelection } from "./table-selection";

export type TableCommand =
  | "rowAbove"
  | "rowBelow"
  | "deleteRow"
  | "moveRowUp"
  | "moveRowDown"
  | "columnLeft"
  | "columnRight"
  | "deleteColumn"
  | "moveColumnLeft"
  | "moveColumnRight"
  | "alignLeft"
  | "alignCenter"
  | "alignRight"
  | "alignCells"
  | "clearCells"
  | "bordersNone"
  | "bordersAll"
  | "bordersBooktabs";

export type TableProblem = "none" | "unreadable" | "merged" | "edge";

export type TableResult = { readonly ok: true } | { readonly ok: false; readonly problem: TableProblem };

const PARSE_MS = 500;
const DONE: TableResult = { ok: true };

const problem = (kind: TableProblem): TableResult => ({ ok: false, problem: kind });

const STANDARD_BEGIN = String.raw`\begin{tabular}`;
const STANDARD_END = String.raw`\end{tabular}`;

function groupEnd(text: string, open: number, closing: string): number {
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === "{") depth += 1;
    else if (text[at] === "}") depth -= 1;
    if (depth === 0 && text[at] === closing) return at + 1;
  }
  return -1;
}

function afterSpace(text: string, from: number): number {
  let at = from;
  while (/\s/u.test(text.charAt(at))) at += 1;
  return at;
}

function tableSource(text: string): { doc: string; shift: number } | null {
  const begin = /^\\begin[ \t]*\{([^}]*)\}/u.exec(text);
  const end = text.lastIndexOf(String.raw`\end`);
  if (!begin || end < 0) return null;
  let at = afterSpace(text, begin[0].length);
  let widths = /^(?:tabular\*|tabularx|tabulary)$/u.test(begin[1]) ? 1 : 0;
  while (text[at] === "[" || (text[at] === "{" && widths > 0)) {
    if (text[at] === "{") widths -= 1;
    const after = groupEnd(text, at, text[at] === "[" ? "]" : "}");
    if (after < 0) return null;
    at = afterSpace(text, after);
  }
  if (text[at] !== "{") return null;
  return { doc: STANDARD_BEGIN + text.slice(at, end) + STANDARD_END, shift: at - STANDARD_BEGIN.length };
}

function tabularNode(state: EditorState): SyntaxNode | null {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS);
  let found: SyntaxNode | null = null;
  tree?.iterate({
    enter: (node) => {
      if (found) return false;
      if (node.type.is("TabularEnvironment")) found = node.node;
      return found === null;
    },
  });
  return found;
}

function parsedTable(state: EditorState): ParsedTable | null {
  const node = tabularNode(state);
  if (!node) return null;
  try {
    const parsed = parseTabular(node, state);
    return isRenderableTable(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function rangeOfCell(cell: CellData): TextRange {
  return cell.multiColumn ? { from: cell.multiColumn.from, to: cell.multiColumn.to } : cell;
}

function coordinateAt(parsed: ParsedTable, pos: number): { row: number; column: number } {
  const { model } = parsed;
  let row = model.rowCount - 1;
  for (let index = 0; index < model.rowCount; index += 1) {
    const end = parsed.rowSeparators[index]?.to ?? parsed.rows[index].range.to;
    if (pos <= end) {
      row = index;
      break;
    }
  }
  const separators = parsed.cellSeparators[row];
  const cell = separators.findIndex((separator) => pos <= separator.from);
  return { row, column: model.columnStartOf(row, cell < 0 ? model.rows[row].cells.length - 1 : cell) };
}

interface Workbench {
  readonly view: EditorView;
  readonly offset: number;
  state: EditorState;
  parsed: ParsedTable;
  changes: ChangeSet;
  selection: CellSelection;
}

function openTable(view: EditorView): Workbench | TableProblem {
  const { state } = view;
  const { from, to } = state.selection.main;
  const range = sourceTableRange(state, state.selection.main.head);
  if (!range) return "none";
  const source = tableSource(state.sliceDoc(range.from, range.to));
  if (!source) return "unreadable";
  const offset = range.from + source.shift;
  const table = EditorState.create({
    doc: source.doc,
    extensions: [latexTreeLanguage, EditorState.tabSize.of(state.tabSize)],
  });
  const parsed = parsedTable(table);
  if (!parsed) return "unreadable";
  const inside = (pos: number) => Math.max(0, Math.min(table.doc.length, pos - offset));
  return {
    view,
    offset,
    state: table,
    parsed,
    changes: ChangeSet.empty(table.doc.length),
    selection: new CellSelection(coordinateAt(parsed, inside(from)), coordinateAt(parsed, inside(to))),
  };
}

function change(bench: Workbench, edit: TableEdit | null): boolean {
  if (!edit) return false;
  const transaction = bench.state.update({ changes: edit.changes });
  const parsed = parsedTable(transaction.state);
  if (!parsed) return false;
  bench.state = transaction.state;
  bench.parsed = parsed;
  bench.changes = bench.changes.compose(transaction.changes);
  if (edit.selection) bench.selection = edit.selection;
  return true;
}

function commit(bench: Workbench): TableResult {
  const { row, column } = bench.selection.anchor;
  const { model } = bench.parsed;
  const cell = model.cellAt(Math.min(row, model.rowCount - 1), Math.min(column, model.columnCount - 1));
  const changes: ChangeSpec[] = [];
  bench.changes.iterChanges((fromA, toA, _fromB, _toB, insert) => {
    changes.push({ from: fromA + bench.offset, to: toA + bench.offset, insert });
  }, true);
  bench.view.dispatch({
    changes,
    selection: EditorSelection.cursor(bench.offset + (cell.multiColumn ? cell.from : cell.to)),
    scrollIntoView: true,
    userEvent: "input.table",
  });
  bench.view.focus();
  return DONE;
}

function firstCellGaps(bench: Workbench): number[] {
  return bench.parsed.model.rows.map((_, row) => {
    const { from } = rowCells(bench, row);
    return from - bench.state.doc.lineAt(from).from;
  });
}

function closedGaps(bench: Workbench, before: readonly number[]): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  firstCellGaps(bench).forEach((gap, row) => {
    const { from } = rowCells(bench, row);
    const extra = gap - (before[row] ?? gap);
    if (extra > 0 && bench.state.sliceDoc(from - extra, from).trim() === "") changes.push({ from: from - extra, to: from });
  });
  return changes;
}

function gapsAfter(bench: Workbench, column: number): readonly (string | null)[] {
  if (column < 0) return [];
  const { model } = bench.parsed;
  return model.rows.map((_, row) => {
    if (model.cellBounds(row, column).to !== column) return null;
    const { to } = rangeOfCell(model.cellAt(row, column));
    const gap = /^[ \t]*/u.exec(bench.state.sliceDoc(to, bench.state.doc.lineAt(to).to))?.[0] ?? "";
    return gap;
  });
}

function restoredGaps(bench: Workbench, column: number, before: readonly (string | null)[]): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  gapsAfter(bench, column).forEach((gap, row) => {
    const wanted = before[row];
    if (gap === null || wanted === null || wanted === undefined || gap === wanted || gap.length <= wanted.length) return;
    const { to } = rangeOfCell(bench.parsed.model.cellAt(row, column));
    changes.push({ from: to, to: to + gap.length, insert: wanted });
  });
  return changes;
}

function rowsOf(model: TableModel, selection: CellSelection): CellSelection {
  const { minRow, maxRow } = selection.bounds;
  return new CellSelection({ row: minRow, column: 0 }, { row: maxRow, column: model.columnCount - 1 });
}

function columnsOf(model: TableModel, selection: CellSelection): CellSelection {
  const { minColumn, maxColumn } = selection.bounds;
  return new CellSelection({ row: 0, column: minColumn }, { row: model.rowCount - 1, column: maxColumn });
}

function rowCells(bench: Workbench, row: number): TextRange {
  const { cells } = bench.parsed.model.rows[row];
  return { from: rangeOfCell(cells[0]).from, to: rangeOfCell(cells[cells.length - 1]).to };
}

function swapped(state: EditorState, first: TextRange, second: TextRange): ChangeSpec[] {
  return [
    { from: first.from, to: first.to, insert: state.sliceDoc(second.from, second.to) },
    { from: second.from, to: second.to, insert: state.sliceDoc(first.from, first.to) },
  ];
}

function moveRow(bench: Workbench, step: -1 | 1): TableProblem | null {
  const { row, column } = bench.selection.head;
  const other = row + step;
  if (other < 0 || other >= bench.parsed.model.rowCount) return "edge";
  const [upper, lower] = [Math.min(row, other), Math.max(row, other)];
  const moved = change(bench, {
    changes: swapped(bench.state, rowCells(bench, upper), rowCells(bench, lower)),
    selection: CellSelection.cell(other, column),
  });
  return moved ? null : "unreadable";
}

function columnIsPlain(model: TableModel, column: number): boolean {
  return model.rows.every((_, row) => cellSpan(model.cellAt(row, column)) === 1);
}

function withBordersOf(column: ColumnSpec, place: ColumnSpec): ColumnSpec {
  return {
    ...column,
    borderLeft: place.borderLeft,
    borderRight: place.borderRight,
    spacingLeft: place.spacingLeft,
    spacingRight: place.spacingRight,
  };
}

function specEdit(bench: Workbench, columns: ColumnSpec[]): ChangeSpec {
  return { from: bench.parsed.spec.from, to: bench.parsed.spec.to, insert: serializeColumnSpec(columns) };
}

function readColumns(bench: Workbench): ColumnSpec[] {
  return parseColumnSpec(bench.state.sliceDoc(bench.parsed.spec.from, bench.parsed.spec.to));
}

function moveColumn(bench: Workbench, step: -1 | 1): TableProblem | null {
  const { model } = bench.parsed;
  const { row, column } = bench.selection.head;
  const other = column + step;
  if (other < 0 || other >= model.columnCount) return "edge";
  if (!columnIsPlain(model, column) || !columnIsPlain(model, other)) return "merged";
  const [left, right] = [Math.min(column, other), Math.max(column, other)];
  const columns = readColumns(bench);
  const [first, second] = [columns[left], columns[right]];
  columns[left] = withBordersOf(second, first);
  columns[right] = withBordersOf(first, second);
  const changes: ChangeSpec[] = [specEdit(bench, columns)];
  for (let index = 0; index < model.rowCount; index += 1) {
    changes.push(...swapped(bench.state, model.cellAt(index, left), model.cellAt(index, right)));
  }
  return change(bench, { changes, selection: CellSelection.cell(row, other) }) ? null : "unreadable";
}

const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

function displayWidth(text: string): number {
  let width = 0;
  for (const character of text.normalize("NFC").replace(/\p{M}/gu, "")) width += WIDE.test(character) ? 2 : 1;
  return width;
}

function padded(text: string, width: number, alignment: ColumnAlignment): string {
  const space = Math.max(0, width - displayWidth(text));
  return alignment === "right" ? " ".repeat(space) + text : text + " ".repeat(space);
}

function alignCells(bench: Workbench): TableProblem | null {
  const { state, parsed } = bench;
  const { model } = parsed;
  const texts = model.rows.map((row) => row.cells.map((cell) => {
    const range = rangeOfCell(cell);
    return state.sliceDoc(range.from, range.to).trim();
  }));
  const single = model.rows.map((_, row) => {
    const range = rowCells(bench, row);
    return !state.sliceDoc(range.from, parsed.rowSeparators[row]?.from ?? range.to).includes("\n");
  });
  const widths = model.columns.map((_, column) =>
    Math.max(
      0,
      ...model.rows.map((_, row) => {
        const index = model.cellIndexAt(row, column);
        return single[row] && cellSpan(model.rows[row].cells[index]) === 1 ? displayWidth(texts[row][index]) : 0;
      }),
    ),
  );
  const changes: ChangeSpec[] = [];
  model.rows.forEach((row, index) => {
    if (!single[index]) return;
    const separator = parsed.rowSeparators[index];
    let column = 0;
    const cells = row.cells.map((cell, at) => {
      const span = cellSpan(cell);
      const width = widths.slice(column, column + span).reduce((sum, value) => sum + value, 0) + 3 * (span - 1);
      const alignment = span === 1 ? model.columns[column].alignment : "left";
      column += span;
      const last = at === row.cells.length - 1;
      return last && !separator ? padded(texts[index][at], alignment === "right" ? width : 0, alignment) : padded(texts[index][at], width, alignment);
    });
    const range = rowCells(bench, index);
    const to = separator ? separator.from : range.to;
    const insert = cells.join(" & ") + (separator ? " " : "");
    if (state.sliceDoc(range.from, to) !== insert) changes.push({ from: range.from, to, insert });
  });
  return change(bench, { changes, selection: null }) ? null : "unreadable";
}

const PRESETS: Partial<Record<TableCommand, BorderPreset>> = {
  bordersNone: "none",
  bordersAll: "all",
  bordersBooktabs: "booktabs",
};
const ALIGNMENTS: Partial<Record<TableCommand, ColumnAlignment>> = {
  alignLeft: "left",
  alignCenter: "center",
  alignRight: "right",
};

function apply(bench: Workbench, command: TableCommand): TableProblem | null {
  const { state, parsed, selection } = bench;
  const { model } = parsed;
  const preset = PRESETS[command];
  if (preset) return change(bench, borderPresetEdit(state, parsed, preset)) ? null : "unreadable";
  const alignment = ALIGNMENTS[command];
  if (alignment) {
    const target = selection.isMergedCell(model) ? selection : columnsOf(model, selection);
    return change(bench, { ...alignmentEdit(state, parsed, target, alignment), selection: null }) ? null : "unreadable";
  }
  const firstOf = (edit: TableEdit, column: number): TableEdit => ({
    ...edit,
    selection: edit.selection && CellSelection.cell(edit.selection.anchor.row, column),
  });
  switch (command) {
    case "rowAbove":
      return change(bench, firstOf(insertRowsEdit(state, parsed, selection, "above"), 0)) ? null : "unreadable";
    case "rowBelow":
      return change(bench, firstOf(insertRowsEdit(state, parsed, selection, "below"), 0)) ? null : "unreadable";
    case "columnLeft":
    case "columnRight": {
      const edit = insertColumnsEdit(state, parsed, selection, command === "columnLeft" ? "left" : "right");
      const column = edit.selection?.anchor.column ?? 0;
      return change(bench, { ...edit, selection: CellSelection.cell(selection.head.row, column) }) ? null : "unreadable";
    }
    case "deleteRow":
      return change(bench, deleteSelectionEdit(state, parsed, rowsOf(model, selection))) ? null : "unreadable";
    case "deleteColumn": {
      const columns = columnsOf(model, selection);
      if (!columns.eq(columns.expand(model))) return "merged";
      const left = columns.bounds.minColumn - 1;
      const before = firstCellGaps(bench);
      const after = gapsAfter(bench, left);
      if (!change(bench, deleteSelectionEdit(state, parsed, columns))) return "unreadable";
      const gaps = left < 0 ? closedGaps(bench, before) : restoredGaps(bench, left, after);
      return change(bench, { changes: gaps, selection: null }) ? null : "unreadable";
    }
    case "clearCells":
      return change(bench, { ...clearCellsEdit(parsed, selection), selection }) ? null : "unreadable";
    case "moveRowUp":
      return moveRow(bench, -1);
    case "moveRowDown":
      return moveRow(bench, 1);
    case "moveColumnLeft":
      return moveColumn(bench, -1);
    case "moveColumnRight":
      return moveColumn(bench, 1);
    default:
      return alignCells(bench);
  }
}

export function runTableCommand(view: EditorView, command: TableCommand): TableResult {
  const bench = openTable(view);
  if (typeof bench === "string") return problem(bench);
  const failed = apply(bench, command);
  return failed ? problem(failed) : commit(bench);
}

export interface CopiedColumns {
  readonly text: string;
  readonly columns: readonly ColumnSpec[];
}

function columnRows(bench: Workbench, minColumn: number, maxColumn: number): string[][] {
  const { model } = bench.parsed;
  return model.rows.map((_, row) => {
    const cells: string[] = [];
    for (let column = minColumn; column <= maxColumn; column += 1) {
      const cell = model.cellAt(row, column);
      const lines = bench.state.sliceDoc(cell.from, cell.to).split("\n");
      cells.push(lines.map((line) => line.trim()).filter(Boolean).join(" "));
    }
    return cells;
  });
}

export function copyColumns(view: EditorView, cut: boolean): { result: TableResult; copied: CopiedColumns | null } {
  const bench = openTable(view);
  if (typeof bench === "string") return { result: problem(bench), copied: null };
  const { model } = bench.parsed;
  const { minColumn, maxColumn } = bench.selection.bounds;
  for (let column = minColumn; column <= maxColumn; column += 1) {
    if (!columnIsPlain(model, column)) return { result: problem("merged"), copied: null };
  }
  const copied = {
    text: columnRows(bench, minColumn, maxColumn).map((cells) => cells.join("\t")).join("\n"),
    columns: readColumns(bench).slice(minColumn, maxColumn + 1),
  };
  if (!cut) return { result: DONE, copied };
  const failed = apply(bench, "deleteColumn");
  return failed ? { result: problem(failed), copied: null } : { result: commit(bench), copied };
}

function pastedRows(text: string): string[][] {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  while (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return lines.map((line) => line.split("\t"));
}

function escapeCell(text: string): string {
  return text.replace(/(?<!\\)&/gu, String.raw`\&`);
}

export function pasteColumns(view: EditorView, text: string, remembered: CopiedColumns | null): TableResult {
  const bench = openTable(view);
  if (typeof bench === "string") return problem(bench);
  const lines = pastedRows(text);
  const width = Math.max(...lines.map((line) => line.length));
  const { row, column } = bench.selection.head;
  const extra = lines.length - bench.parsed.model.rowCount;
  if (extra > 0) {
    const last = CellSelection.cell(bench.parsed.model.rowCount - 1, 0);
    if (!change(bench, insertRowsEdit(bench.state, bench.parsed, last, "below", extra))) return problem("unreadable");
  }
  const { model } = bench.parsed;
  if (!model.rows.every((_, index) => model.cellBounds(index, column).to === column)) return problem("merged");
  const known = remembered?.text === text ? remembered.columns : [];
  const columns = readColumns(bench);
  const preset = model.borderPreset();
  const added = Array.from({ length: width }, (_, index) => ({
    ...(known[index] ?? plainColumn("left")),
    borderLeft: 0,
    borderRight: preset === "all" ? 1 : 0,
  }));
  columns.splice(column + 1, 0, ...added);
  const changes: ChangeSpec[] = [specEdit(bench, columns)];
  model.rows.forEach((_, index) => {
    const cells = Array.from({ length: width }, (_, at) => escapeCell(lines[index]?.[at]?.trim() ?? ""));
    const at = rangeOfCell(model.cellAt(index, column)).to;
    const insert = cells.map((cell) => ` & ${cell}`.trimEnd()).join("");
    const spaced = /\s/u.test(bench.state.sliceDoc(at - 1, at));
    const tight = bench.state.sliceDoc(at, at + 1) === "\\";
    changes.push({ from: at, insert: (spaced ? insert.trimStart() : insert) + (tight ? " " : "") });
  });
  const pasted = change(bench, { changes, selection: CellSelection.cell(row, column + 1) });
  return pasted ? commit(bench) : problem("unreadable");
}
