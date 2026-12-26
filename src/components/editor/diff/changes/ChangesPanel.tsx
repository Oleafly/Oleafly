import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Group, type GroupImperativeHandle, Panel, Separator } from "react-resizable-panels";
import { TurnOutcomeMessages } from "@/components/ai/turns/turn-outcome";
import { turnReviewFor, useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { useProjectAgentBusy } from "@/components/ai/turns/use-project-agent-busy";
import { useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import { EmptyState } from "@/components/ui/empty";
import {
  PANEL_STYLE,
  type PanelLimits,
  panelLimitProps,
  percent,
  usePersistentPanelLayout,
  useSeparatorHitArea,
  useSeparatorKeyboard,
} from "@/lib/panel-layout";
import type { TurnChange } from "@/lib/agent-turns";
import { useDiffStore } from "@/store/diff";
import type { ChunkDirection } from "../chunk-navigation";
import { DiffLoading } from "../DiffLoading";
import { useSettingsStore } from "@/store/settings";
import { ChangesToolbar } from "./ChangesToolbar";
import {
  type ChangesTarget,
  forgetScroll,
  rememberedScroll,
  rememberScroll,
  resolveTurn,
  ringNeighbour,
  selectionFor,
  sessionFor,
  useChangesSession,
} from "./changes-session";
import { type ConversationTurn, useConversationTurns, useConversationTurnsLoading } from "./conversation-turns";
import { FileSection, type SectionArrival, type SectionLook } from "./FileSection";
import { FileTreeColumn } from "./FileTreeColumn";
import { maximizeDiff, restoreDiff } from "./maximize";
import { anchorScroll } from "./section-window";
import { useDiffViewPrefs } from "./view-prefs";
import { TurnPicker, useTurnLabel } from "./TurnPicker";

const SMOOTH_VIEWPORTS = 2;
const TREE_GROUP = "oleafly.diff.treeSplit";
const LIST_PANEL = "oleafly.diff.list";
const TREE_PANEL = "oleafly.diff.tree";
const PANELS = [LIST_PANEL, TREE_PANEL];
const LIMITS: Readonly<Record<string, PanelLimits>> = {
  [LIST_PANEL]: { minSize: 40 },
  [TREE_PANEL]: { minSize: 15, maxSize: 50 },
};

export interface PendingReveal {
  path: string;
  id: number;
}

interface PendingArrival extends SectionArrival {
  path: string;
}

function lineTotal(files: readonly TurnChange[], side: "added" | "removed"): number | null {
  let total: number | null = null;
  for (const file of files) {
    const lines = file[side];
    if (lines !== null) total = (total ?? 0) + lines;
  }
  return total;
}

function reduceMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sectionFor(scroller: HTMLElement, path: string): HTMLElement | null {
  return [...scroller.querySelectorAll<HTMLElement>("[data-diff-file]")].find((section) => section.dataset.diffFile === path) ?? null;
}

function bringIntoView(scroller: HTMLElement, section: HTMLElement, dir: ChunkDirection): void {
  const top = section.offsetTop;
  const bottom = top + section.offsetHeight;
  if (bottom > scroller.scrollTop && top < scroller.scrollTop + scroller.clientHeight) return;
  scroller.scrollTop = dir === "next" ? top : Math.max(top, bottom - scroller.clientHeight);
}

function TreeSplit({ list, tree }: Readonly<{ list: ReactNode; tree: ReactNode }>) {
  const { t } = useTranslation(["annotations"]);
  const groupRef = useRef<GroupImperativeHandle>(null);
  const { defaultLayout, onLayoutChanged } = usePersistentPanelLayout(TREE_GROUP, PANELS, PANELS);
  const hitArea = useSeparatorHitArea(0.25);
  const onSeparatorKeyDown = useSeparatorKeyboard(groupRef, LIMITS);
  return (
    <Group
      orientation="horizontal"
      groupRef={groupRef}
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
      resizeTargetMinimumSize={hitArea}
      className="min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      <Panel id={LIST_PANEL} defaultSize={percent(70)} {...panelLimitProps(LIMITS[LIST_PANEL])} style={PANEL_STYLE} className="flex min-w-0 flex-col">
        {list}
      </Panel>
      <Separator
        id={`${TREE_GROUP}-handle`}
        disableDoubleClick
        aria-label={t(($) => $.annotations.diff.resizeTree)}
        onKeyDownCapture={onSeparatorKeyDown}
        className="resize-reach-col relative w-3 shrink-0 cursor-col-resize select-none border-l border-border/60 bg-background transition-colors hover:border-border focus-visible:bg-focus data-[separator=active]:border-primary/60"
      />
      <Panel id={TREE_PANEL} defaultSize={percent(30)} {...panelLimitProps(LIMITS[TREE_PANEL])} style={PANEL_STYLE} className="min-w-0">
        {tree}
      </Panel>
    </Group>
  );
}

export interface ChangesSectionPlace {
  collapsed: boolean;
  onToggle: () => void;
  look: SectionLook;
  root: HTMLElement | null;
  observe?: (section: HTMLElement) => () => void;
  onLeave: (dir: ChunkDirection, hops: number) => void;
  onMoved: () => void;
  arrival: SectionArrival | null;
  onArrived: (id: number) => void;
}

export interface ChangesFilesProps {
  tabKey: string;
  group: string;
  files: readonly TurnChange[];
  picker: ReactNode;
  treeLabel: string;
  above?: ReactNode;
  footer?: ReactNode;
  maximizable?: boolean;
  reveal: PendingReveal | null;
  onReveal: (path: string) => void;
  onRevealed: () => void;
  renderSection: (file: TurnChange, place: ChangesSectionPlace) => ReactNode;
  muted?: ReadonlySet<string>;
}

export function ChangesFiles({
  tabKey,
  group,
  files,
  picker,
  treeLabel,
  above,
  footer,
  maximizable = true,
  reveal,
  onReveal,
  onRevealed,
  renderSection,
  muted,
}: Readonly<ChangesFilesProps>) {
  const collapsedPaths = useChangesSession((state) => sessionFor(state, tabKey).collapsed[group]);
  const mode = useDiffStore((state) => state.mode);
  const wrap = useDiffViewPrefs((state) => state.wrap);
  const hideWhitespace = useDiffViewPrefs((state) => state.hideWhitespace);
  const tree = useDiffViewPrefs((state) => state.tree);
  const maximized = useDiffStore((state) => state.maximized?.key === tabKey);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState<string | null>(reveal?.path ?? null);
  const [arrival, setArrival] = useState<PendingArrival | null>(null);
  const arrivals = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const tooltips = useDelegatedTooltips(panelRef);
  const anchor = useMemo(() => (scroller ? anchorScroll(scroller) : null), [scroller]);
  const look: SectionLook = useMemo(() => ({ mode, wrap, hideWhitespace }), [hideWhitespace, mode, wrap]);
  const isCollapsed = (path: string) => collapsedPaths?.[path] === true;
  const allCollapsed = files.length > 0 && files.every((file) => isCollapsed(file.path));

  const leave = (from: string, dir: ChunkDirection, hops: number) => {
    const ring = files.filter((file) => !isCollapsed(file.path)).map((file) => file.path);
    const path = ringNeighbour(ring, from, dir);
    if (!path || hops > ring.length) return;
    arrivals.current += 1;
    setArrival({ path, dir, id: arrivals.current, hops, focus: document.activeElement });
    const section = scroller ? sectionFor(scroller, path) : null;
    if (scroller && section) bringIntoView(scroller, section, dir);
  };

  useEffect(() => () => anchor?.disconnect(), [anchor]);

  const listed = reveal !== null && files.some((file) => file.path === reveal.path);
  const revealingRef = useRef(listed);
  revealingRef.current = listed;

  useLayoutEffect(() => {
    if (!scroller || revealingRef.current) return;
    const top = rememberedScroll(tabKey, group);
    if (top !== null) scroller.scrollTop = top;
  }, [scroller, group, tabKey]);

  useLayoutEffect(() => {
    if (!scroller || !reveal) return;
    if (!listed) {
      onRevealed();
      return;
    }
    const section = sectionFor(scroller, reveal.path);
    if (!section) return;
    forgetScroll(tabKey, group);
    setSelected(reveal.path);
    const near = Math.abs(section.offsetTop - scroller.scrollTop) < scroller.clientHeight * SMOOTH_VIEWPORTS;
    scroller.scrollTo({ top: section.offsetTop, behavior: near && !reduceMotion() ? "smooth" : "auto" });
    onRevealed();
  });

  const list = (
    <div
      ref={setScroller}
      data-testid="diff-file-list"
      onScroll={(event) => rememberScroll(tabKey, group, event.currentTarget.scrollTop)}
      className="relative min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
    >
      {files.map((file) =>
        renderSection(file, {
          collapsed: isCollapsed(file.path),
          onToggle: () => useChangesSession.getState().setCollapsed(tabKey, group, [file.path], !isCollapsed(file.path)),
          look,
          root: scroller,
          observe: anchor?.observe,
          onLeave: (dir, hops) => leave(file.path, dir, hops),
          onMoved: () => setArrival((current) => (current && current.path !== file.path ? null : current)),
          arrival: arrival?.path === file.path ? arrival : null,
          onArrived: (id) => setArrival((current) => (current?.id === id ? null : current)),
        }),
      )}
      {footer}
    </div>
  );

  return (
    <div ref={panelRef} data-testid="diff-panel" className="flex h-full min-h-0 flex-col">
      <ChangesToolbar
        picker={picker}
        added={lineTotal(files, "added")}
        removed={lineTotal(files, "removed")}
        allCollapsed={allCollapsed}
        onCollapseAll={(collapse) => {
          forgetScroll(tabKey, group);
          useChangesSession.getState().setCollapsed(
            tabKey,
            group,
            files.map((file) => file.path),
            collapse,
          );
        }}
        mode={mode}
        onMode={(next) => useDiffStore.getState().setMode(next)}
        wrap={wrap}
        onWrap={(on) => useDiffViewPrefs.getState().setToggle("wrap", on)}
        hideWhitespace={hideWhitespace}
        onHideWhitespace={(on) => useDiffViewPrefs.getState().setToggle("hideWhitespace", on)}
        tree={tree}
        onTree={(on) => useDiffViewPrefs.getState().setToggle("tree", on)}
        maximized={maximized}
        onMaximize={maximizable ? () => (maximized ? restoreDiff() : maximizeDiff(tabKey)) : undefined}
      />
      {above}
      {tree && files.length > 0 ? (
        <TreeSplit
          list={list}
          tree={<FileTreeColumn files={files} label={treeLabel} selected={selected} muted={muted} onReveal={onReveal} />}
        />
      ) : (
        list
      )}
      {tooltips}
    </div>
  );
}

function TurnChanges({
  tabKey,
  projectId,
  turns,
  turn,
  reveal,
  onReveal,
  onRevealed,
}: Readonly<{
  tabKey: string;
  projectId: string;
  turns: readonly ConversationTurn[];
  turn: ConversationTurn;
  reveal: PendingReveal | null;
  onReveal: (path: string) => void;
  onRevealed: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const snapshotId = turn.snapshotId;
  const selection = useChangesSession((state) => sessionFor(state, tabKey).selection);
  const reviewing = useSettingsStore((state) => state.pdfReview);
  const review = useTurnReviewStore((store) => turnReviewFor(store.reviews, snapshotId));
  const loadStatus = useTurnReviewStore((store) => store.loadStatus);
  const busy = useProjectAgentBusy(projectId);
  const waitId = useId();
  const turnLabel = useTurnLabel();
  const source = useMemo(() => turn.files.filter((file) => !file.build), [turn.files]);
  const build = turn.files.length - source.length;
  const undoable = !review.expired && !turn.unavailable;

  useEffect(() => {
    void loadStatus(projectId, snapshotId);
  }, [loadStatus, projectId, snapshotId]);

  return (
    <ChangesFiles
      tabKey={tabKey}
      group={snapshotId}
      files={source}
      reveal={reveal}
      onReveal={onReveal}
      onRevealed={onRevealed}
      treeLabel={t(($) => $.annotations.diff.treeLabel, { turn: turnLabel(turns, turn) })}
      picker={
        <TurnPicker
          turns={turns}
          turn={turn}
          selection={selection}
          onSelect={(next) => useChangesSession.getState().select(tabKey, next)}
        />
      }
      above={
        <>
          <TurnOutcomeMessages outcome={review.outcome} origin="diff" className="m-2 shrink-0" />
          {busy ? (
            <span id={waitId} hidden>
              {t(($) => $.annotations.turn.waitForRun)}
            </span>
          ) : null}
        </>
      }
      footer={
        build > 0 || turn.moreFiles > 0 ? (
          <div className="space-y-0.5 px-3 py-2 text-xs text-muted-foreground">
            {build > 0 ? <p>{t(($) => $.annotations.turn.buildFiles)}</p> : null}
            {turn.moreFiles > 0 ? <p>{t(($) => $.annotations.turn.moreFiles, { count: turn.moreFiles })}</p> : null}
          </div>
        ) : null
      }
      renderSection={(file, place) => (
        <FileSection
          key={`${snapshotId}:${file.index}`}
          {...place}
          projectId={projectId}
          snapshotId={snapshotId}
          file={file}
          review={review}
          commit={turn.committed[file.path]}
          undoable={undoable}
          controllable={reviewing && !review.expired}
          waitId={busy ? waitId : null}
        />
      )}
    />
  );
}

export function ChangesPanel({ target, tabKey }: Readonly<{ target: ChangesTarget; tabKey: string }>) {
  const { t } = useTranslation(["annotations"]);
  const turns = useConversationTurns(target);
  const loading = useConversationTurnsLoading(target);
  const selection = useChangesSession((state) => sessionFor(state, tabKey).selection);
  const request = useChangesSession((state) => sessionFor(state, tabKey).request);
  const [reveal, setReveal] = useState<PendingReveal | null>(null);
  const turn = resolveTurn(turns, selection);

  useEffect(() => {
    if (!request || !turns.some((entry) => entry.snapshotId === request.snapshotId)) return;
    const session = useChangesSession.getState();
    session.select(tabKey, selectionFor(turns, request.snapshotId));
    if (request.path) {
      session.setCollapsed(tabKey, request.snapshotId, [request.path], false);
      setReveal({ path: request.path, id: request.id });
    }
    session.settle(tabKey, request.id);
  }, [request, tabKey, turns]);

  if (!turn && loading) return <DiffLoading />;
  if (!turn || !target.projectId) {
    return (
      <div className="flex h-full items-center justify-center p-5">
        <EmptyState description={t(($) => $.annotations.diff.noTurns)} size="compact" testId="diff-panel-empty" />
      </div>
    );
  }
  return (
    <TurnChanges
      key={turn.snapshotId}
      tabKey={tabKey}
      projectId={target.projectId}
      turns={turns}
      turn={turn}
      reveal={reveal}
      onReveal={(path) => {
        useChangesSession.getState().setCollapsed(tabKey, turn.snapshotId, [path], false);
        setReveal((current) => ({ path, id: (current?.id ?? 0) + 1 }));
      }}
      onRevealed={() => setReveal(null)}
    />
  );
}

