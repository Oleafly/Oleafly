export type ActionLanguage = "latex" | "typst" | "markdown" | "quarto" | "calepin";
export type ActionSystem = "windows" | "macos" | "linux";
export type StepFolder = "project" | "file" | "build";
export type StepInput = "none" | "selection" | "file";
export type StepOutput = "log" | "popup" | "replace" | "insert" | "file" | "clipboard" | "terminal" | "none";
export type ScriptLanguage = "python" | "shell" | "powershell" | "node" | "r";
export type ActionTrigger = "manual" | "beforeCompile" | "afterCompile" | "onSave" | "onOpen";
export type ActionSource = "mine" | "pack" | "project";

export const ACTION_LANGUAGES: readonly ActionLanguage[] = ["latex", "typst", "markdown", "quarto", "calepin"];
export const ACTION_SYSTEMS: readonly ActionSystem[] = ["windows", "macos", "linux"];
export const STEP_FOLDERS: readonly StepFolder[] = ["project", "file", "build"];
export const STEP_INPUTS: readonly StepInput[] = ["none", "selection", "file"];
export const STEP_OUTPUTS: readonly StepOutput[] = ["log", "popup", "replace", "insert", "file", "clipboard", "terminal", "none"];
export const SCRIPT_LANGUAGES: readonly ScriptLanguage[] = ["python", "shell", "powershell", "node", "r"];
export const ACTION_TRIGGERS: readonly ActionTrigger[] = ["manual", "beforeCompile", "afterCompile", "onSave", "onOpen"];

export const APP_COMMANDS = [
  "recompile",
  "recompile-from-scratch",
  "save-all",
  "show-pdf",
  "go-to-pdf",
  "open-pdf",
  "show-log",
  "format-document",
  "save-version",
] as const;
export type AppCommandId = (typeof APP_COMMANDS)[number];

/** The "only if this file changed" of a step that runs another action. It holds for all steps of that action. */
export interface StepGuard {
  id: number;
  onlyIf: string;
}

interface StepBase {
  /** Runs only when this file changed since the step last ran. */
  onlyIf?: string;
  /** Set for a run, when steps of other actions take their place in the list. Never in a file. */
  under?: readonly StepGuard[];
}

interface CommandStepBase extends StepBase {
  folder: StepFolder;
  input: StepInput;
  output: StepOutput;
  outputFile?: string;
  keepGoing: boolean;
}

export interface ProgramStep extends CommandStepBase {
  kind: "program";
  command: string;
  /** Commands that replace `command` on one system. */
  other?: Partial<Record<ActionSystem, string>>;
  /** Starts the program and goes on without waiting for it. */
  detached: boolean;
}

export interface ScriptStep extends CommandStepBase {
  kind: "script";
  language: ScriptLanguage;
  code: string;
  args: string;
}

export interface AppStep extends StepBase {
  kind: "app";
  command: AppCommandId;
}

export interface SnippetStep extends StepBase {
  kind: "snippet";
  snippet: string;
}

export interface NestedStep extends StepBase {
  kind: "action";
  action: string;
}

export interface AssistantStep extends StepBase {
  kind: "assistant";
  prompt: string;
}

export type CommandStep = ProgramStep | ScriptStep;
export type Step = CommandStep | AppStep | SnippetStep | NestedStep | AssistantStep;
export type StepKind = Step["kind"];
export const STEP_KINDS: readonly StepKind[] = ["program", "script", "app", "snippet", "action", "assistant"];

export interface Action {
  id: string;
  name: string;
  icon: string;
  group: string;
  languages: ActionLanguage[] | "any";
  steps: Step[];
  /** What each question asks, by its number. */
  labels: Record<string, string>;
  keys: string;
  slash: string;
  pinned: boolean;
  confirm: boolean;
  runs: ActionTrigger;
}

export interface ActionRecord extends Action {
  source: ActionSource;
  /** A pack action the user changed. */
  changed: boolean;
}

export type ActionProblemCode =
  | "json"
  | "not-actions"
  | "too-many"
  | "bad-action"
  | "duplicate";

export interface ActionProblem {
  code: ActionProblemCode;
  /** The action's name or position, when the problem belongs to one. */
  action?: string;
}

export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

export function isCommandStep(step: Step): step is CommandStep {
  return step.kind === "program" || step.kind === "script";
}

export function programStep(command: string, rest: Partial<Omit<ProgramStep, "kind" | "command">> = {}): ProgramStep {
  return { kind: "program", command, folder: "project", input: "none", output: "log", keepGoing: false, detached: false, ...rest };
}

export function commandOn(step: ProgramStep, system: ActionSystem): string {
  return step.other?.[system] ?? step.command;
}
