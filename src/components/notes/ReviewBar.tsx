import { ArrowLeft, ArrowRight, Check, Undo2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DiffAction, DiffBar } from "@/components/editor/cm/inline-ai/DiffActionBar";

interface ReviewBarProps {
  count: number;
  index: number;
  onPrevious: () => void;
  onNext: () => void;
  onAccept: () => void;
  onReject: () => void;
  onAcceptAll: () => void;
  onRejectAll: () => void;
  onUndo?: () => void;
}

export function ReviewBar({
  count,
  index,
  onPrevious,
  onNext,
  onAccept,
  onReject,
  onAcceptAll,
  onRejectAll,
  onUndo,
}: Readonly<ReviewBarProps>) {
  const { t } = useTranslation(["notes", "editor", "common"]);
  return (
    <DiffBar className="mx-auto w-full max-w-2xl">
      {onUndo && (
        <DiffAction icon={Undo2} label={t(($) => $.notes.review.undo)} keyShortcut="Meta+Z Control+Z" onClick={onUndo} />
      )}
      {count > 1 && (
        <>
          <DiffAction label={t(($) => $.notes.review.rejectAll)} onClick={onRejectAll} />
          <DiffAction label={t(($) => $.notes.review.acceptAll)} onClick={onAcceptAll} />
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border" />
          <DiffAction
            icon={ArrowLeft}
            label={t(($) => $.editor.diff.previous)}
            tooltip={t(($) => $.editor.diff.previousChange)}
            onClick={onPrevious}
          />
          <span aria-live="polite" className="min-w-8 text-center text-[0.6875rem] tabular-nums">
            <span aria-hidden>
              {index + 1} / {count}
            </span>
            <span className="sr-only">{t(($) => $.notes.review.position, { current: index + 1, total: count })}</span>
          </span>
          <DiffAction
            icon={ArrowRight}
            label={t(($) => $.common.actions.next)}
            tooltip={t(($) => $.editor.diff.nextChange)}
            onClick={onNext}
          />
        </>
      )}
      {count > 0 && (
        <div className="ml-auto flex items-center gap-1">
          <DiffAction icon={X} label={t(($) => $.editor.inlineAi.reject)} onClick={onReject} />
          <DiffAction
            icon={Check}
            label={t(($) => $.editor.inlineAi.accept)}
            keyShortcut="Control+Enter Meta+Enter"
            primary
            onClick={onAccept}
          />
        </div>
      )}
    </DiffBar>
  );
}
