import { type ReactElement, Suspense } from "react";
import type { AiToolsDialogProps } from "@/components/ai/header/AiToolsDialog";
import { Contained } from "@/components/Contained";
import { lazy } from "@/lib/preloadable";

const Dialog = lazy(
  () => import("@/components/ai/header/AiToolsDialog").then((module) => ({ default: module.AiToolsDialog })),
  { warm: true },
);

export function LazyAiToolsDialog(props: AiToolsDialogProps): ReactElement | null {
  if (!props.open) return null;
  return (
    <Contained close={() => props.onOpenChange(false)}>
      <Suspense fallback={null}>
        <Dialog {...props} />
      </Suspense>
    </Contained>
  );
}
