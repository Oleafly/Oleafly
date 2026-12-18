import { type CSSProperties, type ReactElement, useCallback, useLayoutEffect, useRef, useState } from "react";
import { KeptAliveSlot } from "@/components/layout/KeptAliveSlot";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";

const SLIDE: KeyframeAnimationOptions = { duration: 240, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };
const PANELS = ":scope > [data-panel]";

interface Sizes {
  readonly others: ReadonlyMap<string, number>;
  readonly total: number;
  readonly sidebar: number;
}

type Slide = { readonly kind: "open" } | { readonly kind: "close"; readonly size: number };

function panelsOf(group: HTMLElement): HTMLElement[] {
  return [...group.querySelectorAll<HTMLElement>(PANELS)];
}

function measure(group: HTMLElement, row: boolean, sidebarId: string): Sizes {
  const others = new Map<string, number>();
  let total = 0;
  let sidebar = 0;
  for (const panel of panelsOf(group)) {
    const box = panel.getBoundingClientRect();
    const size = row ? box.width : box.height;
    if (panel.id === sidebarId) {
      sidebar = size;
    } else {
      others.set(panel.id, size);
      total += size;
    }
  }
  return { others, total, sidebar };
}

function LeavingSidebar({
  row,
  size,
  atStart,
  host,
}: Readonly<{ row: boolean; size: number; atStart: boolean; host: HTMLElement }>) {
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
      className={cn("pointer-events-none flex shrink-0 overflow-hidden bg-sidebar", !row && "flex-col", atStart && "justify-end")}
    >
      <KeptAliveSlot host={host} style={held} className={cn("min-h-0 min-w-0 shrink-0", row ? "h-full" : "w-full")} />
    </div>
  );
}

export function useSidebarSlide({
  row,
  held,
  sidebarId,
  atStart,
  host,
}: Readonly<{ row: boolean; held: boolean; sidebarId: string; atStart: boolean; host: HTMLElement }>): {
  groupRef: (element: HTMLDivElement | null) => void;
  opening: boolean;
  leaving: ReactElement | null;
} {
  const group = useRef<HTMLDivElement | null>(null);
  const was = useRef(held);
  const sizes = useRef<Sizes | null>(null);
  const running = useRef<Animation[]>([]);
  const [slide, setSlide] = useState<Slide | null>(null);

  if (was.current !== held && sizes.current === null && group.current) {
    sizes.current = measure(group.current, row, sidebarId);
  }

  useLayoutEffect(() => {
    if (was.current === held) return;
    was.current = held;
    const before = sizes.current;
    sizes.current = null;
    for (const animation of running.current) animation.cancel();
    running.current = [];
    const element = group.current;
    if (!element || !before || before.total <= 0 || prefersReducedMotion() || typeof element.animate !== "function") {
      setSlide(null);
      return;
    }
    for (const panel of panelsOf(element)) {
      const size = panel.id === sidebarId ? 0 : before.others.get(panel.id);
      if (size !== undefined) running.current.push(panel.animate([{ flexGrow: (size / before.total) * 100, offset: 0 }], SLIDE));
    }
    const last = running.current.at(-1);
    if (!last) {
      setSlide(null);
      return;
    }
    setSlide(held ? { kind: "open" } : { kind: "close", size: before.sidebar });
    const done = () => {
      if (running.current.includes(last)) setSlide(null);
    };
    last.finished.then(done, done);
  }, [held, sidebarId]);

  useLayoutEffect(
    () => () => {
      for (const animation of running.current) animation.cancel();
    },
    [],
  );

  const groupRef = useCallback((element: HTMLDivElement | null) => {
    group.current = element;
  }, []);

  return {
    groupRef,
    opening: slide?.kind === "open",
    leaving:
      !held && slide?.kind === "close" && slide.size > 0 ? (
        <LeavingSidebar key="sidebar-leaving" row={row} size={slide.size} atStart={atStart} host={host} />
      ) : null,
  };
}
