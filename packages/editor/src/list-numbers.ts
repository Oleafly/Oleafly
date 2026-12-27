import { type ChangeSpec, EditorState, type Extension } from "@codemirror/state";

const ITEM = /^([ \t]*)(\d{1,9})([.)])(?=[ \t]|$)/u;
const MOVES = ["move.line", "delete.line", "input.duplicate", "input.copyline"] as const;

interface Item {
  readonly line: number;
  readonly indent: number;
  readonly from: number;
  readonly digits: string;
  readonly mark: string;
}

function itemAt(state: EditorState, number: number): Item | null {
  const line = state.doc.line(number);
  const match = ITEM.exec(line.text);
  if (!match) return null;
  return { line: number, indent: match[1].replaceAll("\t", "    ").length, from: line.from + match[1].length, digits: match[2], mark: match[3] };
}

function listStart(state: EditorState, item: Item): number {
  let start = item.line;
  for (let number = item.line - 1; number >= 1; number -= 1) {
    const { text } = state.doc.line(number);
    if (text.trim() === "") break;
    const other = itemAt(state, number);
    if (other && other.indent === item.indent && other.mark === item.mark) start = number;
    else if ((/^[ \t]*/u.exec(text)?.[0].replaceAll("\t", "    ").length ?? 0) <= item.indent) break;
  }
  return start;
}

export function renumberedList(state: EditorState, lineNumber: number): ChangeSpec[] {
  const item = itemAt(state, lineNumber);
  if (!item) return [];
  const start = listStart(state, item);
  const items: Item[] = [];
  for (let number = start; number <= state.doc.lines; number += 1) {
    const { text } = state.doc.line(number);
    if (text.trim() === "") break;
    const other = itemAt(state, number);
    if (other && other.indent === item.indent && other.mark === item.mark) items.push(other);
    else if ((/^[ \t]*/u.exec(text)?.[0].replaceAll("\t", "    ").length ?? 0) <= item.indent) break;
  }
  const values = items.map((entry) => Number(entry.digits));
  if (values.length < 2 || new Set(values).size === 1) return [];
  const first = Math.min(...values);
  return items.flatMap((entry, index) =>
    Number(entry.digits) === first + index
      ? []
      : [{ from: entry.from, to: entry.from + entry.digits.length, insert: String(first + index) }],
  );
}

export function renumberMovedItems(): Extension {
  return EditorState.transactionFilter.of((transaction) => {
    if (!transaction.docChanged || !MOVES.some((event) => transaction.isUserEvent(event))) return transaction;
    const { state } = transaction;
    const changes = renumberedList(state, state.doc.lineAt(state.selection.main.head).number);
    return changes.length === 0 ? transaction : [transaction, { changes, sequential: true }];
  });
}
