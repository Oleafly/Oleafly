import type { ReactNode, Ref } from "react";
import { Maximize2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { pdfPageBox, renderPdfClip } from "@/components/pdf/pdfController";
import type { ReviewChange } from "@/features/pdf-review/model";
import type { SynctexRect } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { cropArea, PdfClip, type PdfClipSource } from "./PdfClip";

const SPLIT_GAP = 1;

export const SHOWN_PDF: PdfClipSource = {
  pageSize: (page) => Promise.resolve(pdfPageBox(page)),
  renderClip: (page, rect, canvas, cssScale, pixelRatio) => renderPdfClip(page, rect, canvas, cssScale, pixelRatio),
};

export function originalBoxes(change: ReviewChange): readonly SynctexRect[] {
  return change.beforeBoxes.length > 0 ? change.beforeBoxes : change.beforeWords;
}

export function revisedBoxes(change: ReviewChange): readonly SynctexRect[] {
  return change.afterBoxes.length > 0 ? change.afterBoxes : change.afterWords;
}

export function SideTitle({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <span className={cn("flex h-6 min-w-0 items-center truncate px-2 text-[0.6875rem] font-medium text-muted-foreground", className)}>
      {children}
    </span>
  );
}

function fitsSideBySide(change: ReviewChange, scale: number, maxWidth: number): boolean {
  const before = cropArea(originalBoxes(change), null);
  const after = cropArea(revisedBoxes(change), null);
  return before !== null && after !== null && (before.width + after.width) * scale + SPLIT_GAP <= maxWidth;
}

export function PdfOriginalCrop({
  change,
  source,
  scale,
  maxWidth,
  maxHeight,
  buttonRef,
  onEnlarge,
}: Readonly<{
  change: ReviewChange;
  source: PdfClipSource | null;
  scale: number;
  maxWidth: number;
  maxHeight: number;
  buttonRef?: Ref<HTMLButtonElement>;
  onEnlarge: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const split = source !== null && fitsSideBySide(change, scale, maxWidth);
  const side = (clip: ReactNode, revised: boolean) => (
    <span
      className={cn("block overflow-y-auto overscroll-contain", revised && "border-l")}
      style={{ maxHeight: `${maxHeight}px` }}
    >
      {clip}
    </span>
  );
  return (
    <figure
      className={cn(
        "mt-1.5 grid w-fit max-w-full overflow-hidden rounded-md border bg-background transition-colors hover:border-primary/50 has-[button:focus-visible]:border-primary",
        split ? "grid-cols-[auto_auto]" : "grid-cols-1",
      )}
      aria-label={t(($) => $.annotations.review.originalLabel, { number: change.number })}
    >
      <figcaption className="col-span-full grid grid-cols-subgrid border-b bg-muted/40">
        <SideTitle>{t(($) => $.annotations.review.originalTitle)}</SideTitle>
        {split ? <SideTitle className="border-l">{t(($) => $.annotations.review.revisedTitle)}</SideTitle> : null}
      </figcaption>
      <button
        ref={buttonRef}
        type="button"
        aria-label={t(($) => $.annotations.review.enlarge)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onEnlarge}
        className="group relative col-span-full grid max-w-full cursor-zoom-in grid-cols-subgrid p-0 text-left focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:bg-primary/10"
      >
        {side(
          <PdfClip
            source={source}
            boxes={originalBoxes(change)}
            marks={change.beforeWords}
            tone="removed"
            maxWidth={maxWidth}
            maxScale={scale}
            missing={t(($) => $.annotations.review.originalUnavailable)}
            className="rounded-none"
          />,
          false,
        )}
        {split
          ? side(
              <PdfClip
                source={SHOWN_PDF}
                boxes={revisedBoxes(change)}
                marks={change.afterWords}
                tone="added"
                maxWidth={maxWidth}
                maxScale={scale}
                missing={t(($) => $.annotations.review.revisedUnavailable)}
                className="rounded-none"
              />,
              true,
            )
          : null}
        <span
          aria-hidden
          className="absolute right-1 top-1 rounded-sm border bg-background/90 p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
        >
          <Maximize2 className="size-3.5" />
        </span>
      </button>
    </figure>
  );
}
