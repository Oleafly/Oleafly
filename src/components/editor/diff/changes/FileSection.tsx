import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getChunks } from "@codemirror/merge";
import { TurnFileTag, turnFileTagKind } from "@/components/ai/turns/turn-file-tag";
import { type TurnReview, useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import type { TurnChange, TurnFilePreview } from "@/lib/agent-turns";
import { cn } from "@/lib/utils";
import type { DiffMode } from "@/store/diff";
import { type DiffChangeControl, useChangeControls } from "../change-controls";
import type { ChunkDirection } from "../chunk-navigation";
import { deletedLineNumbers } from "../deleted-line-numbers";
import { MERGE_DIFF_CONFIG } from "../diff-config";
import { type DiffLook, type MountedDiff, mountDiff } from "../merge-views";
import { changedNumberCells } from "../number-cells";
import { enterTurnChange, turnChangeControls, turnDiffKeys } from "../turn-diff-source";
import { fileActionFor, fileActionText, RevertButton } from "../turn-file-action";
import { DiffFileHeader, type DiffSectionFile, projectRelative } from "./DiffFileHeader";
import { cachedPreview, loadPreview, previewKey, samePreview } from "./preview-cache";
import { LINE_REM, reservedLines, revealDelta, useSectionWindow } from "./section-window";
import { hideWhitespace, whitespaceUnits } from "./whitespace-units";

export interface SectionLook {
  mode: DiffMode;
  wrap: boolean;
  hideWhitespace: boolean;
}

export interface SectionArrival {
  dir: ChunkDirection;
  id: number;
  hops: number;
  focus: Element | null;
}

export interface FileSectionProps {
  projectId: string;
  snapshotId: string;
  file: TurnChange;
  review: TurnReview;
  commit: string | undefined;
  undoable: boolean;
  collapsed: boolean;
  onToggle: () => void;
  look: SectionLook;
  root: HTMLElement | null;
  controllable: boolean;
  waitId: string | null;
  observe?: (section: HTMLElement) => () => void;
  onLeave?: (dir: ChunkDirection, hops: number) => void;
  onMoved?: () => void;
  arrival?: SectionArrival | null;
  onArrived?: (id: number) => void;
}

export type DiffSectionPreview = Pick<TurnFilePreview, "before" | "after" | "binary" | "tooLarge">;

export interface DiffSectionSource<P extends DiffSectionPreview> {
  readonly key: string;
  readonly load: () => Promise<P>;
  readonly cached?: () => P | null;
  readonly same?: (left: P | null, right: P | null) => boolean;
}

type SectionPlace = Pick<
  FileSectionProps,
  "collapsed" | "onToggle" | "look" | "root" | "observe" | "onLeave" | "onMoved" | "arrival" | "onArrived"
>;

export interface DiffFileSectionProps<P extends DiffSectionPreview> extends SectionPlace {
  projectId: string;
  file: DiffSectionFile;
  source: DiffSectionSource<P>;
  leading?: ReactNode;
  action?: ReactNode;
  notice?: string | null;
  openable?: boolean;
  expired?: boolean;
  controls?: (preview: P) => DiffChangeControl[] | undefined;
}

const FOLD_UNCHANGED = true;
const SKELETON_LINES = ["w-3/5", "w-2/3", "w-4/5"] as const;

function sameText(left: DiffSectionPreview | null, right: DiffSectionPreview | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return left.before === right.before && left.after === right.after && left.binary === right.binary && left.tooLarge === right.tooLarge;
}

function useSectionPreview<P extends DiffSectionPreview>(source: DiffSectionSource<P>, enabled: boolean) {
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const { key } = source;
  const [preview, setPreview] = useState<P | null>(() => source.cached?.() ?? null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    void attempt;
    void key;
    if (!enabled) return;
    let cancelled = false;
    const { load, same = sameText } = sourceRef.current;
    load().then(
      (next) => {
        if (cancelled) return;
        setFailed(false);
        setPreview((current) => (same(current, next) ? current : next));
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, enabled, key]);
  const retry = () => {
    setFailed(false);
    setAttempt((current) => current + 1);
  };
  return { preview, failed: failed && preview === null, retry };
}

function focusMovedOn(from: Element | null): boolean {
  const focus = document.activeElement;
  return focus !== from && focus !== null && focus !== document.body;
}

function followChanges(root: () => HTMLElement | null, header: () => HTMLElement | null, moved: () => void) {
  return EditorView.updateListener.of((update) => {
    if (!update.transactions.some((transaction) => transaction.isUserEvent("select.byChunk"))) return;
    moved();
    const scroller = root();
    if (!scroller) return;
    const { view } = update;
    const head = update.state.selection.main.head;
    view.requestMeasure({
      read: () => {
        const line = view.lineBlockAt(head);
        const box = scroller.getBoundingClientRect();
        const top = view.documentTop;
        return revealDelta(top + line.top, top + line.bottom, box.top + (header()?.offsetHeight ?? 0), box.bottom);
      },
      write: (delta) => {
        if (delta !== 0) scroller.scrollTop += delta;
      },
    });
  });
}

function FileAction({
  projectId,
  snapshotId,
  file,
  review,
  commit,
  undoable,
  waitId,
}: Readonly<{
  projectId: string;
  snapshotId: string;
  file: TurnChange;
  review: TurnReview;
  commit: string | undefined;
  undoable: boolean;
  waitId: string | null;
}>) {
  const run = useTurnReviewStore((store) => store.run);
  const state = review.states[file.index] ?? "applied";
  const action = fileActionFor(undoable, commit, state);
  const pendingHere = review.pending === file.index;
  return (
    <>
      <TurnFileTag kind={turnFileTagKind(state, commit, review.accepted[file.index] === true)} commit={commit} />
      {action ? (
        <RevertButton
          {...fileActionText(action, file.path)}
          variant="ghost"
          waitId={waitId}
          held={review.pending !== null && !pendingHere}
          pendingHere={pendingHere}
          className="text-muted-foreground group-hover/header:text-foreground group-focus-within/header:text-foreground"
          onRun={() => {
            if (!pendingHere) void run({ projectId, snapshotId, action, origin: "diff" }, [file.index], file.index);
          }}
        />
      ) : null}
    </>
  );
}

function SectionNotice({ children }: Readonly<{ children: string }>) {
  return <p className="px-3 py-2 text-xs text-muted-foreground">{children}</p>;
}

function BodySkeleton() {
  const { t } = useTranslation(["editor"]);
  return (
    <output data-testid="diff-body-loading" className="pointer-events-none absolute inset-x-0 top-0 block px-3 py-1">
      <span className="sr-only">{t(($) => $.editor.diff.loading)}</span>
      <span aria-hidden className="flex h-6 items-center gap-2">
        <span className="h-px flex-1 bg-border/70" />
        <Skeleton className="h-3 w-24" />
        <span className="h-px flex-1 bg-border/70" />
      </span>
      {SKELETON_LINES.map((width) => (
        <span key={width} aria-hidden className="flex h-5 items-center gap-3">
          <Skeleton className="h-3 w-5 shrink-0" />
          <Skeleton className={cn("h-3", width)} />
        </span>
      ))}
    </output>
  );
}

export function DiffFileSection<P extends DiffSectionPreview>({
  projectId,
  file,
  source,
  leading = null,
  action = null,
  notice = null,
  openable,
  expired = false,
  controls: controlsFor,
  collapsed,
  onToggle,
  look,
  root,
  observe,
  onLeave,
  onMoved,
  arrival = null,
  onArrived,
}: Readonly<DiffFileSectionProps<P>>) {
  const { t } = useTranslation(["annotations", "common", "editor"]);
  const bodyId = useId();
  const [element, setElement] = useState<HTMLElement | null>(null);
  const sectionWindow = useSectionWindow(element, root, !collapsed && !expired);
  const { preview, failed, retry } = useSectionPreview(source, sectionWindow.prefetch);
  const hostRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef(root);
  rootRef.current = root;
  const navRef = useRef<EditorView | null>(null);
  const originalRef = useRef<EditorView | null>(null);
  const mountedRef = useRef<MountedDiff | null>(null);
  const lookRef = useRef<DiffLook>({ wrap: look.wrap, collapse: FOLD_UNCHANGED });
  lookRef.current = { wrap: look.wrap, collapse: FOLD_UNCHANGED };
  const [whitespaceOnly, setWhitespaceOnly] = useState(false);
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  const movedRef = useRef(onMoved);
  movedRef.current = onMoved;
  const arrivalRef = useRef(arrival);
  arrivalRef.current = arrival;
  const arrivedRef = useRef(onArrived);
  arrivedRef.current = onArrived;
  const landedRef = useRef<number | null>(null);
  const blockedRef = useRef(false);
  blockedRef.current = expired || failed || preview?.binary === true || preview?.tooLarge === true;

  useEffect(() => (element && observe ? observe(element) : undefined), [element, observe]);

  const controls = useMemo(() => (preview && controlsFor ? controlsFor(preview) : undefined), [controlsFor, preview]);
  const setup = useChangeControls(controls);
  const controlsRef = useRef(controls);
  controlsRef.current = controls;

  const showable = preview !== null && !preview.binary && !preview.tooLarge;
  const mounted = sectionWindow.mounted && showable;
  const before = preview?.before ?? "";
  const after = preview?.after ?? "";

  const landRef = useRef(() => {});
  landRef.current = () => {
    const want = arrivalRef.current;
    if (!want || landedRef.current === want.id) return;
    if (!blockedRef.current && !navRef.current) return;
    landedRef.current = want.id;
    if (focusMovedOn(want.focus)) {
      arrivedRef.current?.(want.id);
      return;
    }
    if (blockedRef.current || !enterTurnChange(navRef.current, controlsRef.current, want.dir)) {
      leaveRef.current?.(want.dir, want.hops + 1);
    }
    arrivedRef.current?.(want.id);
  };

  useEffect(() => {
    void arrival;
    void failed;
    void preview;
    landRef.current();
  }, [arrival, failed, preview]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host && !host.style.minHeight && !mountedRef.current) {
      host.style.minHeight = `${reservedLines(file.added, file.removed) * LINE_REM}rem`;
    }
  });

  useEffect(() => {
    mountedRef.current?.reconfigure({ wrap: look.wrap, collapse: FOLD_UNCHANGED });
  }, [look.wrap]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !mounted) return;
    host.replaceChildren();
    const keys = turnDiffKeys({
      nav: () => navRef.current,
      original: () => originalRef.current,
      controls: () => controlsRef.current,
      ...(leaveRef.current ? { leave: (dir: ChunkDirection) => leaveRef.current?.(dir, 0) } : {}),
    });
    const readOnly = EditorState.readOnly.of(true);
    const follow = followChanges(
      () => rootRef.current,
      () => headerRef.current,
      () => movedRef.current?.(),
    );
    const view = mountDiff(host, {
      ...lookRef.current,
      path: file.path,
      oldText: before,
      newText: after,
      mode: look.mode,
      oldExtensions: [readOnly, keys, changedNumberCells],
      newExtensions: [
        readOnly,
        keys,
        follow,
        changedNumberCells,
        look.mode === "unified" ? deletedLineNumbers : [],
        setup?.extension ?? [],
      ],
      diffConfig: setup?.diffConfig ?? (look.hideWhitespace ? hideWhitespace(MERGE_DIFF_CONFIG) : undefined),
    });
    host.style.minHeight = "";
    mountedRef.current = view;
    navRef.current = view.nav;
    originalRef.current = view.original;
    setup?.mounted(view.nav);
    setWhitespaceOnly(look.hideWhitespace && (getChunks(view.nav.state)?.chunks.length ?? 0) === 0);
    landRef.current();
    return () => {
      setup?.mounted(null);
      host.style.minHeight = `${host.offsetHeight}px`;
      view.destroy();
      mountedRef.current = null;
      navRef.current = null;
      originalRef.current = null;
      host.replaceChildren();
    };
  }, [after, before, file.path, look.hideWhitespace, look.mode, mounted, setup]);

  let body = null;
  if (expired) body = <SectionNotice>{t(($) => $.annotations.diff.expired)}</SectionNotice>;
  else if (failed) {
    body = (
      <ErrorState message={t(($) => $.annotations.turn.previewFailed)} size="compact" className="px-3 py-2">
        <Button type="button" variant="outline" size="xs" onClick={retry}>
          {t(($) => $.common.actions.retry)}
        </Button>
      </ErrorState>
    );
  } else if (preview?.binary) body = <SectionNotice>{t(($) => $.editor.diff.binaryNotice)}</SectionNotice>;
  else if (preview?.tooLarge) body = <SectionNotice>{t(($) => $.editor.diff.tooLarge)}</SectionNotice>;
  else {
    body = (
      <>
        {whitespaceOnly && mounted ? <SectionNotice>{t(($) => $.annotations.diff.whitespaceOnly)}</SectionNotice> : null}
        <div className="relative">
          <div ref={hostRef} data-diff-body={file.path} className="select-text" />
          {mounted ? null : <BodySkeleton />}
        </div>
      </>
    );
  }

  return (
    <section ref={setElement} aria-label={file.path} data-diff-file={file.path} className="border-b">
      <DiffFileHeader
        projectId={projectId}
        file={file}
        openable={openable ?? (file.change !== "deleted" && projectRelative(file.path))}
        leading={leading}
        action={action}
        collapsed={collapsed}
        bodyId={bodyId}
        onToggle={onToggle}
        headerRef={headerRef}
      />
      {collapsed ? null : (
        <div id={bodyId} className="animate-in fade-in duration-150 motion-reduce:animate-none">
          {notice ? <SectionNotice>{notice}</SectionNotice> : null}
          {body}
        </div>
      )}
    </section>
  );
}

export function FileSection({
  projectId,
  snapshotId,
  file,
  review,
  commit,
  undoable,
  controllable,
  waitId,
  look,
  ...place
}: Readonly<FileSectionProps>) {
  const runChange = useTurnReviewStore((store) => store.runChange);
  const { index } = file;
  const { revision, pending } = review;
  const source = useMemo<DiffSectionSource<TurnFilePreview>>(() => {
    const key = previewKey(snapshotId, index, revision);
    return {
      key,
      cached: () => cachedPreview(key),
      load: () => loadPreview(projectId, snapshotId, index, revision),
      same: samePreview,
    };
  }, [index, projectId, revision, snapshotId]);
  const hideSpace = look.hideWhitespace;
  const controls = useCallback(
    (preview: TurnFilePreview) => {
      if (!controllable || commit || preview.units.length === 0) return undefined;
      const all = turnChangeControls(preview, pending, waitId, (action, id) => {
        void runChange({ projectId, snapshotId, action, origin: "diff" }, index, id);
      });
      if (!hideSpace) return all;
      const hidden = whitespaceUnits(preview.units, preview.before ?? "", preview.after ?? "");
      return all.filter((_, at) => !hidden.has(preview.units[at].id));
    },
    [commit, controllable, hideSpace, index, pending, projectId, runChange, snapshotId, waitId],
  );
  return (
    <DiffFileSection
      {...place}
      projectId={projectId}
      file={file}
      source={source}
      look={look}
      expired={review.expired}
      controls={controls}
      action={
        <FileAction
          projectId={projectId}
          snapshotId={snapshotId}
          file={file}
          review={review}
          commit={commit}
          undoable={undoable}
          waitId={waitId}
        />
      }
    />
  );
}
