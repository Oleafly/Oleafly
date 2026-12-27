import {
  type ActionProblem,
  commandLine,
  type CommandLineProblem,
  type CommandStep,
  commandOn,
  fillTemplate,
  fingerprint,
  type FlatAction,
  flatAction,
  isCommandStep,
  needsApproval,
  needsSelection,
  type Question,
  questionsOf,
  showArgv,
  startsPrograms,
  type Step,
  valuesRunAsCode,
} from "@oleafly/actions";
import { focusEditor } from "@/components/editor/cm/controller";
import { appModalCoordinator } from "@/components/ui/use-modal-accessibility";
import { i18n } from "@/i18n";
import { decodeAppError, describeError } from "@/lib/app-error";
import { countUse } from "@/lib/app-usage";
import { flushOpenFilesToDisk, refreshOpenFilesFromDisk } from "@/lib/external-file-changes";
import { logError } from "@/lib/log";
import { readFileContent } from "@/lib/tauri";
import { toast } from "@/lib/toast";
import { folderIsRestricted, useFolderAccessStore } from "@/store/folder-access";
import { useFilesStore } from "@/store/files";
import { runAppCommand } from "./app-commands";
import { type ApprovalReason, askForTrust, askToRun, closeAllAsks, showResult } from "./ask";
import { environmentOf, runContext, type RunContext, stepFolder, valuesFor } from "./context";
import { actionFileStamp, type ActionFolders, actionFolders, runActionStep, type StepFolderRequest, type StepResult, stopActionRun } from "./ipc";
import { type Placement, putText, runAssistantStep, runSnippetStep } from "./editor-steps";
import { lowerRunShield, raiseKeyShield } from "./key-shield";
import { type ActionRun, addRun, lastManualRun, patchRun, patchStep, type Runnable, runningRun, type RunOptions, type RunState, type RunStep, runsOf, useRunStore } from "./runs";
import { sayProgress, sayResult } from "./run-toast";
import { StepLog } from "./step-log";
import { stepSummary } from "./step-text";
import { actionsReady, approveAction, findAction, recordActionUse, useActionStore } from "./store";
import { approvalKey } from "./store-engine";
import { currentSystem } from "./system";

/** An action nobody watches must not run forever. */
const AUTOMATIC_LIMIT_SECONDS = 600;
/** A run shorter than this only speaks at the end. */
const PROGRESS_DELAY_MS = 500;
const STOP_AGAIN_MS = 300;

let runNumber = 0;
const stopping = new Set<string>();
/** The content a guarded step last ran with, by project, action, step and file. */
const stamps = new Map<string, string>();

const quiet = (options: RunOptions) => options.trigger !== undefined && options.trigger !== "manual";

function approvalReason(action: Runnable, { steps, confirm }: FlatAction, options: RunOptions): ApprovalReason | null {
  if (!needsApproval(steps)) return null;
  if (options.once) return null;
  const { approvals, state } = useActionStore.getState();
  // Steps typed in the editor are the user's own. An action they reuse may not be.
  const typed = options.draft === true && !action.steps.some((step) => step.kind === "action");
  if (!typed && approvals[approvalKey(action.id)] !== fingerprint(steps, currentSystem())) return action.source === "project" ? "project" : "changed";
  if (confirm) return "confirm";
  if (valuesRunAsCode(steps, currentSystem())) return "values";
  return state.askAlways ? "always" : null;
}

const CAN_REMEMBER: ReadonlySet<ApprovalReason> = new Set(["project", "changed"]);
export const canRemember = (reason: ApprovalReason): boolean => CAN_REMEMBER.has(reason);

let known: { projectId: string; folders: Promise<ActionFolders> } | null = null;

/** Asked for once per project. Then a dialog opens in the same moment as the key that asked for it. */
export function prepareRuns(projectId: string): Promise<ActionFolders> {
  if (known?.projectId === projectId) return known.folders;
  const folders = actionFolders(projectId);
  known = { projectId, folders };
  folders.catch(() => {
    known = null;
  });
  return folders;
}

async function trusted(projectId: string, name: string, options: RunOptions): Promise<boolean> {
  if (!folderIsRestricted(useFolderAccessStore.getState(), projectId)) return true;
  if (quiet(options)) return false;
  raiseKeyShield();
  const agreed = await askForTrust(name);
  if (agreed) raiseKeyShield();
  return agreed;
}

/** Runs an action, asking first for whatever it needs. Resolves when it has ended. */
export async function runAction(action: Runnable, options: RunOptions = {}): Promise<RunState | null> {
  const runner = await prepareRun(action, options).finally(lowerRunShield);
  if (!quiet(options)) returnToEditor();
  return runner ? runner.start() : null;
}

/** The dialog may have been opened from something that is gone by now, such as the command palette. */
function returnToEditor(): void {
  const back = () => {
    if (document.activeElement === document.body && appModalCoordinator.size() === 0) focusEditor();
  };
  back();
  // A dialog that was just answered is still going.
  setTimeout(back, 0);
}

async function prepareRun(action: Runnable, options: RunOptions): Promise<Runner | null> {
  await actionsReady();
  const { projectId } = useFilesStore.getState();
  if (!projectId) return null;
  const running = runningRun(action.id);
  if (running) {
    if (!quiet(options)) {
      toast.infoUnique(`action:${action.id}`, i18n.t(($) => $.automation.run.alreadyRunning, { name: action.name }), {
        label: i18n.t(($) => $.automation.run.stop),
        onClick: () => stopRun(running.id),
      });
    }
    return null;
  }
  const flat = flatAction(action, findAction);
  const { steps } = flat;
  if (steps.length === 0) {
    toast.info(i18n.t(($) => $.automation.run.noSteps, { name: action.name }));
    return null;
  }
  const questions = questionsOf(steps, currentSystem());
  const reason = approvalReason(action, flat, options);
  if (quiet(options) && (questions.length > 0 || reason !== null)) {
    offerReview(action, reason);
    return null;
  }
  if (questions.length > 0 || reason !== null) raiseKeyShield();
  if (startsPrograms(steps) && !(await trusted(projectId, action.name, options))) return null;
  const folders = await prepareRuns(projectId).catch((error: unknown) => {
    if (!quiet(options)) toast.error(describeError(error));
    void logError("find the action folders", error);
    return null;
  });
  if (!folders || useFilesStore.getState().projectId !== projectId) return null;
  const context = runContext(projectId, folders);
  if (needsSelection(steps, currentSystem()) && !context.spot?.text) {
    if (!quiet(options)) toast.info(i18n.t(($) => $.automation.run.selectFirst, { name: action.name }));
    return null;
  }
  let answers: Record<string, string> = {};
  if (questions.length > 0 || reason !== null) {
    const answer = await askToRun({ action: { ...action, labels: flat.labels }, steps, questions, context, reason, answers: rememberedAnswers(action.id, questions) });
    if (!answer || useFilesStore.getState().projectId !== projectId) return null;
    answers = answer.answers;
    lastAnswers.set(action.id, answers);
    if (reason && canRemember(reason) && answer.remember) {
      await approveAction(action.id, fingerprint(steps, currentSystem())).catch((error: unknown) => {
        void logError("remember an approved action", error);
        toast.error(i18n.t(($) => $.automation.run.notRemembered));
      });
    }
  }
  if (!quiet(options) && !options.once && !options.draft) recordActionUse(action.id);
  countUse(quiet(options) ? "actions.automatic" : "actions.run");
  return new Runner(action, steps, questions, answers, context, options);
}

const lastAnswers = new Map<string, Record<string, string>>();

function rememberedAnswers(id: string, questions: readonly Question[]): Record<string, string> {
  const known = lastAnswers.get(id) ?? {};
  return Object.fromEntries(
    questions.map(({ number, fallback, options }) => {
      const value = known[number];
      return [number, value !== undefined && (options.length === 0 || options.includes(value)) ? value : fallback];
    }),
  );
}

function offerReview(action: Runnable, reason: ApprovalReason | null): void {
  if (reason !== "changed" && reason !== "project") return;
  toast.infoUnique(`action-review:${action.id}`, i18n.t(($) => $.automation.run.waitsForReview, { name: action.name }), {
    label: i18n.t(($) => $.automation.run.review),
    onClick: () => void runAction(action),
  });
}

/** Runs the same thing again, with the changes made to the action since. */
export function runAgain({ action, options }: ActionRun): Promise<RunState | null> {
  const typed = options.once === true || options.draft === true;
  return runAction((typed ? undefined : findAction(action.id)) ?? action, typed ? options : {});
}

export function runLastAgain(): Promise<RunState | null> {
  const run = lastManualRun();
  if (run) return runAgain(run);
  toast.info(i18n.t(($) => $.automation.run.nothingYet));
  return Promise.resolve(null);
}

/** Runs a command that was typed, without saving it anywhere. */
export function runOnce(steps: Step[], name: string): Promise<RunState | null> {
  return runAction({ id: `once:${name}`, name, icon: "terminal", steps, labels: {}, confirm: false, source: "mine" }, { once: true });
}

export function stopRun(id: string): void {
  stopping.add(id);
  const send = () => {
    if (useRunStore.getState().runs.find((run) => run.id === id)?.state !== "running") {
      clearInterval(timer);
      return;
    }
    stopActionRun(id).catch((error: unknown) => void logError("stop an action", error));
  };
  // A program that is only just starting doesn't hear the first request.
  const timer = setInterval(send, STOP_AGAIN_MS);
  send();
}

export function stopProjectRuns(projectId: string | null): void {
  known = null;
  for (const run of runsOf(projectId)) if (run.state === "running") stopRun(run.id);
  closeAllAsks();
}

/** A step that ended its run early, with the reason to show. */
class StepFailure extends Error {}

class Stopped extends Error {}

interface StepReport {
  state: "ok" | "failed" | "skipped" | "stopped";
  code?: number | null;
  note?: string;
}

interface FileGuard {
  key: string;
  stamp: string;
  unchanged: boolean;
  note: string;
}

class Runner {
  private readonly id = `run-${Date.now().toString(36)}-${(runNumber++).toString(36)}`;
  private wroteFiles = false;
  private flushed = false;
  private saysProgress = false;
  /** What the steps of a reused action share: whether its file changed, and whether all went well. */
  private readonly groups = new Map<number, FileGuard & { failed: boolean }>();

  constructor(
    private readonly action: Runnable,
    private readonly steps: readonly Step[],
    private readonly questions: readonly Question[],
    private readonly answers: Record<string, string>,
    private readonly context: RunContext,
    private readonly options: RunOptions,
  ) {}

  async start(): Promise<RunState> {
    const { action, steps, context, options } = this;
    addRun({
      id: this.id,
      actionId: action.id,
      action,
      options,
      projectId: context.projectId,
      projectFolder: context.folders.project,
      trigger: options.trigger ?? "manual",
      state: "running",
      startedAt: Date.now(),
      endedAt: 0,
      steps: steps.map(
        (step): RunStep => ({ kind: step.kind, label: stepSummary(step), isCommand: false, state: "waiting", folder: "", startedAt: 0, endedAt: 0, code: null, note: "", log: new StepLog() }),
      ),
    });
    // The action editor shows a run of its own steps right there.
    const slow = quiet(options) || options.draft
      ? undefined
      : setTimeout(() => {
          this.saysProgress = true;
          this.progress();
        }, PROGRESS_DELAY_MS);
    let state: RunState = "ok";
    try {
      state = await this.runSteps();
    } catch (error) {
      void logError("run an action", error);
      state = "failed";
    } finally {
      clearTimeout(slow);
      stopping.delete(this.id);
      patchRun(this.id, () => ({ state, endedAt: Date.now() }));
      this.refresh();
    }
    const run = this.run();
    if (run && !options.draft) sayResult(run, steps, !quiet(options));
    return state;
  }

  private run(): ActionRun | undefined {
    return useRunStore.getState().runs.find((run) => run.id === this.id);
  }

  private progress(): void {
    const run = this.saysProgress ? this.run() : undefined;
    if (run) sayProgress(run, () => stopRun(run.id));
  }

  private async runSteps(): Promise<RunState> {
    let result: RunState = "ok";
    for (const [index, step] of this.steps.entries()) {
      patchStep(this.id, index, { state: "running", startedAt: Date.now() });
      this.progress();
      const report = await this.runStep(step, index).catch((error: unknown) => this.failure(error));
      patchStep(this.id, index, { ...report, endedAt: Date.now() });
      if (report.state === "stopped") return "stopped";
      this.endGroups(step, index, report.state === "failed");
      if (report.state !== "failed") continue;
      const mayFail = isCommandStep(step) && step.keepGoing;
      // A checker may end with an error. A program that never ran is a failure all the same.
      if (!mayFail || report.code === undefined) result = "failed";
      if (!mayFail) break;
    }
    return result;
  }

  private failure(error: unknown): StepReport {
    if (error instanceof Stopped) return { state: "stopped", note: "" };
    if (!(error instanceof StepFailure) && !decodeAppError(error)) void logError("run an action step", error);
    return { state: "failed", note: error instanceof StepFailure ? error.message : describeError(error) };
  }

  private checkGoing(): void {
    if (stopping.has(this.id) || useFilesStore.getState().projectId !== this.context.projectId) throw new Stopped();
  }

  private async runStep(step: Step, index: number): Promise<StepReport> {
    this.checkGoing();
    for (const { id, onlyIf } of step.under ?? []) {
      const group = this.groups.get(id) ?? { ...(await this.guard(onlyIf, `group ${id}`)), failed: false };
      this.groups.set(id, group);
      if (group.unchanged) return { state: "skipped", note: group.note };
    }
    const guard = step.onlyIf === undefined ? null : await this.guard(step.onlyIf, String(index));
    if (guard?.unchanged) return { state: "skipped", note: guard.note };
    const report = await this.perform(step, index);
    this.checkGoing();
    if (guard && report.state === "ok") stamps.set(guard.key, guard.stamp);
    return report;
  }

  /** The next step may be the first one after a reused action. Then the file it looked at counts as done. */
  private endGroups(step: Step, index: number, failed: boolean): void {
    const next = new Set((this.steps[index + 1]?.under ?? []).map(({ id }) => id));
    for (const { id } of step.under ?? []) {
      const group = this.groups.get(id);
      if (!group) continue;
      group.failed ||= failed;
      if (!next.has(id) && !group.failed && !group.unchanged) stamps.set(group.key, group.stamp);
    }
  }

  private async guard(template: string, place: string): Promise<FileGuard> {
    const path = fillTemplate(template, this.values("project")).trim();
    const stamp = path ? await actionFileStamp(this.context.projectId, path) : null;
    const key = [this.context.projectId, this.action.id, place, path].join("\n");
    const missing = i18n.t(($) => $.automation.run.fileMissing, { file: path });
    const same = i18n.t(($) => $.automation.run.fileSame, { file: path });
    return { key, stamp: stamp ?? "", unchanged: stamp === null || stamps.get(key) === stamp, note: stamp === null ? missing : same };
  }

  private values(folder: CommandStep["folder"]) {
    return valuesFor(folder, this.context, this.answers, this.questions);
  }

  private async perform(step: Step, index: number): Promise<StepReport> {
    switch (step.kind) {
      case "program":
      case "script":
        return this.runCommand(step, index);
      case "app": {
        this.refresh();
        const failure = await runAppCommand(step.command, this.context.projectId, () => stopping.has(this.id));
        if (failure !== null) throw new StepFailure(failure);
        this.flushed = false;
        return { state: "ok" };
      }
      case "snippet": {
        const failure = await runSnippetStep(step.snippet);
        if (failure !== null) throw new StepFailure(failure);
        this.flushed = false;
        return { state: "ok" };
      }
      case "assistant": {
        const failure = await runAssistantStep(fillTemplate(step.prompt, this.values("project")));
        if (failure !== null) throw new StepFailure(failure);
        return { state: "ok" };
      }
      case "action":
        throw new StepFailure(i18n.t(($) => $.automation.run.missingAction, { name: findAction(step.action)?.name ?? step.action.replace(/^project:/u, "") }));
    }
  }

  /** Files changed on disk by a program show up in the editor. */
  private refresh(): void {
    if (!this.wroteFiles) return;
    this.wroteFiles = false;
    refreshOpenFilesFromDisk(this.context.projectId);
  }

  private argv(command: string, folder: CommandStep["folder"], empty: "refuse" | "allow"): string[] {
    const line = commandLine(command, this.values(folder));
    if (line.ok) return line.argv;
    if (line.problem === "empty" && empty === "allow") return [];
    throw new StepFailure(commandProblem(line.problem, line.detail));
  }

  private async runCommand(step: CommandStep, index: number): Promise<StepReport> {
    if (!this.flushed) {
      await flushOpenFilesToDisk(this.context.projectId, "action");
      this.flushed = true;
      this.checkGoing();
    }
    const folder = stepFolder(step.folder, this.context);
    const argv = step.kind === "program" ? this.argv(commandOn(step, currentSystem()), step.folder, "refuse") : this.argv(step.args, step.folder, "allow");
    const label = step.kind === "program" ? showArgv(argv) : `${stepSummary(step)}${argv.length > 0 ? ` ${showArgv(argv)}` : ""}`;
    patchStep(this.id, index, { label, folder, isCommand: step.kind === "program" });
    if (step.output === "terminal" && step.kind === "program") return this.openInTerminal(argv, folder, step.folder === "build");
    const target = this.outputFile(step);
    const log = this.log(index);
    const capture = step.output === "popup" || step.output === "replace" || step.output === "insert" || step.output === "file" || step.output === "clipboard";
    this.wroteFiles = true;
    const result = await runActionStep(
      {
        projectId: this.context.projectId,
        runId: this.id,
        start: step.kind === "program" ? { kind: "program", argv } : { kind: "script", language: step.language, code: step.code, args: argv },
        folder: this.folderRequest(step),
        ...(step.input === "none" ? {} : { stdin: await this.input(step) }),
        env: environmentOf(this.values(step.folder)),
        capture,
        detached: step.kind === "program" && step.detached,
        ...(quiet(this.options) ? { limitSeconds: AUTOMATIC_LIMIT_SECONDS } : {}),
      },
      (event) => {
        if (event.event === "skipped") log.skip(event.bytes);
        // Text that goes somewhere else would only show twice.
        else if (!(capture && event.stream === "stdout")) log.append(event.text, event.stream === "stderr" ? "err" : "out");
      },
    );
    const report = this.report(result);
    if (report.state === "ok" && capture) return { ...report, ...(await this.deliver(step, result, target)) };
    if (report.state === "failed" && capture && result.stdout) log.append(result.stdout, "out");
    return report;
  }

  private log(index: number): StepLog {
    return this.run()?.steps[index]?.log ?? new StepLog();
  }

  private outputFile(step: CommandStep): string {
    if (step.output !== "file") return "";
    const path = fillTemplate(step.outputFile ?? "", this.values("project")).trim();
    if (!path) throw new StepFailure(i18n.t(($) => $.automation.run.noOutputFile));
    return path;
  }

  private folderRequest(step: CommandStep): StepFolderRequest {
    if (step.folder === "file") return { kind: "file", path: this.context.spot?.path ?? this.context.mainDoc };
    return { kind: step.folder };
  }

  private input(step: CommandStep): string | Promise<string> {
    if (step.input === "selection") return this.context.spot?.text ?? "";
    const path = this.context.spot?.path;
    if (!path) throw new StepFailure(i18n.t(($) => $.automation.run.noOpenFile));
    // Everything typed is on disk by now, and an earlier step may have changed the file there.
    return readFileContent(this.context.projectId, path);
  }

  private report(result: StepResult): StepReport {
    switch (result.outcome) {
      case "stopped":
        throw new Stopped();
      case "timedOut":
        throw new StepFailure(i18n.t(($) => $.automation.run.tookTooLong, { count: AUTOMATIC_LIMIT_SECONDS / 60 }));
      case "started":
        return { state: "ok", note: i18n.t(($) => $.automation.run.started) };
      case "finished":
        if (result.code === 0) return { state: "ok", code: 0 };
        return {
          state: "failed",
          code: result.code,
          note: result.code === null ? i18n.t(($) => $.automation.run.endedBySystem) : i18n.t(($) => $.automation.run.exitCode, { code: result.code }),
        };
    }
  }

  private async deliver(step: CommandStep, result: StepResult, file: string): Promise<Pick<StepReport, "state" | "note">> {
    if (result.tooLong || result.stdout === null) throw new StepFailure(i18n.t(($) => $.automation.run.tooMuchOutput));
    // Programs end their output with a line break that the text itself doesn't have.
    const text = result.stdout.replace(/\r\n?/gu, "\n").replace(/\n$/u, "");
    this.checkGoing();
    if (step.output === "popup") {
      showResult({ name: this.action.name, icon: this.action.icon, text, note: "" });
      return { state: "ok", note: text ? "" : i18n.t(($) => $.automation.run.printedNothing) };
    }
    if (step.output === "file") {
      await useFilesStore.getState().writeProjectFile(this.context.projectId, file, text ? `${text}\n` : "");
      return { state: "ok", note: i18n.t(($) => $.automation.run.savedTo, { file }) };
    }
    if (!text) return { state: "ok", note: i18n.t(($) => $.automation.run.printedNothing) };
    if (step.output === "clipboard") {
      const { writeClipboardText } = await import("@/lib/clipboard");
      await writeClipboardText(text);
      return { state: "ok", note: i18n.t(($) => $.automation.run.copied) };
    }
    const { spot } = this.context;
    const replacement = spot?.text.endsWith("\n") ? `${text}\n` : text;
    const placed: Placement = step.output === "replace" ? putText(replacement, spot, "replace") : putText(text, spot, "insert");
    this.flushed = false;
    if (placed === "placed") return { state: "ok", note: step.output === "replace" ? i18n.t(($) => $.automation.run.replaced) : i18n.t(($) => $.automation.run.inserted) };
    const note = placed === "changed" ? i18n.t(($) => $.automation.run.textChanged) : i18n.t(($) => $.automation.run.noPlace);
    showResult({ name: this.action.name, icon: this.action.icon, text, note });
    return { state: "ok", note };
  }

  private async openInTerminal(argv: readonly string[], folder: string, inBuildFolder: boolean): Promise<StepReport> {
    const { openTerminalWith } = await import("@/lib/terminal-launch");
    const [command, ...args] = argv;
    await openTerminalWith({ title: this.action.name, command, args, ...(folder ? { cwd: folder, ...(inBuildFolder ? { inBuildFolder } : {}) } : {}) });
    return { state: "ok", note: i18n.t(($) => $.automation.run.inTerminal) };
  }
}

export function commandProblem(problem: CommandLineProblem, detail: string): string {
  switch (problem) {
    case "empty":
      return i18n.t(($) => $.automation.problems.empty);
    case "unclosed-quote":
      return i18n.t(($) => $.automation.problems.quote);
    case "unknown-variable":
      return i18n.t(($) => $.automation.problems.variable, { name: detail });
    case "no-files":
      return i18n.t(($) => $.automation.problems.noFiles, { pattern: detail });
    case "too-long":
      return i18n.t(($) => $.automation.problems.tooLong);
  }
}

export function fileProblem(problem: ActionProblem): string {
  switch (problem.code) {
    case "json":
      return i18n.t(($) => $.automation.problems.json);
    case "not-actions":
      return i18n.t(($) => $.automation.problems.notActions);
    case "too-many":
      return i18n.t(($) => $.automation.problems.tooMany);
    case "bad-action":
      return i18n.t(($) => $.automation.problems.badAction, { name: problem.action ?? "" });
    case "duplicate":
      return i18n.t(($) => $.automation.problems.duplicate, { name: problem.action ?? "" });
  }
}
