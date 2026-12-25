import type { ActionRecord, ActionTrigger, StepKind } from "@oleafly/actions";
import { create } from "zustand";
import type { StepLog } from "./step-log";

export type StepState = "waiting" | "running" | "ok" | "failed" | "skipped" | "stopped";
export type RunState = "running" | "ok" | "failed" | "stopped";

export interface RunStep {
  kind: StepKind;
  /** The command as it ran, or what the step does. */
  label: string;
  /** Has the exact command, so it reads as one. */
  isCommand: boolean;
  state: StepState;
  /** Where the step ran, seen from the project. Printed paths start there. */
  folder: string;
  startedAt: number;
  endedAt: number;
  code: number | null;
  /** Why it failed, or what else the user should know. */
  note: string;
  log: StepLog;
}

/** What the runner needs of an action. */
export type Runnable = Pick<ActionRecord, "id" | "name" | "icon" | "steps" | "labels" | "confirm" | "source">;

export interface RunOptions {
  trigger?: ActionTrigger;
  /** Steps as they are in the action editor, not saved yet. */
  draft?: boolean;
  /** A command that no action holds. */
  once?: boolean;
}

export interface ActionRun {
  id: string;
  actionId: string;
  action: Runnable;
  options: RunOptions;
  projectId: string;
  projectFolder: string;
  trigger: ActionTrigger;
  state: RunState;
  startedAt: number;
  endedAt: number;
  steps: readonly RunStep[];
}

const MAX_RUNS = 40;

interface RunStore {
  /** Newest first. */
  runs: readonly ActionRun[];
  /** The run the output pane shows. Null follows the newest. */
  shown: string | null;
  /** The run the small card shows. */
  card: string | null;
}

export const useRunStore = create<RunStore>(() => ({ runs: [], shown: null, card: null }));

export const runsOf = (projectId: string | null): readonly ActionRun[] => useRunStore.getState().runs.filter((run) => run.projectId === projectId);

export function addRun(run: ActionRun): void {
  useRunStore.setState(({ runs }) => {
    const kept = runs.filter((entry, index) => entry.state === "running" || index < MAX_RUNS - 1);
    return { runs: [run, ...kept], shown: run.id };
  });
}

export function patchRun(id: string, change: (run: ActionRun) => Partial<ActionRun>): void {
  useRunStore.setState(({ runs }) => ({ runs: runs.map((run) => (run.id === id ? { ...run, ...change(run) } : run)) }));
}

export function patchStep(id: string, index: number, patch: Partial<RunStep>): void {
  patchRun(id, (run) => ({ steps: run.steps.map((step, at) => (at === index ? { ...step, ...patch } : step)) }));
}

export const runningRun = (actionId: string): ActionRun | undefined => useRunStore.getState().runs.find((run) => run.actionId === actionId && run.state === "running");

export const lastManualRun = (runs: readonly ActionRun[] = useRunStore.getState().runs): ActionRun | undefined => runs.find((run) => run.trigger === "manual");

export const useRunning = (): boolean => useRunStore((state) => state.runs.some((run) => run.state === "running"));

export const showRun = (id: string | null): void => useRunStore.setState({ shown: id });
export const closeRunCard = (): void => useRunStore.setState({ card: null });

export function clearRuns(projectId: string | null): void {
  useRunStore.setState(({ runs }) => ({ runs: runs.filter((run) => run.state === "running" || run.projectId !== projectId), shown: null, card: null }));
}

/** Everything a run printed, for the clipboard or the assistant. */
export function runText(run: ActionRun): string {
  return run.steps
    .filter((step) => step.state !== "waiting")
    .map((step) => [step.isCommand ? `> ${step.label}` : step.label, step.log.text(), step.note].filter(Boolean).join("\n"))
    .join("\n\n");
}
