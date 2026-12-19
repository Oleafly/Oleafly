import { type CSSProperties, useCallback, useLayoutEffect, useRef, useState } from "react";
import { KeptAliveSlot } from "@/components/layout/KeptAliveSlot";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

const SLIDE: KeyframeAnimationOptions = { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
const PANELS = ":scope > [data-panel]";
const NONE: ReadonlyMap<string, number> = new Map();

export interface LeavingPane {
  readonly id: string;
  readonly size: number;
  readonly next: string | null;
}

interface Slide {
  readonly opening: ReadonlyMap<string, number>;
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
  opening: ReadonlyMap<string, number>;
  leaving: readonly LeavingPane[];
} {
  const key = shown.join(",");
  const group = useRef<HTMLDivElement | null>(null);
  const was = useRef(key);
  const before = useRef<Map<string, number> | null>(null);
  const running = useRef<Animation[]>([]);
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
    for (const animation of running.current) animation.cancel();
    running.current = [];
    const element = group.current;
    const now = idsOf(key);
    const keptTotal = old ? now.reduce((sum, id) => sum + (old.get(id) ?? 0), 0) : 0;
    if (!element || !old || keptTotal <= 0 || prefersReducedMotion() || typeof element.animate !== "function") {
      setSlide(null);
      return;
    }
    const after = sizesOf(element, row);
    const opening = new Map(now.filter((id) => !old.has(id)).map((id) => [id, after.get(id) ?? 0] as const));
    const leaving = previous.flatMap((id, index) => {
      const size = old.get(id) ?? 0;
      if (now.includes(id) || size <= 0) return [];
      return [{ id, size, next: previous.slice(index + 1).find((later) => now.includes(later)) ?? null }];
    });
    if (opening.size === 0 && leaving.length === 0) {
      setSlide(null);
      return;
    }
    for (const panel of element.querySelectorAll<HTMLElement>(PANELS)) {
      if (!now.includes(panel.id)) continue;
      const start = old.get(panel.id) ?? 0;
      running.current.push(panel.animate([{ flexGrow: (start / keptTotal) * 100, offset: 0 }], SLIDE));
    }
    const last = running.current.at(-1);
    if (!last) {
      setSlide(null);
      return;
    }
    setSlide({ opening, leaving });
    const done = () => {
      if (running.current.includes(last)) setSlide(null);
    };
    last.finished.then(done, done);
  }, [key, row]);

  useLayoutEffect(
    () => () => {
      for (const animation of running.current) animation.cancel();
    },
    [],
  );

  const groupRef = useCallback((element: HTMLDivElement | null) => {
    group.current = element;
  }, []);

  return { groupRef, opening: slide?.opening ?? NONE, leaving: slide?.leaving ?? [] };
}
