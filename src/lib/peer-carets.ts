import { labelLightness, REMOTE_PART_STYLES } from "./peer-colors";
import type { PeerNameModeSource } from "./peer-name-modes";
import { prefersReducedMotion } from "./reduced-motion";

export const PEER_NAME_SHOW_MS = 3_000;
export const PEER_NAME_HOVER_PX = 4;

export interface PeerCaretLook {
  id: string;
  name: string | null;
  hue: number;
}

export interface PeerNames {
  touch(id: string): void;
  dispose(): void;
}

const namesByRoot = new WeakMap<Element, { shown(id: string): boolean }>();

function showName(caret: HTMLElement, shown: boolean): void {
  const label = caret.firstElementChild;
  if (label instanceof HTMLElement) label.style.opacity = shown ? "1" : "0";
}

export function peerCaretElement(caret: PeerCaretLook, prefix: string, within: Element): HTMLElement {
  const root = document.createElement("span");
  root.className = `${prefix}-remote-caret`;
  root.setAttribute("contenteditable", "false");
  root.setAttribute("aria-hidden", "true");
  root.dataset.peerCaret = caret.id;
  Object.assign(root.style, REMOTE_PART_STYLES.caret);
  root.style.setProperty("--remote-hue", String(caret.hue));
  if (caret.name) {
    const label = document.createElement("span");
    label.className = `${prefix}-remote-caret-label`;
    Object.assign(label.style, REMOTE_PART_STYLES.label);
    label.style.setProperty("--remote-label-lightness", `${labelLightness(caret.hue)}%`);
    if (!prefersReducedMotion()) label.style.transition = "opacity 150ms ease";
    label.textContent = caret.name;
    root.append(label);
    showName(root, namesByRoot.get(within)?.shown(caret.id) ?? true);
  }
  return root;
}

function caretsIn(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-peer-caret]"));
}

function near(rect: DOMRect, x: number, y: number, slop: number): boolean {
  return x >= rect.left - slop && x <= rect.right + slop && y >= rect.top && y <= rect.bottom;
}

function caretAt(root: Element, x: number, y: number): string | null {
  for (const caret of caretsIn(root)) {
    const label = caret.firstElementChild;
    const named = label instanceof HTMLElement && label.style.opacity !== "0";
    if (near(caret.getBoundingClientRect(), x, y, PEER_NAME_HOVER_PX)) return caret.dataset.peerCaret ?? null;
    if (named && near(label.getBoundingClientRect(), x, y, 0)) return caret.dataset.peerCaret ?? null;
  }
  return null;
}

export function createPeerNames(root: HTMLElement, source: PeerNameModeSource): PeerNames {
  const active = new Map<string, ReturnType<typeof setTimeout>>();
  let hovered: string | null = null;
  let frame: number | null = null;
  let pointer: { x: number; y: number } | null = null;
  const shown = (id: string) => {
    const mode = source.mode();
    return mode === "always" || hovered === id || (mode === "active" && active.has(id));
  };
  const refresh = () => {
    for (const caret of caretsIn(root)) showName(caret, shown(caret.dataset.peerCaret ?? ""));
  };
  const hover = (id: string | null) => {
    if (id === hovered) return;
    hovered = id;
    refresh();
  };
  const onMove = (event: MouseEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      if (pointer) hover(caretAt(root, pointer.x, pointer.y));
    });
  };
  const onLeave = () => {
    pointer = null;
    hover(null);
  };
  root.addEventListener("mousemove", onMove);
  root.addEventListener("mouseleave", onLeave);
  const stopMode = source.subscribe(refresh);
  namesByRoot.set(root, { shown });
  return {
    touch: (id) => {
      clearTimeout(active.get(id));
      active.set(
        id,
        setTimeout(() => {
          active.delete(id);
          refresh();
        }, PEER_NAME_SHOW_MS),
      );
      refresh();
    },
    dispose: () => {
      for (const timer of active.values()) clearTimeout(timer);
      active.clear();
      if (frame !== null) cancelAnimationFrame(frame);
      root.removeEventListener("mousemove", onMove);
      root.removeEventListener("mouseleave", onLeave);
      stopMode();
      namesByRoot.delete(root);
    },
  };
}
