import { type ComponentType, type ReactNode, type RefObject, Suspense, useCallback, useMemo, useRef, useState } from "react";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { useTranslation } from "react-i18next";
import type { PdfViewerProps } from "@oleafly/preview";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { type PdfLoadState, PdfViewer } from "@/components/pdf/PdfViewer";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logWarning } from "@/lib/log";
import { lazy } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import { PdfReviewDock } from "./PdfReviewDock";
import { PdfSearchBar } from "./PdfSearchBar";
import { PdfViewerOverlay } from "./PdfViewerOverlay";
import type { PdfAnnotationsHostProps, PdfAnnotationsView } from "./use-pdf-annotations";
import type { PdfReader } from "./use-pdf-reader";
import type { PdfReviewHostProps, PdfReviewView } from "./use-pdf-review";

export interface SurfaceDocument {
  bytes: Uint8Array;
  checkpoint: CompileSuccessCheckpoint | null;
  identity: string;
}

export interface PdfDocumentSurfaceProps {
  reader: PdfReader;
  projectId: string | null;
  document: SurfaceDocument | null;
  shown: boolean;
  reloadKey: number;
  isImage?: boolean;
  reviewHost: ComponentType<PdfReviewHostProps> | null;
  annotations: { annotate: boolean; comment: boolean; host: ComponentType<PdfAnnotationsHostProps> } | null;
  review: PdfReviewView | null;
  annotationsView: PdfAnnotationsView | null;
  onReview: (view: PdfReviewView | null) => void;
  onAnnotations: (view: PdfAnnotationsView | null) => void;
  hasRendered: boolean;
  onLoadStateChange: (state: PdfLoadState) => void;
  onInverse?: PdfViewerProps["onInverse"];
  onPageChange: (current: number, total: number) => void;
  onPickView: () => void;
  onSubmitPassword: () => void;
  loadMessage: ReactNode;
  crashFallback: ReactNode;
  scrollTestId?: string;
  children?: ReactNode;
}

export interface SurfaceSlots {
  layerRef: RefObject<HTMLDivElement | null>;
  groupRef: RefObject<GroupImperativeHandle | null>;
  slot: HTMLDivElement | null;
  strip: HTMLDivElement | null;
  dock: HTMLDivElement | null;
  notes: HTMLDivElement | null;
  body: HTMLDivElement | null;
  scroller: HTMLElement | null;
}

const PdfSurfaceHosts = lazy(
  () => import("./pdf-surface-hosts").then((module) => ({ default: module.PdfSurfaceHosts })),
  { warm: () => useSettingsStore.getState().pdfReview },
);
const PdfOutlinePanel = lazy(
  () => import("./PdfOutlinePanel").then((module) => ({ default: module.PdfOutlinePanel })),
  { warm: true, intent: "pdf-outline" },
);

export function PdfDocumentSurface(props: Readonly<PdfDocumentSurfaceProps>) {
  const { reader, document, isImage = false, review, annotationsView: annotations, reloadKey } = props;
  const { t } = useTranslation(["preview"]);
  const layerRef = useRef<HTMLDivElement>(null);
  const groupRef = useRef<GroupImperativeHandle>(null);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [notes, setNotes] = useState<HTMLDivElement | null>(null);
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [reviewLoad, setReviewLoad] = useState<PdfLoadState | null>(null);
  const { scrollBoxRef, pdfLoadState, outlineOpen, pdfRef, searchOpen, setSearchInput } = reader;
  const attachScroller = useCallback(
    (element: HTMLElement | null) => {
      scrollBoxRef.current = element;
      setScroller(element);
    },
    [scrollBoxRef],
  );
  const outlineShown = outlineOpen && !isImage;
  const notesShown = annotations?.toolbar?.panelOpen === true;
  const reviewDocument = props.reviewHost ? (review?.document ?? null) : null;
  const marks = useMemo(() => {
    const own = review?.marks ?? [];
    if (reviewDocument) return own;
    const notes = annotations?.viewerProps.marks ?? [];
    return own.length === 0 ? notes : [...notes, ...own];
  }, [annotations?.viewerProps.marks, review?.marks, reviewDocument]);
  const hosted = !isImage && (props.reviewHost || props.annotations?.annotate || props.annotations?.comment);

  return (
    <>
      {hosted ? (
        <Suspense fallback={null}>
          <PdfSurfaceHosts props={props} slots={{ layerRef, groupRef, slot, strip, dock, notes, body, scroller }} reviewLoad={reviewLoad} />
        </Suspense>
      ) : null}
      {props.shown && document && (
        <PdfReviewDock dock={review?.dock ?? null} groupRef={groupRef} bodyRef={setBody} slotRef={setDock}>
          <div className="flex h-full min-h-0 min-w-0">
          {outlineShown ? (
            <div data-testid="pdf-outline-dock" className={cn("h-full w-64 shrink-0", notesShown ? "max-w-[30%]" : "max-w-[50%]")}>
              <Suspense fallback={null}>
                <PdfOutlinePanel
                  id="pdf-outline-panel"
                  open
                  docked
                  state={reader.outlineState}
                  pdfRef={pdfRef}
                  onClose={() => reader.setOutlineOpen(false)}
                />
              </Suspense>
            </div>
          ) : null}
          <div ref={layerRef} className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {props.children}
            <div ref={setSlot} className="contents" />
            {searchOpen && (
              <PdfSearchBar
                id="pdf-search-panel"
                inputRef={reader.searchInputRef}
                query={reader.searchInput}
                onQueryChange={setSearchInput}
                state={reader.searchState}
                pdfRef={pdfRef}
                onClose={() => {
                  reader.setSearchOpen(false);
                  setSearchInput("");
                }}
              />
            )}
            <section
              ref={attachScroller}
              data-testid={props.scrollTestId}
              data-pdf-scroll-root
              data-select-all-scope
              aria-label={t(($) => $.preview.viewer.scrollArea)}
              onScroll={reader.onScrollPosition}
              className="isolate min-h-0 flex-1 overflow-auto bg-sidebar focus-visible:bg-sidebar-accent/40"
            >
              <ErrorBoundary resetKey={`${document.identity}:${reloadKey}`} fallback={props.crashFallback}>
                <PdfViewer
                  key={reloadKey}
                  ref={pdfRef}
                  sharedView
                  data={reviewDocument?.bytes ?? document.bytes}
                  documentIdentity={reviewDocument?.identity ?? document.identity}
                  password={reader.pdfPassword || undefined}
                  rotation={reader.rotation}
                  scale={reader.scale}
                  layout={reader.layout}
                  expectText={!isImage}
                  screenReaderMode={reader.screenReaderMode && !isImage}
                  pageColors={reader.pdfPageColors}
                  reportWarning={logWarning}
                  searchQuery={searchOpen ? reader.deferredSearch : ""}
                  onLoadStateChange={reviewDocument ? setReviewLoad : props.onLoadStateChange}
                  onSearchStateChange={reader.setSearchState}
                  onOutlineStateChange={reader.setOutlineState}
                  {...annotations?.viewerProps}
                  annotationLayer={annotations?.viewerProps.annotationLayer ?? review?.annotationLayer ?? undefined}
                  marks={marks}
                  onInverse={reviewDocument ? undefined : props.onInverse}
                  onPageChange={props.onPageChange}
                />
              </ErrorBoundary>
            </section>
            <div ref={setStrip} className="contents" />
            {pdfLoadState.documentIdentity === document.identity &&
              pdfLoadState.status !== "ready" &&
              pdfLoadState.status !== "idle" &&
              (!props.hasRendered || pdfLoadState.status !== "loading") && (
                <PdfViewerOverlay
                  loadState={pdfLoadState}
                  passwordDraft={reader.passwordDraft}
                  onPasswordDraftChange={reader.setPasswordDraft}
                  onSubmitPassword={props.onSubmitPassword}
                >
                  {props.loadMessage}
                </PdfViewerOverlay>
              )}
          </div>
          {notesShown ? (
            <div ref={setNotes} tabIndex={-1} data-testid="pdf-annotations-dock" className={cn("h-full w-80 shrink-0", outlineShown ? "max-w-[30%]" : "max-w-[50%]")} />
          ) : null}
          </div>
        </PdfReviewDock>
      )}
    </>
  );
}
