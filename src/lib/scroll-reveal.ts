import { onNativeScrollbar } from "./native-scrollbar";

const LINGER_MS = 600;
const SHOWN = "data-scrollbar-shown";
const SHOWN_INSIDE = "data-scrollbar-shown-inside";
const HOVERED = "hover";
const TERMINAL = ".xterm";

type Mark = Readonly<{ element: Element; attribute: string }>;

function sameMark(a: Mark | null, b: Mark | null): boolean {
  return a?.element === b?.element && a?.attribute === b?.attribute;
}

function markFor(scroller: Element): Mark | null {
  const editable = scroller.closest("[contenteditable]");
  if (!editable) return { element: scroller, attribute: SHOWN };
  return editable.parentElement && { element: editable.parentElement, attribute: SHOWN_INSIDE };
}

function markUnder(event: PointerEvent): Mark | null {
  const { target } = event;
  if (!(target instanceof Element)) return null;
  const terminal = target.closest(`${TERMINAL} .scrollbar`)?.closest(TERMINAL);
  if (terminal) return { element: terminal, attribute: SHOWN };
  return onNativeScrollbar(target, event) ? markFor(target) : null;
}

export function installScrollReveal(root: Document = document): () => void {
  let shown: (Mark & { until: number })[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered: Mark | null = null;

  const sweep = () => {
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    shown = shown.filter((entry) => {
      if (sameMark(entry, hovered)) return true;
      if (entry.until > now) {
        next = Math.min(next, entry.until);
        return true;
      }
      entry.element.removeAttribute(entry.attribute);
      return false;
    });
    timer = Number.isFinite(next) ? setTimeout(sweep, next - now) : undefined;
  };
  const show = (mark: Mark) => {
    const until = Date.now() + LINGER_MS;
    const entry = shown.find((other) => sameMark(other, mark));
    if (entry) entry.until = until;
    else {
      mark.element.setAttribute(mark.attribute, "");
      shown.push({ ...mark, until });
    }
    timer ??= setTimeout(sweep, LINGER_MS);
  };
  const hover = (mark: Mark | null) => {
    if (sameMark(mark, hovered)) return;
    if (hovered) {
      hovered.element.setAttribute(hovered.attribute, "");
      show(hovered);
    }
    hovered = mark;
    if (!mark) return;
    show(mark);
    mark.element.setAttribute(mark.attribute, HOVERED);
  };

  const onScroll = ({ target }: Event) => {
    const mark = target instanceof Element ? markFor(target) : null;
    if (mark) show(mark);
  };
  const onWheel = ({ target }: Event) => {
    const terminal = target instanceof Element ? target.closest(TERMINAL) : null;
    if (terminal) show({ element: terminal, attribute: SHOWN });
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.buttons === 0) hover(markUnder(event));
  };
  const onPointerOut = (event: PointerEvent) => {
    if (event.relatedTarget === null && event.buttons === 0) hover(null);
  };

  const passive = { capture: true, passive: true } as const;
  root.addEventListener("scroll", onScroll, passive);
  root.addEventListener("wheel", onWheel, passive);
  root.addEventListener("pointerout", onPointerOut, passive);
  root.addEventListener("pointermove", onPointerMove, passive);
  return () => {
    clearTimeout(timer);
    root.removeEventListener("scroll", onScroll, passive);
    root.removeEventListener("wheel", onWheel, passive);
    root.removeEventListener("pointerout", onPointerOut, passive);
    root.removeEventListener("pointermove", onPointerMove, passive);
  };
}
