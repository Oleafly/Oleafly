import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, Check, FileDiff, MessageSquarePlus, Send, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { FloatingSidePanel } from "@/components/ui/floating-side-panel";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { reviewDecisionOf } from "@/features/pdf-review/actions";
import { changeLabel, type ElsewhereChange, linkedNotes, type ReviewChange } from "@/features/pdf-review/model";
import type { ReviewSession } from "@/features/pdf-review/store";
import type { PdfAnnotation } from "@/lib/tauri";
import { cn } from "@/lib/utils";

const REMOVED = "break-words rounded-sm bg-diff-delete px-0.5 line-through decoration-destructive/70";
const ADDED = "break-words rounded-sm bg-diff-insert px-0.5";

function PhaseLine({ session }: Readonly<{ session: ReviewSession }>) {
  const { t } = useTranslation(["annotations"]);
  const task = session.target.kind === "task";
  let text: string | null = null;
  if (session.phase === "loading") text = t(($) => $.annotations.review.phase.loading);
  else if (session.phase === "compiling") text = t(($) => $.annotations.review.phase.compiling);
  else if (session.phase === "building")
    text = task ? t(($) => $.annotations.review.phase.buildingAfter) : t(($) => $.annotations.review.phase.building);
  else if (session.phase === "waiting" || session.phase === "mapping") text = t(($) => $.annotations.review.phase.mapping);
  if (!text) return null;
  return (
    <output aria-live="polite" className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
      <Spinner className="size-3.5" />
      {text}
    </output>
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
      <InlineAlert tone="warning">{text}</InlineAlert>
      {session.buildLog ? <BuildLog log={session.buildLog} /> : null}
    </div>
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

function WordDiff({ removed, added }: Readonly<{ removed: string; added: string }>) {
  return (
    <p className="flex flex-wrap items-center gap-1 text-[0.8125rem]">
      {removed ? <span className={REMOVED}>{removed}</span> : null}
      {removed && added ? <ArrowRight aria-hidden className="size-3 shrink-0 text-muted-foreground" /> : null}
      {added ? <span className={ADDED}>{added}</span> : null}
    </p>
  );
}

function SourceDiff({ before, after }: Readonly<{ before: string; after: string }>) {
  const source = [before, after].filter(Boolean).join("\n");
  if (!source) return null;
  return (
    <CodeBlock
      code={source}
      preClassName="max-h-24 overflow-hidden whitespace-pre-wrap break-words rounded-sm px-1.5 py-1 text-muted-foreground"
    >
      {before ? <span className={REMOVED}>{before}</span> : null}
      {before && after ? "\n" : null}
      {after ? <span className={ADDED}>{after}</span> : null}
    </CodeBlock>
  );
}

function Words({ change }: Readonly<{ change: ReviewChange }>) {
  const { t } = useTranslation(["annotations"]);
  const shown = change.state !== "undone";
  if (shown && (change.removedText || change.addedText)) {
    return <WordDiff removed={change.removedText} added={change.addedText} />;
  }
  if (shown && change.noWordDifference) {
    return <p className="text-xs text-muted-foreground">{t(($) => $.annotations.review.change.noWordDifference)}</p>;
  }
  return <SourceDiff before={change.beforeSource} after={change.afterSource} />;
}

function Status({ session, change }: Readonly<{ session: ReviewSession; change: ReviewChange }>) {
  const { t } = useTranslation(["annotations"]);
  const decision = reviewDecisionOf(session, change);
  const chips: string[] = [];
  if (decision === "keep") chips.push(t(($) => $.annotations.review.decision.kept));
  if (decision === "undo") chips.push(t(($) => $.annotations.review.decision.undone));
  if (!decision && change.state === "undone") chips.push(t(($) => $.annotations.review.state.undone));
  if (change.state === "edited") chips.push(t(($) => $.annotations.review.state.edited));
  if (change.whole === "added") chips.push(t(($) => $.annotations.review.change.added));
  if (change.whole === "deleted") chips.push(t(($) => $.annotations.review.change.deleted));
  if (chips.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <span key={chip} className="rounded-sm bg-muted px-1.5 py-px text-[0.6875rem] text-muted-foreground">
          {chip}
        </span>
      ))}
    </span>
  );
}

function Notes({ notes, onShowNote }: Readonly<{ notes: PdfAnnotation[]; onShowNote: (note: PdfAnnotation) => void }>) {
  const { t } = useTranslation(["annotations"]);
  if (notes.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {notes.map((note) => (
        <button
          key={note.id}
          type="button"
          className="rounded-sm bg-primary/15 px-1.5 py-px text-[0.6875rem] text-primary hover:bg-primary/25 focus-visible:bg-primary/25"
          onClick={() => onShowNote(note)}
        >
          {t(($) => $.annotations.review.note, { number: note.number })}
        </button>
      ))}
    </span>
  );
}

function RowActions({
  session,
  change,
  onDecide,
  onComment,
}: Readonly<{
  session: ReviewSession;
  change: ReviewChange;
  onDecide: (key: string, decision: "keep" | "undo") => void;
  onComment: (key: string) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const decision = reviewDecisionOf(session, change);
  const busy = session.pending !== null;
  const where = { number: change.number };
  return (
    <div className="flex items-center gap-0.5">
      <Tooltip label={t(($) => $.annotations.review.keys.keep)}>
        <Button
          variant={decision === "keep" ? "secondary" : "ghost"}
          size="xs"
          className="gap-1"
          aria-pressed={decision === "keep"}
          aria-label={t(($) => $.annotations.review.action.keep, where)}
          disabled={busy}
          onClick={() => onDecide(change.key, "keep")}
        >
          <Check className="size-3" />
          {decision === "keep" ? t(($) => $.annotations.review.decision.kept) : t(($) => $.annotations.review.decision.keep)}
        </Button>
      </Tooltip>
      <Tooltip label={t(($) => $.annotations.review.keys.undo)}>
        <Button
          variant={decision === "undo" ? "secondary" : "ghost"}
          size="xs"
          className="gap-1"
          aria-pressed={decision === "undo"}
          aria-label={t(($) => $.annotations.review.action.undo, where)}
          disabled={busy || change.state === "edited"}
          onClick={() => onDecide(change.key, "undo")}
        >
          <Undo2 className="size-3" />
          {decision === "undo" ? t(($) => $.annotations.review.decision.undone) : t(($) => $.annotations.review.decision.undo)}
        </Button>
      </Tooltip>
      <Tooltip label={t(($) => $.annotations.review.keys.comment)}>
        <Button
          variant="ghost"
          size="xs"
          className="gap-1"
          aria-label={t(($) => $.annotations.review.action.comment, where)}
          onClick={() => onComment(change.key)}
        >
          <MessageSquarePlus className="size-3" />
          {t(($) => $.annotations.review.decision.comment)}
        </Button>
      </Tooltip>
    </div>
  );
}

function ChangeRow({
  session,
  change,
  active,
  notes,
  onPick,
  onDecide,
  onComment,
  onShowNote,
  children,
}: Readonly<{
  session: ReviewSession;
  change: ReviewChange;
  active: boolean;
  notes: PdfAnnotation[];
  onPick: (key: string) => void;
  onDecide: (key: string, decision: "keep" | "undo") => void;
  onComment: (key: string) => void;
  onShowNote: (note: PdfAnnotation) => void;
  children?: ReactNode;
}>) {
  const { t } = useTranslation(["annotations"]);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!active) return;
    const row = ref.current;
    const body = row?.closest<HTMLElement>("[data-side-panel-body]");
    if (!row || !body) return;
    const top = row.offsetTop - body.offsetTop;
    if (top < body.scrollTop || top + row.offsetHeight > body.scrollTop + body.clientHeight) {
      body.scrollTo({ top: Math.max(0, top - 8) });
    }
  }, [active]);
  const where = changeLabel(change);
  const page = change.page > 0 ? t(($) => $.annotations.review.page, { page: change.page }) : null;
  return (
    <li
      ref={ref}
      data-review-change={change.key}
      className={cn("group px-3 py-2 transition-colors", active ? "bg-primary/10" : "hover:bg-accent/50")}
    >
      <button
        type="button"
        className="flex w-full min-w-0 items-start gap-2 rounded-sm text-left focus-visible:bg-focus focus-visible:text-focus-foreground"
        aria-current={active ? "true" : undefined}
        onClick={() => onPick(change.key)}
      >
        <span
          className={cn(
            "mt-0.5 flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[0.625rem] font-medium tabular-nums",
            active ? "bg-primary text-primary-foreground" : "bg-diff-insert-strong text-foreground",
          )}
        >
          {change.number}
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex min-w-0 items-baseline gap-1.5 text-xs text-muted-foreground">
            <span className="truncate font-mono">{where}</span>
            {page ? <span className="shrink-0">{page}</span> : null}
          </span>
          <Words change={change} />
        </span>
      </button>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-6">
        <Status session={session} change={change} />
        <Notes notes={notes} onShowNote={onShowNote} />
      </div>
      {active ? (
        <div className="mt-1 pl-5">
          <RowActions session={session} change={change} onDecide={onDecide} onComment={onComment} />
          {children}
        </div>
      ) : null}
    </li>
  );
}

function Elsewhere({
  session,
  onShow,
}: Readonly<{ session: ReviewSession; onShow: (entry: ElsewhereChange) => void }>) {
  const { t } = useTranslation(["annotations"]);
  if (session.elsewhereState === "idle") return null;
  return (
    <section aria-label={t(($) => $.annotations.review.groups.elsewhere)} className="border-t pt-1">
      <h3 className="px-3 py-1.5 text-xs font-medium text-muted-foreground">
        {t(($) => $.annotations.review.groups.elsewhere)}
      </h3>
      {session.elsewhereState === "running" ? (
        <p className="flex items-center gap-2 px-3 pb-2 text-xs text-muted-foreground">
          <Spinner className="size-3" />
          {t(($) => $.annotations.review.elsewhereRunning)}
        </p>
      ) : null}
      {session.elsewhereState === "done" && session.elsewhere.length === 0 ? (
        <p className="px-3 pb-2 text-xs text-muted-foreground">{t(($) => $.annotations.review.elsewhereNone)}</p>
      ) : null}
      <ul>
        {session.elsewhere.map((entry) => (
          <li key={entry.key}>
            <button
              type="button"
              className="w-full space-y-0.5 px-3 py-1.5 text-left hover:bg-accent/50 focus-visible:bg-focus focus-visible:text-focus-foreground"
              onClick={() => onShow(entry)}
            >
              <span className="block text-xs text-muted-foreground">{t(($) => $.annotations.review.page, { page: entry.page })}</span>
              <span className="flex flex-wrap items-center gap-1 text-[0.8125rem]">
                {entry.removedText ? <span className={REMOVED}>{entry.removedText}</span> : null}
                {entry.removedText && entry.addedText ? (
                  <ArrowRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                ) : null}
                {entry.addedText ? <span className={ADDED}>{entry.addedText}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ReviewFooter({
  session,
  applying,
  onSend,
  onApply,
}: Readonly<{ session: ReviewSession; applying: boolean; onSend: () => void; onApply?: () => void }>) {
  const { t } = useTranslation(["annotations"]);
  const total = session.changes.length;
  const decided = session.changes.filter((change) => reviewDecisionOf(session, change) !== null).length;
  const undone = session.changes.filter((change) => reviewDecisionOf(session, change) === "undo").length;
  return (
    <>
      <span className="text-xs text-muted-foreground">{t(($) => $.annotations.review.decided, { decided, total })}</span>
      <span className="flex items-center gap-1">
        {onApply ? (
          <Button size="xs" variant="outline" disabled={applying || undone === total} onClick={onApply}>
            {applying ? <Spinner className="size-3" /> : null}
            {t(($) => $.annotations.review.apply, { count: total - undone })}
          </Button>
        ) : null}
        <Button size="xs" className="gap-1" onClick={onSend}>
          <Send className="size-3" />
          {t(($) => $.annotations.review.feedback)}
        </Button>
      </span>
    </>
  );
}

function ReviewNotices({ session }: Readonly<{ session: ReviewSession }>) {
  const { t } = useTranslation(["annotations"]);
  if (session.phase !== "ready") return null;
  const missing =
    session.target.kind === "task" ? t(($) => $.annotations.review.beforeMissingTask) : t(($) => $.annotations.review.beforeMissing);
  return (
    <>
      {session.beforeMissing ? (
        <div className="space-y-2 px-3 py-2">
          <p className="text-xs text-muted-foreground">{missing}</p>
          {session.buildLog ? <BuildLog log={session.buildLog} /> : null}
        </div>
      ) : null}
      {session.sourceOnly ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{t(($) => $.annotations.review.sourceOnly)}</p>
      ) : null}
      {session.changes.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{t(($) => $.annotations.review.empty)}</p>
      ) : null}
    </>
  );
}

export function PdfReviewPanel({
  id,
  session,
  open,
  annotations,
  composer,
  applying,
  onClose,
  onEnd,
  onPick,
  onDecide,
  onComment,
  onShowNote,
  onShowElsewhere,
  onSend,
  onApply,
}: Readonly<{
  id: string;
  session: ReviewSession;
  open: boolean;
  annotations: readonly PdfAnnotation[];
  composer: { key: string; node: ReactNode } | null;
  applying: boolean;
  onClose: () => void;
  onEnd: () => void;
  onPick: (key: string) => void;
  onDecide: (key: string, decision: "keep" | "undo") => void;
  onComment: (key: string) => void;
  onShowNote: (note: PdfAnnotation) => void;
  onShowElsewhere: (entry: ElsewhereChange) => void;
  onSend: () => void;
  onApply?: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const onPage = (change: ReviewChange) => change.afterBoxes.length > 0 || change.beforeBoxes.length > 0;
  const placed = session.changes.filter(onPage);
  const source = session.changes.filter((change) => !onPage(change));
  const row = (change: ReviewChange) => (
    <ChangeRow
      key={change.key}
      session={session}
      change={change}
      active={session.activeKey === change.key}
      notes={linkedNotes(change, annotations)}
      onPick={onPick}
      onDecide={onDecide}
      onComment={onComment}
      onShowNote={onShowNote}
    >
      {composer?.key === change.key ? composer.node : null}
    </ChangeRow>
  );
  const ready = session.phase === "ready";
  const listed = ready && session.changes.length > 0;
  const title = listed
    ? t(($) => $.annotations.review.titleCount, { n: session.changes.length })
    : t(($) => $.annotations.review.title);
  return (
    <FloatingSidePanel
      id={id}
      open={open}
      side="left"
      width="22rem"
      solid
      icon={<FileDiff />}
      title={title}
      closeLabel={t(($) => $.annotations.review.hidePanel)}
      onClose={onClose}
      headerActions={
        <Button variant="ghost" size="xs" onClick={onEnd}>
          {t(($) => $.annotations.review.end)}
        </Button>
      }
      bodyClassName="px-0 pb-2 pt-0"
      footer={listed ? <ReviewFooter session={session} applying={applying} onSend={onSend} onApply={onApply} /> : undefined}
    >
      <PhaseLine session={session} />
      <Failure session={session} />
      <ReviewNotices session={session} />
      {placed.length > 0 ? <ul aria-label={t(($) => $.annotations.review.groups.page)}>{placed.map(row)}</ul> : null}
      {source.length > 0 ? (
        <section aria-label={t(($) => $.annotations.review.groups.source)} className="border-t pt-1">
          <h3 className="px-3 py-1.5 text-xs font-medium text-muted-foreground">
            {t(($) => $.annotations.review.groups.source)}
          </h3>
          <ul>{source.map(row)}</ul>
        </section>
      ) : null}
      {ready ? <Elsewhere session={session} onShow={onShowElsewhere} /> : null}
      {listed ? (
        <p className="px-3 pt-2 text-[0.6875rem] text-muted-foreground">{t(($) => $.annotations.review.keys.hint)}</p>
      ) : null}
    </FloatingSidePanel>
  );
}
