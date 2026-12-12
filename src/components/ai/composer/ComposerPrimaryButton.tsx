import { useEffect, useState, type MouseEvent } from "react";
import { ArrowUp, ListPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { modifierKeyText } from "@/lib/keyboard";
import type { ComposerPrimaryActions } from "./contract";

const STOP_RETRY_MS = 10_000;
const STOP_LANDED_GUARD_MS = 500;

const ROUND = "size-8 shrink-0 rounded-full [&_svg]:size-3.5";

type StopPhase = "idle" | "stopping" | "again";

interface ComposerPrimaryButtonProps extends ComposerPrimaryActions {
  canSubmit: boolean;
  sendable: boolean;
  preparing?: boolean;
  onSubmit(): void;
  labels?: { send?: string; stop?: string };
}

function stopLabel(t: TFunction<["common", "ai"]>, phase: StopPhase, stopping: boolean, stop: string | undefined): string {
  if (stopping) return t(($) => $.ai.composer.stopping);
  if (phase === "again") return t(($) => $.ai.composer.stopAgain);
  return stop ?? t(($) => $.ai.composer.stop);
}

export function ComposerPrimaryButton({
  busy = false,
  onQueue,
  onSteer,
  onStop,
  stopDisabled = false,
  runKey = null,
  canSubmit,
  sendable,
  preparing = false,
  onSubmit,
  labels,
}: Readonly<ComposerPrimaryButtonProps>) {
  const { t } = useTranslation(["common", "ai"]);
  const stoppable = busy && onStop !== undefined;
  const [phase, setPhase] = useState<StopPhase>("idle");
  const [guardUntil, setGuardUntil] = useState(0);
  const [seen, setSeen] = useState({ stoppable, runKey });
  if (seen.stoppable !== stoppable || seen.runKey !== runKey) {
    setSeen({ stoppable, runKey });
    if (!stoppable || (runKey !== null && runKey !== seen.runKey)) setPhase("idle");
    if (seen.stoppable && !stoppable) setGuardUntil(Date.now() + STOP_LANDED_GUARD_MS);
  }

  useEffect(() => {
    if (phase !== "stopping") return;
    const timer = setTimeout(() => setPhase("again"), STOP_RETRY_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const guarded = () => Date.now() < guardUntil;
  const send = () => {
    if (!guarded()) onSubmit();
  };
  const queue = (event: MouseEvent<HTMLButtonElement>) => {
    if (guarded()) return;
    if (onSteer && (event.metaKey || event.ctrlKey)) onSteer();
    else onQueue?.();
  };
  const stop = () => {
    if (phase === "stopping" || stopDisabled) return;
    setPhase("stopping");
    const request: unknown = onStop?.();
    if (request instanceof Promise) request.catch(() => setPhase("idle"));
  };

  const queueLabel = t(($) => $.ai.composer.queue);
  const queueTip = onSteer
    ? `${queueLabel}\n${t(($) => $.ai.composer.steerHint, { key: modifierKeyText() })}`
    : queueLabel;
  const queueButton = (
    <Tooltip label={queueTip} side="top" bubbleClassName="whitespace-pre-line">
      <Button
        type="button"
        size="icon"
        aria-label={queueLabel}
        disabled={!sendable}
        onClick={queue}
        className={ROUND}
      >
        <ListPlus />
      </Button>
    </Tooltip>
  );

  if (stoppable) {
    const stopping = phase === "stopping" || stopDisabled;
    return (
      <div className="flex items-center gap-1">
        {onQueue && sendable && queueButton}
        <TooltipIconButton
          label={stopLabel(t, phase, stopping, labels?.stop)}
          side="top"
          variant="destructive"
          disabled={stopping}
          aria-busy={stopping || undefined}
          onClick={stop}
          className={`${ROUND} bg-destructive/90 hover:bg-destructive`}
        >
          <span aria-hidden className="size-2 rounded-[1.5px] bg-current" />
        </TooltipIconButton>
      </div>
    );
  }

  if (busy && onQueue) return queueButton;

  return (
    <TooltipIconButton
      label={labels?.send ?? t(($) => $.ai.composer.send)}
      keys="Enter"
      side="top"
      variant="default"
      disabled={busy || !canSubmit}
      aria-busy={preparing || undefined}
      onClick={send}
      className={ROUND}
    >
      <ArrowUp />
    </TooltipIconButton>
  );
}
