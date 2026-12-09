import { useId, useLayoutEffect, useRef } from "react";
import { Brain } from "lucide-react";
import { useTranslation } from "react-i18next";
import { usePersistentExpansion } from "@/components/ai/activity/expansion-state";
import { holdChatAnchor } from "@/components/ai/chat-scroll";
import { Markdown } from "@/components/ui/markdown";
import { outsideCodeFences, useDisplayText } from "@/lib/display-path";
import { cn } from "@/lib/utils";
import { formatWorkDuration } from "./duration";
import { shineIcon, SweepLabel, useOnScreen } from "./LiveActivityRow";
import { WORK_BUTTON, WORK_DETAIL, WORK_LABEL, WORK_REVEAL, WorkChevron, WorkIcon } from "./work-row";
import { thoughtLine } from "./work-groups";

const FOLLOW_SLACK_PX = 4;

export function ReasoningRow({
  text,
  active = false,
  durationMs,
  expansionKey,
}: Readonly<{
  text: string;
  active?: boolean;
  durationMs?: number;
  expansionKey?: string;
}>) {
  const { t } = useTranslation(["common", "ai"]);
  const displayText = useDisplayText();
  const [open, setOpen] = usePersistentExpansion(expansionKey, false);
  const [rowRef, onScreen] = useOnScreen<HTMLButtonElement>();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const following = useRef(true);
  const bodyId = useId();

  useLayoutEffect(() => {
    void text;
    const body = bodyRef.current;
    if (active && open && body && following.current) body.scrollTop = body.scrollHeight;
  }, [text, active, open]);

  if (!active && !text.trim()) return null;

  const timed = durationMs ? t(($) => $.ai.chat.timeline.thoughtFor, { duration: formatWorkDuration(durationMs) }) : null;
  const first = thoughtLine(text);
  let label: string;
  if (active) label = t(($) => $.ai.chat.timeline.thinking);
  else if (!open && first) label = displayText(first);
  else label = timed ?? t(($) => $.ai.chat.reasoning.label);
  const animate = active && onScreen;

  return (
    <div
      data-reasoning-block
      data-reasoning-status={active ? "running" : "completed"}
      className="flex min-w-0 flex-col"
    >
      <button
        ref={active ? rowRef : undefined}
        type="button"
        aria-controls={bodyId}
        aria-expanded={open}
        onClick={(event) => {
          holdChatAnchor(event.currentTarget);
          following.current = true;
          setOpen(!open);
        }}
        className={WORK_BUTTON}
      >
        <WorkIcon icon={Brain} className={cn(active && shineIcon(animate))} />
        {active ? <SweepLabel label={label} animate={animate} /> : <span className={WORK_LABEL}>{label}</span>}
        <WorkChevron expanded={open} />
      </button>
      {open && (
        <div
          ref={bodyRef}
          id={bodyId}
          data-testid="reasoning-text"
          data-select-all-scope
          onScroll={(event) => {
            const body = event.currentTarget;
            following.current = body.scrollHeight - body.scrollTop - body.clientHeight <= FOLLOW_SLACK_PX;
          }}
          className={cn(
            WORK_DETAIL,
            WORK_REVEAL,
            "max-h-96 overflow-y-auto overflow-x-hidden break-words py-1 text-xs leading-relaxed text-muted-foreground",
          )}
        >
          <span className="whitespace-pre-wrap">{displayText(text)}</span>
        </div>
      )}
    </div>
  );
}

export function InterimTextRow({ text, streaming = false }: Readonly<{ text: string; streaming?: boolean }>) {
  const displayText = useDisplayText();
  return (
    <div data-interim-text data-select-all-scope className="min-w-0 select-text px-0.5 py-1 text-sm text-foreground/90">
      <Markdown className="chat-markdown" streaming={streaming}>
        {outsideCodeFences(text, displayText)}
      </Markdown>
    </div>
  );
}
