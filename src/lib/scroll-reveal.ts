const SHOWN_MS = 600;
const SCROLLING = "data-scrolling";
const SCROLLING_INSIDE = "data-scrolling-inside";

export function installScrollReveal(root: Document = document): () => void {
  const shown = new Map<Element, { attribute: string; until: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const sweep = () => {
    const now = Date.now();
    for (const [element, { attribute, until }] of shown) {
      if (until > now) continue;
      element.removeAttribute(attribute);
      shown.delete(element);
    }
    const next = Math.min(...[...shown.values()].map(({ until }) => until));
    timer = shown.size > 0 ? setTimeout(sweep, next - now) : undefined;
  };
  const show = (element: Element, attribute: string) => {
    const until = Date.now() + SHOWN_MS;
    const entry = shown.get(element);
    if (entry) {
      entry.until = until;
      return;
    }
    element.setAttribute(attribute, "");
    shown.set(element, { attribute, until });
    timer ??= setTimeout(sweep, SHOWN_MS);
  };
  const onScroll = ({ target }: Event) => {
    if (!(target instanceof Element)) return;
    const editable = target.closest("[contenteditable]");
    if (!editable) show(target, SCROLLING);
    else if (editable.parentElement) show(editable.parentElement, SCROLLING_INSIDE);
  };
  const onWheel = ({ target }: Event) => {
    const terminal = target instanceof Element ? target.closest(".xterm") : null;
    if (terminal) show(terminal, SCROLLING);
  };

  const options = { capture: true, passive: true } as const;
  root.addEventListener("scroll", onScroll, options);
  root.addEventListener("wheel", onWheel, options);
  return () => {
    clearTimeout(timer);
    root.removeEventListener("scroll", onScroll, options);
    root.removeEventListener("wheel", onWheel, options);
  };
}
