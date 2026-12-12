import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { DockGesture } from "@oleafly/workspace/dock";
import { slotAlong } from "@oleafly/workspace/geometry";
import { placeAmong, trackReorderDrag } from "./reorder-drag";

const ITEM = "data-reorder-item";
const STRIP = "data-reorder-strip";
const TEXT_ENTRY = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

interface StripDrop {
  id: string;
  slot: number;
  left: number;
  top: number;
  width: number;
  height: number;
  docked?: boolean;
}

export interface StripDock {
  start(id: string): DockGesture;
}

export interface StripItemProps {
  "data-reorder-item": string;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
}

export interface StripReorder {
  readonly dragging: string | null;
  readonly strip: { ref: RefObject<HTMLDivElement | null>; "data-reorder-strip": "" };
  item(id: string): StripItemProps;
  readonly indicator: ReactNode;
}

function idOf(item: Element): string {
  return item.getAttribute(ITEM) ?? "";
}

function itemsOf(strip: HTMLElement, order: readonly string[]): HTMLElement[] {
  return [...strip.querySelectorAll<HTMLElement>(`[${ITEM}]`)].filter(
    (item) => item.closest(`[${STRIP}]`) === strip && order.includes(idOf(item)),
  );
}

export function movedItem(current: readonly string[], next: readonly string[]): { id: string; to: number } | null {
  const first = current.findIndex((id, index) => id !== next[index]);
  if (first < 0) return null;
  let last = current.length - 1;
  while (last > first && current[last] === next[last]) last -= 1;
  if (next[first] === current[last]) return { id: current[last], to: first };
  return { id: current[first], to: last };
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

function ownItem(strip: HTMLElement | null, target: HTMLElement, order: readonly string[]): HTMLElement | null {
  const own = target.closest<HTMLElement>(`[${ITEM}]`);
  return strip && own?.closest(`[${STRIP}]`) === strip && order.includes(idOf(own)) ? own : null;
}

function dropAt(strip: HTMLElement, own: HTMLElement, order: readonly string[], x: number): StripDrop {
  const others = itemsOf(strip, order)
    .filter((item) => item !== own)
    .map((item) => item.getBoundingClientRect());
  const slot = slotAlong(others, x, "x");
  const box = own.getBoundingClientRect();
  const area = strip.getBoundingClientRect();
  const before = others[slot - 1];
  const after = others[slot];
  let gap = box.left + box.width / 2;
  if (before && after) gap = (before.right + after.left) / 2;
  else if (after) gap = after.left;
  else if (before) gap = before.right;
  const span = Math.max(strip.scrollWidth, area.width);
  const left = Math.max(0, Math.min(gap - area.left + strip.scrollLeft - box.width / 2, span - box.width));
  return { id: idOf(own), slot, left, top: box.top - area.top + strip.scrollTop, width: box.width, height: box.height };
}

export function useStripReorder(
  order: readonly string[],
  onReorder: (next: string[]) => void,
  dock?: () => StripDock | null,
): StripReorder {
  const stripRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const orderRef = useRef(order);
  orderRef.current = order;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const cleanup = useRef<(() => void) | null>(null);
  const refocus = useRef<HTMLElement | null>(null);
  const [drop, setDrop] = useState<StripDrop | null>(null);

  useEffect(() => () => cleanup.current?.(), []);

  useEffect(() => {
    const element = refocus.current;
    refocus.current = null;
    if (element?.isConnected && element !== document.activeElement) element.focus();
  });

  const begin = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const strip = stripRef.current;
    if (event.button !== 0 || !strip) return;
    if (event.target instanceof Element && event.target.closest(TEXT_ENTRY)) return;
    const own = ownItem(strip, event.currentTarget, orderRef.current);
    if (!own) return;
    const id = idOf(own);
    let docking: DockGesture | null = null;
    cleanup.current?.();
    cleanup.current = trackReorderDrag<StripDrop>(event, {
      axis: dockRef.current ? undefined : "x",
      locate: (x, point) => {
        docking ??= dockRef.current?.()?.start(id) ?? null;
        if (docking?.over(point)) return { id, slot: -1, left: 0, top: 0, width: 0, height: 0, docked: true };
        return dropAt(strip, own, orderRef.current, x);
      },
      show: (shown) => {
        setDrop(shown);
        if (!shown) docking?.hide();
      },
      land: (landed) => {
        if (landed.docked) {
          docking?.drop();
          return;
        }
        const current = orderRef.current;
        const visible = itemsOf(strip, current).map(idOf);
        const next = placeAmong(current, visible, id, landed.slot);
        if (!sameOrder(next, current)) onReorderRef.current(next);
      },
    });
  }, []);

  const step = useCallback((event: ReactKeyboardEvent<HTMLElement>) => {
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    if (event.target instanceof Element && event.target.closest(TEXT_ENTRY)) return;
    const strip = stripRef.current;
    const own = ownItem(strip, event.currentTarget, orderRef.current);
    if (!strip || !own) return;
    event.preventDefault();
    const id = idOf(own);
    const current = orderRef.current;
    const visible = itemsOf(strip, current).map(idOf);
    const slot = visible.indexOf(id) + (event.key === "ArrowLeft" ? -1 : 1);
    if (slot < 0 || slot >= visible.length) return;
    const focused = document.activeElement;
    refocus.current = focused instanceof HTMLElement && own.contains(focused) ? focused : null;
    onReorderRef.current(placeAmong(current, visible, id, slot));
  }, []);

  const item = useCallback(
    (id: string): StripItemProps => ({ "data-reorder-item": id, onPointerDown: begin, onKeyDown: step }),
    [begin, step],
  );

  return useMemo<StripReorder>(
    () => ({
      dragging: drop?.id ?? null,
      strip: { ref: stripRef, "data-reorder-strip": "" },
      item,
      indicator: drop && !drop.docked ? (
        <div
          aria-hidden
          data-reorder-drop={drop.slot}
          className="pointer-events-none absolute z-30 rounded-md border border-primary/60 bg-primary/10 transition-[left] duration-100 motion-reduce:transition-none"
          style={{ left: drop.left, top: drop.top, width: drop.width, height: drop.height }}
        />
      ) : null,
    }),
    [item, drop],
  );
}
