import type { EditorView } from "@codemirror/view";

const THEME_ATTRIBUTES = ["class", "style", "data-theme", "data-editor-theme"];

export function watchEditorTheme(view: EditorView, onChange: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {};
  let live = true;
  const observer = new MutationObserver(onChange);
  const watch = (element: Element) => observer.observe(element, { attributes: true, attributeFilter: THEME_ATTRIBUTES });
  watch(view.dom.ownerDocument.documentElement);
  queueMicrotask(() => {
    const themed = view.dom.parentElement?.closest("[data-editor-theme]");
    if (themed && live) watch(themed);
  });
  return () => {
    live = false;
    observer.disconnect();
  };
}
