import { logError } from "@/lib/log";
import type { OpenTaskReview, OpenTurnReview } from "./store";

export function openPdfReview(request: OpenTurnReview | OpenTaskReview): Promise<void> {
  return Promise.all([import("@/lib/reveal-preview"), import("./store"), import("./bridge")])
    .then(([{ revealPreview }, { usePdfReviewStore }, { startReviewBridge }]) => {
      startReviewBridge();
      void revealPreview().catch((error: unknown) => logError("show the PDF preview", error));
      return usePdfReviewStore.getState().open(request);
    })
    .catch((error: unknown) => logError("open the PDF review", error));
}
