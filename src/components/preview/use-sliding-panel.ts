import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { GroupImperativeHandle } from "react-resizable-panels";

export const SLIDE_MS = 220;
const OPEN_SIZE_FLOOR = 0.5;
const REGISTER_FRAMES = 30;

export function useShownOnce(shown: boolean): boolean {
  const [once, setOnce] = useState(shown);
  if (shown && !once) setOnce(true);
  return once;
}

export function useSlidingPanel(shown: boolean, page: string, panel: string) {
  const groupRef = useRef<GroupImperativeHandle | null>(null);
  const openSize = useRef<number | null>(null);
  const slidingNow = useRef(false);
  const [mounted, setMounted] = useState(shown);
  const [sliding, setSliding] = useState(false);
  if (shown && !mounted) setMounted(true);

  useLayoutEffect(() => {
    if (!mounted) return;
    let frame = 0;
    let timer = 0;
    const registered = (layout: Readonly<Record<string, number>>) => layout[page] !== undefined && layout[panel] !== undefined;
    const slideTo = (size: number, done: () => void) => {
      const group = groupRef.current;
      if (!group) return;
      slidingNow.current = true;
      setSliding(true);
      frame = window.requestAnimationFrame(() => {
        if (registered(group.getLayout())) group.setLayout({ [page]: 100 - size, [panel]: size });
        timer = window.setTimeout(() => {
          slidingNow.current = false;
          setSliding(false);
          done();
        }, SLIDE_MS);
      });
    };
    const open = (tries: number) => {
      const group = groupRef.current;
      if (!group) return;
      const layout = group.getLayout();
      if (!registered(layout)) {
        if (tries < REGISTER_FRAMES) frame = window.requestAnimationFrame(() => open(tries + 1));
        return;
      }
      const current = layout[panel];
      const target = openSize.current ?? (current > OPEN_SIZE_FLOOR ? current : null);
      if (target === null) return;
      openSize.current = target;
      group.setLayout({ [page]: 100, [panel]: 0 });
      slideTo(target, () => undefined);
    };
    if (shown) {
      open(0);
    } else {
      const current = groupRef.current?.getLayout()[panel];
      if (current !== undefined && current > OPEN_SIZE_FLOOR) openSize.current = current;
      slideTo(0, () => setMounted(false));
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [shown, mounted, page, panel]);

  const settling = useCallback((layout: Readonly<Record<string, number>>) => {
    const size = layout[panel];
    if (size !== undefined && size > OPEN_SIZE_FLOOR && !slidingNow.current) openSize.current = size;
    return slidingNow.current || (size !== undefined && size <= OPEN_SIZE_FLOOR);
  }, [panel]);

  return useMemo(() => ({ groupRef, mounted, sliding, settling }), [mounted, sliding, settling]);
}
