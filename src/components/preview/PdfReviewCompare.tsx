import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ReviewChange } from "@/features/pdf-review/model";
import { cn } from "@/lib/utils";
import { PdfClip, type PdfClipSource } from "./PdfClip";
import { originalBoxes, revisedBoxes, SHOWN_PDF, SideTitle } from "./PdfOriginalCrop";
import { useElementSize } from "./pdf-review-dock";

const MAX_SCALE = 3;
const SPLIT_REM = 40;
const COLUMN_GAP = 17;

function Side({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-md border bg-background">
      <figcaption className="border-b bg-muted/40">
        <SideTitle>{title}</SideTitle>
      </figcaption>
      <div className="p-2">{children}</div>
    </figure>
  );
}

export function PdfReviewCompare({
  change,
  original,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: Readonly<{
  change: ReviewChange;
  original: PdfClipSource | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const [measure, size] = useElementSize<HTMLDivElement>();
  const split = size.width >= SPLIT_REM * 16;
  const column = Math.max(0, (split ? (size.width - COLUMN_GAP) / 2 : size.width) - 18);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-pdf-review-compare=""
        onCloseAutoFocus={onCloseAutoFocus}
        className="flex max-h-[90vh] w-[min(72rem,calc(100vw-4rem))] max-w-none flex-col gap-4 overflow-hidden"
      >
        <DialogHeader>
          <DialogTitle>{t(($) => $.annotations.review.compareTitle, { number: change.number })}</DialogTitle>
          <DialogDescription>{t(($) => $.annotations.review.compareDescription)}</DialogDescription>
        </DialogHeader>
        <div
          ref={measure}
          className={cn("grid min-h-0 items-start gap-4 overflow-y-auto overflow-x-hidden", split && "grid-cols-2")}
        >
          <Side title={t(($) => $.annotations.review.originalTitle)}>
            {column > 0 ? (
              <PdfClip
                source={original}
                boxes={originalBoxes(change)}
                marks={change.beforeWords}
                tone="removed"
                maxWidth={column}
                maxScale={MAX_SCALE}
                missing={t(($) => $.annotations.review.originalUnavailable)}
              />
            ) : null}
          </Side>
          <Side title={t(($) => $.annotations.review.revisedTitle)}>
            {column > 0 ? (
              <PdfClip
                source={SHOWN_PDF}
                boxes={revisedBoxes(change)}
                marks={change.afterWords}
                tone="added"
                maxWidth={column}
                maxScale={MAX_SCALE}
                missing={t(($) => $.annotations.review.revisedUnavailable)}
              />
            ) : null}
          </Side>
        </div>
      </DialogContent>
    </Dialog>
  );
}
