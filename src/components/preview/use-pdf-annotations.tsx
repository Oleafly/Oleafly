import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PdfAnnotationLayer, PdfMark, PdfRegionSelectionInfo, PdfTextSelectionInfo } from "@oleafly/preview";
import type { PdfViewerHandle } from "@/components/pdf/PdfViewer";
import { gotoRect, pdfClientRect, pdfPageText, scrollWithinPane } from "@/components/pdf/pdfController";
import type { PopoverAnchor } from "@/components/ui/anchored-popover";
import { useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import type { EditMode, EditOutcome } from "@/features/pdf-annotations/apply";
import { dropDraft, type Fractions, type KeptDraft, keepDraft, keptDraft } from "@/features/pdf-annotations/draft";
import { annotationMarks, isDone, lineSpan } from "@/features/pdf-annotations/model";
import type { CompiledText, PlaceDeps } from "@/features/pdf-annotations/place";
import type { AnnotationPort, SectionOutlines } from "@/features/pdf-annotations/port";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { logError } from "@/lib/log";
import { notifyError, toast } from "@/lib/toast";
import { lazy } from "@/lib/preloadable";
import { i18n, loadNamespace } from "@/i18n";
import type {
  PdfAnnotation,
  PdfAnnotationBox,
  PdfAnnotationIntent,
  PdfAnnotationKind,
  PdfAnnotationQuote,
  PdfAnnotationSource,
} from "@/lib/tauri";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useSettingsStore } from "@/store/settings";
import { AnnotationBubble, annotationTip } from "./annotation-parts";
import type { ComposerLocation, ComposerSave, TextAnnotationKind } from "./PdfAnnotationComposer";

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
  intent: PdfAnnotationIntent | null;
}

type Draft =
  | TextDraft
  | {
      from: "region";
      build: string;
      region: PdfRegionSelectionInfo;
      fractions: Fractions | null;
      kind: "region";
      intent: PdfAnnotationIntent | null;
    };

interface Prepared {
  key: string;
  quote: Promise<PdfAnnotationQuote>;
  source: Promise<PdfAnnotationSource | null>;
}

export interface PdfAnnotationsToolbar {
  count: number;
  panelOpen: boolean;
  togglePanel: () => void;
  regionMode: boolean;
  toggleRegionMode: () => void;
  shown: boolean;
  toggle: () => void;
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
  const { build, intent } = draft;
  if (draft.from === "region") {
    return { from: "region", build, region: draft.region, fractions: draft.fractions, kind: "region", text, intent };
  }
  return draft.kind ? { from: "text", build, selection: draft.selection, kind: draft.kind, text, intent } : null;
}

function draftOf(kept: KeptDraft): Draft {
  const intent = kept.intent ?? null;
  if (kept.from === "region") {
    return { from: "region", build: kept.build, region: kept.region, fractions: kept.fractions, kind: "region", intent };
  }
  return { from: "text", build: kept.build, selection: kept.selection, range: null, kind: kept.kind, intent };
}

function draftKey(draft: Draft): string {
  if (draft.from === "text") return `text:${draft.build}:${draft.selection.page}:${draft.selection.text}`;
  const { page, x, y, width, height } = draft.region.rect;
  return `region:${draft.build}:${page}:${x}:${y}:${width}:${height}`;
}

function quoteOf(draft: Draft): Promise<PdfAnnotationQuote> {
  if (draft.from === "region") return regionQuote(draft.region);
  const { text, before, after } = draft.selection;
  return Promise.resolve({ text, before, after });
}

function written(draft: Draft, text: string): boolean {
  if (!draft.kind) return false;
  const typed = text.trim() !== "" && !(draft.kind === "replace" && draft.from === "text" && text === draft.selection.text);
  return typed || draft.intent !== null;
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

const EDIT_MESSAGES: Partial<Record<EditOutcome, () => string>> = {
  noSource: () => i18n.t(($) => $.annotations.composer.noSource),
  busy: () => i18n.t(($) => $.annotations.panel.editBusy),
  changed: () => i18n.t(($) => $.annotations.panel.revertChanged),
};

function boundsOf(boxes: readonly DOMRect[]): DOMRect | null {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  return new DOMRect(left, top, Math.max(...boxes.map((box) => box.right)) - left, Math.max(...boxes.map((box) => box.bottom)) - top);
}

function locationOf(
  draft: Draft | null,
  located: { key: string; shown: ComposerLocation } | null,
  build: string | null,
): ComposerLocation {
  if (draft && located?.key === draftKey(draft)) return located.shown;
  return draft && draft.build !== build ? { state: "missing" } : { state: "finding" };
}

function bubbleOf(target: HTMLElement): ReactNode {
  const id = target.dataset.markId;
  const item = id ? usePdfAnnotationsStore.getState().items.find((entry) => entry.id === id) : undefined;
  return item ? <AnnotationBubble item={item} /> : null;
}

const BUBBLE = { render: bubbleOf, bubbleClassName: "max-w-80 whitespace-normal" };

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
  const [kept, setKept] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftText, setDraftText] = useState("");
  const [location, setLocation] = useState<{ key: string; shown: ComposerLocation } | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [layer, setLayer] = useState<PdfAnnotationLayer | null>(null);
  const [stringsReady, setStringsReady] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [revising, setRevising] = useState<readonly string[]>([]);
  const [outlines, setOutlines] = useState<SectionOutlines>({});
  const places = useMemo(
    () => JSON.stringify(items.flatMap(({ source, build: seen }) => (source ? [[source.path, source.startLine, seen]] : []))),
    [items],
  );
  const attemptedRef = useRef<{ key: string; ids: Set<string> } | null>(null);
  const preparedRef = useRef<Prepared | null>(null);
  const checkpointRef = useRef(checkpoint);
  checkpointRef.current = checkpoint;
  const typedRef = useRef("");
  const keptRef = useRef(false);
  const seenDoneRef = useRef(aiDone?.seq ?? 0);
  const watchingRef = useRef(false);
  if (aiReview?.running) watchingRef.current = true;
  const bubble = useDelegatedTooltips(containerRef, BUBBLE);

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
    const paths = [...new Set((JSON.parse(places) as [string][]).map(([path]) => path))];
    if (!panelOpen || paths.length === 0) return;
    let live = true;
    port
      .outlines(projectId, paths)
      .then((found) => {
        if (live) setOutlines(found);
      })
      .catch((error: unknown) => logError("read the section headings for PDF annotations", error));
    return () => {
      live = false;
    };
  }, [panelOpen, places, port, projectId]);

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
    setKept(false);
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

  const prepare = useCallback(
    (current: Draft): Prepared => {
      const key = draftKey(current);
      if (preparedRef.current?.key === key) return preparedRef.current;
      const quote = quoteOf(current);
      const where = current.from === "text" ? { start: current.selection.start, end: current.selection.end } : { region: current.region.rect };
      const source =
        current.build === build
          ? quote
              .then((found) => port.locate(projectId, { quote: found, checkpoint: checkpointRef.current, ...where }))
              .catch((error: unknown) => {
                void logError("find the source of a PDF annotation", error);
                return null;
              })
          : Promise.resolve(null);
      preparedRef.current = { key, quote, source };
      return preparedRef.current;
    },
    [build, port, projectId],
  );

  const opened = draft?.kind && !placingId ? draft : null;
  useEffect(() => {
    if (!opened) return;
    const prepared = prepare(opened);
    let live = true;
    void prepared.source.then((source) => {
      if (!live) return;
      const shown: ComposerLocation = source
        ? { state: "found", file: fileName(source.path), line: lineSpan(source) }
        : { state: "missing" };
      setLocation({ key: prepared.key, shown });
    });
    return () => {
      live = false;
    };
  }, [opened, prepare]);

  const draftRects = useMemo(() => draftRectsOf(draft), [draft]);
  const marks = useMemo<readonly PdfMark[]>(() => {
    const saved = annotate && marksShown ? annotationMarks(items, build, activeId, annotationTip) : [];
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
        return selection && build ? { from: "text", build, selection, range: currentRange(), kind: null, intent: null } : null;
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
      if (build) setDraft({ from: "region", build, region, fractions, kind: "region", intent: null });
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

  const edit = async (annotation: PdfAnnotation, mode: EditMode) => {
    const busy = mode !== "show" && mode !== "follow";
    if (busy) setRevising((ids) => [...ids, annotation.id]);
    try {
      const outcome = await port.edit(projectId, annotation, mode);
      const message = EDIT_MESSAGES[outcome]?.();
      if (message) toast.info(message);
    } catch (error) {
      notifyError("edit the source from a PDF annotation", error, i18n.t(($) => $.annotations.panel.editFailed));
    } finally {
      if (busy) setRevising((ids) => ids.filter((id) => id !== annotation.id));
    }
  };

  const save = async (current: Draft, kind: PdfAnnotationKind, comment: string, mode: ComposerSave = "save"): Promise<boolean> => {
    const { build: madeOn } = current;
    const store = usePdfAnnotationsStore.getState();
    const elsewhere = () => usePdfAnnotationsStore.getState().projectId !== projectId;
    const prepared = prepare(current);
    const quote = await prepared.quote;
    if (elsewhere()) return false;
    const page = current.from === "text" ? current.selection.page : current.region.page;
    const boxes: PdfAnnotationBox[] = current.from === "text" ? current.selection.rects : [current.region.rect];
    if (placingId) {
      const done = await store.update([
        { id: placingId, quote, page, boxes, build: madeOn, placement: "placed", source: null },
      ]);
      if (!done) return false;
      setPlacingId(null);
      finishDraft(current);
      return true;
    }
    const source = await prepared.source;
    if (elsewhere()) return false;
    const intent = current.intent && (kind === "comment" || kind === "region") ? { intent: current.intent } : {};
    const added = await store.add({ kind, comment, quote, page, source, boxes, build: madeOn, origin: "pdf", ...intent });
    if (!added) return false;
    finishDraft(current);
    setMarksShown(true);
    if (mode === "act") void edit(added, kind === "comment" || kind === "region" ? "revise" : "apply");
    return true;
  };

  const saveOrThrow = async (current: Draft, mode: ComposerSave, comment: string) => {
    if (await save(current, current.kind ?? "comment", comment, mode)) return;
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
    port
      .startAiReview(projectId)
      .then((outcome) => {
        if (outcome === "busy") toast.info(i18n.t(($) => $.annotations.panel.aiBusy));
      })
      .catch((error: unknown) => logError("review the document with AI", error));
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
      if (await exportAnnotatedPdf(shown, dest, items, build)) toast.success(i18n.t(($) => $.annotations.panel.exported));
      else toast.error(i18n.t(($) => $.annotations.panel.exportStale));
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

  const count = useMemo(() => items.filter((item) => !isDone(item)).length, [items]);
  const shown = kept || panelOpen;
  const toolbar = useMemo<PdfAnnotationsToolbar | null>(
    () =>
      stringsReady && annotate
        ? {
            count,
            panelOpen,
            togglePanel: () => {
              setKept(false);
              setPanelOpen((open) => !open);
            },
            regionMode,
            toggleRegionMode: () => {
              setDraft(null);
              setRegionMode((on) => !on);
            },
            shown,
            toggle: () => {
              setKept(!shown);
              setMarksShown(!shown);
              setPanelOpen(!shown);
              if (shown) setPlacingId(null);
            },
          }
        : null,
    [stringsReady, annotate, count, panelOpen, regionMode, shown],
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

  const close = () => {
    const current = draft;
    if (!current) return;
    const text = typedRef.current;
    if (current.from === "region") setRegionMode(false);
    setDraft(null);
    if (!written(current, text)) return;
    toast.info(i18n.t(($) => $.annotations.composer.closed), {
      label: i18n.t(($) => $.annotations.composer.restore),
      onClick: () => {
        typedRef.current = text;
        setDraftText(text);
        setDraft(current);
      },
    });
  };

  const pick = (kind: TextAnnotationKind) => {
    if (draft?.from !== "text") return;
    if (kind === "replace" && !draft.kind && !typedRef.current.trim()) {
      typedRef.current = draft.selection.text;
      setDraftText(draft.selection.text);
    }
    setDraft({ ...draft, kind });
  };

  const draftQuote = draft?.from === "text" ? draft.selection.text : "";
  const shownLocation = locationOf(draft, location, build);

  return {
    viewerProps,
    toolbar,
    overlay: (
      <>
        {bubble}
        {draft && anchor ? (
          <Suspense fallback={null}>
            <PdfAnnotationComposer
              key={draftKey(draft)}
              anchor={anchor}
              contextElement={contextElement}
              collisionBoundary={containerRef.current}
              annotate={annotate}
              draft={{
                kind: draft.kind,
                quote: draftQuote,
                page: draft.from === "text" ? draft.selection.page : draft.region.page,
                text: draftText,
                intent: draft.intent,
              }}
              location={shownLocation}
              placing={placingId !== null}
              commenting={commenting}
              onText={keepText}
              onComment={comment && draft.from === "text" ? () => void commentOn(draft) : undefined}
              onPick={pick}
              onIntent={(intent) => setDraft({ ...draft, intent })}
              onSave={(mode, text) => saveOrThrow(draft, mode, text)}
              onPlace={() => void save(draft, draft.kind ?? "comment", "")}
              onClose={close}
              onInteractOutside={(event) => {
                const control = event.target instanceof Element && event.target.closest('button, [role^="menu"]');
                if (control && written(draft, typedRef.current)) event.preventDefault();
              }}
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
          revising={revising}
          outlines={outlines}
          onClose={() => {
            setPanelOpen(false);
            setPlacingId(null);
          }}
          onShow={show}
          onPlaceAgain={(annotation) => setPlacingId(annotation?.id ?? null)}
          onSend={send}
          onEdit={edit}
          onAiReview={reviewWithAi}
          aiReview={aiReview}
          aiDone={aiDone}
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
