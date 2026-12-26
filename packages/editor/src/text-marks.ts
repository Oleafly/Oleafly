import { EditorSelection } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";
import { type SectionLanguage, sectionLanguage } from "./section-moves";

type Marks = Partial<Record<SectionLanguage, readonly [string, string]>>;

const HIGHLIGHT: Marks = { typst: ["#highlight[", "]"], latex: ["\\hl{", "}"], markdown: ["==", "=="] };
const STRIKE: Marks = { typst: ["#strike[", "]"], latex: ["\\sout{", "}"], markdown: ["~~", "~~"] };
const PAGE_BREAK: Partial<Record<SectionLanguage, string>> = { typst: "#pagebreak()", latex: "\\newpage" };

function wrap(marks: Marks): Command {
  return (view) => {
    const language = sectionLanguage(view);
    const pair = language && marks[language];
    if (!pair || view.state.readOnly) return false;
    const [before, after] = pair;
    const { state } = view;
    view.dispatch(
      state.changeByRange((range) => {
        const outer = { from: range.from - before.length, to: range.to + after.length };
        const wrapped =
          outer.from >= 0 &&
          state.sliceDoc(outer.from, range.from) === before &&
          state.sliceDoc(range.to, outer.to) === after;
        if (wrapped) {
          return {
            changes: [
              { from: outer.from, to: range.from },
              { from: range.to, to: outer.to },
            ],
            range: EditorSelection.range(range.anchor - before.length, range.head - before.length),
          };
        }
        return {
          changes: [
            { from: range.from, insert: before },
            { from: range.to, insert: after },
          ],
          range: EditorSelection.range(range.anchor + before.length, range.head + before.length),
        };
      }),
      { scrollIntoView: true, userEvent: "input.mark" },
    );
    return true;
  };
}

export const highlightText = wrap(HIGHLIGHT);
export const strikeText = wrap(STRIKE);

export function insertPageBreak(view: EditorView): boolean {
  const language = sectionLanguage(view);
  const text = language && PAGE_BREAK[language];
  if (!text || view.state.readOnly) return false;
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const blank = line.text.trim() === "";
  const insert = blank ? `${text}\n` : `\n\n${text}\n`;
  const from = blank ? line.from : line.to;
  view.dispatch({
    changes: { from, to: line.to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}
