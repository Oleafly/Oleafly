import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TurnAction } from "@/components/ai/turns/turn-review-store";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { i18n } from "@/i18n";
import type { TurnFileState } from "@/lib/agent-turns";
import { cn } from "@/lib/utils";

const WAITING = "cursor-not-allowed opacity-50";

export function fileActionFor(undoable: boolean, commit: string | undefined, state: TurnFileState): TurnAction | null {
  if (!undoable || commit || state === "edited") return null;
  return state === "undone" ? "redo" : "undo";
}

export function fileActionText(action: TurnAction, path: string): { label: string; name: string } {
  return action === "undo"
    ? { label: i18n.t(($) => $.annotations.turn.revert), name: i18n.t(($) => $.annotations.turn.revertFile, { path }) }
    : { label: i18n.t(($) => $.annotations.turn.reapply), name: i18n.t(($) => $.annotations.turn.reapplyFile, { path }) };
}

function revertTooltip(waiting: boolean, iconOnly: boolean, label: string, wait: string): string | undefined {
  if (waiting) return wait;
  return iconOnly ? label : undefined;
}

export function RevertButton({
  label,
  name,
  variant,
  icon: Icon,
  waitId,
  held,
  pendingHere,
  iconOnly = false,
  className,
  onRun,
}: Readonly<{
  label: string;
  name?: string;
  variant: "secondary" | "ghost";
  icon?: LucideIcon;
  waitId: string | null;
  held: boolean;
  pendingHere: boolean;
  iconOnly?: boolean;
  className?: string;
  onRun: () => void;
}>) {
  const { t } = useTranslation(["annotations"]);
  const waiting = waitId !== null;
  return (
    <Button
      type="button"
      variant={variant}
      size="xs"
      disabled={!waiting && held}
      aria-busy={pendingHere || undefined}
      aria-disabled={waiting || pendingHere || undefined}
      aria-describedby={waitId ?? undefined}
      aria-label={name ?? (iconOnly ? label : undefined)}
      data-tooltip={revertTooltip(waiting, iconOnly, label, t(($) => $.annotations.turn.waitForRun))}
      className={cn(className, iconOnly && "w-6 px-0", waiting && WAITING)}
      onClick={() => {
        if (!waiting && !pendingHere) onRun();
      }}
    >
      {pendingHere ? <Spinner size="xs" /> : null}
      {!pendingHere && Icon ? <Icon aria-hidden /> : null}
      {iconOnly ? null : label}
    </Button>
  );
}
