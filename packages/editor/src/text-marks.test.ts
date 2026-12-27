// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { type SectionLanguage, setSectionHost } from "./section-moves";
import { highlightText, insertPageBreak, strikeText } from "./text-marks";

let view: EditorView | null = null;

function editor(doc: string, language: SectionLanguage | null, ranges: readonly (readonly [number, number])[], readOnly = false): EditorView {
  setSectionHost(() => (language ? { language, chapters: false } : null));
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges.map(([anchor, head]) => EditorSelection.range(anchor, head))),
      extensions: [EditorState.allowMultipleSelections.of(true), EditorState.readOnly.of(readOnly)],
    }),
  });
  return view;
}

afterEach(() => {
  view?.destroy();
  view = null;
  setSectionHost(() => null);
});

const text = () => view?.state.doc.toString();
const selected = () => view?.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);

describe("marking text", () => {
  it.each([
    ["latex", highlightText, "a \\hl{word} b"],
    ["latex", strikeText, "a \\sout{word} b"],
    ["typst", highlightText, "a #highlight[word] b"],
    ["typst", strikeText, "a #strike[word] b"],
    ["markdown", highlightText, "a ==word== b"],
    ["markdown", strikeText, "a ~~word~~ b"],
  ] as const)("in %s goes on and off again and keeps the word selected", (language, command, marked) => {
    const target = editor("a word b", language, [[2, 6]]);
    expect(command(target)).toBe(true);
    expect(text()).toBe(marked);
    expect(selected()).toBe("word");
    command(target);
    expect(text()).toBe("a word b");
    expect(selected()).toBe("word");
  });

  it("works on every selection, and leaves the cursor inside when nothing is selected", () => {
    strikeText(editor("one two", "markdown", [[0, 3], [4, 7]]));
    expect(text()).toBe("~~one~~ ~~two~~");
    view?.destroy();
    highlightText(editor("", "latex", [[0, 0]]));
    expect(text()).toBe("\\hl{}");
    expect(view?.state.selection.main.head).toBe(4);
  });

  it("leaves other files and read-only ones alone", () => {
    expect(highlightText(editor("word", null, [[0, 4]]))).toBe(false);
    view?.destroy();
    expect(strikeText(editor("word", "latex", [[0, 4]], true))).toBe(false);
    expect(text()).toBe("word");
  });
});

describe("a page break", () => {
  it("gets a line of its own", () => {
    insertPageBreak(editor("first\nlast", "latex", [[2, 2]]));
    expect(text()).toBe("first\n\n\\newpage\n\nlast");
    view?.destroy();
    insertPageBreak(editor("first\n\nlast", "typst", [[6, 6]]));
    expect(text()).toBe("first\n#pagebreak()\n\nlast");
  });

  it("is not offered in Markdown or in a read-only file", () => {
    expect(insertPageBreak(editor("text", "markdown", [[0, 0]]))).toBe(false);
    view?.destroy();
    expect(insertPageBreak(editor("text", "latex", [[0, 0]], true))).toBe(false);
  });
});
