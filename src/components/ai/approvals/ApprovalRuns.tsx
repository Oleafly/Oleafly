import { Fragment } from "react";
import { TONES } from "@/components/ui/tones";
import { useDisplayText } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import type { ApprovalTextRun } from "./approval-text";

export function ApprovalRuns({ runs }: Readonly<{ runs: readonly ApprovalTextRun[] }>) {
  const displayText = useDisplayText();
  let at = 0;
  return runs.map((run) => {
    const key = at;
    at += run.text.length;
    return run.named ? (
      <span key={key} className={cn("mx-px rounded-sm px-0.5", TONES.amber.tint, TONES.amber.text)}>
        {run.named}
      </span>
    ) : (
      <Fragment key={key}>{displayText(run.text)}</Fragment>
    );
  });
}
