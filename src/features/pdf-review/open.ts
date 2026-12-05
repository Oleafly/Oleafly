import { logError } from "@/lib/log";
import type { OpenTaskReview, OpenTurnReview } from "./store";

export function openPdfReview(request: OpenTurnReview | OpenTaskReview): Promise<void> {
  return Promise.all([import("@/lib/compile-preview"), import("./store")])
    .then(([{ revealPreviewForCompile }, { usePdfReviewStore }]) => {
      revealPreviewForCompile();
      return usePdfReviewStore.getState().open(request);
    })
    .catch((error: unknown) => logError("open the PDF review", error));
}
