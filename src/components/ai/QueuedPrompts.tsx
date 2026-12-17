import { ArrowUp, ChevronDown, Paperclip, Pencil, RotateCcw, X } from "lucide-react";
import { type ComponentType, type MouseEvent, type ReactElement, memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ContractAction, QueuedPromptView, QueuedPromptsProps } from "@/components/ai/assistant-contracts";
import { announce } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { cn } from "@/lib/utils";

const FOLD_AFTER = 3;
const FOLDED_COUNT = 2;

function keepComposerFocus(event: MouseEvent) {
  event.preventDefault();
}

function LabelledAction({
  action,
  icon: Icon,
}: Readonly<{ action: ContractAction; icon: ComponentType<{ className?: string }> }>) {
  return (
    <Tooltip label={action.reason ?? action.label} suppressed={!action.disabled || !action.reason}>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={action.disabled}
        data-testid={action.testId}
        onClick={action.run}
        className="h-6 gap-1 px-1.5 text-xs"
      >
        <Icon className="size-3" />
        {action.label}
      </Button>
    </Tooltip>
  );
}

function IconAction({
  action,
  icon: Icon,
}: Readonly<{ action: ContractAction; icon: ComponentType<{ className?: string }> }>) {
  return (
    <TooltipIconButton
      label={action.label}
      tooltip={action.disabled ? action.reason : undefined}
      tone="muted"
      disabled={action.disabled}
      data-testid={action.testId}
      onClick={action.run}
      className="size-6 [&_svg]:size-3.5"
    >
      <Icon />
    </TooltipIconButton>
  );
}

function QueuedBubble({
  item,
  position,
  count,
}: Readonly<{ item: QueuedPromptView; position: number; count: number }>) {
  const { t } = useTranslation(["ai"]);
  const failed = item.state === "failed";
  return (
    <li
      data-testid={item.testId}
      data-state={item.state}
      aria-label={t(($) => $.ai.chat.queue.item, { position, count })}
      aria-posinset={position}
      aria-setsize={count}
      className="flex max-w-[80%] flex-col items-end gap-1"
    >
      <div
        className={cn(
          "max-w-full rounded-2xl border border-dashed px-3 py-2 text-sm text-muted-foreground",
          failed ? "border-destructive/60" : "border-muted-foreground/40",
        )}
      >
        {item.text ? <p dir="auto" className="line-clamp-4 whitespace-pre-wrap [overflow-wrap:anywhere] [unicode-bidi:plaintext]">{item.text}</p> : null}
        {item.attachments > 0 ? (
          <p className={cn("flex items-center gap-1 text-xs", item.text && "mt-1")}>
            <Paperclip aria-hidden className="size-3 shrink-0" />
            {t(($) => $.ai.chat.queue.attachments, { count: item.attachments })}
          </p>
        ) : null}
      </div>
      <div className="flex max-w-full flex-wrap items-center justify-end gap-0.5 text-xs text-muted-foreground">
        <span className={cn("min-w-0 truncate px-0.5", failed && "text-destructive")}>{item.status}</span>
        {item.sendNow ? <LabelledAction action={item.sendNow} icon={ArrowUp} /> : null}
        {item.retry ? <LabelledAction action={item.retry} icon={RotateCcw} /> : null}
        {item.edit ? <IconAction action={item.edit} icon={Pencil} /> : null}
        <IconAction action={item.remove} icon={X} />
      </div>
    </li>
  );
}

const QueueList = memo(function QueueList({ items }: QueuedPromptsProps) {
  const { t } = useTranslation(["ai"]);
  const [expanded, setExpanded] = useState(false);
  const count = items.length;
  const countLine = t(($) => $.ai.chat.queue.label, { count });
  useEffect(() => {
    if (count > 0) announce(countLine);
  }, [count, countLine]);
  if (count === 0) return null;
  const folds = count > FOLD_AFTER;
  const shown = folds && !expanded ? items.slice(0, FOLDED_COUNT) : items;
  return (
    <div data-testid="queued-prompts" className="flex flex-col items-end gap-2 pb-2">
      <ol aria-label={countLine} className="flex w-full flex-col items-end gap-3">
        {shown.map((item, index) => (
          <QueuedBubble key={item.id} item={item} position={index + 1} count={count} />
        ))}
      </ol>
      {folds ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={expanded}
          onMouseDown={keepComposerFocus}
          onClick={() => setExpanded((open) => !open)}
          className="gap-1 text-muted-foreground"
        >
          {expanded ? t(($) => $.ai.chat.queue.showFewer) : t(($) => $.ai.chat.queue.showAll, { count })}
          <ChevronDown
            aria-hidden
            className={cn("size-3 motion-safe:transition-transform motion-safe:duration-150", expanded && "rotate-180")}
          />
        </Button>
      ) : null}
    </div>
  );
});

export function QueuedPrompts({ items }: QueuedPromptsProps): ReactElement | null {
  if (items.length === 0) return null;
  return <QueueList items={items} />;
}
