import type { LibraryPlace } from "@oleafly/backend-port";
import { type RefObject, useEffect, useRef } from "react";
import { swallowNextClick } from "@/components/layout/reorder-drag";
import { folderIdOf, folderKey, itemsOf } from "@/components/library/library-items";
import { moveTo, newFolder, placeName } from "@/components/library/library-organize";
import { edgeScrollStep, isMainPress, LIBRARY_ITEM, LIBRARY_ITEM_LOCKED } from "@/components/library/marquee-selection";
import { i18n } from "@/i18n";
import { canMove, folderById, type LibraryItems, movesTo, placeOf, topOf } from "@/lib/library-layout";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { type LibraryDrag, NO_DRAG, useLibraryDragStore } from "@/store/library-drag";
import { mayOrganize, useLibraryLayoutStore } from "@/store/library-layout";
import { useLibraryOrganizeStore } from "@/store/library-organize";
import { useLibrarySelectionStore } from "@/store/library-selection";

export const DROP_TARGET = "data-library-drop";
export const DRAG_LAYER = "data-library-drag-layer";
export const FOLDER_PROJECT = "data-folder-project";
export const SWITCHER_TARGET = "switcher";
export const folderTarget = folderKey;

const WORKSPACE_TARGET = "workspace:";
const NOT_A_HANDLE = "input, [aria-haspopup], [aria-expanded]";
const ON_TOP = `[${DROP_TARGET}], [${LIBRARY_ITEM}]`;
const START_DISTANCE = 5;
const OPEN_FOLDER_MS = 900;
const MAKE_FOLDER_MS = 320;
const OPEN_SWITCHER_MS = 250;
const HEADER_PX = 64;
const GRIP = { x: 34, y: 40 };

export function workspaceTarget(id: string): string {
  return `${WORKSPACE_TARGET}${id}`;
}

let ghost: HTMLElement | null = null;
let pointer = { x: 0, y: 0 };

function ghostAt({ x, y }: { x: number; y: number }): string {
  return `translate(${x - GRIP.x}px, ${y - GRIP.y}px)`;
}

export function attachGhost(element: HTMLElement | null): void {
  ghost = element;
  if (element) element.style.transform = ghostAt(pointer);
}

interface Pressed {
  pointerId: number;
  x: number;
  y: number;
  key: string;
}

interface Aim {
  key: string;
  element: Element;
}

interface Lifted {
  pointerId: number;
  items: LibraryItems;
  aim: Aim | null;
  inside: boolean;
  timer: number;
  frame: number;
}

function placeFor(key: string): LibraryPlace | null {
  if (key.startsWith(WORKSPACE_TARGET)) return topOf(key.slice(WORKSPACE_TARGET.length));
  const folder = folderById(useLibraryLayoutStore.getState().layout, folderIdOf(key));
  return folder ? { workspace: folder.workspace, folder: folder.id } : null;
}

function moveHint(items: LibraryItems, place: LibraryPlace): string | null {
  const { layout } = useLibraryLayoutStore.getState();
  if (!movesTo(layout, items)(place)) return null;
  return i18n.t(($) => $.library.organize.move.hint, { name: placeName(layout, place) });
}

function takes(key: string, items: LibraryItems): boolean {
  if (key === SWITCHER_TARGET) return true;
  const place = placeFor(key);
  if (place) return canMove(useLibraryLayoutStore.getState().layout, items, place);
  return items.folders.length === 0 && !items.projects.includes(key);
}

function elementUnder({ x, y }: { x: number; y: number }): Element | null {
  return document.elementsFromPoint(x, y).find((element) => !element.closest(`[${DRAG_LAYER}]`)) ?? null;
}

function aimAt(element: Element | null, items: LibraryItems): Aim | null {
  const target = element?.closest(`[${DROP_TARGET}], [${LIBRARY_ITEM}]:not([${LIBRARY_ITEM_LOCKED}])`);
  const key = target?.getAttribute(DROP_TARGET) ?? target?.getAttribute(LIBRARY_ITEM);
  return target && key && takes(key, items) ? { key, element: target } : null;
}

function pressedKey(target: EventTarget | null): string | null {
  if (!(target instanceof Element) || target.closest(NOT_A_HANDLE)) return null;
  const item = target.closest(`[${LIBRARY_ITEM}]:not([${LIBRARY_ITEM_LOCKED}])`);
  if (!item) return null;
  return target.closest(`[${FOLDER_PROJECT}]`)?.getAttribute(FOLDER_PROJECT) ?? item.getAttribute(LIBRARY_ITEM);
}

export function swallowGestureClick(): void {
  const gesture = new AbortController();
  const listen = { capture: true, signal: gesture.signal };
  const end = () => gesture.abort();
  window.addEventListener("pointerup", swallowNextClick, listen);
  for (const type of ["pointerup", "pointercancel", "pointerdown"]) window.addEventListener(type, end, listen);
}

function land(element: Element | undefined, finish: () => void): void {
  const to = element?.getBoundingClientRect();
  if (!to || typeof ghost?.animate !== "function" || prefersReducedMotion()) {
    finish();
    return;
  }
  const x = to.x + to.width / 2 - 20;
  const y = to.y + Math.min(to.height / 2, 110) - 20;
  ghost
    .animate(
      [
        { transform: ghostAt(pointer), opacity: 1 },
        { transform: `translate(${x}px, ${y}px) scale(0.35)`, opacity: 0.1 },
      ],
      { duration: 200, easing: "cubic-bezier(0.4, 0, 0.6, 1)", fill: "forwards" },
    )
    .finished.then(finish, finish);
}

export function useLibraryDrag(
  scrollRef: RefObject<HTMLElement | null>,
  { enabled, list, searching }: Readonly<{ enabled: boolean; list: boolean; searching: boolean }>,
): void {
  const view = useRef({ list, searching });
  view.current = { list, searching };
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!enabled || !scroller) return;
    let pressed: Pressed | null = null;
    let lifted: Lifted | null = null;

    const show = (drag: Partial<LibraryDrag>) => useLibraryDragStore.setState(drag);

    const idleHint = ({ items, inside }: Lifted) =>
      inside && !view.current.searching ? moveHint(items, useLibraryLayoutStore.getState().place) : null;

    const openHovered = (current: Lifted, { key, element }: Aim) => {
      const place = placeFor(key);
      if (!place?.folder) return;
      if (view.current.list && !view.current.searching && element.hasAttribute(LIBRARY_ITEM)) {
        useLibraryOrganizeStore.getState().setExpanded(place.folder, true);
      } else {
        current.inside = scroller.contains(element);
        useLibraryLayoutStore.getState().open(place);
        current.aim = null;
        show({ over: null, hint: idleHint(current) });
      }
    };

    const linger = (current: Lifted, aim: Aim) => {
      const folder = folderIdOf(aim.key);
      if (folder !== null) {
        if (folder === useLibraryLayoutStore.getState().place.folder) return;
        current.timer = window.setTimeout(() => openHovered(current, aim), OPEN_FOLDER_MS);
      } else if (aim.key === SWITCHER_TARGET) {
        const open = () => useLibraryOrganizeStore.getState().setSwitching(true);
        current.timer = window.setTimeout(open, OPEN_SWITCHER_MS);
      } else if (!placeFor(aim.key)) {
        const make = () => show({ making: aim.key, hint: i18n.t(($) => $.library.organize.newFolder) });
        current.timer = window.setTimeout(make, MAKE_FOLDER_MS);
      }
    };

    const hintFor = (current: Lifted, aim: Aim | null) => {
      if (aim?.key === SWITCHER_TARGET) return i18n.t(($) => $.library.organize.move.choose);
      const place = aim ? placeFor(aim.key) : null;
      return place ? moveHint(current.items, place) : idleHint(current);
    };

    const hover = (current: Lifted) => {
      const element = elementUnder(pointer);
      const inside = scroller.contains(element) && !element?.closest(ON_TOP);
      const aim = aimAt(element, current.items);
      if (aim?.key === current.aim?.key && aim?.element === current.aim?.element && inside === current.inside) return;
      window.clearTimeout(current.timer);
      current.aim = aim;
      current.inside = inside;
      show({ over: aim?.key ?? null, making: null, hint: hintFor(current, aim) });
      if (aim) linger(current, aim);
    };

    const follow = () => {
      const current = lifted;
      if (!current) return;
      current.frame = 0;
      hover(current);
      const bounds = scroller.getBoundingClientRect();
      const overHeader = current.aim !== null && !scroller.contains(current.aim.element);
      const step = overHeader ? 0 : edgeScrollStep(pointer.y, bounds.top + HEADER_PX, bounds.bottom);
      if (step === 0) return;
      scroller.scrollTop += step;
      current.frame = requestAnimationFrame(follow);
    };

    const followNextFrame = (current: Lifted) => {
      if (!current.frame) current.frame = requestAnimationFrame(follow);
    };

    const release = (): Lifted | null => {
      const current = lifted;
      pressed = null;
      lifted = null;
      if (!current) return null;
      window.clearTimeout(current.timer);
      cancelAnimationFrame(current.frame);
      return current;
    };

    const cancel = () => {
      if (!release()) return;
      useLibraryOrganizeStore.getState().setSwitching(false);
      show(NO_DRAG);
    };

    const lift = ({ pointerId, key }: Pressed) => {
      pressed = null;
      if (!mayOrganize()) return;
      const { ids } = useLibrarySelectionStore.getState();
      const keys = ids.has(key) ? new Set(ids) : new Set([key]);
      lifted = { pointerId, items: itemsOf(keys), aim: null, inside: false, timer: 0, frame: 0 };
      swallowGestureClick();
      show({ ...NO_DRAG, keys });
    };

    const drop = () => {
      const { making } = useLibraryDragStore.getState();
      const current = release();
      if (!current) return;
      const { aim, items, inside } = current;
      const here = inside && !view.current.searching ? useLibraryLayoutStore.getState().place : null;
      const place = aim ? placeFor(aim.key) : here;
      land(aim && (place || making) ? aim.element : undefined, () => {
        show(NO_DRAG);
        useLibraryOrganizeStore.getState().setSwitching(false);
        if (making) {
          const home = placeOf(useLibraryLayoutStore.getState().layout, making);
          newFolder(home, { folders: [], projects: [...items.projects, making] });
        } else if (place) {
          moveTo(items, place);
        }
      });
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!isMainPress(event) || event.pointerType === "touch" || lifted) return;
      const key = pressedKey(event.target);
      if (key) pressed = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, key };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerId !== (lifted ?? pressed)?.pointerId) return;
      if (event.buttons === 0) {
        cancel();
        pressed = null;
        return;
      }
      pointer = { x: event.clientX, y: event.clientY };
      if (pressed) {
        if (Math.hypot(pointer.x - pressed.x, pointer.y - pressed.y) < START_DISTANCE) return;
        lift(pressed);
      }
      if (!lifted) return;
      if (ghost) ghost.style.transform = ghostAt(pointer);
      hover(lifted);
      followNextFrame(lifted);
    };

    const onWheel = (event: WheelEvent) => {
      if (!lifted) return;
      scroller.scrollTop += event.deltaY;
      followNextFrame(lifted);
    };

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerId === pressed?.pointerId) pressed = null;
      if (event.pointerId === lifted?.pointerId) drop();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !lifted) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };

    scroller.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      scroller.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKeyDown, true);
      cancel();
    };
  }, [scrollRef, enabled]);
}
