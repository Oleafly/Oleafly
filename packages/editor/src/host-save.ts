import type { EditorView } from "@codemirror/view";

export interface HostActions {
  save?: () => void;
  close?: () => void;
}

const handlers = new WeakMap<EditorView, HostActions>();

export function registerHostActions(view: EditorView, actions: HostActions): void {
  handlers.set(view, actions);
}

export function unregisterHostActions(view: EditorView): void {
  handlers.delete(view);
}

function run(view: EditorView, action: keyof HostActions): boolean {
  const handler = handlers.get(view)?.[action];
  if (!handler) return false;
  handler();
  return true;
}

export function runHostSave(view: EditorView): boolean {
  return run(view, "save");
}

export function runHostClose(view: EditorView): boolean {
  return run(view, "close");
}
