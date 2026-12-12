import { type RefObject, useLayoutEffect, useRef } from "react";

const DISTANCE_PX = 14;
const TIMING: KeyframeAnimationOptions = { duration: 260, easing: "cubic-bezier(0.32, 0.72, 0, 1)" };

export function useSlideOnChange(element: RefObject<HTMLElement | null>, position: number): void {
  const previous = useRef(position);
  useLayoutEffect(() => {
    const step = position - previous.current;
    previous.current = position;
    if (step === 0 || globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    element.current?.animate?.(
      [
        { opacity: 0, transform: `translateY(${Math.sign(step) * DISTANCE_PX}px)` },
        { opacity: 1, transform: "none" },
      ],
      TIMING,
    );
  }, [element, position]);
}
