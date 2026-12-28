import { useEffect, useRef, type RefObject } from "react";

export function useInitialFocus<T extends HTMLElement>(active = true): RefObject<T | null> {
  const ref = useRef<T>(null);

  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    const focus = () => element.focus({ preventScroll: true });
    focus();
    if (document.activeElement === element) return;
    const retry = window.setTimeout(focus);
    return () => window.clearTimeout(retry);
  }, [active]);

  return ref;
}
