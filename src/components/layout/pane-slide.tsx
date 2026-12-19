import { type CSSProperties, useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { KeptAliveSlot } from "@/components/layout/KeptAliveSlot";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

const SLIDE: KeyframeAnimationOptions = { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
const PANELS = ":scope > [data-panel]";
const NONE: ReadonlyMap<string, PaneHold> = new Map();

export interface LeavingPane {
  readonly id: string;
  readonly size: number;
  readonly next: string | null;
}

export interface PaneHold {
  readonly size: number;
  readonly end: boolean;
}

interface Slide {
  readonly holds: ReadonlyMap<string, PaneHold>;
  readonly leaving: readonly LeavingPane[];
}

function sizesOf(group: HTMLElement, row: boolean): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const panel of group.querySelectorAll<HTMLElement>(PANELS)) {
    const box = panel.getBoundingClientRect();
    sizes.set(panel.id, row ? box.width : box.height);
  }
  return sizes;
}

function idsOf(key: string): string[] {
  return key ? key.split(",") : [];
}

export function heldSize(hold: PaneHold | undefined, row: boolean): CSSProperties | undefined {
  if (!hold) return undefined;
  return row ? { minWidth: hold.size } : { minHeight: hold.size };
}

function holdsFor(now: readonly string[], old: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): Map<string, PaneHold> {
  const holds = new Map<string, PaneHold>();
  for (const [index, id] of now.entries()) {
    const size = after.get(id) ?? 0;
    if (old.has(id) || size <= 0) continue;
    holds.set(id, { size, end: index === 0 });
  }
  return holds;
}

export function LeavingPaneView({
  row,
  size,
  atStart,
  host,
  className,
}: Readonly<{ row: boolean; size: number; atStart: boolean; host: HTMLElement | null; className?: string }>) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frames = row ? [{ width: `${size}px` }, { width: "0px" }] : [{ height: `${size}px` }, { height: "0px" }];
    const animation = element.current?.animate?.(frames, { ...SLIDE, fill: "forwards" });
    return () => animation?.cancel();
  }, [row, size]);
  const held: CSSProperties = row ? { width: size } : { height: size };
  return (
    <div
      ref={element}
      aria-hidden
      inert
      style={held}
      className={cn("pointer-events-none flex shrink-0 overflow-hidden", !row && "flex-col", atStart && "justify-end", className)}
    >
      {host && <KeptAliveSlot host={host} style={held} className={cn("min-h-0 min-w-0 shrink-0", row ? "h-full" : "w-full")} />}
    </div>
  );
}

export function usePaneSlide({ row, shown }: Readonly<{ row: boolean; shown: readonly string[] }>): {
  groupRef: (element: HTMLDivElement | null) => void;
  holds: ReadonlyMap<string, PaneHold>;
  leaving: readonly LeavingPane[];
} {
  const key = shown.join(",");
  const group = useRef<HTMLDivElement | null>(null);
  const was = useRef(key);
  const before = useRef<Map<string, number> | null>(null);
  const running = useRef<Animation[]>([]);
  const waiting = useRef<ResizeObserver | null>(null);
  const step = useRef(0);
  const [slide, setSlide] = useState<Slide | null>(null);

  if (was.current !== key && before.current === null && group.current) {
    before.current = sizesOf(group.current, row);
  }

  useLayoutEffect(() => {
    if (was.current === key) return;
    const previous = idsOf(was.current);
    was.current = key;
    const old = before.current;
    before.current = null;
    const token = ++step.current;
    waiting.current?.disconnect();
    waiting.current = null;
    for (const animation of running.current) animation.cancel();
    running.current = [];
    const element = group.current;
    const now = idsOf(key);
    const keptTotal = old ? now.reduce((sum, id) => sum + (old.get(id) ?? 0), 0) : 0;
    if (!element || !old || keptTotal <= 0 || prefersReducedMotion() || typeof element.animate !== "function") {
      setSlide(null);
      return;
    }
    const leaving = previous.flatMap((id, index) => {
      const size = old.get(id) ?? 0;
      if (now.includes(id) || size <= 0) return [];
      return [{ id, size, next: previous.slice(index + 1).find((later) => now.includes(later)) ?? null }];
    });
    if (now.every((id) => old.has(id)) && leaving.length === 0) {
      setSlide(null);
      return;
    }
    const start = () => {
      if (step.current !== token || group.current !== element) return;
      const after = sizesOf(element, row);
      for (const panel of element.querySelectorAll<HTMLElement>(PANELS)) {
        if (!now.includes(panel.id)) continue;
        const from = old.get(panel.id) ?? 0;
        running.current.push(panel.animate([{ flexGrow: (from / keptTotal) * 100, offset: 0 }], SLIDE));
      }
      const last = running.current.at(-1);
      if (!last) {
        setSlide(null);
        return;
      }
      flushSync(() => setSlide({ holds: holdsFor(now, old, after), leaving }));
      const done = () => {
        if (running.current.includes(last)) setSlide(null);
      };
      last.finished.then(done, done);
    };
    queueMicrotask(() => {
      if (step.current !== token || group.current !== element) return;
      const observer = new ResizeObserver(() => {
        observer.disconnect();
        if (waiting.current === observer) waiting.current = null;
        start();
      });
      waiting.current = observer;
      observer.observe(element);
    });
  }, [key, row]);

  useLayoutEffect(
    () => () => {
      waiting.current?.disconnect();
      for (const animation of running.current) animation.cancel();
    },
    [],
  );

  const groupRef = useCallback((element: HTMLDivElement | null) => {
    group.current = element;
  }, []);

  return { groupRef, holds: slide?.holds ?? NONE, leaving: slide?.leaving ?? [] };
}
