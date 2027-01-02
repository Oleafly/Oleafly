const PAGE_TEXT = ".textLayer:not([hidden]), .pdf-screen-reader-layer";

export function startTabAtPageInView(pages: HTMLElement, pageInView: () => HTMLElement | undefined): () => void {
  const scroller = pages.parentElement;
  if (scroller) scroller.tabIndex = 0;
  const below = document.createElement("span");
  below.className = "fixed";
  below.ariaHidden = "true";
  const enter = () => {
    const text = pageInView()?.querySelector<HTMLElement>(PAGE_TEXT);
    (text ?? below).focus({ preventScroll: true });
    return text;
  };
  below.addEventListener("focus", enter);
  pages.after(below);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.ctrlKey || event.metaKey) return;
    below.tabIndex = event.shiftKey ? 0 : -1;
    if (!event.shiftKey && document.activeElement === scroller && enter()) event.preventDefault();
  };
  document.addEventListener("keydown", onKeyDown, true);
  return () => {
    document.removeEventListener("keydown", onKeyDown, true);
    below.remove();
  };
}
