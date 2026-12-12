import { type ReactElement, Suspense } from "react";
import type { QueuedPromptsProps } from "@/components/ai/assistant-contracts";
import { Contained } from "@/components/Contained";
import { lazy } from "@/lib/preloadable";

const Queue = lazy(
  () => import("@/components/ai/QueuedPrompts").then((module) => ({ default: module.QueuedPrompts })),
  { warm: true },
);

export function LazyQueuedPrompts(props: QueuedPromptsProps): ReactElement | null {
  if (props.items.length === 0) return null;
  return (
    <Contained>
      <Suspense fallback={null}>
        <Queue {...props} />
      </Suspense>
    </Contained>
  );
}
