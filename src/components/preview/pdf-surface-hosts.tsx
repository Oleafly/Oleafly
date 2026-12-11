import { Suspense } from "react";
import type { PdfLoadState } from "@/components/pdf/PdfViewer";
import type { PdfDocumentSurfaceProps, SurfaceSlots } from "./PdfDocumentSurface";

export function PdfSurfaceHosts({
  props,
  slots,
  reviewLoad,
}: Readonly<{ props: PdfDocumentSurfaceProps; slots: SurfaceSlots; reviewLoad: PdfLoadState | null }>) {
  const { reader, document, projectId, reviewHost: ReviewHost, annotations: options, review, annotationsView } = props;
  const { pdfLoadState } = reader;
  const identity = document?.identity ?? null;
  const viewerReady = pdfLoadState.status === "ready" && pdfLoadState.documentIdentity === identity;
  const reviewDocument = ReviewHost ? (review?.document ?? null) : null;
  if (!projectId) return null;
  return (
    <>
      {options && (options.annotate || options.comment) ? (
        <Suspense fallback={null}>
          <options.host
            key={projectId}
            projectId={projectId}
            annotate={options.annotate}
            comment={options.comment}
            build={identity}
            documentReady={viewerReady}
            checkpoint={document?.checkpoint ?? null}
            pdfRef={reader.pdfRef}
            containerRef={slots.layerRef}
            slot={slots.slot}
            dock={slots.notes}
            onView={props.onAnnotations}
          />
        </Suspense>
      ) : null}
      {ReviewHost ? (
        <Suspense fallback={null}>
          <ReviewHost
            key={projectId}
            projectId={projectId}
            build={reviewDocument?.identity ?? identity}
            documentReady={
              reviewDocument
                ? reviewLoad?.status === "ready" && reviewLoad.documentIdentity === reviewDocument.identity
                : viewerReady
            }
            scale={reader.scale}
            containerRef={slots.layerRef}
            rootRef={reader.rootRef}
            scroller={slots.scroller}
            body={slots.body}
            groupRef={slots.groupRef}
            sidePanels={{
              outlineOpen: reader.outlineOpen,
              closeOutline: () => reader.setOutlineOpen(false),
              notes: annotationsView?.toolbar ?? null,
            }}
            slot={slots.slot}
            strip={slots.strip}
            dock={slots.dock}
            onPickView={props.onPickView}
            onView={props.onReview}
          />
        </Suspense>
      ) : null}
    </>
  );
}
