import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PdfAnnotationLayer, PdfMark, PdfRegionSelectionInfo, PdfTextSelectionInfo } from "@oleafly/preview";
import type { PdfViewerHandle } from "@/components/pdf/PdfViewer";
import { gotoRect, pdfPageText } from "@/components/pdf/pdfController";
import type { PopoverAnchor } from "@/components/ui/popover";
import { type CommentRequest, requestCommentAt } from "@/components/collab/comments-rail";
import { ensureAiProviderOrOpenSettings, handoffToAssistant } from "@/features/assistant-handoff";
import { annotationContextItems } from "@/features/pdf-annotations/context";
import type { PlaceDeps } from "@/features/pdf-annotations/place";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logError, logWarning } from "@/lib/log";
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

interface Fractions {
  left: number;
  top: number;
  width: number;
  height: number;
}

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
  projectId: string;
  annotate: boolean;
  comment: boolean;
  build: string | null;
  documentReady: boolean;
  checkpoint: CompileSuccessCheckpoint | null;
  syncAvailable: boolean;
  pdfRef: RefObject<PdfViewerHandle | null>;
  containerRef: RefObject<HTMLElement | null>;
}

const EMPTY_QUOTE: PdfAnnotationQuote = { text: "", before: "", after: "" };

function pageWrap(container: HTMLElement | null, page: number): HTMLElement | null {
  return container?.querySelector<HTMLElement>(`[data-page="${page}"]`) ?? null;
}

function currentRange(): Range | null {
  const selection = document.getSelection();
  return selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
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

async function textOf(path: string): Promise<string | null> {
  const { sourceText } = await import("@/features/synctex");
  return sourceText(path);
}

async function placeDeps(checkpoint: CompileSuccessCheckpoint | null): Promise<PlaceDeps> {
  const [{ compiledSourceText, typesetLinesOf }, { findQuoteBoxes }] = await Promise.all([
    import("@/features/synctex"),
    import("@oleafly/preview/pdfQuote"),
  ]);
  return {
    compiledText: (path) => compiledSourceText(path, checkpoint),
    linesOf: (path, startLine, endLine) => typesetLinesOf(path, startLine, endLine, checkpoint),
    runsOf: pdfPageText,
    findQuote: findQuoteBoxes,
  };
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
  projectId,
  annotate,
  comment,
  build,
  documentReady,
  checkpoint,
  syncAvailable,
  pdfRef,
  containerRef,
}: Options): PdfAnnotationsView & { overlay: ReactNode } {
  const items = usePdfAnnotationsStore((state) => state.items);
  const loaded = usePdfAnnotationsStore((state) => state.loaded);
  const activeId = usePdfAnnotationsStore((state) => state.activeId);
  const [panelOpen, setPanelOpen] = useState(false);
  const [regionMode, setRegionMode] = useState(false);
  const [marksShown, setMarksShown] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [layer, setLayer] = useState<PdfAnnotationLayer | null>(null);
  const [stringsReady, setStringsReady] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [aiReviewing, setAiReviewing] = useState(false);
  const attemptedRef = useRef<{ key: string; ids: Set<string> } | null>(null);
  const checkpointRef = useRef(checkpoint);
  checkpointRef.current = checkpoint;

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
    if (!annotate || !loaded || !build || !documentReady) return;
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
          placeDeps(checkpointRef.current),
        ]);
        if (!current()) return;
        const updates = await placeAnnotations(stale, build, deps);
        if (current()) await usePdfAnnotationsStore.getState().update(updates, { quiet: true });
      } catch (error) {
        void logError("place PDF annotations again", error);
      }
    })();
  }, [annotate, loaded, build, documentReady, projectId, items]);

  const marks = useMemo<readonly PdfMark[]>(
    () =>
      annotate && marksShown
        ? items
            .filter((item) => item.build === build && item.boxes.length > 0 && item.placement !== "needsPlacing")
            .map((item) => ({ id: item.id, label: String(item.number), rects: item.boxes, active: item.id === activeId }))
        : [],
    [annotate, marksShown, items, build, activeId],
  );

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
      const [{ chooseSource, locateSource, regionProbePoints }, { sourceTexts }] = await Promise.all([
        import("@/features/pdf-annotations/locate"),
        import("@/features/synctex"),
      ]);
      const [start, end] = text
        ? [current.selection.start, current.selection.end]
        : regionProbePoints(current.region.rect);
      const synced = syncAvailable ? await locateSource(start, end, checkpointRef.current, undefined, textOf) : null;
      const source = chooseSource(quote, synced, !text, sourceTexts);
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

  const sourceRangeOf = async (current: TextDraft): Promise<CommentRequest | null> => {
    try {
      const { commentRequestOf } = await import("@/features/pdf-annotations/locate");
      const request = await commentRequestOf(current.selection, checkpointRef.current, syncAvailable);
      if (!request) {
        void logWarning("comment on a PDF selection", `no source range for the selection on page ${current.selection.page}`);
      }
      return request;
    } catch (error) {
      void logError("comment on a PDF selection", error);
      return null;
    }
  };

  const commentOn = async (current: TextDraft) => {
    if (commenting) return;
    setCommenting(true);
    try {
      const request = await sourceRangeOf(current);
      if (!request) {
        toast.info(i18n.t(($) => $.annotations.composer.noSource));
        return;
      }
      finishDraft(current);
      if (await requestCommentAt(request)) return;
      void logWarning("comment on a PDF selection", `comments closed before ${request.path} was ready`);
      toast.info(i18n.t(($) => $.annotations.composer.commentsClosed));
    } catch (error) {
      notifyError("comment on a PDF selection", error, i18n.t(($) => $.annotations.composer.commentFailed));
    } finally {
      setCommenting(false);
    }
  };

  const send = async (annotations: PdfAnnotation[]) => {
    if (annotations.length === 0) return;
    if (!(await ensureAiProviderOrOpenSettings())) return;
    handoffToAssistant("", { autoSend: false, context: annotationContextItems(annotations) });
  };

  const aiReview = async () => {
    if (aiReviewing) return;
    if (!(await ensureAiProviderOrOpenSettings())) return;
    setAiReviewing(true);
    try {
      const { reviewWithAi } = await import("@/features/pdf-review/ai-review");
      const { added, dropped } = await reviewWithAi(projectId);
      setPanelOpen(true);
      setMarksShown(true);
      if (added === 0 && dropped === 0) {
        toast.info(i18n.t(($) => $.annotations.panel.aiNone));
        return;
      }
      const parts = [i18n.t(($) => $.annotations.panel.aiAdded, { count: added })];
      if (dropped > 0) parts.push(i18n.t(($) => $.annotations.panel.aiDropped, { count: dropped }));
      toast.success(parts.join(" "));
    } catch (error) {
      notifyError("review the document with AI", error, i18n.t(($) => $.annotations.panel.aiFailed));
    } finally {
      setAiReviewing(false);
    }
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
        defaultPath: exportFileName(),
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
      const live = typeof range?.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
      return live && (live.width > 0 || live.height > 0) ? live : rectOf(selection.clientRect);
    };
    contextElement = range?.startContainer.parentElement ?? null;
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
        {annotate ? (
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
              onSend={(annotations) => void send(annotations)}
              onAiReview={() => void aiReview()}
              aiReviewing={aiReviewing}
              onExport={build ? () => void exportAnnotated() : undefined}
            />
          </Suspense>
        ) : null}
      </>
    ),
  };
}

export function PdfAnnotationsHost({
  slot,
  onView,
  ...options
}: Options & { slot: HTMLElement | null; onView: (view: PdfAnnotationsView | null) => void }) {
  const { viewerProps, toolbar, overlay } = usePdfAnnotations(options);
  useLayoutEffect(() => onView({ viewerProps, toolbar }), [onView, viewerProps, toolbar]);
  useLayoutEffect(() => () => onView(null), [onView]);
  return slot ? createPortal(overlay, slot) : null;
}
