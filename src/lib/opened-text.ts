import type { EditorHost } from "@oleafly/editor/CodeMirrorEditor";
import { onPathsMoved, type PathsMovedEvent, useFilesStore } from "@/store/files";
import { createEmitter } from "./emitter";
import { lineChanges, linesOf, withOthersEdits } from "./line-changes";

type LineChangeSource = NonNullable<EditorHost["lineChanges"]>;
type EditorText = Parameters<LineChangeSource["changes"]>[1];

interface OpenedText {
  readonly text: string;
  lines?: readonly string[];
}

const openedTexts = new Map<string, OpenedText>();
const replaced = createEmitter();

function followFiles(files: Readonly<Record<string, { readonly content: string }>>): void {
  for (const path of openedTexts.keys()) {
    if (files[path] === undefined) openedTexts.delete(path);
  }
  for (const [path, { content }] of Object.entries(files)) {
    if (!openedTexts.has(path)) openedTexts.set(path, { text: content });
  }
}

function followMove({ projectId, from, to }: PathsMovedEvent): void {
  if (useFilesStore.getState().projectId !== projectId) return;
  const moved = [...openedTexts].filter(([path]) => path === from || path.startsWith(`${from}/`));
  for (const [path] of moved) openedTexts.delete(path);
  for (const [path, opened] of moved) openedTexts.set(`${to}${path.slice(from.length)}`, opened);
}

export function startOpenedTexts(): () => void {
  followFiles(useFilesStore.getState().files);
  const stopFiles = useFilesStore.subscribe(({ files }, previous) => {
    if (files !== previous.files) followFiles(files);
  });
  const stopMoves = onPathsMoved(followMove);
  return () => {
    stopFiles();
    stopMoves();
  };
}

function editorLines(doc: EditorText): string[] {
  const lines = doc.toJSON();
  return lines.some((line) => line.endsWith("\r")) ? lines.map((line) => line.replace(/\r$/u, "")) : lines;
}

export const lineChangesSinceOpened: LineChangeSource = {
  changes(path, doc) {
    const opened = openedTexts.get(path);
    if (!opened) return [];
    opened.lines ??= linesOf(opened.text);
    return lineChanges(opened.lines, editorLines(doc));
  },
  subscribe: replaced.subscribe,
};

export function keepOthersEdits(projectId: string, path: string, before: string, after: string): void {
  const opened = openedTexts.get(path);
  if (!opened || useFilesStore.getState().projectId !== projectId) return;
  const text = withOthersEdits(opened.text, before, after);
  if (text === opened.text) return;
  openedTexts.set(path, { text });
  replaced.emit();
}
