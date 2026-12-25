import { projectPath, resolvedLinks } from "@oleafly/actions";
import { ChevronDown, ChevronRight, RotateCcw, Square } from "lucide-react";
import { Fragment, memo, type ReactNode, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format-bytes";
import { formatNumber } from "@/lib/intl";
import { openProjectLocation } from "@/lib/open-location";
import { cn } from "@/lib/utils";
import { useFilesStore } from "@/store/files";
import { StateIcon } from "./icons";
import type { ActionRun, RunStep } from "./runs";
import type { LogLine } from "./step-log";

const again = (run: ActionRun) => void import("./runner").then((runner) => runner.runAgain(run));
const stop = (run: ActionRun) => void import("./runner").then((runner) => runner.stopRun(run.id));

export function useDuration(ms: number): string {
  const { t } = useTranslation(["automation"]);
  if (ms < 60_000) return t(($) => $.automation.output.seconds, { value: formatNumber(Math.max(0, ms) / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });
  return t(($) => $.automation.output.minutes, { minutes: Math.floor(ms / 60_000), seconds: Math.round((ms % 60_000) / 1000) });
}

interface Places {
  folder: string;
  projectFolder: string;
  files: ReadonlySet<string>;
}

function LineText({ text, places }: Readonly<{ text: string; places: Places }>) {
  const links = resolvedLinks(text, (path) => projectPath(path, places.projectFolder, places.folder, places.files));
  if (links.length === 0) return text;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const { from, to, path, line } of links) {
    parts.push(text.slice(at, from));
    parts.push(
      <button
        key={from}
        type="button"
        onClick={() => void openProjectLocation({ path, line })}
        className="rounded-sm underline decoration-dotted underline-offset-2 hover:bg-primary/10 hover:decoration-solid"
      >
        {text.slice(from, to)}
      </button>,
    );
    at = to;
  }
  parts.push(text.slice(at));
  return parts;
}

const Block = memo(function Block({ lines, places }: Readonly<{ lines: readonly LogLine[]; places: Places }>) {
  return (
    <div className="[contain-intrinsic-size:auto_3200px] [content-visibility:auto]">
      {lines.map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: printed lines never move
        <p key={index} className={cn("min-h-[1lh] whitespace-pre-wrap break-words", line.stream === "err" ? "text-amber-800 dark:text-amber-300" : "text-foreground/80")}>
          <LineText text={line.text} places={places} />
        </p>
      ))}
    </div>
  );
});

export function StepOutput({ step, run }: Readonly<{ step: RunStep; run: ActionRun }>) {
  const { t } = useTranslation(["automation"]);
  const log = useSyncExternalStore(step.log.subscribe, step.log.getSnapshot);
  const tree = useFilesStore((state) => state.tree);
  const places = useMemo<Places>(
    () => ({ folder: step.folder, projectFolder: run.projectFolder, files: new Set(tree.map((entry) => entry.path)) }),
    [run.projectFolder, step.folder, tree],
  );
  return (
    <div className="select-text font-mono text-xs leading-relaxed">
      {log.droppedLines > 0 ? <p className="text-muted-foreground">{t(($) => $.automation.output.earlierLines, { count: log.droppedLines })}</p> : null}
      {log.blocks.map((lines, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: blocks only grow at the end
        <Fragment key={index}>
          {index === log.skippedAt ? <p className="text-muted-foreground">{t(($) => $.automation.output.skipped, { size: formatBytes(log.skippedBytes) })}</p> : null}
          <Block lines={lines} places={places} />
        </Fragment>
      ))}
      {step.note ? <p className={cn("font-sans", step.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{step.note}</p> : null}
    </div>
  );
}

function StepRow({ step, run, last }: Readonly<{ step: RunStep; run: ActionRun; last: boolean }>) {
  const { t } = useTranslation(["automation"]);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const duration = useDuration(step.endedAt - step.startedAt);
  const started = step.state !== "waiting";
  const open = started && (chosen ?? (step.state === "running" || step.state === "failed" || last));
  const status: Partial<Record<RunStep["state"], string>> = {
    ok: duration,
    failed: duration,
    skipped: t(($) => $.automation.output.skippedStep),
    stopped: t(($) => $.automation.output.stopped),
  };
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        disabled={!started}
        onClick={() => setChosen(!open)}
        className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-[0.8125rem] leading-5 hover:bg-accent focus-visible:bg-focus focus-visible:text-focus-foreground disabled:hover:bg-transparent [&>:not(:nth-child(2))]:h-5"
      >
        <StateIcon state={step.state} />
        <span className={cn("min-w-0", open ? "select-text break-words" : "truncate", step.isCommand && "font-mono text-xs leading-5", started && step.state !== "skipped" ? "font-medium" : "text-muted-foreground")}>{step.label}</span>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{status[step.state]}</span>
        <Chevron aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", !started && "invisible")} />
      </button>
      {open ? (
        <div className="ml-[1.375rem] py-1 pl-2 pr-2">
          <StepOutput step={step} run={run} />
        </div>
      ) : null}
    </li>
  );
}

export function RunSteps({ run }: Readonly<{ run: ActionRun }>) {
  return (
    <ol className="space-y-0.5">
      {run.steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a run's steps never move
        <StepRow key={index} step={step} run={run} last={index === run.steps.length - 1} />
      ))}
    </ol>
  );
}

export function RunStatus({ run }: Readonly<{ run: ActionRun }>) {
  const { t } = useTranslation(["automation"]);
  const duration = useDuration(run.endedAt - run.startedAt);
  switch (run.state) {
    case "running":
      return (
        <span className="text-muted-foreground">
          {t(($) => $.automation.output.stepOf, { step: Math.max(1, run.steps.findIndex((step) => step.state === "running") + 1), total: run.steps.length })}
        </span>
      );
    case "ok":
      return <span className="text-emerald-700 dark:text-emerald-400">{t(($) => $.automation.output.finished, { duration })}</span>;
    case "stopped":
      return <span className="text-muted-foreground">{t(($) => $.automation.output.stopped)}</span>;
    case "failed":
      return <span className="text-destructive">{t(($) => $.automation.output.failedAt, { step: run.steps.map((step) => step.state).lastIndexOf("failed") + 1 })}</span>;
  }
}

export function RunButton({ run }: Readonly<{ run: ActionRun }>) {
  const { t } = useTranslation(["automation"]);
  return run.state === "running" ? (
    <Button type="button" variant="ghost" size="compact" onClick={() => stop(run)}>
      <Square aria-hidden />
      {t(($) => $.automation.run.stop)}
    </Button>
  ) : (
    <Button type="button" variant="ghost" size="compact" onClick={() => again(run)}>
      <RotateCcw aria-hidden />
      {t(($) => $.automation.run.again)}
    </Button>
  );
}
