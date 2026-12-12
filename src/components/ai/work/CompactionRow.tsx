import { useId } from "react";
import { CircleAlert, Shrink } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ToolEntry } from "@/store/chats";
import { usePersistentExpansion } from "@/components/ai/activity/expansion-state";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import { TONES } from "@/components/ui/tones";
import { useDisplayText } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import { shineIcon, SweepLabel, useOnScreen } from "./LiveActivityRow";
import { WORK_BUTTON, WORK_DETAIL, WORK_LABEL, WORK_REVEAL, WorkChevron, WorkIcon } from "./work-row";
import "./worklog-catalog";

export function CompactionRow({
  entry,
  live,
  expansionKey,
}: Readonly<{ entry: ToolEntry; live: boolean; expansionKey?: string }>) {
  const { t } = useTranslation("worklog");
  const displayText = useDisplayText();
  const [open, setOpen] = usePersistentExpansion(expansionKey, false);
  const [rowRef, onScreen] = useOnScreen<HTMLButtonElement>();
  const bodyId = useId();
  const running = live && entry.status === "running";
  const failed = entry.status === "error";
  const summary = entry.output?.trim() ?? "";
  const animate = running && onScreen;
  let label = t(($) => $.worklog.compaction.done);
  let status = "done";
  if (running) {
    label = t(($) => $.worklog.compaction.running);
    status = "running";
  } else if (failed) {
    label = t(($) => $.worklog.compaction.failed);
    status = "failed";
  }
  return (
    <div data-testid="compaction-row" data-compaction-status={status} className="flex min-w-0 flex-col">
      <button
        ref={running ? rowRef : undefined}
        type="button"
        aria-controls={summary ? bodyId : undefined}
        aria-expanded={summary ? open : undefined}
        onClick={(event) => {
          if (!summary) return;
          holdChatAnchor(event.currentTarget);
          setOpen((value) => !value);
        }}
        className={cn(WORK_BUTTON, !summary && "cursor-default")}
      >
        <WorkIcon icon={failed ? CircleAlert : Shrink} className={cn(running && shineIcon(animate), failed && TONES.amber.icon)} />
        {running ? (
          <SweepLabel label={label} animate={animate} />
        ) : (
          <span className={cn(WORK_LABEL, failed && cn("font-medium", TONES.amber.text))}>{label}</span>
        )}
        {summary && <WorkChevron expanded={open} />}
      </button>
      {open && summary && (
        <div
          id={bodyId}
          className={cn(WORK_DETAIL, WORK_REVEAL, "max-h-80 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground")}
        >
          {displayText(summary)}
        </div>
      )}
    </div>
  );
}
