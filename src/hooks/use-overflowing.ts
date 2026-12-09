import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { watchSize } from "@/components/ui/comments/comment-resize";

export type OverflowAxis = "both" | "height";

function overflows(element: HTMLElement, axis: OverflowAxis): boolean {
  const tall = element.scrollHeight > element.clientHeight + 1;
  return axis === "height" ? tall : tall || element.scrollWidth > element.clientWidth + 1;
}

export function useOverflowing<T extends HTMLElement>(
  text: string,
  watching = true,
  axis: OverflowAxis = "both",
): readonly [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !watching) return;
    const measure = () => setOverflowing(text !== "" && overflows(element, axis));
    measure();
    return watchSize(element, measure);
  }, [text, watching, axis]);
  return [ref, overflowing];
}
