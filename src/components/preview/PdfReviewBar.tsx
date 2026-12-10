import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, ChevronLeft, ChevronRight, Eye, FileDiff, MessageSquarePlus, MoreHorizontal, RotateCw, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { labelWidth, textWidth, useRootFontSize } from "@/components/ui/text-width";
import {
  CONTROL_GAP,
  DIVIDER_WIDTH,
  fitToolbar,
  ToolbarDivider,
  ToolbarMenuButton,
  ToolbarMenuItem,
} from "@/components/ui/toolbar-overflow";
import { Tooltip } from "@/components/ui/tooltip";
import type { ReviewChange } from "@/features/pdf-review/model";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import { cn } from "@/lib/utils";

const KEPT = 3;
const LEAD_CHROME = 32;
const QUIET = "gap-1";

interface ReviewDecisionsProps {
  change: Pick<ReviewChange, "number" | "state">;
  decision: ReviewDecisionKind | null;
  subject?: "change" | "annotation";
  reapply?: boolean;
  busy: boolean;
  pressing: ReviewDecisionKind | null;
  onAccept: () => void;
  onRevert: () => void;
  onComment: () => void;
}

interface BarProps extends ReviewDecisionsProps {
  change: ReviewChange;
  total: number;
  showOriginal: boolean;
  original: ((width: number) => ReactNode) | null;
  composer: ReactNode;
  onToggleOriginal: () => void;
  onStep: (direction: 1 | -1) => void;
}

function hold(event: { preventDefault: () => void }) {
  event.preventDefault();
}

function acceptLabel(t: TFunction<["annotations"]>, decision: ReviewDecisionKind | null, reapply: boolean): string {
  if (reapply) return t(($) => $.annotations.review.decision.reapply);
  return decision === "accept" ? t(($) => $.annotations.review.decision.accepted) : t(($) => $.annotations.review.decision.accept);
}

function barLabels(t: TFunction<["annotations"]>, change: ReviewChange, total: number, decision: ReviewDecisionKind | null) {
  return {
    accept: acceptLabel(t, decision, false),
    revert: decision === "revert" ? t(($) => $.annotations.review.decision.reverted) : t(($) => $.annotations.review.decision.revert),
    comment: t(($) => $.annotations.review.decision.comment),
    original: t(($) => $.annotations.review.decision.original),
    previous: t(($) => $.annotations.review.previousButton),
    next: t(($) => $.annotations.review.nextButton),
    position: t(($) => $.annotations.review.position, { current: change.number, total }),
  };
}

function decisionLabels(t: TFunction<["annotations"]>, subject: "change" | "annotation", number: number) {
  if (subject === "annotation") {
    return {
      acceptKeys: t(($) => $.annotations.review.keys.accept),
      revertKeys: t(($) => $.annotations.review.keys.reject),
      revert: t(($) => $.annotations.review.decision.reject),
      reverted: t(($) => $.annotations.review.decision.rejected),
      acceptAction: t(($) => $.annotations.panel.action.accept, { number }),
      revertAction: t(($) => $.annotations.panel.action.reject, { number }),
      commentAction: t(($) => $.annotations.panel.action.comment, { number }),
    };
  }
  return {
    acceptKeys: t(($) => $.annotations.review.keys.accept),
    revertKeys: t(($) => $.annotations.review.keys.revert),
    revert: t(($) => $.annotations.review.decision.revert),
    reverted: t(($) => $.annotations.review.decision.reverted),
    acceptAction: t(($) => $.annotations.review.action.accept, { number }),
    revertAction: t(($) => $.annotations.review.action.revert, { number }),
    commentAction: t(($) => $.annotations.review.action.comment, { number }),
  };
}

export function ReviewDecisions({
  change,
  decision,
  subject = "change",
  reapply = false,
  busy,
  pressing,
  onAccept,
  onRevert,
  onComment,
}: Readonly<ReviewDecisionsProps>) {
  const { t } = useTranslation(["annotations"]);
  const where = { number: change.number };
  const labels = decisionLabels(t, subject, change.number);
  const edited = change.state === "edited";
  const icon = (kind: ReviewDecisionKind, idle: ReactNode) => (busy && pressing === kind ? <Spinner size="xs" /> : idle);
  return (
    <>
      <Tooltip label={reapply ? t(($) => $.annotations.review.keys.reapply) : labels.acceptKeys}>
        <Button
          type="button"
          size="xs"
          variant={decision === "accept" ? "secondary" : "ghost"}
          className={QUIET}
          aria-pressed={reapply ? undefined : decision === "accept"}
          aria-label={reapply ? t(($) => $.annotations.review.action.reapply, where) : labels.acceptAction}
          aria-keyshortcuts="A"
          disabled={busy}
          onMouseDown={hold}
          onClick={onAccept}
        >
          {icon("accept", reapply ? <RotateCw /> : <Check />)}
          {acceptLabel(t, decision, reapply)}
        </Button>
      </Tooltip>
      <Tooltip label={edited ? t(($) => $.annotations.review.revertEdited) : labels.revertKeys}>
        <Button
          type="button"
          size="xs"
          variant={decision === "revert" ? "secondary" : "ghost"}
          className={cn(QUIET, edited && "cursor-not-allowed opacity-50")}
          aria-pressed={decision === "revert"}
          aria-label={labels.revertAction}
          aria-keyshortcuts="R"
          aria-disabled={edited || undefined}
          disabled={busy}
          onMouseDown={hold}
          onClick={() => {
            if (!edited) onRevert();
          }}
        >
          {icon("revert", subject === "annotation" ? <X /> : <Undo2 />)}
          {decision === "revert" ? labels.reverted : labels.revert}
        </Button>
      </Tooltip>
      <Tooltip label={t(($) => $.annotations.review.keys.comment)}>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className={QUIET}
          aria-label={labels.commentAction}
          aria-keyshortcuts="C"
          onMouseDown={hold}
          onClick={onComment}
        >
          <MessageSquarePlus />
          {t(($) => $.annotations.review.decision.comment)}
        </Button>
      </Tooltip>
    </>
  );
}

export function OriginalToggle({
  change,
  shown,
  onToggle,
  controls,
}: Readonly<{ change: ReviewChange; shown: boolean; onToggle: () => void; controls?: string }>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <Tooltip label={t(($) => $.annotations.review.keys.original)}>
      <Button
        type="button"
        size="xs"
        variant={shown ? "secondary" : "ghost"}
        className={QUIET}
        aria-pressed={shown}
        aria-controls={controls}
        aria-label={t(($) => $.annotations.review.action.original, { number: change.number })}
        aria-keyshortcuts="O"
        onMouseDown={hold}
        onClick={onToggle}
      >
        <Eye />
        {t(($) => $.annotations.review.decision.original)}
      </Button>
    </Tooltip>
  );
}

function FoldedMenu({
  folded,
  hasOriginal,
  showOriginal,
  labels,
  onToggleOriginal,
  onStep,
}: Readonly<{
  folded: ReadonlySet<string>;
  hasOriginal: boolean;
  showOriginal: boolean;
  labels: { readonly original: string; readonly previous: string; readonly next: string };
  onToggleOriginal: () => void;
  onStep: (direction: 1 | -1) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  if (folded.size === 0) return null;
  return (
    <ToolbarMenuButton
      label={t(($) => $.annotations.review.more)}
      icon={<MoreHorizontal aria-hidden className="size-4" />}
      chevron={false}
      align="end"
      className="ml-auto"
      contentClassName="min-w-48"
    >
      {hasOriginal && folded.has("original") ? (
        <ToolbarMenuItem icon={Eye} label={labels.original} keys="O" checked={showOriginal} onSelect={onToggleOriginal} />
      ) : null}
      <ToolbarMenuItem icon={ChevronLeft} label={labels.previous} keys="K" onSelect={() => onStep(-1)} />
      <ToolbarMenuItem icon={ChevronRight} label={labels.next} keys="J" onSelect={() => onStep(1)} />
    </ToolbarMenuButton>
  );
}

function BarBody({ width, ...props }: Readonly<BarProps & { width: number }>) {
  const { t } = useTranslation(["annotations"]);
  const { change, total, decision, showOriginal, original, composer } = props;
  const labels = barLabels(t, change, total, decision);
  const lead = LEAD_CHROME + textWidth(labels.position) + DIVIDER_WIDTH;
  const items = [
    { id: "accept", width: labelWidth(labels.accept) },
    { id: "revert", width: labelWidth(labels.revert) },
    { id: "comment", width: labelWidth(labels.comment) },
    ...(original ? [{ id: "original", width: labelWidth(labels.original) }] : []),
    { id: "navigate", width: DIVIDER_WIDTH + labelWidth(labels.previous) + labelWidth(labels.next) + 2 * CONTROL_GAP },
  ];
  const rem = useRootFontSize();
  const signature = `${width}|${rem}|${Object.values(labels).join("|")}|${items.length}`;
  const [trim, setTrim] = useState({ signature, count: 0 });
  const trimmed = trim.signature === signature ? trim.count : 0;
  const fitted = width > 0 ? fitToolbar(items, Math.max(0, (width * 16) / rem - lead)).visible : items.length;
  const visible = Math.max(KEPT, Math.min(items.length, fitted) - trimmed);
  const folded = new Set(items.slice(visible).map((item) => item.id));
  const rowRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || visible <= KEPT || row.scrollWidth <= row.clientWidth + 1) return;
    setTrim({ signature, count: trimmed + 1 });
  }, [signature, trimmed, visible]);

  const navigation = (
    <>
      <ToolbarDivider />
      <Tooltip label={t(($) => $.annotations.review.previous)}>
        <Button type="button" size="xs" variant="ghost" className={QUIET} aria-keyshortcuts="K" onMouseDown={hold} onClick={() => props.onStep(-1)}>
          <ChevronLeft />
          {labels.previous}
        </Button>
      </Tooltip>
      <Tooltip label={t(($) => $.annotations.review.next)}>
        <Button type="button" size="xs" variant="ghost" className={QUIET} aria-keyshortcuts="J" onMouseDown={hold} onClick={() => props.onStep(1)}>
          {labels.next}
          <ChevronRight />
        </Button>
      </Tooltip>
    </>
  );

  return (
    <div style={width > 0 ? { maxWidth: `${width}px` } : undefined}>
      <div ref={rowRef} className="flex min-w-0 items-center gap-0.5 overflow-hidden whitespace-nowrap">
        <span className="flex h-6 shrink-0 items-center gap-1.5 pl-1.5 pr-1 text-[0.6875rem] tabular-nums text-muted-foreground">
          <FileDiff aria-hidden className="size-3.5" />
          {labels.position}
        </span>
        <ToolbarDivider />
        <ReviewDecisions {...props} />
        {original && !folded.has("original") ? (
          <OriginalToggle change={change} shown={showOriginal} onToggle={props.onToggleOriginal} />
        ) : null}
        {folded.has("navigate") ? null : navigation}
        <FoldedMenu
          folded={folded}
          hasOriginal={original !== null}
          showOriginal={showOriginal}
          labels={labels}
          onToggleOriginal={props.onToggleOriginal}
          onStep={props.onStep}
        />
      </div>
      {showOriginal && original ? <div className="px-1 pb-1">{original(width - 2)}</div> : null}
      {composer ? <div className="w-80 max-w-full p-1">{composer}</div> : null}
    </div>
  );
}

export function PdfReviewBar({
  width,
  footer,
  ...props
}: Readonly<Omit<BarProps, "change"> & { change: ReviewChange | null; width: number; footer: ReactNode }>) {
  const { t } = useTranslation(["annotations"]);
  const { change } = props;
  if (!change && !footer) return null;
  return (
    <section
      data-testid="pdf-review-bar"
      aria-label={change ? t(($) => $.annotations.review.barLabel, { number: change.number }) : t(($) => $.annotations.review.feedbackTitle)}
      className="flex shrink-0 flex-col gap-1 border-t bg-background p-1"
    >
      {change ? <BarBody width={width} {...props} change={change} /> : null}
      {footer ? <div className="flex min-w-0">{footer}</div> : null}
    </section>
  );
}
