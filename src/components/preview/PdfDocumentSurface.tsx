import { type ComponentType, type ReactNode, type RefObject, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { Group, type GroupImperativeHandle, Panel, Separator } from "react-resizable-panels";
import { useShownOnce, useSlidingPanel } from "./use-sliding-panel";
import { useTranslation } from "react-i18next";
import type { PdfViewerProps } from "@oleafly/preview";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { type PdfLoadState, PdfViewer } from "@/components/pdf/PdfViewer";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logWarning } from "@/lib/log";
import { PANEL_STYLE, usePersistentPanelLayout, useSeparatorHitArea } from "@/lib/panel-layout";
import { lazy } from "@/lib/preloadable";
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

const NOTES_GROUP = "oleafly.pdf.notesSplit";
const NOTES_PAGE = "oleafly.pdf.notesPage";
const NOTES_PANEL = "oleafly.pdf.notes";
const NOTES_ORDER = [NOTES_PAGE, NOTES_PANEL];
const PAGE_ONLY = [NOTES_PAGE];

type SurfaceMarks = NonNullable<PdfViewerProps["marks"]>;

function surfaceMarks(own: SurfaceMarks | undefined, notes: SurfaceMarks | undefined, reviewing: boolean): SurfaceMarks {
  const ownMarks = own ?? [];
  if (reviewing) return ownMarks;
  const noteMarks = notes ?? [];
  return ownMarks.length === 0 ? noteMarks : [...noteMarks, ...ownMarks];
}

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
  const { attachScrollBox, pdfLoadState, outlineOpen, pdfRef, searchOpen, setSearchInput } = reader;
  const attachScroller = useCallback(
    (element: HTMLElement | null) => {
      attachScrollBox(element);
      setScroller(element);
    },
    [attachScrollBox],
  );
  const outlineShown = outlineOpen && !isImage;
  const outlineMounted = useShownOnce(outlineShown);
  const notesShown = annotations?.toolbar?.panelOpen === true;
  const notesSlide = useSlidingPanel(notesShown, NOTES_PAGE, NOTES_PANEL);
  const notesLayout = usePersistentPanelLayout(NOTES_GROUP, NOTES_ORDER, notesSlide.mounted ? NOTES_ORDER : PAGE_ONLY);
  const saveNotesLayout = notesLayout.onLayoutChanged;
  const onNotesLayoutChanged = useCallback<typeof saveNotesLayout>(
    (layout, meta) => {
      if (notesSlide.settling(layout)) return;
      saveNotesLayout(layout, meta);
    },
    [notesSlide, saveNotesLayout],
  );
  const hitArea = useSeparatorHitArea(0.25);
  const reviewDocument = props.reviewHost ? (review?.document ?? null) : null;
  const marks = useMemo(
    () => surfaceMarks(review?.marks, annotations?.viewerProps.marks, reviewDocument !== null),
    [annotations?.viewerProps.marks, review?.marks, reviewDocument],
  );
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
          <Group
            id={NOTES_GROUP}
            orientation="horizontal"
            groupRef={notesSlide.groupRef}
            defaultLayout={notesLayout.defaultLayout}
            onLayoutChanged={onNotesLayoutChanged}
            resizeTargetMinimumSize={hitArea}
            data-sliding={notesSlide.sliding || undefined}
            className="min-h-0 min-w-0 flex-1 data-[sliding]:[&>[data-panel]]:transition-[flex-grow] data-[sliding]:[&>[data-panel]]:duration-200 data-[sliding]:[&>[data-panel]]:ease-in-out motion-reduce:data-[sliding]:[&>[data-panel]]:transition-none"
          >
          <Panel id={NOTES_PAGE} minSize={outlineShown ? "60%" : "50%"} style={PANEL_STYLE}>
          <div ref={layerRef} className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
            {outlineMounted ? (
              <Suspense fallback={null}>
                <PdfOutlinePanel
                  id="pdf-outline-panel"
                  open={outlineShown}
                  state={reader.outlineState}
                  pdfRef={pdfRef}
                  onClose={() => reader.setOutlineOpen(false)}
                />
              </Suspense>
            ) : null}
            <div className="relative flex min-h-0 flex-1 flex-col">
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
                  layout={reader.viewerLayout}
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
            </div>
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
          </Panel>
          {notesSlide.mounted ? (
            <>
              <Separator
                id={`${NOTES_GROUP}-handle`}
                disableDoubleClick
                aria-label={t(($) => $.preview.viewer.resizeAnnotations)}
                className="resize-handle-col resize-reach-col relative w-3 shrink-0 select-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-primary focus-visible:after:bg-primary data-[separator=active]:after:bg-primary"
              />
              <Panel
                id={NOTES_PANEL}
                defaultSize="20rem"
                minSize="16.5rem"
                maxSize={outlineShown ? "40%" : "50%"}
                collapsible={notesSlide.sliding}
                collapsedSize="0"
                style={PANEL_STYLE}
              >
                <div ref={setNotes} tabIndex={-1} data-testid="pdf-annotations-dock" className="h-full" />
              </Panel>
            </>
          ) : null}
          </Group>
          </div>
        </PdfReviewDock>
      )}
    </>
  );
}
