import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { PdfAnnotationLayer, PdfMark } from "@oleafly/preview";
import { gotoRect, pageClickToBp } from "@/components/pdf/pdfController";
import { CommentComposer } from "@/components/ui/comments/comment-composer";
import { commentOn, decide, reviewDecisionOf, taskSelection, undoLastDecision } from "@/features/pdf-review/actions";
import { sendFeedback } from "@/features/pdf-review/feedback";
import type { ElsewhereChange, ReviewChange } from "@/features/pdf-review/model";
import { usePdfReviewStore } from "@/features/pdf-review/store";
import { loadNamespace } from "@/i18n";
import { logError } from "@/lib/log";
import type { PdfAnnotation, SynctexRect } from "@/lib/tauri";
import { notifyError, toast } from "@/lib/toast";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useResearchTasksStore } from "@/store/research-tasks";
import { AnnotationCommentKit } from "./annotation-comment-kit";
import { PdfBeforeCrop } from "./PdfBeforeCrop";
import { PdfReviewBar } from "./PdfReviewBar";
import { PdfReviewMarkers, type ReviewMarker } from "./PdfReviewMarkers";
import { PdfReviewPanel } from "./PdfReviewPanel";

export interface PdfReviewToolbar {
  count: number;
  panelOpen: boolean;
  togglePanel: () => void;
}

export interface PdfReviewView {
  marks: readonly PdfMark[];
  annotationLayer: PdfAnnotationLayer | null;
  document: { bytes: Uint8Array; identity: string } | null;
  panelOpen: boolean;
  toolbar: PdfReviewToolbar | null;
}

interface Options {
  projectId: string;
  build: string | null;
  documentReady: boolean;
  containerRef: RefObject<HTMLElement | null>;
  rootRef: RefObject<HTMLElement | null>;
  scrollerRef: RefObject<HTMLElement | null>;
}

const NO_MARKS: PdfMark[] = [];
const PANEL_ID = "pdf-review-panel";
const NARROW_PREVIEW_REM = 60;
const OFF_SCREEN = new DOMRect(-10_000, -10_000, 0, 0);

function hits(point: { page: number; x: number; y: number }, rects: readonly SynctexRect[], slack = 2): boolean {
  return rects.some(
    (rect) =>
      rect.page === point.page &&
      point.x >= rect.x - slack &&
      point.x <= rect.x + rect.width + slack &&
      point.y >= rect.y - slack &&
      point.y <= rect.y + rect.height + slack,
  );
}

function showsMapped(kind: "turn" | "task" | null, build: string | null, reviewIdentity: string | null): boolean {
  return kind === "task" ? build === reviewIdentity : build !== reviewIdentity;
}

function onPage(change: ReviewChange): boolean {
  return change.afterWords.length > 0 || change.afterBoxes.length > 0 || change.removedAt.length > 0;
}

function shownWords(change: ReviewChange): readonly SynctexRect[] {
  if (change.state === "undone") return [];
  if (change.afterWords.length > 0) return change.afterWords;
  return change.noWordDifference || change.removedAt.length === 0 ? change.afterBoxes : [];
}

function marksOf(change: ReviewChange, active: boolean): PdfMark[] {
  const marks: PdfMark[] = [];
  const words = shownWords(change);
  if (words.length > 0) {
    marks.push({ id: change.key, label: String(change.number), rects: words, tone: "change", active, badge: active });
  }
  if (change.removedAt.length > 0) {
    marks.push({
      id: words.length > 0 ? `${change.key}:removed` : change.key,
      label: String(change.number),
      rects: change.removedAt,
      tone: "removal",
      active,
      badge: active && words.length === 0,
    });
  }
  return marks;
}

function elsewhereMarks(entry: ElsewhereChange): PdfMark {
  return { id: entry.key, label: "", rects: entry.rects, tone: "change", badge: false };
}

interface ReviewKeys {
  step: (direction: 1 | -1, undecided?: boolean) => void;
  decide: (key: string, decision: "keep" | "undo") => void;
  comment: (key: string) => void;
}

function typingIn(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(element?.matches?.("input, textarea, select") || element?.isContentEditable);
}

function handleReviewKey(event: KeyboardEvent, keys: ReviewKeys): boolean {
  const key = usePdfReviewStore.getState().session?.activeKey ?? null;
  switch (event.key.toLowerCase()) {
    case "j":
      keys.step(1);
      return true;
    case "k":
      keys.step(-1);
      return true;
    case "n":
      keys.step(1, true);
      return true;
    case "u":
      void undoLastDecision();
      return true;
    case "a":
      if (key) keys.decide(key, "keep");
      return key !== null;
    case "r":
      if (key) keys.decide(key, "undo");
      return key !== null;
    case "c":
      if (key) keys.comment(key);
      return key !== null;
    default:
      return false;
  }
}

function narrowPreview(width: number): boolean {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return width > 0 && width < NARROW_PREVIEW_REM * rem;
}

function covers(cover: DOMRect, rect: DOMRect): boolean {
  return rect.left < cover.right && rect.right > cover.left && rect.top < cover.bottom && rect.bottom > cover.top;
}

function anchorRect(container: HTMLElement | null, key: string): DOMRect {
  const removed = `${key}:removed`;
  const mark =
    container?.querySelector<HTMLElement>(`.pdf-mark[data-mark-id="${CSS.escape(key)}"]`) ??
    container?.querySelector<HTMLElement>(`.pdf-mark[data-mark-id="${CSS.escape(removed)}"]`);
  const rect = mark?.getBoundingClientRect();
  if (!rect) return OFF_SCREEN;
  const panel = document.getElementById(PANEL_ID);
  return panel?.dataset.state === "open" && covers(panel.getBoundingClientRect(), rect) ? OFF_SCREEN : rect;
}

export function usePdfReview({ projectId, build, documentReady, containerRef, rootRef, scrollerRef }: Options) {
  const { t } = useTranslation(["annotations"]);
  const session = usePdfReviewStore((state) => (state.session?.target.projectId === projectId ? state.session : null));
  const annotations = usePdfAnnotationsStore((state) => (state.projectId === projectId ? state.items : NO_ANNOTATIONS));
  const [layer, setLayer] = useState<PdfAnnotationLayer | null>(null);
  const [stringsReady, setStringsReady] = useState(false);
  const [commentKey, setCommentKey] = useState<string | null>(null);
  const [barHidden, setBarHidden] = useState(false);
  const [applying, setApplying] = useState(false);
  const revealRef = useRef(false);
  const active = session?.changes.find((change) => change.key === session.activeKey) ?? null;

  useEffect(() => {
    let live = true;
    loadNamespace("annotations")
      .then(() => {
        if (live) setStringsReady(true);
      })
      .catch((error: unknown) => logError("load the PDF review strings", error));
    import("@oleafly/preview/pdfMarks")
      .then((module) => {
        if (live) setLayer(module.pdfAnnotationLayer);
      })
      .catch((error: unknown) => logError("load the PDF review layer", error));
    return () => {
      live = false;
    };
  }, []);

  const reviewIdentity = session?.afterDocument?.identity ?? null;
  const phase = session?.phase ?? null;
  const ready = phase === "ready";
  const kind = session?.target.kind ?? null;
  useEffect(() => {
    if (!build || !documentReady || (phase !== "waiting" && phase !== "ready")) return;
    if (!showsMapped(kind, build, reviewIdentity)) return;
    void usePdfReviewStore.getState().map(build);
  }, [build, documentReady, phase, kind, reviewIdentity]);

  const sessionId = session?.id ?? null;
  useEffect(() => {
    if (sessionId === null) return;
    if (narrowPreview(scrollerRef.current?.clientWidth ?? 0)) usePdfReviewStore.getState().togglePanel(false);
  }, [sessionId, scrollerRef]);

  const activeKey = session?.activeKey ?? null;
  useEffect(() => {
    setBarHidden(false);
    setCommentKey((current) => (current === activeKey ? current : null));
  }, [activeKey]);

  useEffect(() => {
    if (!revealRef.current || !active) return;
    revealRef.current = false;
    const rect = active.afterWords[0] ?? active.afterBoxes[0] ?? active.removedAt[0];
    if (rect && showsMapped(kind, build, reviewIdentity)) gotoRect(rect);
  }, [active, build, kind, reviewIdentity]);

  const pick = useCallback((key: string) => {
    revealRef.current = true;
    usePdfReviewStore.getState().setActive(key);
  }, []);

  const step = useCallback((direction: 1 | -1, undecided = false) => {
    revealRef.current = true;
    usePdfReviewStore.getState().step(direction, undecided);
  }, []);

  const decideOn = useCallback((key: string, decision: "keep" | "undo") => {
    revealRef.current = true;
    void decide(key, decision);
  }, []);

  const comment = useCallback((key: string) => {
    usePdfReviewStore.getState().setActive(key);
    setBarHidden(false);
    setCommentKey(key);
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !ready) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typingIn(event.target)) return;
      if (handleReviewKey(event, { step, decide: decideOn, comment })) event.preventDefault();
    };
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  }, [rootRef, ready, step, decideOn, comment]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || !ready) return;
    const onClick = (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.button !== 0) return;
      if (!(document.getSelection()?.isCollapsed ?? true)) return;
      const wrap = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-page]");
      const page = Number(wrap?.dataset.page);
      if (!wrap || !Number.isInteger(page)) return;
      const point = pageClickToBp(wrap, page, event);
      if (!point) return;
      const changes = usePdfReviewStore.getState().session?.changes ?? [];
      const found = changes.find((change) =>
        hits(point, change.afterWords.length > 0 ? [...change.afterWords, ...change.removedAt] : [...change.afterBoxes, ...change.removedAt]),
      );
      if (found) {
        usePdfReviewStore.getState().setActive(found.key);
        setBarHidden(false);
      }
    };
    scroller.addEventListener("click", onClick);
    return () => scroller.removeEventListener("click", onClick);
  }, [scrollerRef, ready]);

  const shownBuild = showsMapped(kind, build, reviewIdentity);
  const marks = useMemo<readonly PdfMark[]>(() => {
    if (session?.phase !== "ready" || !shownBuild) return NO_MARKS;
    return [
      ...session.changes.flatMap((change) => marksOf(change, change.key === session.activeKey)),
      ...session.elsewhere.map(elsewhereMarks),
    ];
  }, [session, shownBuild]);

  const markers = useMemo<ReviewMarker[]>(() => {
    if (session?.phase !== "ready" || !shownBuild) return [];
    return [
      ...session.changes
        .filter((change) => change.page > 0 && change.afterBoxes.length + change.removedAt.length > 0)
        .map((change) => ({ key: change.key, page: change.page, y: change.y, active: change.key === session.activeKey, elsewhere: false })),
      ...session.elsewhere.map((entry) => ({
        key: entry.key,
        page: entry.page,
        y: entry.rects[0]?.y ?? 0,
        active: false,
        elsewhere: true,
      })),
    ];
  }, [session, shownBuild]);

  const showNote = useCallback((note: PdfAnnotation) => {
    usePdfAnnotationsStore.getState().setActive(note.id);
    const rect = note.boxes[0];
    if (rect) gotoRect(rect);
  }, []);

  const apply = useCallback(async () => {
    const current = usePdfReviewStore.getState().session;
    if (current?.target.kind !== "task") return;
    const { paths, units } = taskSelection(current);
    setApplying(true);
    try {
      await useResearchTasksStore.getState().applyTask(current.target.taskId, [...paths, ...current.extraPaths], units);
      usePdfReviewStore.getState().close();
      toast.success(t(($) => $.annotations.review.applied));
    } catch (error) {
      notifyError("apply the reviewed task changes", error, t(($) => $.annotations.review.applyFailed));
    } finally {
      setApplying(false);
    }
  }, [t]);

  const composerNode = commentKey ? (
    <AnnotationCommentKit>
      <CommentComposer
        label={t(($) => $.annotations.review.commentLabel, { number: active?.number ?? 0 })}
        placeholder={t(($) => $.annotations.review.commentPlaceholder)}
        submitLabel={t(($) => $.annotations.composer.save)}
        autoFocus
        compact
        onSubmit={async (body) => {
          await commentOn(commentKey, body);
          setCommentKey(null);
        }}
        onCancel={() => setCommentKey(null)}
      />
    </AnnotationCommentKit>
  ) : null;

  const activeOnPage = active !== null && shownBuild && ready && onPage(active);
  const anchorKey = active?.key ?? "";
  const anchor = useCallback(() => anchorRect(containerRef.current, anchorKey), [containerRef, anchorKey]);

  const toolbar = useMemo<PdfReviewToolbar | null>(
    () =>
      session && stringsReady
        ? {
            count: session.changes.length,
            panelOpen: session.panelOpen,
            togglePanel: () => usePdfReviewStore.getState().togglePanel(),
          }
        : null,
    [session, stringsReady],
  );

  const view = useMemo<PdfReviewView | null>(
    () =>
      session
        ? {
            marks,
            annotationLayer: layer,
            document: session.afterDocument,
            panelOpen: session.panelOpen,
            toolbar,
          }
        : null,
    [session, marks, layer, toolbar],
  );

  const overlay =
    session && stringsReady ? (
      <>
        <PdfReviewPanel
          id={PANEL_ID}
          session={session}
          open={session.panelOpen}
          annotations={annotations}
          composer={commentKey && !activeOnPage ? { key: commentKey, node: composerNode } : null}
          applying={applying}
          onClose={() => usePdfReviewStore.getState().togglePanel(false)}
          onEnd={() => usePdfReviewStore.getState().close()}
          onPick={pick}
          onDecide={decideOn}
          onComment={comment}
          onShowNote={showNote}
          onShowElsewhere={(entry) => {
            const rect = entry.rects[0];
            if (rect) gotoRect(rect);
          }}
          onSend={() => void sendFeedback()}
          onApply={session.target.kind === "task" ? () => void apply() : undefined}
        />
        {activeOnPage && active && !barHidden ? (
          <PdfReviewBar
            anchor={anchor}
            contextElement={scrollerRef.current}
            change={active}
            total={session.changes.length}
            decision={reviewDecisionOf(session, active)}
            busy={session.pending !== null}
            showBefore={session.showBefore}
            before={<PdfBeforeCrop change={active} />}
            composer={commentKey === active.key ? composerNode : null}
            onKeep={() => decideOn(active.key, "keep")}
            onUndo={() => decideOn(active.key, "undo")}
            onComment={() => comment(active.key)}
            onToggleBefore={() => usePdfReviewStore.getState().toggleBefore()}
            onStep={(direction) => step(direction)}
            onDismiss={() => {
              setCommentKey(null);
              setBarHidden(true);
            }}
          />
        ) : null}
        <PdfReviewMarkers scrollerRef={scrollerRef} markers={markers} />
      </>
    ) : null;

  return { view, overlay };
}

const NO_ANNOTATIONS: PdfAnnotation[] = [];

export function PdfReviewHost({
  slot,
  onView,
  ...options
}: Options & { slot: HTMLElement | null; onView: (view: PdfReviewView | null) => void }) {
  const { view, overlay } = usePdfReview(options);
  useLayoutEffect(() => {
    onView(view);
  }, [onView, view]);
  useLayoutEffect(
    () => () => {
      onView(null);
    },
    [onView],
  );
  return slot ? createPortal(overlay, slot) : null;
}
