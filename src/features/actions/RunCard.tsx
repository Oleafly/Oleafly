import { ListTree, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import { ActionIcon, StateIcon } from "./icons";
import { type ActionRun, closeRunCard, showRun } from "./runs";
import { RunButton, RunStatus } from "./run-view";

const LAST_LINES = 3;
const CLOSE_AFTER_MS = 4000;

/** The end of what the failed step printed, which is where programs say what went wrong. */
function lastWords(run: ActionRun): { note: string; lines: string[] } {
  const step = run.steps.filter((entry) => entry.state === "failed").at(-1);
  if (!step) return { note: "", lines: [] };
  const lines = step.log.text().split("\n").map((line) => line.trimEnd()).filter(Boolean);
  return { note: step.note, lines: lines.slice(-LAST_LINES) };
}

export function openRunOutput(id: string | null): void {
  showRun(id);
  closeRunCard();
  useSettingsStore.getState().showActionOutput();
}

export function RunCard({ run }: Readonly<{ run: ActionRun }>) {
  const { t } = useTranslation(["automation", "common"]);
  const [held, setHeld] = useState(false);
  const showsOutput = useSettingsStore((state) => state.terminalOpen && state.dockView === "output");
  const done = run.state === "ok" || run.state === "stopped";
  useEffect(() => {
    if (showsOutput) closeRunCard();
  }, [showsOutput]);
  useEffect(() => {
    if (!done || held) return;
    const timer = setTimeout(closeRunCard, CLOSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [done, held]);
  const { note, lines } = run.state === "failed" ? lastWords(run) : { note: "", lines: [] };
  return (
    <div
      role="status"
      data-testid="action-run-card"
      data-state={run.state}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="w-[min(22rem,calc(100vw-2rem))] rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none"
    >
      <div className="flex items-center gap-2">
        <ActionIcon name={run.action.icon} className="text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{run.action.name}</span>
        <TooltipIconButton label={t(($) => $.common.actions.close)} tone="muted" onClick={closeRunCard}>
          <X className="size-4" />
        </TooltipIconButton>
      </div>
      <div className="mt-1 flex items-center gap-2 text-xs">
        <StateIcon state={run.state} />
        <RunStatus run={run} />
      </div>
      {note || lines.length > 0 ? (
        <div className="mt-2 max-h-32 select-text overflow-y-auto rounded-md bg-muted/60 px-2.5 py-1.5 text-xs">
          {note ? <p>{note}</p> : null}
          {lines.length > 0 ? <p className={cn("whitespace-pre-wrap break-words font-mono text-[0.6875rem] text-muted-foreground", note && "mt-1")}>{lines.join("\n")}</p> : null}
        </div>
      ) : null}
      <div className="mt-2 flex items-center justify-end gap-1">
        <Button type="button" variant="ghost" size="compact" onClick={() => openRunOutput(run.id)}>
          <ListTree aria-hidden />
          {t(($) => $.automation.output.show)}
        </Button>
        <RunButton run={run} />
      </div>
    </div>
  );
}
