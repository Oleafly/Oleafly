import { Copy, Eraser, Minus, Sparkles, SquareTerminal } from "lucide-react";
import { type KeyboardEvent, type UIEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { EmptyArt } from "@/components/ui/empty-art";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { handoffToAssistant } from "@/features/assistant-handoff";
import { writeClipboardText } from "@/lib/clipboard";
import { formatTime } from "@/lib/intl";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useShortcutKey } from "@/store/shortcuts";
import { ActionIcon, StateIcon } from "./icons";
import { dismissRunToasts } from "./run-toast";
import { type ActionRun, clearRuns, runText, showRun, useRunStore } from "./runs";
import { RunButton, RunStatus, RunSteps } from "./run-view";

const ASSISTANT_TEXT = 12_000;
const NEAR_END = 24;

function RunList({ runs, shown }: Readonly<{ runs: readonly ActionRun[]; shown: string }>) {
  const { t } = useTranslation(["automation"]);
  const list = useRef<HTMLUListElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const next = step ? runs[runs.findIndex((run) => run.id === shown) + step] : undefined;
    if (!next) return;
    event.preventDefault();
    showRun(next.id);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus());
  };
  return (
    <ul ref={list} aria-label={t(($) => $.automation.output.runs)} onKeyDown={onKeyDown} className="w-56 shrink-0 space-y-0.5 overflow-y-auto border-r p-1.5 max-md:w-40">
      {runs.map((run) => {
        const current = run.id === shown;
        return (
          <li key={run.id}>
            <button
              type="button"
              aria-current={current}
              tabIndex={current ? 0 : -1}
              data-pane-focus={current ? "" : undefined}
              onClick={() => showRun(run.id)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground",
                current && "bg-primary/10 hover:bg-primary/10",
              )}
            >
              <StateIcon state={run.state} />
              <span className="min-w-0 flex-1 truncate">{run.action.name}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{formatTime(run.startedAt, { hour: "2-digit", minute: "2-digit" })}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Follows the end while output comes in, until the user scrolls up to read. */
function RunBody({ run }: Readonly<{ run: ActionRun }>) {
  const body = useRef<HTMLDivElement>(null);
  const follow = useRef(run.state === "running");
  useEffect(() => {
    if (run.state !== "running") return;
    const element = body.current;
    const inner = element?.firstElementChild;
    if (!element || !inner) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, [run.state]);
  const onScroll = ({ currentTarget }: UIEvent<HTMLDivElement>) => {
    follow.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < NEAR_END;
  };
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs focus to scroll with the keyboard
    <section ref={body} tabIndex={0} aria-label={run.action.name} onScroll={onScroll} className="min-w-0 flex-1 overflow-y-auto p-2">
      <div>
        <RunSteps run={run} />
      </div>
    </section>
  );
}

export function ActionOutput() {
  const { t } = useTranslation(["automation", "workspace"]);
  const projectId = useFilesStore((state) => state.projectId);
  const all = useRunStore((state) => state.runs);
  const shown = useRunStore((state) => state.shown);
  const paneBar = usePaneBar();
  const terminalKey = useShortcutKey("toggleTerminal");
  const visible = useSettingsStore((state) => state.terminalOpen && state.dockView === "output");
  useEffect(() => {
    if (visible) dismissRunToasts();
  }, [visible]);
  const runs = all.filter((run) => run.projectId === projectId);
  const run = runs.find((entry) => entry.id === shown) ?? runs[0];
  const settings = useSettingsStore.getState;
  const copy = () =>
    run &&
    void writeClipboardText(runText(run)).then(
      () => toast.success(t(($) => $.automation.result.copied)),
      () => toast.error(t(($) => $.automation.result.copyFailed)),
    );
  const ask = () => run && handoffToAssistant(t(($) => $.automation.output.askPrompt, { name: run.action.name, output: runText(run).slice(-ASSISTANT_TEXT) }));
  return (
    <section data-testid="action-output" aria-label={t(($) => $.automation.output.title)} className="flex h-full min-h-0 w-full flex-col bg-background">
      <div {...paneBar} className={cn("flex h-8 shrink-0 items-center gap-1 px-2", PANE_BAR_CLASS)}>
        {run ? <ActionIcon name={run.action.icon} className="size-3.5 text-muted-foreground" /> : null}
        <span className="min-w-0 truncate px-1 text-xs font-medium">{run?.action.name ?? t(($) => $.automation.output.title)}</span>
        {run ? (
          <span className="shrink-0 text-xs">
            <RunStatus run={run} />
          </span>
        ) : null}
        <span className="flex-1" />
        {run ? (
          <>
            <RunButton run={run} />
            {run.state === "failed" ? (
              <TooltipIconButton label={t(($) => $.automation.output.ask)} tone="muted" onClick={ask}>
                <Sparkles className="size-3.5" />
              </TooltipIconButton>
            ) : null}
            <TooltipIconButton label={t(($) => $.automation.output.copy)} tone="muted" onClick={copy}>
              <Copy className="size-3.5" />
            </TooltipIconButton>
            <TooltipIconButton label={t(($) => $.automation.output.clear)} tone="muted" onClick={() => clearRuns(projectId)}>
              <Eraser className="size-3.5" />
            </TooltipIconButton>
          </>
        ) : null}
        <TooltipIconButton label={t(($) => $.automation.output.terminal)} keys={terminalKey} tone="muted" onClick={() => settings().setTerminalOpen(true)}>
          <SquareTerminal className="size-3.5" />
        </TooltipIconButton>
        <TooltipIconButton label={t(($) => $.automation.output.hide)} tone="muted" onClick={() => settings().setTerminalOpen(false)}>
          <Minus className="size-3.5" />
        </TooltipIconButton>
      </div>
      {run ? (
        <div className="flex min-h-0 flex-1">
          <RunList runs={runs} shown={run.id} />
          <RunBody key={run.id} run={run} />
        </div>
      ) : (
        <div className="m-auto flex flex-col items-center gap-3 p-4 text-center text-sm text-muted-foreground">
          <EmptyArt name="actions" className="max-w-[9rem]" />
          {t(($) => $.automation.output.empty)}
        </div>
      )}
    </section>
  );
}
