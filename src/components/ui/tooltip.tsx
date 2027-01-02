import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { KbdShortcut } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

type Side = "top" | "bottom" | "left" | "right";

const FOCUSABLE_TRIGGER = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

let keyboardModality = false;
let inputTrackingBound = false;

function trackInputModality() {
  if (inputTrackingBound || typeof document === "undefined") return;
  inputTrackingBound = true;
  const pointer = () => {
    keyboardModality = false;
  };
  const keyboard = () => {
    keyboardModality = true;
  };
  document.addEventListener("pointerdown", pointer, true);
  document.addEventListener("mousedown", pointer, true);
  document.addEventListener("touchstart", pointer, true);
  document.addEventListener("keydown", keyboard, true);
}

let focusVisibleSupported: boolean | null = null;

function supportsFocusVisible() {
  if (focusVisibleSupported === null) {
    try {
      focusVisibleSupported =
        typeof CSS !== "undefined" &&
        typeof CSS.supports === "function" &&
        CSS.supports("selector(:focus-visible)");
    } catch {
      focusVisibleSupported = false;
    }
  }
  return focusVisibleSupported;
}

function focusIsVisible(el: Element) {
  if (supportsFocusVisible()) {
    try {
      return el.matches(":focus-visible");
    } catch {
      return keyboardModality;
    }
  }
  return keyboardModality;
}

export const TOOLTIP_BUBBLE_CLASS =
  "pointer-events-none fixed z-[200] rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md";

const HOVER_GRACE_MS = 120;
const GAP = 6;
const MARGIN = 8;

function inWindow(at: number, size: number, limit: number): number {
  return Math.max(MARGIN, Math.min(at, limit - size - MARGIN));
}

export function placeTooltip(trigger: DOMRect, bubble: DOMRect, side: Side): { top: number; left: number } {
  const beside = side === "left" || side === "right";
  const [start, end, size, limit] = beside
    ? [trigger.left, trigger.right, bubble.width, window.innerWidth]
    : [trigger.top, trigger.bottom, bubble.height, window.innerHeight];
  const before = start - size - GAP;
  const after = end + GAP;
  const fitsBefore = before >= MARGIN;
  const fitsAfter = after + size + MARGIN <= limit;
  const goesAfter = fitsBefore === fitsAfter ? side === "bottom" || side === "right" : fitsAfter;
  const at = inWindow(goesAfter ? after : before, size, limit);
  return beside
    ? { top: inWindow(trigger.top + (trigger.height - bubble.height) / 2, bubble.height, window.innerHeight), left: at }
    : { top: at, left: inWindow(trigger.left + (trigger.width - bubble.width) / 2, bubble.width, window.innerWidth) };
}

function describingIds(target: HTMLElement): string[] {
  return (target.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter((id) => id !== "");
}

export function describeWith(target: HTMLElement, id: string, text: string): () => void {
  const said = text.trim();
  const ids = describingIds(target);
  const owner = target.ownerDocument;
  if (said === "" || ids.includes(id) || ids.some((other) => owner.getElementById(other)?.textContent?.trim() === said)) {
    return () => {};
  }
  target.setAttribute("aria-describedby", [...ids, id].join(" "));
  return () => {
    const rest = describingIds(target).filter((other) => other !== id);
    if (rest.length === 0) target.removeAttribute("aria-describedby");
    else target.setAttribute("aria-describedby", rest.join(" "));
  };
}

let closeOpenTooltip: (() => void) | null = null;

export function Tooltip({
  label,
  keys,
  children,
  side = "bottom",
  delay = 300,
  className,
  bubbleClassName,
  wide = false,
  role,
  suppressed = false,
  relative = true,
}: Readonly<{
  label: ReactNode;
  keys?: string;
  children: ReactNode;
  side?: Side;
  delay?: number;
  className?: string;
  bubbleClassName?: string;
  wide?: boolean;
  suppressed?: boolean;
  role?: "none";
  relative?: boolean;
}>) {
  const [show, setShow] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const focusedTrigger = useRef<HTMLElement | null>(null);
  const hovering = useRef(false);
  const focused = useRef(false);
  const reactId = useId();
  const tipId = `oleafly-tooltip-${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    trackInputModality();
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const close = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setShow(false);
  }, []);

  const open = useCallback((wait: number) => {
    if (timer.current) clearTimeout(timer.current);
    if (wait <= 0) {
      setShow(true);
      return;
    }
    timer.current = setTimeout(() => setShow(true), wait);
  }, []);

  const enter = () => {
    if (suppressed) return;
    hovering.current = true;
    const handOff = closeOpenTooltip !== null && closeOpenTooltip !== close;
    if (handOff) closeOpenTooltip?.();
    open(handOff ? 0 : delay);
  };

  const leave = () => {
    hovering.current = false;
    if (timer.current) clearTimeout(timer.current);
    if (focused.current) return;
    timer.current = setTimeout(() => {
      if (!hovering.current && !focused.current) setShow(false);
    }, HOVER_GRACE_MS);
  };

  const enterBubble = () => {
    hovering.current = true;
    if (timer.current) clearTimeout(timer.current);
  };

  const insideBubble = (event: { target: EventTarget | null }) =>
    event.target instanceof Node && tipRef.current?.contains(event.target) === true;

  const press = (event: { target: EventTarget | null }) => {
    if (insideBubble(event)) return;
    hovering.current = false;
    focused.current = false;
    focusedTrigger.current = null;
    close();
  };

  useEffect(() => {
    if (suppressed) close();
  }, [suppressed, close]);

  useEffect(() => {
    if (!show) return;
    if (closeOpenTooltip && closeOpenTooltip !== close) closeOpenTooltip();
    closeOpenTooltip = close;
    return () => {
      if (closeOpenTooltip === close) closeOpenTooltip = null;
    };
  }, [show, close]);

  const activate = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    if (event.key === "Enter" || event.key === " ") press(event);
  };

  const handleFocus = (event: ReactFocusEvent<HTMLSpanElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    const target = event.target as HTMLElement;
    if (!focusIsVisible(target)) return;
    focused.current = true;
    focusedTrigger.current = target;
    open(0);
  };

  const handleBlur = (event: ReactFocusEvent<HTMLSpanElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    focused.current = false;
    focusedTrigger.current = null;
    if (!hovering.current) close();
  };

  useEffect(() => {
    if (!show) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [show, close]);

  useEffect(() => {
    if (!show) return;
    const host = triggerRef.current;
    if (!host) return;
    const active = focusedTrigger.current;
    const target =
      active && host.contains(active)
        ? active
        : (host.querySelector<HTMLElement>(FOCUSABLE_TRIGGER) ?? host);
    if (typeof label === "string" && label.trim() === target.getAttribute("aria-label")?.trim()) return;
    return describeWith(target, tipId, typeof label === "string" ? label : (tipRef.current?.textContent ?? ""));
  }, [show, tipId, label]);

  useLayoutEffect(() => {
    if (!show) return;
    const place = () => {
      const trig = triggerRef.current?.getBoundingClientRect();
      const tip = tipRef.current?.getBoundingClientRect();
      if (trig && tip) setPos(placeTooltip(trig, tip, side));
    };
    place();
    const frame =
      typeof requestAnimationFrame === "function" ? requestAnimationFrame(place) : null;
    const tip = tipRef.current;
    const resized =
      tip && typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (tip) resized?.observe(tip);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      resized?.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [show, side]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover is supplementary; the wrapped control remains keyboard accessible
    <span
      ref={triggerRef}
      role={role}
      className={cn(relative && "relative", "inline-flex", className)}
      onMouseEnter={enter}
      onMouseLeave={leave}
      onMouseDown={press}
      onClick={press}
      onKeyDown={activate}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {children}
      {show &&
        createPortal(
          <span
            ref={tipRef}
            id={tipId}
            role="tooltip"
            onMouseEnter={enterBubble}
            onMouseLeave={leave}
            className={cn(
              TOOLTIP_BUBBLE_CLASS,
              "pointer-events-auto",
              wide
                ? "max-w-md whitespace-normal font-normal leading-relaxed [overflow-wrap:anywhere]"
                : "w-max max-w-[260px] whitespace-normal font-medium [overflow-wrap:anywhere]",
              bubbleClassName,
              !pos && "opacity-0"
            )}
            style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
          >
            {keys ? (
              <span className="inline-flex items-center gap-1.5">
                {label}
                <KbdShortcut aria-hidden keys={keys} size="sm" />
              </span>
            ) : (
              label
            )}
          </span>,
          document.body
        )}
    </span>
  );
}
