import { findNext, openSearchPanel, SearchQuery, setSearchQuery } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import { lineNumbers, EditorView } from "@codemirror/view";
import { latexLanguage } from "codemirror-lang-latex";
import {
  centerWithinEditor,
  revealEditorRange,
  selectWordNearLine,
  setEditorView,
} from "/packages/editor/src/controller.ts";
import { liveMathPreview } from "/packages/editor/src/math-preview.ts";
import { vscodeSearch } from "/packages/editor/src/search-panel.ts";
import { stickyScroll } from "/packages/editor/src/sticky-scroll.ts";
import { englishEditorMessage } from "/packages/editor/src/test-messages.ts";
import { editorTheme } from "/packages/editor/src/theme.ts";
import { buildLargeLatexBookProject } from "/test/fixtures/editor-support/large-book.ts";

const source = buildLargeLatexBookProject().source;
const warnings: string[] = [];
const originalWarn = console.warn.bind(console);
console.warn = (...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
  originalWarn(...args);
};

let view: EditorView | null = null;

function frames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) => {
      if (left <= 0) resolve();
      else requestAnimationFrame(() => step(left - 1));
    };
    step(count);
  });
}

function gutterDrift(current: EditorView): number {
  const viewport = current.scrollDOM.getBoundingClientRect();
  const onScreen = (rect: DOMRect) => rect.bottom >= viewport.top && rect.top <= viewport.bottom;
  let drift = 0;
  for (const gutter of Array.from(current.dom.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement"))) {
    const text = gutter.textContent?.trim() ?? "";
    if (!/^\d+$/.test(text) || gutter.style.visibility === "hidden") continue;
    const lineNumber = Number(text);
    if (lineNumber < 1 || lineNumber > current.state.doc.lines) continue;
    const position = current.domAtPos(current.state.doc.line(lineNumber).from, 1);
    const element = position.node.nodeType === Node.ELEMENT_NODE ? (position.node as Element) : position.node.parentElement;
    const line = element?.closest(".cm-line");
    if (!line) continue;
    const lineRect = line.getBoundingClientRect();
    const gutterRect = gutter.getBoundingClientRect();
    if (onScreen(lineRect) || onScreen(gutterRect)) drift = Math.max(drift, Math.abs(gutterRect.top - lineRect.top));
  }
  return drift;
}

function uncovered(current: EditorView) {
  const box = current.scrollDOM.getBoundingClientRect();
  const covers = [".cm-stickyScroll", ".cm-panels-top"].map(
    (selector) => current.dom.querySelector(selector)?.getBoundingClientRect().bottom ?? box.top,
  );
  return { top: Math.max(box.top, ...covers), bottom: box.top + current.scrollDOM.clientHeight };
}

function placement(current: EditorView, from: number, to: number) {
  const start = current.coordsAtPos(from, 1);
  const end = current.coordsAtPos(to, -1);
  const area = uncovered(current);
  const scroller = current.scrollDOM;
  const clamped = scroller.scrollTop <= 0 || scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1;
  if (!start || !end) return { visible: false, offset: Number.POSITIVE_INFINITY, clamped };
  const top = Math.min(start.top, end.top);
  const bottom = Math.max(start.bottom, end.bottom);
  return {
    visible: top >= area.top && bottom <= area.bottom,
    offset: (top + bottom) / 2 - (area.top + area.bottom) / 2,
    clamped,
  };
}

function mountEditor(width: number, doc: string, extensions: Extension[] = []): EditorView {
  view?.destroy();
  warnings.length = 0;
  const host = document.getElementById("host");
  if (!host) throw new Error("host is missing");
  host.style.width = `${width}px`;
  const mounted = new EditorView({
    parent: host,
    doc,
    extensions: [
      editorTheme(),
      lineNumbers(),
      centerWithinEditor,
      EditorView.lineWrapping,
      latexLanguage,
      liveMathPreview("latex"),
      ...extensions,
    ],
  });
  view = mounted;
  setEditorView(mounted);
  return mounted;
}

async function jumpThrough(width: number, lines: number[]) {
  const current = mountEditor(width, source);
  await frames(6);
  const jumps = [];
  for (const line of lines) {
    const position = current.state.doc.line(line).from;
    revealEditorRange(current, position);
    await frames(30);
    jumps.push({ line, offset: placement(current, position, position).offset, drift: gutterDrift(current) });
  }
  return { rowHeight: current.defaultLineHeight, jumps, warnings: [...warnings] };
}

function paragraph(index: number, marks: Record<number, string> = {}): string {
  return Array.from({ length: 420 }, (_, word) => marks[word] ?? `p${index}w${word}`).join(" ");
}

const PARAGRAPHS = [
  "\\section{Introduction}",
  "",
  paragraph(1, { 12: "needle", 400: "needle" }),
  "",
  paragraph(2),
  "",
  "\\section{Method}",
  "",
  paragraph(3, { 210: "needle" }),
  "",
  paragraph(4, { 415: "needle" }),
].join("\n");

async function wordsInLongParagraphs(width: number, words: string[]) {
  const current = mountEditor(width, PARAGRAPHS, [stickyScroll()]);
  await frames(6);
  const jumps = [];
  for (const word of words) {
    const paragraphLine = Number(/^p(\d+)/.exec(word)?.[1] ?? "1");
    const line = [3, 5, 9, 11][paragraphLine - 1];
    const before = current.scrollDOM.scrollTop;
    const found = selectWordNearLine(line, word);
    await frames(30);
    const { from, to } = current.state.selection.main;
    jumps.push({
      word,
      found,
      selected: current.state.sliceDoc(from, to),
      moved: current.scrollDOM.scrollTop !== before,
      paragraphHeight: current.lineBlockAt(from).height,
      editorHeight: current.scrollDOM.clientHeight,
      ...placement(current, from, to),
      drift: gutterDrift(current),
    });
  }
  return { rowHeight: current.defaultLineHeight, jumps, warnings: [...warnings] };
}

async function searchLongParagraphs(width: number, steps: number) {
  const current = mountEditor(width, PARAGRAPHS, [stickyScroll(), vscodeSearch(englishEditorMessage)]);
  openSearchPanel(current);
  current.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "needle" })) });
  await frames(6);
  const matches = [];
  for (let step = 0; step < steps; step++) {
    const before = current.scrollDOM.scrollTop;
    findNext(current);
    await frames(30);
    const { from, to } = current.state.selection.main;
    matches.push({
      at: from,
      selected: current.state.sliceDoc(from, to),
      moved: current.scrollDOM.scrollTop !== before,
      ...placement(current, from, to),
      drift: gutterDrift(current),
    });
  }
  return { rowHeight: current.defaultLineHeight, matches, warnings: [...warnings] };
}

Object.assign(window, { __editorJump: { jumpThrough, wordsInLongParagraphs, searchLongParagraphs } });
