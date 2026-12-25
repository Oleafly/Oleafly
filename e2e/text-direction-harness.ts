import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { languageForPath } from "/packages/editor/src/languages.ts";
import { textSelection } from "/packages/editor/src/selection-layer.ts";
import { editorTheme } from "/packages/editor/src/theme.ts";
import { loadTypstParser } from "/packages/editor/src/typst.ts";

interface MountOptions {
  path?: string;
  width?: number;
  wrap?: boolean;
  caret?: number;
}

interface Glyph {
  at: number;
  text: string;
  left: number;
  right: number;
  row: number;
}

let view: EditorView | null = null;

function current(): EditorView {
  if (!view) throw new Error("no editor is mounted");
  return view;
}

function settled(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function mount(doc: string, { path = "main.tex", width = 760, wrap = true, caret = 0 }: MountOptions = {}) {
  view?.destroy();
  if (path.endsWith(".typ")) await loadTypstParser();
  const host = document.getElementById("host");
  if (!host) throw new Error("host is missing");
  host.style.width = `${width}px`;
  view = new EditorView({
    parent: host,
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(caret),
      extensions: [
        lineNumbers(),
        history(),
        drawSelection(),
        textSelection(),
        bracketMatching(),
        closeBrackets(),
        languageForPath(path) ?? [],
        editorTheme(),
        wrap ? EditorView.lineWrapping : [],
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
      ],
    }),
  });
  view.focus();
  await settled();
}

function lineElement(number: number): HTMLElement {
  const { node } = current().domAtPos(current().state.doc.line(number).from);
  const element = node instanceof HTMLElement ? node : node.parentElement;
  const line = element?.closest<HTMLElement>(".cm-line");
  if (!line) throw new Error(`line ${number} is not drawn`);
  return line;
}

function glyphs(number: number): Glyph[] {
  const line = lineElement(number);
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const found: Glyph[] = [];
  const tops: number[] = [];
  let at = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    for (let index = 0; index < text.length; index += 1, at += 1) {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const box = range.getClientRects()[0];
      if (!box) continue;
      const middle = (box.top + box.bottom) / 2;
      let row = tops.findIndex((top) => Math.abs(top - middle) < 8);
      if (row < 0) row = tops.push(middle) - 1;
      found.push({ at, text: text[index], left: box.left, right: box.right, row });
    }
  }
  return found;
}

function fonts(number: number): { text: string; family: string; spacing: string }[] {
  const walker = document.createTreeWalker(lineElement(number), NodeFilter.SHOW_TEXT);
  const runs: { text: string; family: string; spacing: string }[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement) continue;
    const { fontFamily, letterSpacing } = getComputedStyle(node.parentElement);
    runs.push({ text: node.nodeValue ?? "", family: fontFamily, spacing: letterSpacing });
  }
  return runs;
}

function selectionBoxes(): { left: number; right: number; top: number }[] {
  return [...current().dom.querySelectorAll(".cm-textSelectionLayer .cm-selectionBackground")].map((element) => {
    const { left, right, top } = element.getBoundingClientRect();
    return { left, right, top };
  });
}

Object.assign(window, {
  __direction: {
    mount,
    settled,
    glyphs,
    selectionBoxes,
    direction: (number: number) => getComputedStyle(lineElement(number)).direction,
    fonts,
    setFont: (name: string) => {
      if (name) document.documentElement.style.setProperty("--cm-rtl-font", JSON.stringify(name));
      else document.documentElement.style.removeProperty("--cm-rtl-font");
    },
    caretBox: () => {
      const { main } = current().state.selection;
      const box = current().coordsAtPos(main.head, main.assoc || 1);
      return box && { left: box.left, top: box.top, bottom: box.bottom };
    },
    head: () => current().state.selection.main.head,
    doc: () => current().state.doc.toString(),
    select: async (anchor: number, head: number) => {
      current().dispatch({ selection: { anchor, head } });
      current().focus();
      await settled();
    },
  },
});
document.body.dataset.fixtureState = "mounted";
