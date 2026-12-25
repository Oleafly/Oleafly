import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { pressedKey } from "@oleafly/editor/pressed-key";
import type { PdfAnnotationLayer, PdfMark } from "@oleafly/preview";
import { pageClickToBp } from "@/components/pdf/pdfController";
import { announce } from "@/components/ui/announcer";
import { CommentComposer } from "@/components/ui/comments/comment-composer";
import { useRootFontSize } from "@/components/ui/text-width";
import type { ElsewhereChange, ReviewChange } from "@/features/pdf-review/model";
import type { ReviewNotice, ReviewPort } from "@/features/pdf-review/port";
import type { ReviewSession, ReviewViewChoice } from "@/features/pdf-review/store";
import { typingIn } from "@/features/pdf-review/review-keys";
import { reviewDecisionOf, showsAllReverted } from "@/features/pdf-review/verdict";
import { loadNamespace } from "@/i18n";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import { logError } from "@/lib/log";
import { prefersReducedMotion } from "@/lib/reduced-motion";
import type { PdfAnnotation, SynctexRect } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { useZenStore } from "@/store/zen";
import { AnnotationCommentKit } from "./annotation-comment-kit";
import { PdfOriginalCrop } from "./PdfOriginalCrop";
import { PdfReviewBar } from "./PdfReviewBar";
import { PdfReviewCompare } from "./PdfReviewCompare";
import { DOCK_PANEL, DOCK_SEPARATOR, PAGE_PANEL } from "./PdfReviewDock";
import { PdfReviewMarkers, type ReviewMarker } from "./PdfReviewMarkers";
import { FeedbackStrip, PdfReviewPanel, ReviewFailed } from "./PdfReviewPanel";
import { type PdfReviewDockView, useReviewDock, useSizeOf } from "./pdf-review-dock";
import { focusReviewView, REVIEW_VIEW_SWITCH } from "./pdf-review-view";
import {
  comfortInsets,
  cropMaxHeight,
  markIds,
  rectOnPage,
  revealRects,
  targetRects,
} from "./pdf-review-place";

export interface PdfReviewToolbar {
  view: { choice: ReviewViewChoice; fits: boolean; onChoose: (choice: ReviewViewChoice) => void };
  showPage: () => void;
}

export interface PdfReviewView {
  marks: readonly PdfMark[];
  annotationLayer: PdfAnnotationLayer | null;
  document: { bytes: Uint8Array; identity: string } | null;
  dock: PdfReviewDockView | null;
  toolbar: PdfReviewToolbar | null;
}

export interface PdfReviewSidePanels {
  outlineOpen: boolean;
  closeOutline: () => void;
  notes: { panelOpen: boolean; togglePanel: () => void } | null;
}

interface Options {
  port: ReviewPort;
  projectId: string;
  build: string | null;
  documentReady: boolean;
  scale: number;
  containerRef: RefObject<HTMLElement | null>;
  rootRef: RefObject<HTMLElement | null>;
  scroller: HTMLElement | null;
  strip: HTMLElement | null;
  body: HTMLElement | null;
  groupRef: RefObject<GroupImperativeHandle | null>;
  sidePanels: PdfReviewSidePanels;
  onPickView?: () => void;
}

const NO_MARKS: PdfMark[] = [];
const NO_ANNOTATIONS: PdfAnnotation[] = [];
const PANEL_ID = "pdf-review-panel";
const SETTLE_MS = 150;
const CHANGES = `#${DOCK_PANEL}, #${DOCK_SEPARATOR}`;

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

function reverted(session: ReviewSession, change: ReviewChange): boolean {
  return reviewDecisionOf(session, change) === "revert";
}

function noticeText(t: TFunction<["annotations"]>, notice: ReviewNotice): string {
  switch (notice.key) {
    case "editedSince":
      return t(($) => $.annotations.review.editedSince);
    case "writeFailed":
      return t(($) => $.annotations.review.writeFailed);
    case "saveFailed":
      return t(($) => $.annotations.review.saveFailed);
    case "feedbackSent":
      return t(($) => $.annotations.review.feedbackSent);
    case "feedbackTaskSent":
      return t(($) => $.annotations.review.feedbackTaskSent);
    case "feedbackFailed":
      return t(($) => $.annotations.review.feedbackFailed);
    case "applied":
      return t(($) => $.annotations.review.applied);
    case "applyFailed":
      return t(($) => $.annotations.review.applyFailed);
  }
}

function shownWords(change: ReviewChange): readonly SynctexRect[] {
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
  active: () => string | null;
  original: () => void;
  step: (direction: 1 | -1, undecided?: boolean) => void;
  decide: (key: string, decision: ReviewDecisionKind) => void;
  comment: (key: string) => void;
  takeBack: () => void;
}

function handleReviewKey(event: KeyboardEvent, keys: ReviewKeys): boolean {
  const key = keys.active();
  switch (pressedKey(event)) {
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
      keys.takeBack();
      return true;
    case "a":
      if (key) keys.decide(key, "accept");
      return key !== null;
    case "r":
      if (key) keys.decide(key, "revert");
      return key !== null;
    case "o":
      keys.original();
      return true;
    case "c":
      if (key) keys.comment(key);
      return key !== null;
    default:
      return false;
  }
}

function ownsReviewKeys(target: EventTarget | null, root: HTMLElement, page: HTMLElement, strip: HTMLElement | null): boolean {
  if (!(target instanceof Element)) return false;
  return target === root || page.contains(target) || strip?.contains(target) === true || target.closest(`${CHANGES}, #${REVIEW_VIEW_SWITCH}`) !== null;
}

function focusScroller(scroller: HTMLElement | null) {
  if (!scroller) return;
  if (!scroller.hasAttribute("tabindex")) scroller.tabIndex = -1;
  scroller.focus({ preventScroll: true });
}

function activePlacement(session: ReviewSession | null, active: ReviewChange | null, build: string | null, documentReady: boolean) {
  const shownBuild =
    documentReady &&
    showsMapped(session?.target.kind ?? null, build, session?.afterDocument?.identity ?? null) &&
    build !== null &&
    session?.mappedBuild === build;
  const decidable = active && session?.phase === "ready" && !reverted(session, active) ? active : null;
  return { shownBuild, activeOnPage: decidable !== null && shownBuild && onPage(decidable) };
}

export function usePdfReview({
  port,
  projectId,
  build,
  documentReady,
  scale,
  containerRef,
  rootRef,
  scroller,
  strip,
  body,
  groupRef,
  sidePanels,
  onPickView,
}: Options) {
  const { t } = useTranslation(["annotations"]);
  const session = port.useSession(projectId);
  const annotations = usePdfAnnotationsStore((state) => (state.projectId === projectId ? state.items : NO_ANNOTATIONS));
  const zen = useZenStore((state) => state.active);
  const [layer, setLayer] = useState<PdfAnnotationLayer | null>(null);
  const [stringsReady, setStringsReady] = useState(false);
  const [commentKey, setCommentKey] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [comparing, setComparing] = useState<string | null>(null);
  const [pressing, setPressing] = useState<ReviewDecisionKind | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const cropRef = useRef<HTMLButtonElement>(null);
  const revealFor = useRef<string | null>(null);
  const ownWrite = useRef(false);
  const noteSaid = useRef(false);
  const scrollerRef = useRef(scroller);
  scrollerRef.current = scroller;
  const rem = useRootFontSize();
  const scrollerSize = useSizeOf(scroller);
  const active = session?.changes.find((change) => change.key === session.activeKey) ?? null;

  useEffect(() => {
    setRoot(rootRef.current);
  }, [rootRef]);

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

  const ready = session?.phase === "ready";
  const kind = session?.target.kind ?? null;
  const showNotices = useCallback(
    (notices: readonly ReviewNotice[]) => {
      for (const notice of notices) toast[notice.tone](noticeText(t, notice));
    },
    [t],
  );

  const sessionId = session?.id ?? null;
  const showPage = useCallback(() => port.setView("preview", false), [port]);
  const dockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealLater = useRef(() => {});
  const scheduleDockReveal = useCallback(() => {
    if (dockTimer.current) clearTimeout(dockTimer.current);
    dockTimer.current = setTimeout(() => {
      dockTimer.current = null;
      revealLater.current();
    }, SETTLE_MS);
  }, []);
  useEffect(
    () => () => {
      if (dockTimer.current) clearTimeout(dockTimer.current);
    },
    [],
  );
  const view = session?.view ?? "preview";
  const split = session?.split ?? false;
  const { dock, shown, fits } = useReviewDock({
    layout: session ? { view, split } : null,
    ready: stringsReady,
    zen,
    body,
    groupRef,
    label: t(($) => $.annotations.review.resizePanel),
    onHide: showPage,
    onResized: scheduleDockReveal,
  });
  const dockShown = shown === "both" || shown === "diff";
  const pageHidden = dock?.fill === true;

  const sides = useRef(sidePanels);
  sides.current = sidePanels;
  const opened = useRef({ dock: false, outline: false, notes: false });
  const outlineOpen = sidePanels.outlineOpen;
  const notesOpen = sidePanels.notes?.panelOpen ?? false;
  useEffect(() => {
    const before = opened.current;
    opened.current = { dock: dockShown, outline: outlineOpen, notes: notesOpen };
    if (dockShown && !before.dock) {
      if (outlineOpen) sides.current.closeOutline();
      if (notesOpen) sides.current.notes?.togglePanel();
      return;
    }
    if (!zen && ((outlineOpen && !before.outline) || (notesOpen && !before.notes))) showPage();
  }, [dockShown, outlineOpen, notesOpen, zen, showPage]);

  const lastFocus = useRef<Element | null>(null);
  useEffect(() => {
    if (!root) return;
    const onFocus = (event: FocusEvent) => {
      lastFocus.current = event.target as Element;
    };
    root.addEventListener("focusin", onFocus);
    return () => root.removeEventListener("focusin", onFocus);
  }, [root]);
  const lastShown = useRef(shown);
  useLayoutEffect(() => {
    const before = lastShown.current;
    lastShown.current = shown;
    if (!before || !shown || before === shown || shown === "both") return;
    const hidden = shown === "preview" ? `#${PANEL_ID}, #${DOCK_SEPARATOR}` : `#${PAGE_PANEL}, #${DOCK_SEPARATOR}`;
    const focused = document.activeElement;
    const last = lastFocus.current;
    const lost = (!focused || focused === document.body) && last !== null && (!last.isConnected || last.closest(hidden) !== null);
    if (lost || focused?.closest(hidden)) focusReviewView(rootRef.current);
  }, [shown, rootRef]);

  const activeKey = session?.activeKey ?? null;
  useEffect(() => {
    setCommentKey((current) => (current === activeKey ? current : null));
  }, [activeKey]);

  const { shownBuild, activeOnPage } = activePlacement(session, active, build, documentReady);

  const cropMax = cropMaxHeight(scrollerSize.height, rem);
  const latest = useRef({ active, activeOnPage, rem });
  latest.current = { active, activeOnPage, rem };
  const stopReveal = useRef<(() => void) | null>(null);
  const reveal = useCallback(
    (rects: readonly SynctexRect[], marks: readonly string[]) => {
      const element = scrollerRef.current;
      if (!element || rects.length === 0) return;
      stopReveal.current?.();
      stopReveal.current = revealRects(
        element,
        rects,
        marks,
        () => {
          const search = containerRef.current?.querySelector<HTMLElement>("#pdf-search-panel");
          const top = element.getBoundingClientRect().top;
          const searchBottom = search ? search.getBoundingClientRect().bottom - top : null;
          return comfortInsets(latest.current.rem, searchBottom);
        },
        !prefersReducedMotion(),
      );
    },
    [containerRef],
  );
  useEffect(() => () => stopReveal.current?.(), []);

  const revealActive = useCallback(() => {
    const { active: change, activeOnPage: shown } = latest.current;
    if (change && shown) reveal(targetRects(change), markIds(change));
  }, [reveal]);
  revealLater.current = revealActive;

  const originalShown = session?.showOriginal ?? false;
  useEffect(() => {
    if (originalShown) revealActive();
  }, [originalShown, revealActive]);

  const requestReveal = useCallback(
    (key: string | null) => {
      revealFor.current = key;
      const { active: change, activeOnPage: shown } = latest.current;
      if (key === null || change?.key !== key || !shown) return;
      revealFor.current = null;
      reveal(targetRects(change), markIds(change));
    },
    [reveal],
  );

  useEffect(() => {
    if (!active || !activeOnPage || revealFor.current !== active.key) return;
    revealFor.current = null;
    reveal(targetRects(active), markIds(active));
  }, [active, activeOnPage, reveal]);

  const revealedSession = useRef<number | null>(null);
  useEffect(() => {
    if (!activeOnPage || sessionId === null || revealedSession.current === sessionId) return;
    revealedSession.current = sessionId;
    revealActive();
  }, [activeOnPage, sessionId, revealActive]);

  const beside = dockShown && !pageHidden;
  const lastBeside = useRef({ session: sessionId, beside });
  useEffect(() => {
    const before = lastBeside.current;
    lastBeside.current = { session: sessionId, beside };
    if (before.beside === beside || (before.session !== sessionId && !before.beside)) return;
    scheduleDockReveal();
  }, [beside, sessionId, scheduleDockReveal]);
  useEffect(() => {
    void scale;
    if (dockTimer.current) scheduleDockReveal();
  }, [scale, scheduleDockReveal]);

  const inView = useRef(false);
  const inViewBefore = useRef<boolean | null>(null);
  const shownBuildRef = useRef(shownBuild);
  shownBuildRef.current = shownBuild;
  const mappedBuild = session?.mappedBuild ?? null;
  const lastMapped = useRef(mappedBuild);
  useEffect(() => {
    if (lastMapped.current === mappedBuild) return;
    const before = lastMapped.current;
    lastMapped.current = mappedBuild;
    const visible = inViewBefore.current ?? inView.current;
    inViewBefore.current = null;
    if (before !== null && visible) revealActive();
  }, [mappedBuild, revealActive]);

  useEffect(() => {
    if (!shownBuild) inViewBefore.current ??= inView.current;
  }, [shownBuild]);

  useEffect(() => {
    if (!scroller) return;
    const rects = active && activeOnPage ? targetRects(active) : null;
    const marks = active ? markIds(active) : [];
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (!shownBuildRef.current) return;
      const target = rects ? rectOnPage(rects, scroller, marks) : null;
      const box = scroller.getBoundingClientRect();
      inView.current = target !== null && target.bottom > box.top && target.top < box.bottom;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [scroller, active, activeOnPage]);

  const pick = useCallback(
    (key: string) => {
      port.setActive(key);
      requestReveal(key);
    },
    [port, requestReveal],
  );

  const step = useCallback(
    (direction: 1 | -1, undecided = false) => {
      const before = port.session()?.activeKey ?? null;
      port.step(direction, undecided);
      const after = port.session()?.activeKey ?? null;
      requestReveal(after === before ? null : after);
    },
    [port, requestReveal],
  );

  const allRevertedText = useCallback(
    (current: ReviewSession) =>
      current.target.kind === "task"
        ? t(($) => $.annotations.review.allRevertedTask)
        : t(($) => $.annotations.review.allReverted),
    [t],
  );

  const decideOn = useCallback(
    (key: string, decision: ReviewDecisionKind) => {
      const current = port.session();
      const change = current?.changes.find((entry) => entry.key === key);
      if (!current || !change || current.pending) return;
      revealFor.current = null;
      setPressing(decision);
      void port.decide(key, decision).then(({ value: done, notices }) => {
        setPressing(null);
        showNotices(notices);
        const after = port.session();
        requestReveal(after?.activeKey && after.activeKey !== key ? after.activeKey : null);
        if (!done) return;
        ownWrite.current = true;
        const said =
          decision === "accept"
            ? t(($) => $.annotations.review.announce.accepted, { number: change.number })
            : t(($) => $.annotations.review.announce.reverted, { number: change.number });
        if (after && showsAllReverted(after) && !noteSaid.current) {
          noteSaid.current = true;
          ownWrite.current = false;
          announce(allRevertedText(after));
        } else {
          announce(said);
        }
      });
    },
    [t, port, requestReveal, allRevertedText, showNotices],
  );

  const takeBack = useCallback(() => {
    const revision = port.turnRevision();
    void port.undo().then(({ value: done, notices }) => {
      showNotices(notices);
      const after = port.session();
      if (!done || !after) return;
      if (showsAllReverted(after) && !noteSaid.current) {
        noteSaid.current = true;
        ownWrite.current = false;
        announce(allRevertedText(after));
      } else if (port.turnRevision() !== revision) {
        ownWrite.current = true;
      }
    });
  }, [port, allRevertedText, showNotices]);

  const noteShown = session !== null && showsAllReverted(session);
  const updating = session?.updating ?? false;
  useEffect(() => {
    const current = port.session();
    if (!noteShown || !current) {
      noteSaid.current = false;
      if (!updating && pressing === null) ownWrite.current = false;
      return;
    }
    if (noteSaid.current || pressing !== null || !ownWrite.current) return;
    noteSaid.current = true;
    ownWrite.current = false;
    announce(allRevertedText(current));
  }, [port, noteShown, updating, pressing, allRevertedText]);

  const decideEvery = useCallback(
    (decision: ReviewDecisionKind) => {
      setPressing(decision);
      void port.decideAll(decision).then(({ value: count, notices }) => {
        setPressing(null);
        showNotices(notices);
        const after = port.session();
        if (count === 0 || !after) return;
        ownWrite.current = true;
        if (showsAllReverted(after) && !noteSaid.current) {
          noteSaid.current = true;
          ownWrite.current = false;
          announce(allRevertedText(after));
        } else {
          announce(
            decision === "accept"
              ? t(($) => $.annotations.review.announce.acceptedAll, { count })
              : t(($) => $.annotations.review.announce.revertedAll, { count }),
          );
        }
      });
    },
    [t, port, allRevertedText, showNotices],
  );

  const comment = useCallback(
    (key: string) => {
      port.setActive(key);
      setCommentKey(key);
      requestReveal(key);
    },
    [port, requestReveal],
  );

  const onReviewKey = useCallback(
    (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || typingIn(event.target)) return;
      const keys = {
        active: () => port.session()?.activeKey ?? null,
        original: () => port.toggleOriginal(),
        step,
        decide: decideOn,
        comment,
        takeBack,
      };
      if (handleReviewKey(event, keys)) event.preventDefault();
    },
    [port, step, decideOn, comment, takeBack],
  );

  useEffect(() => {
    if (!root || !ready || !scroller) return;
    const onKey = (event: KeyboardEvent) => {
      if (ownsReviewKeys(event.target, root, scroller, strip)) onReviewKey(event);
    };
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  }, [root, ready, scroller, strip, onReviewKey]);

  useEffect(() => {
    if (!scroller || !ready) return;
    const onClick = (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.button !== 0) return;
      if (!(document.getSelection()?.isCollapsed ?? true)) return;
      const wrap = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-page]");
      const page = Number(wrap?.dataset.page);
      if (!wrap || !Number.isInteger(page)) return;
      const point = pageClickToBp(wrap, page, event);
      if (!point) return;
      const current = port.session();
      const found = current?.changes.find(
        (change) =>
          !reverted(current, change) &&
          hits(point, change.afterWords.length > 0 ? [...change.afterWords, ...change.removedAt] : [...change.afterBoxes, ...change.removedAt]),
      );
      if (found) {
        revealFor.current = null;
        if (dockTimer.current) clearTimeout(dockTimer.current);
        dockTimer.current = null;
        port.setActive(found.key);
      }
    };
    scroller.addEventListener("click", onClick);
    return () => scroller.removeEventListener("click", onClick);
  }, [port, scroller, ready]);

  const marks = useMemo<readonly PdfMark[]>(() => {
    if (session?.phase !== "ready" || !shownBuild) return NO_MARKS;
    return [
      ...session.changes.flatMap((change) =>
        reverted(session, change) ? [] : marksOf(change, change.key === session.activeKey),
      ),
      ...session.elsewhere.map(elsewhereMarks),
    ];
  }, [session, shownBuild]);

  const markers = useMemo<ReviewMarker[]>(() => {
    if (session?.phase !== "ready" || !shownBuild) return [];
    return [
      ...session.changes
        .filter(
          (change) => !reverted(session, change) && change.page > 0 && change.afterBoxes.length + change.removedAt.length > 0,
        )
        .map((change) => ({
          key: change.key,
          page: change.page,
          y: change.y,
          active: change.key === session.activeKey,
          elsewhere: false,
          removal: shownWords(change).length === 0,
        })),
      ...session.elsewhere.map((entry) => ({
        key: entry.key,
        page: entry.page,
        y: entry.rects[0]?.y ?? 0,
        active: false,
        elsewhere: true,
      })),
    ];
  }, [session, shownBuild]);

  const showNote = useCallback(
    (note: PdfAnnotation) => {
      usePdfAnnotationsStore.getState().setActive(note.id);
      reveal(note.boxes.slice(0, 1), [note.id]);
    },
    [reveal],
  );

  const apply = useCallback(async () => {
    setApplying(true);
    try {
      showNotices((await port.apply()).notices);
    } finally {
      setApplying(false);
    }
  }, [port, showNotices]);

  const composerNode = commentKey ? (
    <AnnotationCommentKit>
      <CommentComposer
        label={t(($) => $.annotations.review.commentLabel, { number: active?.number ?? 0 })}
        placeholder={t(($) => $.annotations.review.commentPlaceholder)}
        submitLabel={t(($) => $.annotations.composer.save)}
        autoFocus
        compact
        look="message"
        onSubmit={async (body) => {
          await port.comment(commentKey, body);
          setCommentKey(null);
        }}
        onCancel={() => setCommentKey(null)}
      />
    </AnnotationCommentKit>
  ) : null;

  const picked = useRef(onPickView);
  picked.current = onPickView;
  const pickView = useCallback(
    (choice: ReviewViewChoice) => {
      port.setView(choice);
      picked.current?.();
    },
    [port],
  );
  const choice = shown ?? view;
  const reviewing = session !== null;
  const toolbar = useMemo<PdfReviewToolbar | null>(
    () =>
      reviewing && stringsReady && !zen
        ? { view: { choice, fits, onChoose: pickView }, showPage }
        : null,
    [reviewing, stringsReady, zen, choice, fits, pickView, showPage],
  );

  const reviewView = useMemo<PdfReviewView | null>(
    () =>
      session
        ? {
            marks,
            annotationLayer: layer,
            document: session.afterDocument,
            dock,
            toolbar,
          }
        : null,
    [session, marks, layer, dock, toolbar],
  );

  const before = port.useBefore();
  const turns = port.useTurns(session?.target ?? null);
  const original = (change: ReviewChange) => (width: number) => (
    <PdfOriginalCrop
      change={change}
      source={before}
      scale={scale}
      maxWidth={width}
      maxHeight={cropMax}
      buttonRef={cropRef}
      onEnlarge={() => setComparing(change.key)}
    />
  );

  const onApply = kind === "task" ? () => void apply() : undefined;
  const sendFeedback = () => void port.sendFeedback().then(({ notices }) => showNotices(notices));
  const barShown = activeOnPage && active !== null && !pageHidden;
  let footer: ReactNode = null;
  if (session && stringsReady && !pageHidden && shown === "preview") {
    if (session.phase === "failed") footer = <ReviewFailed session={session} />;
    else if (session.phase === "ready") {
      footer = <FeedbackStrip session={session} annotations={annotations} applying={applying} onSend={sendFeedback} onApply={onApply} />;
    }
  }
  const bar =
    session && stringsReady && !pageHidden ? (
      <PdfReviewBar
        width={scrollerSize.width}
        footer={footer}
        change={barShown ? active : null}
        total={session.changes.length}
        decision={active ? reviewDecisionOf(session, active) : null}
        busy={session.pending !== null}
        pressing={pressing}
        showOriginal={session.showOriginal}
        original={active ? original(active) : null}
        composer={active && commentKey === active.key ? composerNode : null}
        onAccept={() => active && decideOn(active.key, "accept")}
        onRevert={() => active && decideOn(active.key, "revert")}
        onComment={() => active && comment(active.key)}
        onToggleOriginal={() => port.toggleOriginal()}
        onStep={(direction) => step(direction)}
      />
    ) : null;

  const rowComposer = commentKey && composerNode && !(barShown && active?.key === commentKey) ? { key: commentKey, node: composerNode } : null;

  const panel =
    session && stringsReady && dock ? (
      <PdfReviewPanel
        id={PANEL_ID}
        session={session}
        annotations={annotations}
        composer={rowComposer}
        fill={dock.fill}
        applying={applying}
        pressing={pressing}
        onEnd={() => port.close()}
        onPick={pick}
        onStep={(direction) => step(direction)}
        onDecide={decideOn}
        onDecideAll={decideEvery}
        onComment={comment}
        onToggleOriginal={() => port.toggleOriginal()}
        onShowNote={showNote}
        onShowElsewhere={(entry) => reveal(entry.rects.slice(0, 1), [entry.key])}
        onSend={sendFeedback}
        onApply={onApply}
        turns={turns}
        onOpenTurn={port.openTurn}
      />
    ) : null;

  const compared = comparing ? (session?.changes.find((change) => change.key === comparing) ?? null) : null;
  const overlay =
    session && stringsReady ? (
      <>
        <PdfReviewMarkers scrollerRef={scrollerRef} markers={markers} />
        {compared && (
          <PdfReviewCompare
            change={compared}
            original={before}
            open
            onOpenChange={(open) => {
              if (!open) setComparing(null);
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const crop = cropRef.current;
              if (crop?.isConnected) crop.focus({ preventScroll: true });
              else focusScroller(scrollerRef.current);
            }}
          />
        )}
      </>
    ) : null;

  return { view: reviewView, overlay, panel, bar };
}

export type PdfReviewHostProps = Omit<Options, "port"> & {
  slot: HTMLElement | null;
  dock: HTMLElement | null;
  onView: (view: PdfReviewView | null) => void;
};

export function reviewHostFor(port: ReviewPort) {
  return function ReviewHost(props: PdfReviewHostProps) {
    return <PdfReviewHost port={port} {...props} />;
  };
}

export function PdfReviewHost({ slot, dock, onView, ...options }: PdfReviewHostProps & { port: ReviewPort }) {
  const { view, overlay, panel, bar } = usePdfReview(options);
  const { scroller, strip, body } = options;
  const pageHidden = view?.dock?.fill === true;
  useLayoutEffect(() => {
    onView(view);
  }, [onView, view]);
  useLayoutEffect(
    () => () => {
      onView(null);
    },
    [onView],
  );
  useEffect(() => {
    if (!body) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || typingIn(event.target)) return;
      if (pageHidden || !(event.target as Element | null)?.closest?.(CHANGES)) return;
      event.preventDefault();
      focusScroller(scroller);
    };
    body.addEventListener("keydown", onKey);
    return () => body.removeEventListener("keydown", onKey);
  }, [body, scroller, pageHidden]);
  return (
    <>
      {dock ? createPortal(panel, dock) : null}
      {slot ? createPortal(overlay, slot) : null}
      {strip ? createPortal(bar, strip) : null}
    </>
  );
}
