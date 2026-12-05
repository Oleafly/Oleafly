import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronLeft, ChevronRight, Eye, EyeOff, MessageSquarePlus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnchoredPopover, type PopoverAnchor } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import type { ReviewDecisionKind } from "@/lib/pdf-review";
import type { ReviewChange } from "@/features/pdf-review/model";

export function PdfReviewBar({
  anchor,
  contextElement,
  change,
  total,
  decision,
  busy,
  showBefore,
  before,
  composer,
  onKeep,
  onUndo,
  onComment,
  onToggleBefore,
  onStep,
  onDismiss,
}: Readonly<{
  anchor: PopoverAnchor;
  contextElement: Element | null;
  change: ReviewChange;
  total: number;
  decision: ReviewDecisionKind | null;
  busy: boolean;
  showBefore: boolean;
  before: ReactNode;
  composer: ReactNode;
  onKeep: () => void;
  onUndo: () => void;
  onComment: () => void;
  onToggleBefore: () => void;
  onStep: (direction: 1 | -1) => void;
  onDismiss: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const where = { number: change.number };
  const hold = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <AnchoredPopover
      open
      onOpenChange={(open) => {
        if (!open) onDismiss();
      }}
      onInteractOutside={(event) => {
        const target = event.target as Element | null;
        if (composer || target?.closest?.("[data-review-change], .pdf-mark, [data-page]")) event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        if (composer) event.preventDefault();
      }}
      anchor={anchor}
      contextElement={contextElement}
      side="bottom"
      align="start"
      sideOffset={6}
      hideWhenDetached
      ariaLabel={t(($) => $.annotations.review.barLabel, where)}
      className="w-auto max-w-[22rem] p-1"
      onOpenAutoFocus={(event) => {
        if (!composer) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div className="flex items-center gap-0.5">
        <Tooltip label={t(($) => $.annotations.review.previous)}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t(($) => $.annotations.review.previous)}
            onMouseDown={hold}
            onClick={() => onStep(-1)}
          >
            <ChevronLeft className="size-3.5" />
          </Button>
        </Tooltip>
        <span className="min-w-[3.5rem] text-center text-[0.6875rem] tabular-nums text-muted-foreground">
          {t(($) => $.annotations.review.position, { current: change.number, total })}
        </span>
        <Tooltip label={t(($) => $.annotations.review.next)}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={t(($) => $.annotations.review.next)}
            onMouseDown={hold}
            onClick={() => onStep(1)}
          >
            <ChevronRight className="size-3.5" />
          </Button>
        </Tooltip>
        <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
        <Tooltip label={t(($) => $.annotations.review.keys.keep)}>
          <Button
            type="button"
            size="xs"
            variant={decision === "keep" ? "secondary" : "ghost"}
            className="gap-1"
            aria-pressed={decision === "keep"}
            aria-label={t(($) => $.annotations.review.action.keep, where)}
            disabled={busy}
            onMouseDown={hold}
            onClick={onKeep}
          >
            <Check className="size-3.5" />
            {decision === "keep" ? t(($) => $.annotations.review.decision.kept) : t(($) => $.annotations.review.decision.keep)}
          </Button>
        </Tooltip>
        <Tooltip label={t(($) => $.annotations.review.keys.undo)}>
          <Button
            type="button"
            size="xs"
            variant={decision === "undo" ? "secondary" : "ghost"}
            className="gap-1"
            aria-pressed={decision === "undo"}
            aria-label={t(($) => $.annotations.review.action.undo, where)}
            disabled={busy || change.state === "edited"}
            onMouseDown={hold}
            onClick={onUndo}
          >
            <Undo2 className="size-3.5" />
            {decision === "undo" ? t(($) => $.annotations.review.decision.undone) : t(($) => $.annotations.review.decision.undo)}
          </Button>
        </Tooltip>
        <Tooltip label={t(($) => $.annotations.review.keys.comment)}>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="gap-1"
            aria-label={t(($) => $.annotations.review.action.comment, where)}
            onMouseDown={hold}
            onClick={onComment}
          >
            <MessageSquarePlus className="size-3.5" />
            {t(($) => $.annotations.review.decision.comment)}
          </Button>
        </Tooltip>
        <Tooltip label={showBefore ? t(($) => $.annotations.review.hideBefore) : t(($) => $.annotations.review.showBefore)}>
          <Button
            type="button"
            variant={showBefore ? "secondary" : "ghost"}
            size="icon"
            className="size-6"
            aria-pressed={showBefore}
            aria-label={t(($) => $.annotations.review.showBefore)}
            onMouseDown={hold}
            onClick={onToggleBefore}
          >
            {showBefore ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </Button>
        </Tooltip>
      </div>
      {showBefore ? <div className="px-1 pb-1">{before}</div> : null}
      {composer ? <div className="w-72 p-1">{composer}</div> : null}
    </AnchoredPopover>
  );
}
