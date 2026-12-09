import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CheckCheck, ChevronLeft, ChevronRight, FileDiff, Send, Undo2 } from "lucide-react";
import { LiveActivityRow, shineIcon, useOnScreen } from "@/components/ai/work/LiveActivityRow";
import { LATEST } from "@/components/editor/diff/changes/changes-session";
import type { ConversationTurn } from "@/components/editor/diff/changes/conversation-turns";
import { DiffFileHeader, projectRelative } from "@/components/editor/diff/changes/DiffFileHeader";
import { TurnPicker, useTurnLabel } from "@/components/editor/diff/changes/TurnPicker";
import { type AttachedNoticeAction, AttachedNoticeStack } from "@/components/ui/attached-notice";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { useDelegatedTooltips } from "@/components/ui/delegated-tooltip";
import { DiffStat } from "@/components/ui/diff-stat";
import { FloatingSidePanel } from "@/components/ui/floating-side-panel";
import { InfoHint } from "@/components/ui/info-hint";
import { InlineAlert } from "@/components/ui/inline-alert";
import { labelWidth } from "@/components/ui/text-width";
import { type ToolbarControl, ToolbarMenuItem, ToolbarOverflow } from "@/components/ui/toolbar-overflow";
import { Tooltip } from "@/components/ui/tooltip";
import { sectionHeading } from "@/features/pdf-annotations/model";

import {
  changeLabel,
  type ElsewhereChange,
  linkedNotes,
  type ReviewChange,
  type ReviewFile,
  type ReviewTarget,
  typesetSource,
  type WordRun,
} from "@/features/pdf-review/model";
import type { OpenTurnReview, ReviewSession } from "@/features/pdf-review/store";
import { decidableAll, feedbackCounts, reviewDecisionOf, showsAllReverted, taskApplyCounts } from "@/features/pdf-review/verdict";
import { formatList } from "@/lib/intl";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import type { PdfAnnotation } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { OriginalToggle, ReviewDecisions } from "./PdfReviewBar";

const REMOVED = "break-words rounded-sm bg-diff-delete px-0.5 line-through decoration-diff-delete-text/70";
const ADDED = "break-words rounded-sm bg-diff-insert px-0.5 underline decoration-diff-insert-text";
const CLAMPED = "max-h-24 overflow-hidden";
const CONTEXT_WORDS = 6;
const STICKY_HEADER_PX = 32;
const ICON_ROOM = 16;
const NUMBER_TONE = {
  active: "bg-primary text-primary-foreground",
  reverted: "bg-muted text-muted-foreground",
  marked: "bg-diff-insert-strong text-foreground",
} as const;

interface ReviewPanelActions {
  onEnd: () => void;
  onPick: (key: string) => void;
  onStep: (direction: 1 | -1) => void;
  onDecide: (key: string, decision: ReviewDecisionKind) => void;
  onDecideAll: (decision: ReviewDecisionKind) => void;
  onComment: (key: string) => void;
  onToggleOriginal: () => void;
  onShowNote: (note: PdfAnnotation) => void;
  onShowElsewhere: (entry: ElsewhereChange) => void;
  onSend: () => void;
  onApply?: () => void;
  turns?: readonly ConversationTurn[];
  onOpenTurn?: (request: OpenTurnReview) => void;
}

const NO_TURNS: readonly ConversationTurn[] = [];

interface FileGroup {
  key: string;
  path: string;
  file: ReviewFile | null;
  changes: ReviewChange[];
}

function phaseText(session: ReviewSession, t: ReturnType<typeof useTranslation<["annotations"]>>["t"]): string | null {
  if (session.phase === "loading") return t(($) => $.annotations.review.phase.loading);
  if (session.phase === "compiling") return t(($) => $.annotations.review.phase.compiling);
  if (session.phase === "building") {
    return session.target.kind === "task"
      ? t(($) => $.annotations.review.phase.buildingAfter)
      : t(($) => $.annotations.review.phase.building);
  }
  if (session.phase === "waiting" || session.phase === "mapping") return t(($) => $.annotations.review.phase.mapping);
  return null;
}

function Shimmer({ label }: Readonly<{ label: string }>) {
  const [ref, onScreen] = useOnScreen<HTMLSpanElement>();
  return (
    <LiveActivityRow
      label={label}
      icon={
        <span ref={ref} className="flex">
          <FileDiff aria-hidden className={cn("size-4", shineIcon(onScreen))} />
        </span>
      }
    />
  );
}

function PhaseLine({ session }: Readonly<{ session: ReviewSession }>) {
  const { t } = useTranslation(["annotations"]);
  const detail = phaseText(session, t);
  const updating = session.phase === "ready" && session.updating;
  if (!detail && !updating) return null;
  return (
    <output aria-live="polite" className="block px-2.5 py-2 text-xs">
      <Shimmer label={updating ? t(($) => $.annotations.review.phase.updating) : t(($) => $.annotations.review.preparing)} />
      {detail ? <span className="block pl-8 text-muted-foreground">{detail}</span> : null}
    </output>
  );
}

function BuildLog({ log }: Readonly<{ log: string }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <details className="text-xs">
      <summary className="cursor-pointer rounded-sm px-1 text-muted-foreground hover:bg-accent">
        {t(($) => $.annotations.review.buildLog)}
      </summary>
      <CodeBlock code={log} className="mt-1" preClassName="max-h-48 whitespace-pre-wrap break-words rounded-sm px-2 py-2" />
    </details>
  );
}

function Failure({ session }: Readonly<{ session: ReviewSession }>) {
  const { t } = useTranslation(["annotations"]);
  if (session.phase !== "failed") return null;
  let text = t(($) => $.annotations.review.failure.error);
  if (session.failure === "noChanges") text = t(($) => $.annotations.review.failure.noChanges);
  else if (session.failure === "expired") text = t(($) => $.annotations.review.failure.expired);
  else if (session.failure === "afterFailed")
    text =
      session.target.kind === "task"
        ? t(($) => $.annotations.review.failure.taskFailed)
        : t(($) => $.annotations.review.failure.afterFailed);
  return (
    <div className="space-y-2 px-3 py-2">
      <InlineAlert tone={session.failure === "error" ? "destructive" : "warning"}>{text}</InlineAlert>
      {session.buildLog ? <BuildLog log={session.buildLog} /> : null}
    </div>
  );
}

function Quiet({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="px-3 py-2 text-xs text-muted-foreground">{children}</p>;
}

function ReviewNotices({ session }: Readonly<{ session: ReviewSession }>) {
  const { t } = useTranslation(["annotations"]);
  if (session.phase !== "ready") return null;
  const task = session.target.kind === "task";
  return (
    <>
      {session.updateFailed ? (
        <div className="px-3 py-2">
          <InlineAlert tone="warning">{t(($) => $.annotations.review.updateFailed)}</InlineAlert>
        </div>
      ) : null}
      {showsAllReverted(session) ? (
        <Quiet>{task ? t(($) => $.annotations.review.allRevertedTask) : t(($) => $.annotations.review.allReverted)}</Quiet>
      ) : null}
      {session.beforeMissing ? (
        <div className="space-y-2 px-3 py-2">
          <p className="text-xs text-muted-foreground">
            {task ? t(($) => $.annotations.review.beforeMissingTask) : t(($) => $.annotations.review.beforeMissing)}
          </p>
          {session.buildLog ? <BuildLog log={session.buildLog} /> : null}
        </div>
      ) : null}
      {session.sourceOnly ? <Quiet>{t(($) => $.annotations.review.sourceOnly)}</Quiet> : null}
      {session.changes.length === 0 ? <Quiet>{t(($) => $.annotations.review.empty)}</Quiet> : null}
    </>
  );
}

function WordDiff({ removed, added }: Readonly<{ removed: string; added: string }>) {
  return (
    <span className="flex flex-wrap items-center gap-1 text-[0.8125rem]">
      {removed ? <span className={REMOVED}>{removed}</span> : null}
      {added ? <span className={ADDED}>{added}</span> : null}
    </span>
  );
}

function SourceDiff({ before, after }: Readonly<{ before: string; after: string }>) {
  const source = [before, after].filter(Boolean).join("\n");
  if (!source) return null;
  return (
    <CodeBlock
      code={source}
      preClassName={cn(CLAMPED, "whitespace-pre-wrap break-words rounded-sm px-1.5 py-1 text-muted-foreground")}
    >
      {before ? <span className={REMOVED}>{before}</span> : null}
      {before && after ? "\n" : null}
      {after ? <span className={ADDED}>{after}</span> : null}
    </CodeBlock>
  );
}

function rewritten(runs: readonly WordRun[] | undefined): boolean {
  return (runs ?? []).filter((run) => run.changed).length > 1;
}

function changedRuns(runs: readonly WordRun[] | undefined): boolean {
  return (runs ?? []).some((run) => run.changed);
}

type KeptContext = "end" | "start" | "ends";

function keptContext(index: number, first: number, last: number): KeptContext {
  if (index < first) return "end";
  if (index > last) return "start";
  return "ends";
}

function context(text: string, kept: KeptContext): string {
  const words = text.split(" ");
  const start = words.slice(0, CONTEXT_WORDS);
  const end = words.slice(-CONTEXT_WORDS);
  if (kept === "ends") return words.length > CONTEXT_WORDS * 2 ? [...start, "…", ...end].join(" ") : text;
  if (words.length <= CONTEXT_WORDS) return text;
  return kept === "end" ? ["…", ...end].join(" ") : [...start, "…"].join(" ");
}

function Passage({ runs, side, mark }: Readonly<{ runs: readonly WordRun[]; side: "before" | "after"; mark: string }>) {
  const changedAt = runs.flatMap((run, index) => (run.changed ? [index] : []));
  if (changedAt.length === 0) return null;
  const first = changedAt[0];
  const last = changedAt.at(-1) ?? first;
  let offset = 0;
  const parts = runs.map((run, index) => {
    const at = offset;
    offset += run.text.length + 1;
    return { at, run, text: run.changed ? run.text : context(run.text, keptContext(index, first, last)) };
  });
  return (
    <span data-testid={`review-passage-${side}`} className={cn("block break-words text-[0.8125rem]", CLAMPED)}>
      {parts.map(({ at, run, text }) => (
        <Fragment key={at}>
          {at > 0 ? " " : null}
          {run.changed ? <span className={cn(mark, "box-decoration-clone")}>{text}</span> : text}
        </Fragment>
      ))}
    </span>
  );
}

function pageWords(change: ReviewChange): "words" | "same" | null {
  if (change.state === "undone") return null;
  if (change.removedText || change.addedText) return "words";
  return change.noWordDifference ? "same" : null;
}

function hasOriginal(change: ReviewChange): boolean {
  return pageWords(change) === "words" && changedRuns(change.beforeRuns);
}

function Revised({ change, updating }: Readonly<{ change: ReviewChange; updating: boolean }>) {
  const { t } = useTranslation(["annotations"]);
  const shown = pageWords(change);
  if (shown !== "words" && updating && change.state !== "undone") {
    return <span className="block text-xs text-muted-foreground">{t(($) => $.annotations.review.phase.updating)}</span>;
  }
  if (shown === "same") {
    return <span className="block text-xs text-muted-foreground">{t(($) => $.annotations.review.change.noWordDifference)}</span>;
  }
  if (shown !== "words") return null;
  if (!rewritten(change.beforeRuns) && !rewritten(change.afterRuns)) {
    return <WordDiff removed={change.removedText} added={change.addedText} />;
  }
  return (
    <>
      <span className="sr-only">{[change.removedText, change.addedText].filter(Boolean).join(" ")}</span>
      <span aria-hidden className="block">
        {changedRuns(change.afterRuns) ? (
          <Passage runs={change.afterRuns ?? []} side="after" mark={ADDED} />
        ) : (
          <WordDiff removed={change.removedText} added="" />
        )}
      </span>
    </>
  );
}

function Original({ change, id }: Readonly<{ change: ReviewChange; id: string }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <div id={id} className="mt-1.5 ml-6 overflow-hidden rounded-md border bg-background">
      <span className="flex h-6 items-center border-b bg-muted/40 px-2 text-[0.6875rem] font-medium text-muted-foreground">
        {t(($) => $.annotations.review.originalTitle)}
      </span>
      <span className="block px-2 py-1.5">
        <Passage runs={change.beforeRuns ?? []} side="before" mark={REMOVED} />
      </span>
    </div>
  );
}

function numberTone(active: boolean, decision: ReviewDecisionKind | null): string {
  if (active) return NUMBER_TONE.active;
  return decision === "revert" ? NUMBER_TONE.reverted : NUMBER_TONE.marked;
}

function Status({ change, decision }: Readonly<{ change: ReviewChange; decision: ReviewDecisionKind | null }>) {
  const { t } = useTranslation(["annotations"]);
  const chips: { label: string; variant: BadgeVariant }[] = [];
  if (decision === "revert") chips.push({ label: t(($) => $.annotations.review.decision.reverted), variant: "muted" });
  else if (change.state === "partial") chips.push({ label: t(($) => $.annotations.review.state.partlyReverted), variant: "muted" });
  else if (change.state === "edited") chips.push({ label: t(($) => $.annotations.review.state.edited), variant: "warning" });
  else if (decision === "accept") chips.push({ label: t(($) => $.annotations.review.decision.accepted), variant: "success" });
  if (change.whole === "added") chips.push({ label: t(($) => $.annotations.review.change.added), variant: "muted" });
  if (change.whole === "deleted") chips.push({ label: t(($) => $.annotations.review.change.deleted), variant: "muted" });
  if (chips.length === 0) return null;
  return (
    <span className="flex shrink-0 flex-wrap justify-end gap-1">
      {chips.map((chip) => (
        <Badge key={chip.label} size="sm" variant={chip.variant}>
          {chip.label}
        </Badge>
      ))}
    </span>
  );
}

function Notes({ notes, onShowNote }: Readonly<{ notes: PdfAnnotation[]; onShowNote: (note: PdfAnnotation) => void }>) {
  const { t } = useTranslation(["annotations"]);
  if (notes.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1 pl-6">
      {notes.map((note) => (
        <Badge key={note.id} asChild size="sm" variant="primaryGhost">
          <button type="button" className="hover:bg-primary/20 focus-visible:bg-primary/25" onClick={() => onShowNote(note)}>
            {t(($) => $.annotations.review.note, { number: note.number })}
          </button>
        </Badge>
      ))}
    </span>
  );
}

interface RowState {
  session: ReviewSession;
  change: ReviewChange;
  active: boolean;
  section: string | null;
  notes: PdfAnnotation[];
  pressing: ReviewDecisionKind | null;
  composer: ReactNode;
}

function ChangeRow({ session, change, active, section, notes, pressing, composer, actions }: Readonly<RowState & { actions: ReviewPanelActions }>) {
  const { t } = useTranslation(["annotations"]);
  const ref = useRef<HTMLLIElement>(null);
  const originalId = useId();
  useEffect(() => {
    if (!active) return;
    const row = ref.current;
    const body = row?.closest<HTMLElement>("[data-side-panel-body]");
    if (!row || !body) return;
    const shown = body.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    if (box.top < shown.top + STICKY_HEADER_PX) body.scrollTop -= shown.top + STICKY_HEADER_PX - box.top;
    else if (box.bottom > shown.bottom) body.scrollTop += box.bottom - shown.bottom;
  }, [active]);
  const decision = reviewDecisionOf(session, change);
  const where = change.page > 0 ? t(($) => $.annotations.review.page, { page: change.page }) : t(($) => $.annotations.review.groups.source);
  const original = active && session.showOriginal && hasOriginal(change);
  return (
    <li
      ref={ref}
      data-review-change={change.key}
      className={cn(
        "border-l-2 py-1.5 pl-2.5 pr-2 transition-colors",
        active ? "border-l-primary bg-primary/10" : "border-l-transparent hover:bg-accent/50",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-start gap-2 rounded-sm text-left focus-visible:bg-focus focus-visible:text-focus-foreground"
          aria-current={active ? "true" : undefined}
          data-tooltip={changeLabel(change)}
          onClick={() => actions.onPick(change.key)}
        >
          <span
            className={cn(
              "mt-0.5 flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[0.625rem] font-medium tabular-nums",
              numberTone(active, decision),
            )}
          >
            {change.number}
          </span>
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="flex min-w-0 items-baseline gap-1 text-[0.6875rem] text-muted-foreground">
              <span className="shrink-0">{where}</span>
              {section ? (
                <>
                  <span aria-hidden>{"·"}</span>
                  <span className="truncate">{section}</span>
                </>
              ) : null}
            </span>
            <Revised change={change} updating={session.updating} />
          </span>
        </button>
        <Status change={change} decision={decision} />
      </div>
      {pageWords(change) ? null : (
        <div className="mt-1 pl-6">
          <SourceDiff before={change.beforeSource} after={change.afterSource} />
        </div>
      )}
      {original ? <Original change={change} id={originalId} /> : null}
      <Notes notes={notes} onShowNote={actions.onShowNote} />
      {active ? (
        <div className="mt-1 flex flex-wrap items-center gap-0.5 pl-5">
          <ReviewDecisions
            change={change}
            decision={decision}
            reapply={session.target.kind === "turn" && decision === "revert"}
            busy={session.pending !== null}
            pressing={session.pending === change.key ? pressing : null}
            onAccept={() => actions.onDecide(change.key, "accept")}
            onRevert={() => actions.onDecide(change.key, "revert")}
            onComment={() => actions.onComment(change.key)}
          />
          {hasOriginal(change) ? (
            <OriginalToggle
              change={change}
              shown={session.showOriginal}
              controls={original ? originalId : undefined}
              onToggle={actions.onToggleOriginal}
            />
          ) : null}
        </div>
      ) : null}
      {composer ? <div className="mt-1.5 pl-6">{composer}</div> : null}
    </li>
  );
}

function fileGroups(session: ReviewSession): FileGroup[] {
  const groups = new Map<string, FileGroup>();
  for (const change of session.changes) {
    const group = groups.get(change.fileKey) ?? {
      key: change.fileKey,
      path: change.path,
      file: session.files.find((file) => file.key === change.fileKey) ?? null,
      changes: [],
    };
    group.changes.push(change);
    groups.set(change.fileKey, group);
  }
  return [...groups.values()];
}

function sectionOf(change: ReviewChange, file: ReviewFile | null): string | null {
  const after = change.afterLines && file?.after ? { text: file.after, line: change.afterLines[0] } : null;
  const before = change.beforeLines && file?.before ? { text: file.before, line: change.beforeLines[0] } : null;
  const at = after ?? before;
  return at ? sectionHeading(change.path, at.text, at.line) : null;
}

function ReviewFileSection({
  projectId,
  group,
  collapsed,
  onToggle,
  children,
}: Readonly<{ projectId: string; group: FileGroup; collapsed: boolean; onToggle: () => void; children: ReactNode }>) {
  const bodyId = useId();
  const file = { path: group.path, change: group.file?.change ?? "modified", added: group.file?.added ?? null, removed: group.file?.removed ?? null };
  return (
    <section aria-label={group.path} data-review-file={group.path}>
      <DiffFileHeader
        projectId={projectId}
        file={file}
        openable={file.change !== "deleted" && projectRelative(file.path)}
        collapsed={collapsed}
        bodyId={bodyId}
        onToggle={onToggle}
      />
      {collapsed ? null : (
        <ul id={bodyId} aria-label={group.path} className="border-b">
          {children}
        </ul>
      )}
    </section>
  );
}

function Elsewhere({ session, onShow }: Readonly<{ session: ReviewSession; onShow: (entry: ElsewhereChange) => void }>) {
  const { t } = useTranslation(["annotations"]);
  if (session.elsewhereState === "idle") return null;
  return (
    <section aria-label={t(($) => $.annotations.review.groups.elsewhere)}>
      <h3 className="sticky top-0 z-10 flex h-8 items-center border-b bg-background px-3 text-xs font-medium text-muted-foreground">
        {t(($) => $.annotations.review.groups.elsewhere)}
      </h3>
      {session.elsewhereState === "running" ? (
        <div className="px-2.5 py-1.5 text-xs">
          <Shimmer label={t(($) => $.annotations.review.elsewhereRunning)} />
        </div>
      ) : null}
      {session.elsewhereState === "done" && session.elsewhere.length === 0 ? (
        <Quiet>{t(($) => $.annotations.review.elsewhereNone)}</Quiet>
      ) : null}
      <ul>
        {session.elsewhere.map((entry) => (
          <li key={entry.key}>
            <button
              type="button"
              className="w-full space-y-0.5 px-3 py-1.5 text-left hover:bg-accent/50 focus-visible:bg-focus focus-visible:text-focus-foreground"
              onClick={() => onShow(entry)}
            >
              <span className="block text-[0.6875rem] text-muted-foreground">{t(($) => $.annotations.review.page, { page: entry.page })}</span>
              <WordDiff removed={entry.removedText} added={entry.addedText} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ScopeLabel({ children }: Readonly<{ children: ReactNode }>) {
  return <span className="max-w-40 shrink-0 truncate px-1 text-xs font-medium">{children}</span>;
}

function TurnScope({
  target,
  turns,
  onOpenTurn,
}: Readonly<{
  target: Extract<ReviewTarget, { kind: "turn" }>;
  turns: readonly ConversationTurn[];
  onOpenTurn?: (request: OpenTurnReview) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const label = useTurnLabel();
  const reviewable = turns.filter((turn) => turn.files.some((file) => !file.build && typesetSource(file.path)));
  const turn = reviewable.find((entry) => entry.snapshotId === target.snapshotId);
  if (!turn) return <ScopeLabel>{t(($) => $.annotations.review.thisTurn)}</ScopeLabel>;
  if (reviewable.length < 2) return <ScopeLabel>{label(reviewable, turn)}</ScopeLabel>;
  return (
    <TurnPicker
      turns={reviewable}
      turn={turn}
      selection={reviewable[0] === turn ? LATEST : { mode: "pinned", snapshotId: turn.snapshotId }}
      onSelect={(selection) => {
        const next = selection.mode === "latest" ? reviewable[0] : reviewable.find((entry) => entry.snapshotId === selection.snapshotId);
        if (!next || next.snapshotId === target.snapshotId) return;
        onOpenTurn?.({
          kind: "turn",
          projectId: target.projectId,
          snapshotId: next.snapshotId,
          files: next.files,
          conversation: target.conversation,
        });
      }}
    />
  );
}

function lineTotal(groups: readonly FileGroup[], side: "added" | "removed"): number | null {
  let total: number | null = null;
  for (const group of groups) {
    const lines = group.file?.[side] ?? null;
    if (lines !== null) total = (total ?? 0) + lines;
  }
  return total;
}

function Counts({ session }: Readonly<{ session: ReviewSession }>) {
  const { t } = useTranslation(["annotations"]);
  const verdicts = session.changes.map((change) => reviewDecisionOf(session, change));
  const accepted = verdicts.filter((verdict) => verdict === "accept").length;
  const reverted = verdicts.filter((verdict) => verdict === "revert").length;
  const open = verdicts.length - accepted - reverted;
  const chips: { id: string; count: number; label: string; variant: BadgeVariant }[] = [
    { id: "open", count: open, label: t(($) => $.annotations.review.counts.open, { count: open }), variant: "outline" },
    { id: "accepted", count: accepted, label: t(($) => $.annotations.review.counts.accepted, { count: accepted }), variant: "success" },
    { id: "reverted", count: reverted, label: t(($) => $.annotations.review.counts.reverted, { count: reverted }), variant: "muted" },
  ];
  return (
    <span data-testid="review-counts" className="ml-auto flex min-w-0 items-center gap-1 overflow-hidden">
      {chips
        .filter((chip) => chip.count > 0)
        .map((chip) => (
          <Badge key={chip.id} size="sm" variant={chip.variant} className="tabular-nums">
            {chip.label}
          </Badge>
        ))}
    </span>
  );
}

function actionControl(
  id: string,
  label: string,
  icon: typeof CheckCheck,
  foldOrder: number,
  button: { tooltip?: string; keys?: string; disabled?: boolean; className?: string; trailing?: boolean; onSelect: () => void },
): ToolbarControl {
  const Icon = icon;
  const node = (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className={cn("gap-1", button.className)}
      aria-keyshortcuts={button.keys}
      disabled={button.disabled}
      onClick={button.onSelect}
    >
      {button.trailing ? null : <Icon aria-hidden />}
      {label}
      {button.trailing ? <Icon aria-hidden /> : null}
    </Button>
  );
  return {
    id,
    width: labelWidth(label) + ICON_ROOM,
    foldOrder,
    render: () => (button.tooltip ? <Tooltip label={button.tooltip}>{node}</Tooltip> : node),
    renderMenu: () => (
      <ToolbarMenuItem icon={icon} label={label} keys={button.keys} disabled={button.disabled} onSelect={button.onSelect} />
    ),
  };
}

function ReviewToolbar({ session, groups, actions }: Readonly<{ session: ReviewSession; groups: readonly FileGroup[]; actions: ReviewPanelActions }>) {
  const { t } = useTranslation(["annotations", "shell"]);
  const busy = session.pending !== null;
  const acceptable = decidableAll(session, "accept").length > 0;
  const revertible = decidableAll(session, "revert").length > 0;
  const controls: ToolbarControl[] = [
    actionControl("previous", t(($) => $.annotations.review.previousButton), ChevronLeft, 1, {
      tooltip: t(($) => $.annotations.review.previous),
      keys: "K",
      onSelect: () => actions.onStep(-1),
    }),
    actionControl("next", t(($) => $.annotations.review.nextButton), ChevronRight, 2, {
      tooltip: t(($) => $.annotations.review.next),
      keys: "J",
      trailing: true,
      onSelect: () => actions.onStep(1),
    }),
    actionControl("accept-all", t(($) => $.annotations.review.acceptAll), CheckCheck, 4, {
      disabled: busy || !acceptable,
      className: "ml-auto",
      onSelect: () => actions.onDecideAll("accept"),
    }),
    actionControl("revert-all", t(($) => $.annotations.review.revertAll), Undo2, 3, {
      disabled: busy || !revertible,
      onSelect: () => actions.onDecideAll("revert"),
    }),
  ];
  return (
    <div data-testid="review-toolbar">
      <div className="flex h-8 min-w-0 items-center gap-2 border-b px-2">
        {session.target.kind === "turn" ? (
          <TurnScope target={session.target} turns={actions.turns ?? NO_TURNS} onOpenTurn={actions.onOpenTurn} />
        ) : (
          <ScopeLabel>{t(($) => $.annotations.review.round, { number: session.target.generation })}</ScopeLabel>
        )}
        <DiffStat added={lineTotal(groups, "added")} removed={lineTotal(groups, "removed")} className="text-[0.6875rem]" />
        <Counts session={session} />
        <InfoHint label={t(($) => $.annotations.review.keysLabel)}>{t(($) => $.annotations.review.keys.hint)}</InfoHint>
      </div>
      <div className="flex h-8 min-w-0 items-center px-1">
        <ToolbarOverflow controls={controls} label={t(($) => $.shell.toolbar.moreActions)} showAllUntilMeasured />
      </div>
    </div>
  );
}

export function FeedbackStrip({
  session,
  annotations,
  applying,
  onSend,
  onApply,
}: Readonly<{
  session: ReviewSession;
  annotations: readonly PdfAnnotation[];
  applying: boolean;
  onSend: () => void;
  onApply?: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const { reverted, comments, notes } = feedbackCounts(session, annotations);
  const parts = [
    reverted > 0 ? t(($) => $.annotations.review.feedbackParts.reverted, { count: reverted }) : null,
    comments > 0 ? t(($) => $.annotations.review.feedbackParts.comments, { count: comments }) : null,
    notes > 0 ? t(($) => $.annotations.review.feedbackParts.notes, { count: notes }) : null,
  ].filter((part): part is string => part !== null);
  const writes = taskApplyCounts(session);
  let applyLabel = t(($) => $.annotations.review.apply, { count: writes.changes });
  if (writes.files > 0 && writes.changes === 0) {
    applyLabel = t(($) => $.annotations.review.applyFiles, { count: writes.files });
  } else if (writes.files > 0) {
    applyLabel = t(($) => $.annotations.review.applyWith, {
      changes: t(($) => $.annotations.review.applyParts.changes, { count: writes.changes }),
      files: t(($) => $.annotations.review.applyParts.files, { count: writes.files }),
    });
  }
  const send: AttachedNoticeAction = { id: "send", label: t(($) => $.annotations.review.feedback), variant: "primary", onSelect: onSend };
  const apply: AttachedNoticeAction[] = onApply
    ? [
        {
          id: "apply",
          label: applyLabel,
          variant: "outline",
          disabled: applying || writes.changes + writes.files === 0,
          onSelect: onApply,
        },
      ]
    : [];
  return (
    <AttachedNoticeStack
      placement="separate"
      className="min-w-0 flex-1"
      items={[
        {
          id: "review-feedback",
          group: "attention",
          tone: "neutral",
          icon: Send,
          title: t(($) => $.annotations.review.feedbackTitle),
          description: parts.length > 0 ? formatList(parts, { type: "conjunction" }) : t(($) => $.annotations.review.feedbackParts.decisions),
          actions: [...apply, send],
          busy: applying,
          testId: "review-feedback",
        },
      ]}
    />
  );
}

export function PdfReviewPanel({
  id,
  session,
  annotations,
  composer,
  fill,
  applying,
  pressing,
  ...actions
}: Readonly<
  {
    id: string;
    session: ReviewSession;
    annotations: readonly PdfAnnotation[];
    composer: { key: string; node: ReactNode } | null;
    fill: boolean;
    applying: boolean;
    pressing: ReviewDecisionKind | null;
  } & ReviewPanelActions
>) {
  const { t } = useTranslation(["annotations"]);
  const panelRef = useRef<HTMLDivElement>(null);
  const tooltips = useDelegatedTooltips(panelRef);
  const [folded, setFolded] = useState<Readonly<Record<string, boolean>>>({});
  const groups = useMemo(() => fileGroups(session), [session]);
  const sections = useMemo(() => {
    const found = new Map<string, string | null>();
    for (const group of groups) for (const change of group.changes) found.set(change.key, sectionOf(change, group.file));
    return found;
  }, [groups]);
  const { activeKey } = session;
  const activeFile = session.changes.find((change) => change.key === activeKey)?.fileKey ?? null;
  useEffect(() => {
    void activeKey;
    if (activeFile) setFolded((current) => (current[activeFile] ? { ...current, [activeFile]: false } : current));
  }, [activeKey, activeFile]);
  const ready = session.phase === "ready";
  const listed = ready && session.changes.length > 0;
  const title = listed
    ? t(($) => $.annotations.review.titleCount, { n: session.changes.length })
    : t(($) => $.annotations.review.title);
  return (
    <FloatingSidePanel
      id={id}
      open
      side="left"
      docked
      icon={<FileDiff />}
      title={title}
      className={fill ? "border-r-0" : undefined}
      headerActions={
        <Button variant="ghost" size="xs" onClick={actions.onEnd}>
          {t(($) => $.annotations.review.end)}
        </Button>
      }
      toolbar={listed ? <ReviewToolbar session={session} groups={groups} actions={actions} /> : undefined}
      bodyClassName="px-0 pb-2 pt-0"
      footer={
        listed ? (
          <FeedbackStrip
            session={session}
            annotations={annotations}
            applying={applying}
            onSend={actions.onSend}
            onApply={actions.onApply}
          />
        ) : undefined
      }
    >
      <div ref={panelRef}>
        <PhaseLine session={session} />
        <Failure session={session} />
        <ReviewNotices session={session} />
        {ready
          ? groups.map((group) => (
              <ReviewFileSection
                key={group.key}
                projectId={session.target.projectId}
                group={group}
                collapsed={folded[group.key] === true}
                onToggle={() => setFolded((current) => ({ ...current, [group.key]: !current[group.key] }))}
              >
                {group.changes.map((change) => (
                  <ChangeRow
                    key={change.key}
                    session={session}
                    change={change}
                    active={session.activeKey === change.key}
                    section={sections.get(change.key) ?? null}
                    notes={linkedNotes(change, annotations)}
                    pressing={pressing}
                    composer={composer?.key === change.key ? composer.node : null}
                    actions={actions}
                  />
                ))}
              </ReviewFileSection>
            ))
          : null}
        {ready ? <Elsewhere session={session} onShow={actions.onShowElsewhere} /> : null}
        {listed && actions.onApply ? <Quiet>{t(($) => $.annotations.review.applyHint)}</Quiet> : null}
        {tooltips}
      </div>
    </FloatingSidePanel>
  );
}
