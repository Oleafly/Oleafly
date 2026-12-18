import { Columns2, FileDiff, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { ReviewViewChoice } from "@/features/pdf-review/store";

export const REVIEW_VIEW_SWITCH = "pdf-review-view";

export function focusReviewView(fallback: HTMLElement | null) {
  const chosen = document.getElementById(REVIEW_VIEW_SWITCH)?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]');
  (chosen ?? fallback)?.focus({ preventScroll: true });
}

export function ReviewViewSwitch({
  choice,
  fits,
  compact,
  onChoose,
}: Readonly<{
  choice: ReviewViewChoice;
  fits: boolean;
  compact: boolean;
  onChoose: (choice: ReviewViewChoice) => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  return (
    <div data-testid={REVIEW_VIEW_SWITCH} data-value={choice} className="flex shrink-0">
      <SegmentedControl<ReviewViewChoice>
        id={REVIEW_VIEW_SWITCH}
        size="sm"
        iconOnly={compact}
        ariaLabel={t(($) => $.annotations.review.view.label)}
        value={choice}
        onValueChange={onChoose}
        options={[
          {
            value: "preview",
            label: t(($) => $.annotations.review.view.preview),
            icon: <FileText aria-hidden />,
            testId: "pdf-review-view-preview",
          },
          { value: "diff", label: t(($) => $.annotations.review.view.diff), icon: <FileDiff aria-hidden />, testId: "pdf-review-view-diff" },
          {
            value: "both",
            label: t(($) => $.annotations.review.view.both),
            icon: <Columns2 aria-hidden />,
            testId: "pdf-review-view-both",
            disabled: !fits,
            disabledReason: t(($) => $.annotations.review.view.narrow),
          },
        ]}
      />
    </div>
  );
}
