import type { Editor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import { useSyncExternalStore } from "react";
import { createEmitter } from "@/lib/emitter";

export interface VisualFigureOptions {
  path: string;
  width: string | null;
  placement?: string | null;
  centering: boolean;
  caption: string | null;
  label: string | null;
}

export interface WysiwygInsertions {
  insertLatex(view: EditorView, source: string, block: boolean): void;
  /** Leaves spaces at the ends out of the selection and returns the rest as Markdown, or an empty text. */
  takeSelection(view: EditorView): string;
  /** Puts Markdown in place of the selection and selects the part of it between `from` and `to`. */
  insertMarkdown(view: EditorView, source: string, select: { from: number; to: number }): void;
}

let insertions: WysiwygInsertions | null = null;

let editor: Editor | null = null;
let loaded: { editor: Editor; path: string } | null = null;
const documentChanged = createEmitter();
const editorChanged = createEmitter();
let visible = false;
let setVisibility: ((visible: boolean) => void) | null = null;
let flushPendingEdits: (() => void) | null = null;
let projectSessionGeneration = 0;
let projectNavigation: {
  goToDefinition: () => boolean;
  findReferences: () => boolean;
} | null = null;
let projectIntelligenceCurrent = false;
const projectIntelligenceChanged = createEmitter();

export function setWysiwygEditor(e: Editor | null) {
  if (editor === e) return;
  editor = e;
  editorChanged.emit();
}

export function getWysiwygEditor(): Editor | null {
  return editor;
}

export function useWysiwygEditor(): Editor | null {
  return useSyncExternalStore(editorChanged.subscribe, getWysiwygEditor);
}

/** Records the file whose text a Visual editor holds, once it has loaded it. */
export function setWysiwygDocument(owner: Editor, path: string | null) {
  if (loaded?.editor === owner && loaded.path === path) return;
  loaded = path === null ? null : { editor: owner, path };
  documentChanged.emit();
}

/** Resolves with the Visual editor once it holds `path`, or null if aborted. */
export function waitForWysiwygDocument(path: string, signal: AbortSignal): Promise<Editor | null> {
  const ready = () => (editor && loaded?.editor === editor && loaded.path === path ? editor : null);
  const now = ready();
  if (now || signal.aborted) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (found: Editor | null) => {
      unsubscribe();
      signal.removeEventListener("abort", abort);
      resolve(found);
    };
    const abort = () => finish(null);
    const unsubscribe = documentChanged.subscribe(() => {
      const found = ready();
      if (found) finish(found);
    });
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function setWysiwygInsertions(value: WysiwygInsertions | null) {
  insertions = value;
}

export function getWysiwygInsertions(): WysiwygInsertions | null {
  return insertions;
}

export function setWysiwygVisible(v: boolean) {
  visible = v;
}

export function isWysiwygActive(): boolean {
  return visible && editor != null;
}

export function setWysiwygVisibilityController(
  controller: ((visible: boolean) => void) | null,
) {
  setVisibility = controller;
}

export function setWysiwygFlushController(controller: (() => void) | null) {
  flushPendingEdits = controller;
}

export function flushWysiwygPendingEdits() {
  flushPendingEdits?.();
}

export function invalidateWysiwygProjectSession() {
  flushPendingEdits = null;
  projectSessionGeneration++;
}

export function getWysiwygProjectSessionGeneration(): number {
  return projectSessionGeneration;
}

export function revealSourceEditor() {
  setVisibility?.(false);
}

export function setWysiwygProjectNavigation(
  navigation: typeof projectNavigation,
) {
  projectNavigation = navigation;
}

export function goToWysiwygDefinition(): boolean {
  return projectNavigation?.goToDefinition() ?? false;
}

export function findWysiwygReferences(): boolean {
  return projectNavigation?.findReferences() ?? false;
}

export function setWysiwygProjectIntelligenceCurrent(current: boolean) {
  if (projectIntelligenceCurrent === current) return;
  projectIntelligenceCurrent = current;
  projectIntelligenceChanged.emit();
}

export function getWysiwygProjectIntelligenceCurrent(): boolean {
  return projectIntelligenceCurrent;
}

export const subscribeWysiwygProjectIntelligence = projectIntelligenceChanged.subscribe;
