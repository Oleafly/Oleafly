import { type Extension, RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { hasRtlText, rtlRuns } from "@oleafly/latex/text-direction";

const UNJOINED_SCRIPT = /[\u0590-\u05ff\u0780-\u07bf\ufb1d-\ufb4f]/;

function rtlTextClass(run: string): string {
  return UNJOINED_SCRIPT.test(run) ? "cm-rtl-text" : "cm-rtl-text cm-joined-text";
}

const separate = Decoration.mark({ class: "cm-rtl-text", inclusive: true });
const joined = Decoration.mark({ class: "cm-rtl-text cm-joined-text", inclusive: true });

function rtlTextDecorations({ state, visibleRanges }: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of visibleRanges) {
    const text = state.sliceDoc(from, to);
    if (!hasRtlText(text)) continue;
    for (const run of rtlRuns(text)) {
      builder.add(from + run.from, from + run.to, UNJOINED_SCRIPT.test(run.text) ? separate : joined);
    }
  }
  return builder.finish();
}

class RtlText {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = rtlTextDecorations(view);
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.viewportChanged) this.decorations = rtlTextDecorations(update.view);
  }
}

const rtlTextTheme = EditorView.baseTheme({
  // Without a right-to-left font the variable is unset, which makes this inherit the font around it.
  ".cm-rtl-text": {
    fontFamily: "var(--cm-rtl-font), var(--cm-font-family, var(--font-mono))",
    // Another font sits higher or lower on the line, which would make rows uneven.
    lineHeight: "1",
  },
  // Space between joined letters pulls words such as those in Arabic apart.
  ".cm-joined-text": { letterSpacing: "0" },
});

/** Marks right-to-left words, so they can use a font of their own whatever the editor font covers. */
export const rtlText: Extension = [
  ViewPlugin.fromClass(RtlText, { decorations: (plugin) => plugin.decorations }),
  rtlTextTheme,
];

function boundaryAt(root: HTMLElement, offset: number, atEnd: boolean): [Node, number] {
  const texts = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let passed = 0;
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const length = node.nodeValue?.length ?? 0;
    if (offset < passed + length || (atEnd && offset === passed + length)) return [node, offset - passed];
    passed += length;
  }
  return [root, root.childNodes.length];
}

export function wrapText(root: HTMLElement, from: number, to: number, className: string): void {
  const range = root.ownerDocument.createRange();
  range.setStart(...boundaryAt(root, from, false));
  range.setEnd(...boundaryAt(root, to, true));
  const wrapper = root.ownerDocument.createElement("span");
  wrapper.className = className;
  wrapper.append(range.extractContents());
  range.insertNode(wrapper);
}

/** The same marks for a line drawn outside the editor's own content. */
export function markRtlText(element: HTMLElement): void {
  for (const run of rtlRuns(element.textContent ?? "")) wrapText(element, run.from, run.to, rtlTextClass(run.text));
}
