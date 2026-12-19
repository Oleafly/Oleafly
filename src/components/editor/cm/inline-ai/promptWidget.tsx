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

class PromptWidget extends WidgetType {
  eq() {
    return true;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "cm-inline-prompt";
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
