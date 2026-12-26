import { type EditorView, WidgetType } from "@codemirror/view";
import { type MathPrelude, NO_MATH_PRELUDE } from "../../math-macros";
import { type MathRenderResult, renderMathSource } from "../../math-render";
import { placeSelectionInsideBlock } from "../selection";

export function renderVisualMath(source: string, display: boolean, prelude: MathPrelude = NO_MATH_PRELUDE): MathRenderResult {
  return renderMathSource(source, display, prelude);
}

export function replaceWithMarkup(element: HTMLElement, html: string): void {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  element.replaceChildren(...Array.from(parsed.body.childNodes));
}

export function paintMath(
  element: HTMLElement,
  source: string,
  display: boolean,
  prelude: MathPrelude = NO_MATH_PRELUDE,
): MathRenderResult {
  const result = renderVisualMath(source, display, prelude);
  element.classList.toggle("ofl-visual-math-error", result.status !== "ready");
  if (result.status === "ready") {
    element.removeAttribute("title");
    replaceWithMarkup(element, result.html);
  } else {
    element.textContent = source;
    if (result.message) element.title = result.message;
  }
  return result;
}

export class MathWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly display: boolean,
    readonly prelude: MathPrelude = NO_MATH_PRELUDE,
  ) {
    super();
  }

  toDOM(view: EditorView): HTMLElement {
    const element: HTMLElement = document.createElement(this.display ? "div" : "span");
    element.className = `ofl-visual-math ofl-visual-math-${this.display ? "display" : "inline"}`;
    paintMath(element, this.source, this.display, this.prelude);
    if (this.display) {
      element.addEventListener("mouseup", (event) => {
        event.preventDefault();
        view.dispatch(placeSelectionInsideBlock(view, event));
      });
    }
    return element;
  }

  eq(other: MathWidget): boolean {
    return other.source === this.source && other.display === this.display && other.prelude.key === this.prelude.key;
  }

  updateDOM(element: HTMLElement): boolean {
    paintMath(element, this.source, this.display, this.prelude);
    return true;
  }

  ignoreEvent(event: Event): boolean {
    if (event.type === "mouseup") return false;
    return this.display || event.type !== "mousedown";
  }

  coordsAt(element: HTMLElement): DOMRect {
    return element.getBoundingClientRect();
  }

  get estimatedHeight(): number {
    return this.display ? this.source.split("\n").length * 40 : -1;
  }
}
