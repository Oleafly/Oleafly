import { COMPOSER_GROWTH_EVENT, COMPOSER_SHELL_SELECTOR } from "@/components/ai/composer/contract";
import type { FollowControl, FollowEngine, FollowMode } from "@/components/ai/use-conversation-follow";

export const CHAT_SCROLL_TO_INDEX_EVENT = "oleafly:chat-scroll-to-index";
export const TIMELINE_ANCHOR_SPACE = "--timeline-anchor-space";
const END_BAND_PX = 40;
export const JUMP_GAP_PX = 24;

const ANCHOR_GAP_PX = 20;
const ANCHOR_FRAMES = 12;
const ANCHOR_GLIDE_MS = 600;
const SETTLE_MS = 400;
const END_FRAMES = 30;
const PAGE_MS = 150;
const PAGE_SPEEDUP_MS = 400;
const PAGE_OVERLAP_PX = 40;
const SCROLLBAR_PX = 16;
const FOLLOW_MARK = "data-conversation-follow";
const TURN_FOLD = '[data-testid="worked-steps-toggle"]';
const WORK_ROW = "[data-tool-name], [data-reasoning-block]";
const USER_ROW = '[data-chat-message-row][data-message-role="user"]';
const NOT_TIMELINE_KEYS =
  'input, textarea, select, [contenteditable="true"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"]';
const PRESSABLE = 'button, a[href], summary, [role="button"]';

const REMEMBERED_THREADS = 100;

interface RememberedPosition {
  readonly key: string;
  readonly offset: number;
}

interface ThreadPosition {
  readonly atEnd: boolean;
  readonly key: string | null;
  readonly offset: number;
}

const positions = new Map<string, ThreadPosition>();

function remember(thread: string | null, change: Partial<ThreadPosition>) {
  if (thread === null) return;
  const previous = positions.get(thread);
  positions.delete(thread);
  positions.set(thread, { atEnd: true, key: null, offset: 0, ...previous, ...change });
  if (positions.size > REMEMBERED_THREADS) positions.delete(positions.keys().next().value as string);
}

export function rememberReadingPosition(thread: string | null, key: string, offset: number): void {
  remember(thread, { key, offset });
}

export function restoredPosition(thread: string | null): RememberedPosition | null {
  const position = thread === null ? undefined : positions.get(thread);
  return position && !position.atEnd && position.key !== null ? { key: position.key, offset: position.offset } : null;
}

const anchorListeners = new Set<(anchor: HTMLElement) => void>();

export function holdChatAnchor(anchor: HTMLElement): void {
  for (const listener of [...anchorListeners]) listener(anchor);
}

export function onHoldChatAnchor(listener: (anchor: HTMLElement) => void): () => void {
  anchorListeners.add(listener);
  return () => {
    anchorListeners.delete(listener);
  };
}

export function setScrollTop(element: HTMLElement, top: number, behavior?: ScrollBehavior): void {
  if (typeof element.scrollTo === "function") element.scrollTo({ top, behavior });
  else element.scrollTop = top;
}

export function isLaidOut(scroller: HTMLElement): boolean {
  return scroller.isConnected && scroller.clientHeight > 0;
}

export function contentOffset(element: HTMLElement, scroller: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node && node !== scroller) {
    top += node.offsetTop;
    const parent = node.offsetParent as HTMLElement | null;
    if (parent === scroller) return top;
    if (!parent || !scroller.contains(parent)) return top - scroller.offsetTop - scroller.clientTop;
    top += parent.clientTop;
    node = parent;
  }
  return top;
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function now(): number {
  return performance.now();
}

function cssPixels(element: HTMLElement, property: string): number {
  return Number.parseFloat(getComputedStyle(element).getPropertyValue(property)) || 0;
}

function innerScrollerTakes(target: EventTarget | null, scroller: HTMLElement): boolean {
  for (let node = target instanceof Element ? target : null; node && node !== scroller; node = node.parentElement) {
    if (node.scrollTop <= 0 || node.scrollHeight <= node.clientHeight) continue;
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return true;
  }
  return false;
}

function workAfter(row: Element): boolean {
  for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
    if (next.matches(WORK_ROW) || next.querySelector(WORK_ROW)) return true;
  }
  return false;
}

export function attachConversationFollow(
  scroller: HTMLElement,
  control: FollowControl,
  threadOf: () => string | null = () => null,
): () => void {
  let thread = threadOf();
  let leftEnd = control.mode !== "following" && !control.atEnd;
  let space = 0;
  let anchor: HTMLElement | null = null;
  let anchorGlideUntil = 0;
  let pending: { baseline: string | null; frames: number } | null = null;
  let settleUntil = now() + SETTLE_MS;
  let frame = 0;
  let pageFrame = 0;
  let pageHeldSince = 0;
  let seen = "";
  let growth = 0;
  let covered = 0;
  let measured = { growth: 0, content: 0 };

  const maxTop = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const inBand = () => maxTop() - covered - scroller.scrollTop <= END_BAND_PX;
  const canScrollUp = () => scroller.scrollTop > 0;
  const gliding = () => anchor !== null && now() < anchorGlideUntil;

  const cancelFrame = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const setSpace = (next: number) => {
    const rounded = Math.max(0, Math.round(next));
    if (rounded === space) return;
    space = rounded;
    if (rounded > 0) scroller.style.setProperty(TIMELINE_ANCHOR_SPACE, `${rounded}px`);
    else scroller.style.removeProperty(TIMELINE_ANCHOR_SPACE);
  };

  const dropAnchor = () => {
    anchor = null;
    setSpace(0);
  };

  const shrinkSpace = () => {
    if (anchor || space === 0) return;
    setSpace(space - (maxTop() - scroller.scrollTop));
  };

  const setMode = (mode: FollowMode, atEnd: boolean) => {
    control.update(mode, atEnd);
    remember(thread, { atEnd: control.atEnd });
  };

  const sync = () => {
    if (threadOf() === thread) return;
    thread = threadOf();
    cancelFrame();
    pending = null;
    covered = 0;
    dropAnchor();
    settleUntil = now() + SETTLE_MS;
    leftEnd = control.mode !== "following" && !control.atEnd;
  };

  const near = (target: number) => Math.abs(target - scroller.scrollTop) <= scroller.clientHeight;

  const pin = () => {
    if (control.mode !== "following" || pending) return;
    covered = 0;
    const target = maxTop();
    if (Math.abs(target - scroller.scrollTop) < 1) return;
    const smooth = control.working && now() >= settleUntil && !prefersReducedMotion() && near(target);
    setScrollTop(scroller, target, smooth ? "smooth" : undefined);
  };

  const arm = () => {
    leftEnd = false;
    dropAnchor();
    setMode("following", true);
  };

  const letGo = () => {
    anchor = null;
    leftEnd = false;
    shrinkSpace();
    setMode("following", true);
    pin();
  };

  const release = () => {
    sync();
    anchor = null;
    const at = inBand();
    covered = 0;
    if (control.mode !== "released") leftEnd = !at;
    setMode("released", at);
  };

  const navigate = (down: boolean) => {
    sync();
    if (control.mode === "anchored" && down && inBand()) {
      letGo();
      return;
    }
    release();
  };

  const coverRest = () => {
    covered = Math.max(0, maxTop() - scroller.scrollTop);
  };

  const layoutAnchor = (start: boolean, still = false) => {
    if (!anchor) return;
    const target = Math.max(0, contentOffset(anchor, scroller) - ANCHOR_GAP_PX);
    const needed = space + target - maxTop();
    if (needed < 0 && !still) {
      letGo();
      return;
    }
    setSpace(Math.min(scroller.clientHeight, needed));
    const glide = start && !prefersReducedMotion() && near(target);
    if (glide) anchorGlideUntil = now() + ANCHOR_GLIDE_MS;
    if (start || (!gliding() && Math.abs(scroller.scrollTop - target) > 0.5)) {
      setScrollTop(scroller, target, glide ? "smooth" : undefined);
    }
    if (still) coverRest();
    setMode("anchored", gliding() || inBand());
  };

  const lastUserRow = (): HTMLElement | null => {
    const rows = scroller.querySelectorAll<HTMLElement>(USER_ROW);
    return rows.length ? rows[rows.length - 1] : null;
  };

  const tryAnchor = (): boolean => {
    if (!pending) return false;
    if (control.mode !== "following") {
      pending = null;
      return true;
    }
    const row = lastUserRow();
    if (!row || (row.dataset.messageKey ?? null) === pending.baseline) return false;
    pending = null;
    cancelFrame();
    anchor = row;
    setMode("anchored", true);
    layoutAnchor(true);
    return true;
  };

  const stepAnchor = () => {
    frame = 0;
    if (!pending || tryAnchor()) return;
    pending.frames += 1;
    if (pending.frames >= ANCHOR_FRAMES) {
      pending = null;
      pin();
      return;
    }
    frame = requestAnimationFrame(stepAnchor);
  };

  const scrolled = () => {
    if (!isLaidOut(scroller)) return;
    sync();
    const signature = `${scroller.scrollTop}:${scroller.scrollHeight}:${scroller.clientHeight}:${control.mode}`;
    if (signature === seen) return;
    seen = signature;
    shrinkSpace();
    const at = gliding() || inBand();
    if (control.mode === "released") {
      if (!at) leftEnd = true;
      else if (leftEnd) {
        letGo();
        return;
      }
    }
    setMode(control.mode, at);
  };

  const onComposerGrowth = (event: Event) => {
    if (!isLaidOut(scroller)) return;
    sync();
    const by = (event as CustomEvent<number>).detail;
    const cut = scroller.scrollTop - maxTop() - by;
    if (by < 0 && cut > 0) setSpace(Math.ceil(space + cut));
    else if (by > 0 && !anchor) setSpace(Math.ceil(space - by));
    growth += by;
  };

  const onlyComposerGrew = (): boolean => {
    const content = scroller.scrollHeight - growth - space;
    const still = growth !== measured.growth && content <= measured.content + 1;
    measured = { growth, content };
    return still;
  };

  const resized = () => {
    if (!isLaidOut(scroller)) return;
    sync();
    const still = onlyComposerGrew();
    if (pending) {
      tryAnchor();
      return;
    }
    if (anchor) {
      if (!anchor.isConnected || workAfter(anchor)) letGo();
      else layoutAnchor(false, still);
      return;
    }
    shrinkSpace();
    if (control.mode !== "following") setMode(control.mode, inBand());
    else if (still) coverRest();
    else pin();
  };

  const scrollToEnd = () => {
    sync();
    cancelFrame();
    pending = null;
    arm();
    let frames = 0;
    let still = 0;
    let last = Number.NaN;
    const step = () => {
      frame = 0;
      if (control.mode !== "following") return;
      const target = maxTop();
      if (Math.abs(target - scroller.scrollTop) <= 1) return;
      still = scroller.scrollTop === last ? still + 1 : 0;
      last = scroller.scrollTop;
      if (frames === 0) setScrollTop(scroller, target, prefersReducedMotion() ? undefined : "smooth");
      else if (still >= 2) setScrollTop(scroller, target);
      frames += 1;
      if (frames < END_FRAMES) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const followNewTurn = () => {
    sync();
    cancelFrame();
    arm();
    pending = { baseline: lastUserRow()?.dataset.messageKey ?? null, frames: 0 };
    frame = requestAnimationFrame(stepAnchor);
  };

  const holdAnchor = (element: HTMLElement): boolean => {
    sync();
    if (control.mode === "following" && control.working && element.closest(TURN_FOLD)) return false;
    if (control.mode !== "released") {
      pending = null;
      anchor = null;
      leftEnd = true;
      setMode("released", inBand());
    }
    return true;
  };

  const glide = (to: number) => {
    if (pageFrame) cancelAnimationFrame(pageFrame);
    pageFrame = 0;
    const from = scroller.scrollTop;
    const target = Math.max(0, Math.min(maxTop(), to));
    if (prefersReducedMotion()) {
      scroller.scrollTop = target;
      return;
    }
    const start = now();
    const step = () => {
      const progress = Math.min(1, (now() - start) / PAGE_MS);
      scroller.scrollTop = from + (target - from) * (1 - (1 - progress) ** 3);
      pageFrame = progress < 1 ? requestAnimationFrame(step) : 0;
    };
    pageFrame = requestAnimationFrame(step);
  };

  const sameSurface = (target: HTMLElement): boolean => {
    let node = scroller.parentElement;
    while (node && !node.contains(target)) node = node.parentElement;
    return Boolean(node) && node !== target.ownerDocument.body && node?.querySelectorAll(`[${FOLLOW_MARK}]`).length === 1;
  };

  const onPromptKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    const up = event.key === "PageUp";
    if (!up && event.key !== "PageDown") return;
    const field = event.target;
    if (!(field instanceof HTMLElement) || !field.closest(COMPOSER_SHELL_SELECTOR) || !sameSurface(field)) return;
    if (up ? field.scrollTop > 0 : field.scrollTop + field.clientHeight < field.scrollHeight - 1) return;
    if (up ? !canScrollUp() : maxTop() - scroller.scrollTop < 1) return;
    event.preventDefault();
    if (!event.repeat) pageHeldSince = now();
    if (up || control.mode !== "following") navigate(!up);
    const inset = cssPixels(scroller, "--composer-overlay-height");
    const page = Math.max(PAGE_OVERLAP_PX, scroller.clientHeight - inset - PAGE_OVERLAP_PX);
    const speed = event.repeat && now() - pageHeldSince > PAGE_SPEEDUP_MS ? 2 : 1;
    glide(scroller.scrollTop + (up ? -page : page) * speed);
  };

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.deltaY === 0) return;
    if (event.deltaY > 0) {
      if (control.mode === "anchored") navigate(true);
      return;
    }
    if (control.mode === "released" || !canScrollUp() || innerScrollerTakes(event.target, scroller)) return;
    navigate(false);
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof Element && target !== scroller) {
      if (target.closest(NOT_TIMELINE_KEYS)) return;
      if (event.key === " " && target.closest(PRESSABLE)) return;
    }
    const up =
      event.key === "PageUp" || event.key === "Home" || event.key === "ArrowUp" || (event.key === " " && event.shiftKey);
    if (up) {
      if (canScrollUp()) navigate(false);
      return;
    }
    const down = event.key === "PageDown" || event.key === "End" || event.key === "ArrowDown" || event.key === " ";
    if (down && (control.mode === "anchored" || !inBand())) navigate(true);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const bar = Math.max(SCROLLBAR_PX, scroller.offsetWidth - scroller.clientWidth);
    const box = scroller.getBoundingClientRect();
    if (event.target === scroller && box.width > 0 && event.clientX >= box.right - bar) {
      if (canScrollUp()) navigate(false);
      return;
    }
    if (control.mode === "following" && !inBand()) release();
  };

  const onTouchMove = () => {
    if (control.mode === "anchored") navigate(false);
    else if (control.mode === "following" && !inBand()) release();
  };

  const onJump = () => navigate(false);

  const engine: FollowEngine = { scrolled, scrollToEnd, followNewTurn, holdAnchor };
  control.engine = engine;
  scroller.setAttribute(FOLLOW_MARK, "");

  const resize = typeof ResizeObserver === "function" ? new ResizeObserver(resized) : null;
  resize?.observe(scroller);
  for (const child of scroller.children) resize?.observe(child);
  const children =
    resize && typeof MutationObserver === "function"
      ? new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.addedNodes) if (node instanceof Element) resize.observe(node);
            for (const node of record.removedNodes) if (node instanceof Element) resize.unobserve(node);
          }
        })
      : null;
  children?.observe(scroller, { childList: true });

  const page = scroller.ownerDocument;
  scroller.addEventListener("scroll", scrolled, { passive: true });
  scroller.addEventListener("wheel", onWheel, { passive: true });
  scroller.addEventListener("keydown", onKey);
  scroller.addEventListener("pointerdown", onPointerDown);
  scroller.addEventListener("touchmove", onTouchMove, { passive: true });
  scroller.addEventListener(CHAT_SCROLL_TO_INDEX_EVENT, onJump);
  scroller.addEventListener(COMPOSER_GROWTH_EVENT, onComposerGrowth);
  page.addEventListener("keydown", onPromptKey);

  return () => {
    cancelFrame();
    if (pageFrame) cancelAnimationFrame(pageFrame);
    resize?.disconnect();
    children?.disconnect();
    scroller.removeEventListener("scroll", scrolled);
    scroller.removeEventListener("wheel", onWheel);
    scroller.removeEventListener("keydown", onKey);
    scroller.removeEventListener("pointerdown", onPointerDown);
    scroller.removeEventListener("touchmove", onTouchMove);
    scroller.removeEventListener(CHAT_SCROLL_TO_INDEX_EVENT, onJump);
    scroller.removeEventListener(COMPOSER_GROWTH_EVENT, onComposerGrowth);
    page.removeEventListener("keydown", onPromptKey);
    scroller.removeAttribute(FOLLOW_MARK);
    setSpace(0);
    if (control.engine === engine) control.engine = null;
  };
}
