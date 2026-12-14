import { type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export const ACCENT_HIGHLIGHT = "bg-primary";

export const ACCENT_HIGHLIGHT_TEXT = "text-primary-foreground";

const CHOSEN = '[data-state="active"], [aria-pressed="true"], [aria-checked="true"]:not([role="switch"]), [aria-selected="true"], [aria-current="page"]';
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

export function SlidingHighlight({
  className,
  column = false,
  chosen = CHOSEN,
  children,
}: Readonly<{ className?: string; column?: boolean; chosen?: string; children?: ReactNode }>) {
  const highlight = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const own = highlight.current;
    const list = own?.parentElement;
    if (!own || !list) return;
    let watched: Element | null = null;
    let placed = false;
    const place = () => {
      const item = list.querySelector<HTMLElement>(chosen);
      if (item !== watched) {
        sizes?.disconnect();
        sizes?.observe(list);
        if (item) sizes?.observe(item);
        watched = item;
      }
      const shown = item !== null && item.offsetWidth > 0;
      own.style.opacity = shown ? "1" : "0";
      if (!shown) {
        placed = false;
        return;
      }
      const { x, y } = offsetIn(list, item);
      if (!placed) own.style.transitionDuration = "0s";
      own.style.width = `${item.offsetWidth}px`;
      own.style.height = column ? "" : `${item.offsetHeight}px`;
      own.style.transform = `translate(${x}px, ${column ? 0 : y}px)`;
      if (!placed) {
        own.getBoundingClientRect();
        own.style.transitionDuration = "";
        placed = true;
      }
    };
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    sizes?.observe(list);
    const choices = new MutationObserver(place);
    const named = [...chosen.matchAll(/\[([\w-]+)/g)].map((match) => match[1]);
    choices.observe(list, { subtree: true, childList: true, attributeFilter: [...new Set([...WATCHED, ...named])] });
    place();
    return () => {
      sizes?.disconnect();
      choices.disconnect();
    };
  }, [column, chosen]);
  return (
    <span
      ref={highlight}
      aria-hidden
      data-sliding-highlight=""
      className={cn(
        "pointer-events-none absolute left-0 top-0 -z-10 opacity-0 transition-[transform,width,height] duration-250 ease-drawer motion-reduce:transition-none",
        column && "h-full",
        className,
      )}
    >
      {children}
    </span>
  );
}
