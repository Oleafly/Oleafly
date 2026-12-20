import { type EditorView, WidgetType } from "@codemirror/view";
import { QueryClientProvider } from "@tanstack/react-query";
import { Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { i18n } from "@/i18n";
import { lazy } from "@/lib/preloadable";
import { appQueryClient } from "@/lib/query";

const InlineEditPanel = lazy(
  () => import("./InlineEditPanel").then((module) => ({ default: module.InlineEditPanel })),
  { warm: true },
);

const OWN_POINTER =
  "input, textarea, select, button, a, label, [role='menuitem'], [role='option'], [contenteditable='true'], .select-text";

function keepSelectionOut(event: MouseEvent) {
  const panel = event.currentTarget;
  const own = event.target instanceof Element ? event.target.closest(OWN_POINTER) : null;
  if (own && panel instanceof Node && panel.contains(own)) return;
  event.preventDefault();
}

class PromptWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "cm-inline-prompt";
    dom.addEventListener("mousedown", keepSelectionOut);
    const root = createRoot(dom);
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => view.requestMeasure());
    resize?.observe(dom);
    (dom as unknown as { _reactRoot?: Root })._reactRoot = root;
    (dom as unknown as { _resize?: ResizeObserver })._resize = resize;
    root.render(
      <QueryClientProvider client={appQueryClient()}>
        <I18nextProvider i18n={i18n}>
          <Suspense fallback={null}>
            <InlineEditPanel />
          </Suspense>
        </I18nextProvider>
      </QueryClientProvider>,
    );
    return dom;
  }

  destroy(dom: HTMLElement) {
    (dom as unknown as { _resize?: ResizeObserver })._resize?.disconnect();
    const root = (dom as unknown as { _reactRoot?: Root })._reactRoot;
    queueMicrotask(() => root?.unmount());
  }

  ignoreEvent() {
    return true;
  }
}

export const promptWidget = new PromptWidget();
