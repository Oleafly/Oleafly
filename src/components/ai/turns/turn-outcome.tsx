import { useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/ui/inline-alert";
import type { TurnOrigin, TurnOutcome } from "./turn-review-store";

type Translate = TFunction<["annotations"]>;

function doneText(t: Translate, outcome: TurnOutcome): string {
  const count = outcome.done;
  if (outcome.scope === "changes") {
    return outcome.action === "undo"
      ? t(($) => $.annotations.turn.done.revertedChanges, { count })
      : t(($) => $.annotations.turn.done.reappliedChanges, { count });
  }
  return outcome.action === "undo"
    ? t(($) => $.annotations.turn.done.reverted, { count })
    : t(($) => $.annotations.turn.done.reapplied, { count });
}

function skipText(t: Translate, outcome: TurnOutcome): string {
  const parts: string[] = [];
  if (outcome.edited) {
    parts.push(
      outcome.scope === "changes"
        ? t(($) => $.annotations.review.editedSince)
        : t(($) => $.annotations.turn.skippedEdited),
    );
  }
  if (outcome.failedWrites) parts.push(t(($) => $.annotations.turn.skippedFailed));
  return parts.join(" ");
}

export function TurnOutcomeMessages({
  outcome,
  origin,
  className,
}: Readonly<{ outcome: TurnOutcome | null; origin: TurnOrigin; className?: string }>) {
  const { t } = useTranslation(["annotations"]);
  const own = outcome?.origin === origin ? outcome : null;
  const [shownOnMount] = useState(own);
  const live = own !== shownOnMount;
  const done = own && !own.failed && own.done > 0 ? doneText(t, own) : "";
  const skipped = own && !own.failed ? skipText(t, own) : "";
  return (
    <>
      <output aria-live="polite" className="sr-only">
        {done}
      </output>
      {skipped ? (
        <InlineAlert tone="warning" live={live} className={className}>
          {skipped}
        </InlineAlert>
      ) : null}
      {own?.failed ? (
        <InlineAlert live={live} className={className}>
          {own.action === "undo"
            ? t(($) => $.annotations.turn.revertFailed)
            : t(($) => $.annotations.turn.reapplyFailed)}
        </InlineAlert>
      ) : null}
    </>
  );
}
