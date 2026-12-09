import { memo, useLayoutEffect, useRef } from "react";
import { watchVisibility } from "@/hooks/use-near-viewport";
import { formatElapsed } from "./duration";

const counters = new Map<HTMLElement, number>();
let clock: number | null = null;

function write(node: HTMLElement, since: number, now: number) {
  const text = formatElapsed(now - since);
  const shown = node.firstChild;
  if (shown?.nodeType === Node.TEXT_NODE && shown.nextSibling === null) {
    if (shown.nodeValue !== text) shown.nodeValue = text;
  } else if (node.textContent !== text) {
    node.textContent = text;
  }
}

function tick() {
  const now = Date.now();
  for (const [node, since] of counters) write(node, since, now);
}

function track(node: HTMLElement, since: number): () => void {
  write(node, since, Date.now());
  counters.set(node, since);
  clock ??= window.setInterval(tick, 1_000);
  return () => {
    counters.delete(node);
    if (counters.size > 0 || clock === null) return;
    window.clearInterval(clock);
    clock = null;
  };
}

export const ElapsedTime = memo(function ElapsedTime({ since }: Readonly<{ since: number }>) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let untrack: (() => void) | null = null;
    const stopWatching = watchVisibility(
      node,
      (visible) => {
        if (visible) untrack ??= track(node, since);
        else {
          untrack?.();
          untrack = null;
        }
      },
      "0px",
    );
    return () => {
      stopWatching();
      untrack?.();
    };
  }, [since]);
  return (
    <span ref={ref} className="tabular-nums">
      {formatElapsed(Date.now() - since)}
    </span>
  );
});
