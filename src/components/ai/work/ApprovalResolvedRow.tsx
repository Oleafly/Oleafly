import { Gavel } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { ApprovalOutcome } from "./work-groups";
import { WORK_LINE } from "./work-line";
import { WORK_TRAILING, WorkIcon } from "./work-row";
import "./worklog-catalog";

const DECLINED: ReadonlySet<ApprovalOutcome> = new Set(["declined", "declinedAlways"]);

export function ApprovalResolvedRow({ outcome }: Readonly<{ outcome: ApprovalOutcome }>) {
  const { t } = useTranslation("worklog");
  return (
    <div data-testid="approval-resolved" data-approval-outcome={outcome} className={cn(WORK_LINE, "select-none")}>
      <WorkIcon icon={Gavel} className={cn(DECLINED.has(outcome) && "text-destructive")} />
      <span className="min-w-0 truncate text-muted-foreground">{t(($) => $.worklog.approval.resolved)}</span>
      <span className={WORK_TRAILING}>{t(($) => $.worklog.approval.outcome[outcome])}</span>
    </div>
  );
}
