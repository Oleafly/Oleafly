import { ChevronDown, Copy, Minus, RotateCcw, Sparkles, Square, SquareTerminal, Trash2 } from "lucide-react";
import { type KeyboardEvent, type UIEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PANE_BAR_CLASS, usePaneBar } from "@/components/layout/pane-reorder";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyArt } from "@/components/ui/empty-art";
import { type GroupAction, groupControl, ToolbarGroup } from "@/components/ui/toolbar-group";
import { handoffToAssistant } from "@/features/assistant-handoff";
import { useElementColumns } from "@/hooks/use-element-columns";
import { writeClipboardText } from "@/lib/clipboard";
import { formatTime } from "@/lib/intl";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useShortcutKey } from "@/store/shortcuts";
import { StateIcon } from "./icons";
import { dismissRunToasts } from "./run-toast";
import { type ActionRun, clearRuns, runText, showRun, useRunStore } from "./runs";
import { endRun, repeatRun, RunStatus, RunSteps } from "./run-view";

const ASSISTANT_TEXT = 12_000;
const NEAR_END = 24;
/** The list needs twice this width, as in the terminal. */
const LIST_HALF_REM = 18;

const timeOf = (run: ActionRun) => formatTime(run.startedAt, { hour: "2-digit", minute: "2-digit" });

/** The terminal's buttons, for a run. */
function OutputActions({ run }: Readonly<{ run: ActionRun | undefined }>) {
  const { t } = useTranslation(["automation", "shell"]);
  const terminalKey = useShortcutKey("toggleTerminal");
  const settings = useSettingsStore.getState;
  const copy = (shown: ActionRun) =>
    void writeClipboardText(runText(shown)).then(
      () => toast.success(t(($) => $.automation.result.copied)),
      () => toast.error(t(($) => $.automation.result.copyFailed)),
    );
  const ask = (shown: ActionRun) => void handoffToAssistant(t(($) => $.automation.output.askPrompt, { name: shown.action.name, output: runText(shown).slice(-ASSISTANT_TEXT) }));
  const ofRun = (shown: ActionRun): GroupAction[] => [
    shown.state === "running"
      ? { id: "stop", icon: Square, label: t(($) => $.automation.run.stop), run: () => endRun(shown) }
      : { id: "again", icon: RotateCcw, label: t(($) => $.automation.run.again), run: () => repeatRun(shown) },
    ...(shown.state === "failed" ? [{ id: "ask", icon: Sparkles, label: t(($) => $.automation.output.ask), foldOrder: 3, run: () => ask(shown) }] : []),
    { id: "copy", icon: Copy, label: t(($) => $.automation.output.copy), foldOrder: 2, run: () => copy(shown) },
    { id: "clear", icon: Trash2, label: t(($) => $.automation.output.clear), foldOrder: 1, run: () => clearRuns(shown.projectId) },
  ];
  const actions: GroupAction[] = [
    { id: "terminal", icon: SquareTerminal, label: t(($) => $.automation.output.terminal), keys: terminalKey, run: () => settings().setTerminalOpen(true) },
    ...(run ? ofRun(run) : []),
    { id: "minimize", icon: Minus, label: t(($) => $.automation.output.hide), run: () => settings().setTerminalOpen(false) },
  ];
  return (
    <ToolbarGroup
      controls={actions.map((action) => groupControl(action, `action-output-${action.id}`))}
      label={t(($) => $.shell.toolbar.moreActions)}
      showAllUntilMeasured
      data-testid="action-output-actions"
    />
  );
}

/** The run's name in the slim header, which switches runs when there are more. */
function RunTitle({ run, runs }: Readonly<{ run: ActionRun; runs: readonly ActionRun[] }>) {
  const { t } = useTranslation(["automation"]);
  const name = (
    <>
      <StateIcon state={run.state} />
      <span className="truncate">{run.action.name}</span>
    </>
  );
  const box = "flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs text-foreground";
  return (
    <div className="flex min-w-0 max-w-[60%] items-center">
      {runs.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`${t(($) => $.automation.output.runs)}: ${run.action.name}`} className={cn(box, "transition-colors hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground data-[state=open]:bg-accent")}>
              {name}
              <ChevronDown aria-hidden className="size-3 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-72 w-56 overflow-y-auto">
            {runs.map((entry) => (
              <DropdownMenuCheckboxItem key={entry.id} checked={entry.id === run.id} onSelect={() => showRun(entry.id)}>
                <span className="min-w-0 flex-1 truncate">{entry.action.name}</span>
                <span className="ml-2 shrink-0 tabular-nums text-muted-foreground">{timeOf(entry)}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <span className={box}>{name}</span>
      )}
      <span className="shrink-0 px-1 text-xs">
        <RunStatus run={run} />
      </span>
    </div>
  );
}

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
    <ul ref={list} aria-label={t(($) => $.automation.output.runs)} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1">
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
              onKeyDown={onKeyDown}
              className={cn(
                "flex h-6 w-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs transition-colors focus-visible:bg-focus focus-visible:text-focus-foreground",
                current ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
            >
              <StateIcon state={run.state} />
              <span className="min-w-0 flex-1 truncate">{run.action.name}</span>
              <span className="shrink-0 text-[0.6875rem] tabular-nums">{timeOf(run)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** A scrolling region needs the focus to scroll with the keyboard. */
const KEYBOARD_SCROLL = { tabIndex: 0 };

/** Follows the end while output comes in, until the user scrolls up to read. */
function RunBody({ run, first }: Readonly<{ run: ActionRun; first: boolean }>) {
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
    <section ref={body} {...KEYBOARD_SCROLL} data-pane-focus={first ? "" : undefined} aria-label={run.action.name} onScroll={onScroll} className="min-w-0 flex-1 overflow-y-auto p-2">
      <div>
        <RunSteps run={run} />
      </div>
    </section>
  );
}

/** Laid out like the terminal it takes turns with: a slim header for one run, a list on the right for more. */
export function ActionOutput() {
  const { t } = useTranslation(["automation"]);
  const pane = useRef<HTMLElement>(null);
  const projectId = useFilesStore((state) => state.projectId);
  const all = useRunStore((state) => state.runs);
  const shown = useRunStore((state) => state.shown);
  const paneBar = usePaneBar();
  const wide = useElementColumns(pane, LIST_HALF_REM, 0, 2) > 1;
  const visible = useSettingsStore((state) => state.terminalOpen && state.dockView === "output");
  useEffect(() => {
    if (visible) dismissRunToasts();
  }, [visible]);
  const runs = all.filter((run) => run.projectId === projectId);
  const run = runs.find((entry) => entry.id === shown) ?? runs[0];
  const lists = wide && runs.length > 1;
  return (
    <section ref={pane} data-testid="action-output" aria-label={t(($) => $.automation.output.title)} className="flex h-full min-h-0 w-full flex-col bg-background">
      {lists ? null : (
        <div {...paneBar} data-testid="action-output-header" className={cn("flex h-8 shrink-0 items-center gap-1 px-1.5", PANE_BAR_CLASS)}>
          {run ? <RunTitle run={run} runs={runs} /> : <span className="truncate px-2 text-xs">{t(($) => $.automation.output.title)}</span>}
          <OutputActions run={run} />
        </div>
      )}
      {run ? (
        <div className="flex min-h-0 flex-1">
          <RunBody key={run.id} run={run} first={!lists} />
          {lists ? (
            <div {...paneBar} data-testid="action-output-list" className={cn("m-1.5 flex w-48 shrink-0 flex-col overflow-hidden rounded-md border border-border/70 bg-muted/10", PANE_BAR_CLASS)}>
              <div className="flex h-6 shrink-0 items-center pl-1 pr-0.5">
                <OutputActions run={run} />
              </div>
              <RunList runs={runs} shown={run.id} />
            </div>
          ) : null}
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
