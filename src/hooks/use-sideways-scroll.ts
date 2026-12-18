import { useEffect } from "react";

export interface SidewaysScrollActive {
  selector: string;
  attribute: string;
}

export type ScrollAxis = "x" | "y";

export interface ScrollEdgesOptions {
  readonly axis?: ScrollAxis;
  readonly enabled?: boolean;
}

export const SIDEWAYS_FADE = "sideways-fade";

export const VERTICAL_FADE = "vertical-fade";

const EDGES = {
  x: ["data-overflow-start", "data-overflow-end"],
  y: ["data-overflow-top", "data-overflow-bottom"],
} as const;

function markEdges(element: HTMLElement, axis: ScrollAxis) {
  const sideways = axis === "x";
  const hidden = sideways ? element.scrollWidth - element.clientWidth : element.scrollHeight - element.clientHeight;
  const offset = sideways ? element.scrollLeft : element.scrollTop;
  const [before, after] = EDGES[axis];
  element.toggleAttribute(before, hidden > 1 && offset > 1);
  element.toggleAttribute(after, hidden > 1 && offset < hidden - 1);
}

function revealSideways(strip: HTMLElement, item: HTMLElement) {
  const style = getComputedStyle(strip);
  const shown = strip.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  const inner = shown.left + strip.clientLeft;
  const before = box.left - inner - (Number.parseFloat(style.scrollPaddingLeft) || 0);
  const after = box.right - inner - strip.clientWidth + (Number.parseFloat(style.scrollPaddingRight) || 0);
  if (before < -1 && after <= 1) strip.scrollLeft += Math.max(before, after);
  else if (after > 1 && before >= -1) strip.scrollLeft += Math.min(before, after);
}

export function useScrollEdges(element: HTMLElement | null, options: boolean | ScrollEdgesOptions = true) {
  const settings: ScrollEdgesOptions = typeof options === "boolean" ? { enabled: options } : options;
  const { axis = "x", enabled = true } = settings;
  useEffect(() => {
    if (!enabled || !element) return;
    const mark = () => markEdges(element, axis);
    const resizes = new ResizeObserver(mark);
    const watch = () => {
      resizes.disconnect();
      resizes.observe(element);
      for (const child of element.children) resizes.observe(child);
    };
    const changes = new MutationObserver(() => {
      watch();
      mark();
    });
    mark();
    watch();
    changes.observe(element, { childList: true });
    element.addEventListener("scroll", mark, { passive: true });
    return () => {
      changes.disconnect();
      resizes.disconnect();
      element.removeEventListener("scroll", mark);
      for (const edge of EDGES[axis]) element.removeAttribute(edge);
    };
  }, [element, enabled, axis]);
}

export function useSidewaysScroll(
  strip: HTMLElement | null,
  active: SidewaysScrollActive,
  enabled = true,
) {
  const { selector, attribute } = active;
  useScrollEdges(strip, enabled);
  useEffect(() => {
    if (!enabled || !strip) return;
    const onWheel = (event: WheelEvent) => {
      if (strip.scrollWidth <= strip.clientWidth) return;
      if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
    };
    const reveal = () => {
      const current = strip.querySelector<HTMLElement>(selector);
      if (current) revealSideways(strip, current);
    };
    const resizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(reveal);
    resizes?.observe(strip);
    let watched: HTMLElement | null = null;
    const revealActive = () => {
      const current = strip.querySelector<HTMLElement>(selector);
      if (current !== watched) {
        if (watched) resizes?.unobserve(watched);
        if (current) resizes?.observe(current);
        watched = current;
      }
      reveal();
    };
    const addsActive = (record: MutationRecord) =>
      [...record.addedNodes].some(
        (node) => node instanceof Element && (node.matches(selector) || node.querySelector(selector) !== null),
      );
    revealActive();
    const observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === "attributes" || addsActive(record))) revealActive();
    });
    observer.observe(strip, { subtree: true, childList: true, attributeFilter: [attribute] });
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      resizes?.disconnect();
      strip.removeEventListener("wheel", onWheel);
    };
  }, [strip, enabled, selector, attribute]);
}
