import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PdfAnnotationLayer, PdfMark, PdfRegionSelectionInfo, PdfTextSelectionInfo } from "@oleafly/preview";
import type { PdfViewerHandle } from "@/components/pdf/PdfViewer";
import { gotoRect, pdfClientRect, pdfPageText, scrollWithinPane } from "@/components/pdf/pdfController";
import type { PopoverAnchor } from "@/components/ui/anchored-popover";
import { dropDraft, type Fractions, type KeptDraft, keepDraft, keptDraft } from "@/features/pdf-annotations/draft";
import { annotationMarks } from "@/features/pdf-annotations/model";
import type { CompiledText, PlaceDeps } from "@/features/pdf-annotations/place";
import type { AnnotationPort } from "@/features/pdf-annotations/port";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logError } from "@/lib/log";
import { notifyError, toast } from "@/lib/toast";
import { lazy } from "@/lib/preloadable";
import { i18n, loadNamespace } from "@/i18n";
import type {
  PdfAnnotation,
  PdfAnnotationBox,
  PdfAnnotationKind,
  PdfAnnotationQuote,
} from "@/lib/tauri";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useSettingsStore } from "@/store/settings";
import type { TextAnnotationKind } from "./PdfAnnotationComposer";

const reviewing = () => useSettingsStore.getState().pdfReview;

const PdfAnnotationComposer = lazy(
  () =>
    Promise.all([import("./PdfAnnotationComposer"), loadNamespace("annotations")]).then(([module]) => ({
      default: module.PdfAnnotationComposer,
    })),
  { warm: reviewing },
);
const PdfAnnotationsPanel = lazy(
  () =>
    Promise.all([import("./PdfAnnotationsPanel"), loadNamespace("annotations")]).then(([module]) => ({
      default: module.PdfAnnotationsPanel,
    })),
  { warm: reviewing },
);

interface TextDraft {
  from: "text";
  build: string;
  selection: PdfTextSelectionInfo;
  range: Range | null;
  kind: TextAnnotationKind | null;
}

type Draft =
  | TextDraft
  | { from: "region"; build: string; region: PdfRegionSelectionInfo; fractions: Fractions | null; kind: "region" };

export interface PdfAnnotationsToolbar {
  count: number;
  panelOpen: boolean;
  togglePanel: () => void;
  regionMode: boolean;
  toggleRegionMode: () => void;
  marksShown: boolean;
  toggleMarks: () => void;
}

interface Options {
  port: AnnotationPort;
  projectId: string;
  annotate: boolean;
  comment: boolean;
  build: string | null;
  documentReady: boolean;
  checkpoint: CompileSuccessCheckpoint | null;
  pdfRef: RefObject<PdfViewerHandle | null>;
  containerRef: RefObject<HTMLElement | null>;
}

const EMPTY_QUOTE: PdfAnnotationQuote = { text: "", before: "", after: "" };
export const DRAFT_MARK = "annotation-draft";

function pageWrap(container: HTMLElement | null, page: number): HTMLElement | null {
  return container?.querySelector<HTMLElement>(`[data-page="${page}"]`) ?? null;
}

function currentRange(): Range | null {
  const selection = document.getSelection();
  return selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
}

function draftRectsOf(draft: Draft | null): readonly PdfAnnotationBox[] | null {
  if (draft?.from === "region") return [draft.region.rect];
  return draft?.from === "text" && draft.kind ? draft.selection.rects : null;
}

function drawnDraft(container: HTMLElement | null): DOMRect | null {
  return boundsOf(
    [...(container?.querySelectorAll(`.pdf-mark[data-mark-id="${DRAFT_MARK}"]`) ?? [])]
      .map((mark) => mark.getBoundingClientRect())
      .filter((box) => box.width > 0 || box.height > 0),
  );
}

function rectOf(box: { left: number; top: number; width: number; height: number }): DOMRect {
  return new DOMRect(box.left, box.top, box.width, box.height);
}

async function regionQuote(region: PdfRegionSelectionInfo): Promise<PdfAnnotationQuote> {
  try {
    const [{ quoteInBox }, runs] = await Promise.all([import("@oleafly/preview/pdfQuote"), pdfPageText(region.page)]);
    return runs ? quoteInBox(runs, region.rect) : EMPTY_QUOTE;
  } catch (error) {
    void logError("read the text in a PDF region", error);
    return EMPTY_QUOTE;
  }
}

async function placeDeps(port: AnnotationPort, projectId: string, checkpoint: CompileSuccessCheckpoint | null): Promise<PlaceDeps> {
  const { findQuoteBoxes } = await import("@oleafly/preview/pdfQuote");
  const texts = new Map<string, Promise<CompiledText | null>>();
  return {
    compiledText: (path) => {
      let text = texts.get(path);
      if (!text) {
        text = port.compiledText(projectId, path, checkpoint);
        texts.set(path, text);
      }
      return text;
    },
    linesOf: (path, startLine, endLine) => port.typesetLines(projectId, path, startLine, endLine, checkpoint),
    runsOf: pdfPageText,
    findQuote: findQuoteBoxes,
  };
}

function keptOf(draft: Draft, text: string): KeptDraft | null {
  if (draft.from === "region") return { from: "region", build: draft.build, region: draft.region, fractions: draft.fractions, kind: "region", text };
  return draft.kind ? { from: "text", build: draft.build, selection: draft.selection, kind: draft.kind, text } : null;
}

function draftOf(kept: KeptDraft): Draft {
  if (kept.from === "region") return { from: "region", build: kept.build, region: kept.region, fractions: kept.fractions, kind: "region" };
  return { from: "text", build: kept.build, selection: kept.selection, range: null, kind: kept.kind };
}

function boundsOf(boxes: readonly DOMRect[]): DOMRect | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  return new DOMRect(left, top, Math.max(...boxes.map((box) => box.right)) - left, Math.max(...boxes.map((box) => box.bottom)) - top);
}

export interface PdfAnnotationsView {
  viewerProps: {
    annotationLayer?: PdfAnnotationLayer;
    markLabel?: (mark: PdfMark) => string;
    marks?: readonly PdfMark[];
    onMarkActivate?: (id: string) => void;
    onSelectText?: (selection: PdfTextSelectionInfo | null) => void;
    regionSelect?: boolean;
    onSelectRegion?: (region: PdfRegionSelectionInfo) => void;
  };
  toolbar: PdfAnnotationsToolbar | null;
}

const markLabel = (mark: PdfMark) => i18n.t(($) => $.annotations.markBadge, { label: mark.label });

export function usePdfAnnotations({
  port,
  projectId,
  annotate,
  comment,
  build,
  documentReady,
  checkpoint,
  pdfRef,
  containerRef,
}: Options): PdfAnnotationsView & { overlay: ReactNode; panel: ReactNode } {
  const items = usePdfAnnotationsStore((state) => state.items);
  const loaded = usePdfAnnotationsStore((state) => state.loaded);
  const activeId = usePdfAnnotationsStore((state) => state.activeId);
  const aiReview = port.useAiReview(projectId);
  const aiDone = port.useAiReviewDone(projectId);
  const placesHere = port.usePlacesHere(projectId);
  const [panelOpen, setPanelOpen] = useState(false);
  const [regionMode, setRegionMode] = useState(false);
  const [marksShown, setMarksShown] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftText, setDraftText] = useState("");
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [layer, setLayer] = useState<PdfAnnotationLayer | null>(null);
  const [stringsReady, setStringsReady] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const attemptedRef = useRef<{ key: string; ids: Set<string> } | null>(null);
  const checkpointRef = useRef(checkpoint);
  checkpointRef.current = checkpoint;
  const typedRef = useRef("");
  const keptRef = useRef(false);
  const seenDoneRef = useRef(aiDone?.seq ?? 0);
  const watchingRef = useRef(false);
  if (aiReview?.running) watchingRef.current = true;

  useEffect(() => {
    if (annotate) void usePdfAnnotationsStore.getState().load(projectId);
  }, [projectId, annotate]);

  useEffect(() => {
    if (stringsReady) return;
    let live = true;
    loadNamespace("annotations")
      .then(() => {
        if (live) setStringsReady(true);
      })
      .catch((error: unknown) => logError("load the PDF annotation strings", error));
    return () => {
      live = false;
    };
  }, [stringsReady]);

  useEffect(() => {
    if (layer) return;
    let live = true;
    import("@oleafly/preview/pdfMarks")
      .then((module) => {
        if (live) setLayer(module.pdfAnnotationLayer);
      })
      .catch((error: unknown) => logError("load the PDF annotation layer", error));
    return () => {
      live = false;
    };
  }, [layer]);

  useEffect(() => {
    const kept = draft ? keptOf(draft, typedRef.current) : null;
    if (kept) {
      keepDraft(projectId, kept);
      keptRef.current = true;
    } else if (keptRef.current) {
      dropDraft(projectId);
      keptRef.current = false;
    }
    if (draft) return;
    typedRef.current = "";
    setDraftText("");
  }, [draft, projectId]);

  useEffect(() => {
    if (!annotate || !build) return;
    const kept = keptDraft(projectId, build);
    if (!kept) return;
    typedRef.current = kept.text;
    setDraftText(kept.text);
    setDraft((current) => current ?? draftOf(kept));
  }, [annotate, build, projectId]);

  const keepText = useCallback(
    (text: string) => {
      typedRef.current = text;
      const kept = draft ? keptOf(draft, text) : null;
      if (kept) keepDraft(projectId, kept);
    },
    [draft, projectId],
  );

  useEffect(() => {
    void build;
    setDraft((current) => (current?.kind ? current : null));
  }, [build]);

  useEffect(() => {
    if (annotate) return;
    setPanelOpen(false);
    setPlacingId(null);
    setRegionMode(false);
    setDraft((current) => (current?.from === "text" && !current.kind ? current : null));
  }, [annotate]);

  useEffect(() => {
    if (!aiDone || aiDone.seq === seenDoneRef.current) return;
    seenDoneRef.current = aiDone.seq;
    if (!watchingRef.current) return;
    watchingRef.current = false;
    setPanelOpen(true);
    setMarksShown(true);
    if (aiDone.added === 0 && aiDone.dropped === 0) {
      toast.info(i18n.t(($) => $.annotations.panel.aiNone));
      return;
    }
    const parts = [i18n.t(($) => $.annotations.panel.aiAdded, { count: aiDone.added })];
    if (aiDone.dropped > 0) parts.push(i18n.t(($) => $.annotations.panel.aiDropped, { count: aiDone.dropped }));
    toast.success(parts.join(" "));
  }, [aiDone]);

  useEffect(() => {
    if (!annotate || !loaded || !build || !documentReady || !placesHere) return;
    const key = `${projectId}:${build}`;
    if (attemptedRef.current?.key !== key) attemptedRef.current = { key, ids: new Set() };
    const tried = attemptedRef.current.ids;
    const stale = items.filter(
      (item) => (item.build !== build || item.placement === "needsPlacing") && !tried.has(item.id),
    );
    if (stale.length === 0) return;
    for (const item of stale) tried.add(item.id);
    const current = () => attemptedRef.current?.key === key;
    void (async () => {
      try {
        const [{ placeAnnotations }, deps] = await Promise.all([
          import("@/features/pdf-annotations/place"),
          placeDeps(port, projectId, checkpointRef.current),
        ]);
        if (!current()) return;
        const updates = await placeAnnotations(stale, build, deps);
        if (current()) await usePdfAnnotationsStore.getState().update(updates, { quiet: true });
      } catch (error) {
        void logError("place PDF annotations again", error);
      }
    })();
  }, [annotate, loaded, build, documentReady, placesHere, projectId, items, port]);

  const draftRects = useMemo(() => draftRectsOf(draft), [draft]);
  const marks = useMemo<readonly PdfMark[]>(() => {
    const saved = annotate && marksShown ? annotationMarks(items, build, activeId) : [];
    return draftRects ? [...saved, { id: DRAFT_MARK, label: "", rects: draftRects, active: true, badge: false }] : saved;
  }, [annotate, marksShown, items, build, activeId, draftRects]);

  useEffect(() => {
    if (!draftRects) return;
    const frame = requestAnimationFrame(() => {
      const container = containerRef.current;
      const drawn = drawnDraft(container);
      const scroller = container?.querySelector<HTMLElement>("[data-pdf-scroll-root]");
      if (drawn && scroller) scrollWithinPane(drawn, { scroller, onlyIfHidden: true, motion: "near" });
    });
    return () => cancelAnimationFrame(frame);
  }, [draftRects, containerRef]);

  const onSelectText = useCallback(
    (selection: PdfTextSelectionInfo | null) => {
      setDraft((current) => {
        if (current?.kind) return current;
        return selection && build ? { from: "text", build, selection, range: currentRange(), kind: null } : null;
      });
    },
    [build],
  );

  const onSelectRegion = useCallback(
    (region: PdfRegionSelectionInfo) => {
      const wrap = pageWrap(containerRef.current, region.page)?.getBoundingClientRect();
      const fractions =
        wrap && wrap.width > 0 && wrap.height > 0
          ? {
              left: (region.clientRect.left - wrap.left) / wrap.width,
              top: (region.clientRect.top - wrap.top) / wrap.height,
              width: region.clientRect.width / wrap.width,
              height: region.clientRect.height / wrap.height,
            }
          : null;
      if (build) setDraft({ from: "region", build, region, fractions, kind: "region" });
    },
    [containerRef, build],
  );

  const onMarkActivate = useCallback((id: string) => {
    usePdfAnnotationsStore.getState().setActive(id);
    setPanelOpen(true);
  }, []);

  const finishDraft = (current: Draft) => {
    if (current.from === "text") document.getSelection()?.removeAllRanges();
    else setRegionMode(false);
    setDraft(null);
  };

  const save = async (current: Draft, kind: PdfAnnotationKind, comment: string): Promise<boolean> => {
    const { build: madeOn } = current;
    const store = usePdfAnnotationsStore.getState();
    const text = current.from === "text";
    const quote: PdfAnnotationQuote = text
      ? { text: current.selection.text, before: current.selection.before, after: current.selection.after }
      : await regionQuote(current.region);
    const page = text ? current.selection.page : current.region.page;
    const boxes: PdfAnnotationBox[] = text ? current.selection.rects : [current.region.rect];
    let id: string | null = null;
    if (placingId) {
      const done = await store.update([
        { id: placingId, quote, page, boxes, build: madeOn, placement: "placed", source: null },
      ]);
      if (!done) return false;
      id = placingId;
      setPlacingId(null);
    } else {
      const added = await store.add({ kind, comment, quote, page, source: null, boxes, build: madeOn, origin: "pdf" });
      if (!added) return false;
      id = added.id;
    }
    finishDraft(current);
    setMarksShown(true);
    if (madeOn !== build) return true;
    try {
      const where = text
        ? { start: current.selection.start, end: current.selection.end }
        : { region: current.region.rect };
      const source = await port.locate(projectId, { quote, checkpoint: checkpointRef.current, ...where });
      if (source) await usePdfAnnotationsStore.getState().update([{ id, source }], { quiet: true });
    } catch (error) {
      void logError("find the source of a PDF annotation", error);
    }
    return true;
  };

  const saveOrThrow = async (current: Draft, kind: PdfAnnotationKind, comment: string) => {
    if (await save(current, kind, comment)) return;
    throw new Error(usePdfAnnotationsStore.getState().error ?? "");
  };

  const show = (annotation: PdfAnnotation) => {
    setMarksShown(true);
    usePdfAnnotationsStore.getState().setActive(annotation.id);
    const rect = annotation.build === build ? annotation.boxes[0] : undefined;
    if (rect) gotoRect(rect);
    else pdfRef.current?.gotoPage(annotation.page);
  };

  const commentOn = async (current: TextDraft) => {
    if (commenting) return;
    setCommenting(true);
    try {
      const { page, text, before, after, start, end } = current.selection;
      const outcome = await port.commentOn(projectId, { page, text, before, after, start, end }, checkpointRef.current);
      if (outcome === "noSource") {
        toast.info(i18n.t(($) => $.annotations.composer.noSource));
        return;
      }
      finishDraft(current);
      if (outcome === "closed") toast.info(i18n.t(($) => $.annotations.composer.commentsClosed));
    } catch (error) {
      notifyError("comment on a PDF selection", error, i18n.t(($) => $.annotations.composer.commentFailed));
    } finally {
      setCommenting(false);
    }
  };

  const send = (annotations: PdfAnnotation[]) => {
    if (annotations.length === 0) return;
    port.send(projectId, annotations).catch((error: unknown) => logError("send PDF annotations to the assistant", error));
  };

  const reviewWithAi = () => {
    watchingRef.current = true;
    port.startAiReview(projectId).catch((error: unknown) => logError("review the document with AI", error));
  };

  const exportAnnotated = async () => {
    const shown = checkpointRef.current;
    if (!shown) return;
    try {
      const [{ pickSavePath }, { exportAnnotatedPdf, exportFileName }] = await Promise.all([
        import("@/lib/native-file-dialog"),
        import("@/features/pdf-review/export"),
      ]);
      const dest = await pickSavePath({
        defaultPath: exportFileName(port.projectName()),
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (!dest) return;
      await exportAnnotatedPdf(projectId, shown.mainDocument, dest, items, build);
      toast.success(i18n.t(($) => $.annotations.panel.exported));
    } catch (error) {
      notifyError("export the PDF with annotations", error, i18n.t(($) => $.annotations.panel.exportFailed));
    }
  };

  const viewerProps = useMemo(
    () => ({
      annotationLayer: layer ?? undefined,
      markLabel,
      marks,
      onMarkActivate,
      onSelectText,
      regionSelect: annotate && regionMode,
      onSelectRegion,
    }),
    [layer, marks, onMarkActivate, onSelectText, annotate, regionMode, onSelectRegion],
  );

  const count = items.length;
  const toolbar = useMemo<PdfAnnotationsToolbar | null>(
    () =>
      stringsReady && annotate
        ? {
            count,
            panelOpen,
            togglePanel: () => setPanelOpen((open) => !open),
            regionMode,
            toggleRegionMode: () => {
              setDraft(null);
              setRegionMode((on) => !on);
            },
            marksShown,
            toggleMarks: () => setMarksShown((shown) => !shown),
          }
        : null,
    [stringsReady, annotate, count, panelOpen, regionMode, marksShown],
  );

  let anchor: PopoverAnchor | null = null;
  let contextElement: Element | null = null;
  if (draft?.from === "text") {
    const { range, selection } = draft;
    anchor = () => {
      const drawn = drawnDraft(containerRef.current);
      if (drawn) return drawn;
      const live = typeof range?.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
      if (live && (live.width > 0 || live.height > 0)) return live;
      const placed = boundsOf(selection.rects.flatMap((rect) => pdfClientRect(rect) ?? []));
      return placed ?? rectOf(selection.clientRect);
    };
    contextElement = range?.startContainer.parentElement ?? pageWrap(containerRef.current, selection.page);
  } else if (draft?.from === "region") {
    const { region, fractions } = draft;
    contextElement = pageWrap(containerRef.current, region.page);
    anchor = () => {
      const wrap = pageWrap(containerRef.current, region.page)?.getBoundingClientRect();
      if (!wrap || !fractions) return rectOf(region.clientRect);
      return new DOMRect(
        wrap.left + fractions.left * wrap.width,
        wrap.top + fractions.top * wrap.height,
        fractions.width * wrap.width,
        fractions.height * wrap.height,
      );
    };
  }

  const cancel = () => {
    if (draft?.from === "region") setRegionMode(false);
    setDraft(null);
  };

  return {
    viewerProps,
    toolbar,
    overlay: (
      <>
        {draft && anchor ? (
          <Suspense fallback={null}>
            <PdfAnnotationComposer
              key={draft.from === "text" ? `${draft.selection.page}:${draft.selection.text}` : "region"}
              anchor={anchor}
              contextElement={contextElement}
              annotate={annotate}
              kind={placingId || draft.kind === "delete" ? null : draft.kind}
              placing={placingId !== null}
              commenting={commenting}
              initial={draftText}
              onText={keepText}
              onComment={comment && draft.from === "text" ? () => void commentOn(draft) : undefined}
              onPick={(kind) => {
                if (kind === "delete") {
                  void save(draft, kind, "");
                  return;
                }
                setDraft((current) => (current?.from === "text" ? { ...current, kind } : current));
              }}
              onSave={(comment) => saveOrThrow(draft, draft.kind ?? "comment", comment)}
              onPlace={() => void save(draft, draft.kind ?? "comment", "")}
              onCancel={cancel}
            />
          </Suspense>
        ) : null}
      </>
    ),
    panel: annotate ? (
      <Suspense fallback={null}>
        <PdfAnnotationsPanel
          id="pdf-annotations-panel"
          open={panelOpen}
          placingId={placingId}
          onClose={() => {
            setPanelOpen(false);
            setPlacingId(null);
          }}
          onShow={show}
          onPlaceAgain={(annotation) => setPlacingId(annotation?.id ?? null)}
          onSend={send}
          onAiReview={reviewWithAi}
          aiReview={aiReview}
          onAiReviewStop={() => port.stopAiReview(projectId)}
          onExport={build ? () => void exportAnnotated() : undefined}
        />
      </Suspense>
    ) : null,
  };
}

export type PdfAnnotationsHostProps = Omit<Options, "port"> & {
  slot: HTMLElement | null;
  dock: HTMLElement | null;
  onView: (view: PdfAnnotationsView | null) => void;
};

export function annotationsHostFor(port: AnnotationPort) {
  return function AnnotationsHost(props: PdfAnnotationsHostProps) {
    return <PdfAnnotationsHost port={port} {...props} />;
  };
}

export function PdfAnnotationsHost({ slot, dock, onView, ...options }: PdfAnnotationsHostProps & { port: AnnotationPort }) {
  const { viewerProps, toolbar, overlay, panel } = usePdfAnnotations(options);
  useLayoutEffect(() => onView({ viewerProps, toolbar }), [onView, viewerProps, toolbar]);
  useLayoutEffect(() => () => onView(null), [onView]);
  return (
    <>
      {slot ? createPortal(overlay, slot) : null}
      {dock && toolbar?.panelOpen ? createPortal(panel, dock) : null}
    </>
  );
}
