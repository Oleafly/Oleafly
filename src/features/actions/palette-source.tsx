import { type ActionLanguage, type ActionRecord, commandLine, commandOn, convertLegacy, isCommandStep, looksLegacy, programStep, scriptFromCommand, shellNeed, showArgv, type Step } from "@oleafly/actions";
import type { SnippetRecord } from "@oleafly/snippets";
import { Braces, Play, Plus } from "lucide-react";
import { useSyncExternalStore } from "react";
import type { PaletteAction, PaletteEntry } from "@/components/layout/palette-entry";
import { FileIcon } from "@/components/files/fileIcon";
import { FILE_PATH_ACTIONS, FILE_PATH_SHORTCUTS, filePathActionLabel } from "@/components/files/file-path-actions";
import { SnippetPreview } from "@/features/snippets/SnippetPalette";
import { insertSnippetAtCursor } from "@/features/snippets/insert-at-cursor";
import { snippetDialectForPath, snippetLanguageForPath } from "@/features/snippets/language";
import { openSnippetSettings } from "@/features/snippets/open-settings";
import { collectionName, snippetFits, snippetName, snippetText } from "@/features/snippets/records";
import { wrapsFirst } from "@/features/snippets/selection";
import type { SnippetStore } from "@/features/snippets/store";
import { i18n } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { writeClipboardText } from "@/lib/clipboard";
import { formatTime } from "@/lib/intl";
import { openProjectLocation } from "@/lib/open-location";
import { toast } from "@/lib/toast";
import type { useFilesStore } from "@/store/files";
import { preloadActionDialogs } from "./ActionHosts";
import { currentValues, refreshKnown, useKnownPrograms } from "./current-values";
import { ActionIcon, StateIcon } from "./icons";
import { searchText, usableActions } from "./library-view";
import { editActionRecord, newAction } from "./open-settings";
import { openRunOutput } from "./run-toast";
import { prepareRuns, runAction, runAgain, runOnce, stopRun } from "./runner";
import type { ActionRun, RunStep } from "./runs";
import { runText } from "./runs";
import { type ActionStore, deleteAction, saveAction } from "./store";
import { groupName, stepSummary } from "./step-text";
import { currentSystem } from "./system";

/** Runs once the palette is gone, so the editor has its focus and selection back. */
const after = (work: () => unknown) => () => {
  setTimeout(work, 0);
};

const copy = (text: string) =>
  void writeClipboardText(text).then(
    () => toast.success(i18n.t(($) => $.automation.result.copied)),
    () => toast.error(i18n.t(($) => $.automation.result.copyFailed)),
  );
const report = (work: Promise<unknown>) => void work.catch((error: unknown) => toast.error(describeError(error)));

/** For the previews, and so a run started from here doesn't have to wait. */
export function preparePalette(projectId: string): void {
  void refreshKnown();
  preloadActionDialogs();
  prepareRuns(projectId).catch(() => {});
}

function StepLines({ steps }: Readonly<{ steps: readonly Step[] }>) {
  useKnownPrograms((state) => state.folders);
  return (
    <ol className="space-y-1.5">
      {steps.map((step, index) => {
        const values = isCommandStep(step) ? currentValues(step.folder) : null;
        const line = values && step.kind === "program" ? commandLine(commandOn(step, currentSystem()), values) : null;
        const text = step.kind === "script" ? step.code : line?.ok ? showArgv(line.argv) : stepSummary(step);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: an action's steps don't move here
          <li key={index} className="flex gap-2">
            <span className="w-3 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}</span>
            <span className={isCommandStep(step) ? "min-w-0 whitespace-pre-wrap break-words font-mono text-[0.6875rem]" : "min-w-0"}>{text}</span>
          </li>
        );
      })}
    </ol>
  );
}

function ActionPreview({ record }: Readonly<{ record: ActionRecord }>) {
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium">{record.name}</div>
        <div className="text-muted-foreground">{groupName(record)}</div>
      </div>
      <StepLines steps={record.steps} />
    </div>
  );
}

function actionActions(record: ActionRecord, runs: readonly ActionRun[]): PaletteAction[] {
  const last = runs.find((run) => run.actionId === record.id);
  return [
    { id: "edit", label: i18n.t(($) => $.automation.palette.edit), run: after(() => editActionRecord(record)), closes: true },
    ...(last ? [{ id: "output", label: i18n.t(($) => $.automation.palette.lastOutput), run: after(() => openRunOutput(last.id)), closes: true }] : []),
    { id: "copy-commands", label: i18n.t(($) => $.automation.palette.copyCommands), run: () => copy(record.steps.map(stepSummary).join("\n")) },
    ...(record.source === "project"
      ? []
      : [
          {
            id: "pin",
            label: record.pinned ? i18n.t(($) => $.automation.settings.unpin) : i18n.t(($) => $.automation.settings.pin),
            run: () => report(saveAction({ ...record, pinned: !record.pinned })),
          },
        ]),
    ...(record.source === "mine" ? [{ id: "delete", label: i18n.t(($) => $.automation.palette.delete), run: () => report(deleteAction(record.id)) }] : []),
  ];
}

export function actionEntries(store: Pick<ActionStore, "records" | "state" | "useCounts">, language: ActionLanguage | null, runs: readonly ActionRun[]): PaletteEntry[] {
  const uses = store.useCounts;
  return usableActions(store, language)
    .map((record): PaletteEntry => {
      const running = runs.find((run) => run.actionId === record.id && run.state === "running");
      return {
        kind: "action",
        command: { id: `action:${record.id}`, run: after(() => (running ? stopRun(running.id) : runAction(record))) },
        label: record.name,
        search: searchText(record).toLowerCase(),
        group: i18n.t(($) => $.automation.menu.title),
        icon: running ? <StateIcon state="running" /> : <ActionIcon name={record.icon} />,
        keys: record.keys || undefined,
        hint: running ? i18n.t(($) => $.automation.run.stop) : groupName(record),
        primary: "run",
        actions: () => actionActions(record, runs),
        preview: () => <ActionPreview record={record} />,
      };
    })
    .sort((left, right) => (uses[right.command.id.slice(7)] ?? 0) - (uses[left.command.id.slice(7)] ?? 0));
}

export function snippetEntries({ library, files }: Pick<SnippetStore, "library" | "files">, activePath: string | null): PaletteEntry[] {
  const language = snippetLanguageForPath(activePath);
  const entry = (record: SnippetRecord): PaletteEntry => {
    const name = snippetName(record);
    return {
      kind: "snippet",
      command: { id: `snippet:${record.collection}:${record.id}`, run: after(() => insertSnippetAtCursor(record.id)) },
      label: name,
      search: `${name} ${record.trigger ?? ""} ${collectionName(record.collection, files)}`.toLowerCase(),
      group: i18n.t(($) => $.automation.menu.snippets),
      icon: <Braces />,
      keys: record.keys,
      alias: record.regex === null ? (record.trigger ?? undefined) : undefined,
      primary: "insert",
      actions: () => [
        { id: "copy-text", label: i18n.t(($) => $.automation.palette.copyText), run: () => copy(snippetText(record, language)) },
        { id: "edit", label: i18n.t(($) => $.automation.palette.edit), run: after(() => openSnippetSettings(record.id)), closes: true },
      ],
      preview: () => <SnippetPreview record={record} language={language} />,
    };
  };
  const dialect = snippetDialectForPath(activePath);
  return wrapsFirst(library.records.filter((record) => snippetFits(record, language, dialect))).map(entry);
}

const TAIL_LINES = 14;

function StepTail({ step }: Readonly<{ step: RunStep }>) {
  useSyncExternalStore(step.log.subscribe, step.log.getSnapshot);
  const lines = step.log.text().split("\n").filter(Boolean).slice(-TAIL_LINES);
  return (
    <li className="space-y-0.5">
      <span className="flex items-center gap-1.5">
        <StateIcon state={step.state} />
        <span className="min-w-0 truncate font-medium">{step.label}</span>
      </span>
      {lines.length > 0 ? <pre className="whitespace-pre-wrap break-words pl-5 font-mono text-[0.6875rem] text-muted-foreground">{lines.join("\n")}</pre> : null}
      {step.note ? <p className="pl-5 text-muted-foreground">{step.note}</p> : null}
    </li>
  );
}

function RunPreview({ run }: Readonly<{ run: ActionRun }>) {
  return (
    <ol className="space-y-2">
      {run.steps.map((step, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a run's steps never move
        <StepTail key={index} step={step} />
      ))}
    </ol>
  );
}

function runStateText(run: ActionRun): string {
  if (run.state === "running") return i18n.t(($) => $.automation.palette.running);
  if (run.state === "stopped") return i18n.t(($) => $.automation.output.stopped);
  return run.state === "ok" ? i18n.t(($) => $.automation.palette.worked) : i18n.t(($) => $.automation.palette.failed);
}

export function runEntries(runs: readonly ActionRun[], projectId: string | null): PaletteEntry[] {
  return runs
    .filter((run) => run.projectId === projectId)
    .map((run) => ({
      kind: "run",
      command: { id: `run:${run.id}`, run: after(() => openRunOutput(run.id)) },
      label: run.action.name,
      search: `${run.action.name} ${runStateText(run)} ${run.steps.map((step) => step.label).join(" ")}`.toLowerCase(),
      group: i18n.t(($) => $.automation.palette.log),
      icon: <StateIcon state={run.state} />,
      hint: `${runStateText(run)}, ${formatTime(run.startedAt, { hour: "2-digit", minute: "2-digit" })}`,
      primary: "open",
      actions: () => [
        run.state === "running"
          ? { id: "stop", label: i18n.t(($) => $.automation.run.stop), run: () => stopRun(run.id) }
          : { id: "again", label: i18n.t(($) => $.automation.run.again), run: after(() => runAgain(run)), closes: true },
        { id: "copy-output", label: i18n.t(($) => $.automation.output.copy), run: () => copy(runText(run)) },
      ],
      preview: () => <RunPreview run={run} />,
    }));
}

type Tree = ReturnType<typeof useFilesStore.getState>["tree"];

export function fileEntries(tree: Tree): PaletteEntry[] {
  return tree
    .filter((entry) => !entry.is_dir)
    .map(({ path }) => {
      const at = path.lastIndexOf("/");
      return {
        kind: "file",
        command: { id: `file:${path}`, run: after(() => openProjectLocation({ path })) },
        label: path.slice(at + 1),
        search: path.toLowerCase(),
        group: i18n.t(($) => $.automation.palette.files),
        icon: <FileIcon name={path} />,
        hint: at > 0 ? path.slice(0, at) : undefined,
        primary: "open",
        actions: () => FILE_PATH_SHORTCUTS.map((id) => ({ id, label: filePathActionLabel(id), run: () => FILE_PATH_ACTIONS[id](path) })),
      };
    });
}

function stepsFrom(command: string): Step[] {
  if (looksLegacy(command)) return convertLegacy(command);
  const step = programStep(command);
  const need = shellNeed(command);
  if (need?.kind === "file") return [{ ...step, command: need.command, output: "file", outputFile: need.file }];
  if (need?.kind === "steps") return need.commands.map((each) => programStep(each));
  return need ? [scriptFromCommand(step, currentSystem() === "windows" ? "powershell" : "shell")] : [step];
}

/** Only `> texcount main.tex` is a command. Enter after a search that finds nothing must not start a program. */
export const commandIn = (query: string): string | null => /^>\s*(\S.*)$/u.exec(query.trim())?.[1] ?? null;

export function onceEntries(query: string): PaletteEntry[] {
  const command = commandIn(query);
  if (!command) return [];
  const steps = stepsFrom(command);
  if (steps.length === 0) return [];
  const group = i18n.t(($) => $.automation.palette.once);
  const preview = () => <StepLines steps={steps} />;
  return [
    { kind: "once", command: { id: "once:run", run: after(() => runOnce(steps, command)) }, label: i18n.t(($) => $.automation.palette.runOnce, { command }), search: "", group, icon: <Play />, primary: "run", preview },
    { kind: "once", command: { id: "once:save", run: after(() => newAction({ steps })) }, label: i18n.t(($) => $.automation.palette.saveAs), search: "", group, icon: <Plus />, primary: "open", preview },
  ];
}
