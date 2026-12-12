import { useEffect, useState } from "react";
import { watchVisibility, whenNearViewport } from "@/hooks/use-near-viewport";

export const PREFETCH_MARGIN = "600px 0px";
export const MOUNT_MARGIN = "100% 0px";
export const RELEASE_MARGIN = "300% 0px";
export const LINE_REM = 1.375;
const MAX_RESERVED_LINES = 400;
const RESERVED_EXTRA_LINES = 8;

export function reservedLines(added: number | null, removed: number | null): number {
  return Math.min((added ?? 0) + (removed ?? 0) + RESERVED_EXTRA_LINES, MAX_RESERVED_LINES);
}

export function anchorDelta(sectionTop: number, previousHeight: number, nextHeight: number, scrollTop: number): number {
  return sectionTop + previousHeight <= scrollTop ? nextHeight - previousHeight : 0;
}

export interface SectionWindow {
  prefetch: boolean;
  mounted: boolean;
}

export function useSectionWindow(element: Element | null, root: Element | null, enabled: boolean): SectionWindow {
  const [prefetch, setPrefetch] = useState(false);
  const [near, setNear] = useState(false);
  const [kept, setKept] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    if (!element || !enabled) return;
    const stops = [
      whenNearViewport(element, () => setPrefetch(true), PREFETCH_MARGIN, root),
      watchVisibility(element, setNear, MOUNT_MARGIN, root),
      watchVisibility(element, setKept, RELEASE_MARGIN, root),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [element, enabled, root]);
  if (enabled && near && !mounted) setMounted(true);
  if (mounted && (!enabled || (!near && !kept))) setMounted(false);
  return { prefetch: enabled && (prefetch || near), mounted: enabled && (mounted || near) };
}

export function anchorScroll(scroller: HTMLElement): { observe(section: HTMLElement): () => void; disconnect(): void } {
  const heights = new WeakMap<Element, number>();
  const observer =
    typeof ResizeObserver === "function"
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            const section = entry.target as HTMLElement;
            const next = section.offsetHeight;
            const previous = heights.get(section) ?? next;
            heights.set(section, next);
            const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
            const delta = anchorDelta(top, previous, next, scroller.scrollTop);
            if (delta !== 0) scroller.scrollTop += delta;
          }
        })
      : null;
  return {
    observe(section) {
      heights.set(section, section.offsetHeight);
      observer?.observe(section);
      return () => {
        observer?.unobserve(section);
        heights.delete(section);
      };
    },
    disconnect() {
      observer?.disconnect();
    },
  };
}

export function revealDelta(top: number, bottom: number, viewTop: number, viewBottom: number): number {
  if (top >= viewTop && bottom <= viewBottom) return 0;
  return (top + bottom) / 2 - (viewTop + viewBottom) / 2;
}
