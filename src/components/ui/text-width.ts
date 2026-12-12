import { useSyncExternalStore } from "react";

const BASE_FONT_SIZE = 16;
const BUTTON_CHROME = 32;
const LATIN_CHAR = 6.5;
const WIDE_CHAR = 11;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u;

let cached: { applied: string; size: number } | null = null;
let observer: MutationObserver | null = null;
const listeners = new Set<() => void>();

function appliedFontSize(): string {
  return typeof document === "undefined" ? "" : document.documentElement.style.fontSize;
}

function computedRootFontSize(): number {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return BASE_FONT_SIZE;
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : BASE_FONT_SIZE;
}

export function rootFontSize(): number {
  const applied = appliedFontSize();
  if (cached?.applied !== applied) cached = { applied, size: computedRootFontSize() };
  return cached.size;
}

function follow(listener: () => void): () => void {
  listeners.add(listener);
  if (!observer && typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    observer = new MutationObserver(() => {
      if (cached?.applied === appliedFontSize()) return;
      for (const notify of listeners) notify();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    observer?.disconnect();
    observer = null;
  };
}

export function useRootFontSize(): number {
  return useSyncExternalStore(follow, rootFontSize, () => BASE_FONT_SIZE);
}

export function textWidth(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? WIDE_CHAR : LATIN_CHAR;
  return Math.ceil(width);
}

export function labelWidth(text: string): number {
  return BUTTON_CHROME + textWidth(text);
}
