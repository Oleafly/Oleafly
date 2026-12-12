import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const CHOSEN = '[data-state="active"], [aria-pressed="true"], [aria-checked="true"], [aria-selected="true"], [aria-current="page"]';
const WATCHED = ["data-state", "aria-pressed", "aria-checked", "aria-selected", "aria-current"];

function offsetIn(list: HTMLElement, item: HTMLElement): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = item; node && node !== list; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

export function SlidingHighlight({ className }: Readonly<{ className?: string }>) {
  const highlight = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const own = highlight.current;
    const list = own?.parentElement;
    if (!own || !list) return;
    let watched: Element | null = null;
    let placed = false;
    const place = () => {
      const chosen = list.querySelector<HTMLElement>(CHOSEN);
      if (chosen !== watched) {
        sizes?.disconnect();
        sizes?.observe(list);
        if (chosen) sizes?.observe(chosen);
        watched = chosen;
      }
      const shown = chosen !== null && chosen.offsetWidth > 0;
      own.style.opacity = shown ? "1" : "0";
      if (!shown) {
        placed = false;
        return;
      }
      const { x, y } = offsetIn(list, chosen);
      if (!placed) own.style.transitionDuration = "0s";
      own.style.width = `${chosen.offsetWidth}px`;
      own.style.height = `${chosen.offsetHeight}px`;
      own.style.transform = `translate(${x}px, ${y}px)`;
      if (!placed) {
        own.getBoundingClientRect();
        own.style.transitionDuration = "";
        placed = true;
      }
    };
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    sizes?.observe(list);
    const choices = new MutationObserver(place);
    choices.observe(list, { subtree: true, childList: true, attributeFilter: WATCHED });
    place();
    return () => {
      sizes?.disconnect();
      choices.disconnect();
    };
  }, []);
  return (
    <span
      ref={highlight}
      aria-hidden
      data-sliding-highlight=""
      className={cn(
        "pointer-events-none absolute left-0 top-0 -z-10 opacity-0 transition-[transform,width,height] duration-250 ease-drawer motion-reduce:transition-none",
        className,
      )}
    />
  );
}
