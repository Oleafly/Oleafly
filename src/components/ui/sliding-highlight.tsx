import { type ReactNode, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export const ACCENT_HIGHLIGHT = "bg-primary";

export const ACCENT_HIGHLIGHT_TEXT = "text-primary-foreground";

const CHOSEN = '[data-state="active"], [aria-pressed="true"], [aria-checked="true"]:not([role="switch"]), [aria-selected="true"], [aria-current="page"]';
const WATCHED = ["data-state", "aria-pressed", "aria-checked", "aria-selected", "aria-current"];

const round = (value: number) => Math.round(value * 100) / 100;

function placeIn(list: HTMLElement, item: HTMLElement): { left: number; top: number; width: number; height: number } {
  const outer = list.getBoundingClientRect();
  const inner = item.getBoundingClientRect();
  const style = getComputedStyle(list);
  const scale = outer.width / Number.parseFloat(style.width) || 1;
  return {
    left: round((inner.left - outer.left) / scale - (Number.parseFloat(style.borderLeftWidth) || 0) + list.scrollLeft),
    top: round((inner.top - outer.top) / scale - (Number.parseFloat(style.borderTopWidth) || 0) + list.scrollTop),
    width: round(inner.width / scale),
    height: round(inner.height / scale),
  };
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
      const box = placeIn(list, item);
      if (!placed) own.style.transitionDuration = "0s";
      own.style.left = `${box.left}px`;
      own.style.width = `${box.width}px`;
      own.style.top = column ? "" : `${box.top}px`;
      own.style.height = column ? "" : `${box.height}px`;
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
        "pointer-events-none absolute left-0 top-0 -z-10 opacity-0 transition-[left,top,width,height] duration-250 ease-drawer motion-reduce:transition-none",
        column && "h-full",
        className,
      )}
    >
      {children}
    </span>
  );
}
