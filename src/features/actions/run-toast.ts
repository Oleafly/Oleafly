import { isCommandStep, type Step } from "@oleafly/actions";
import { i18n } from "@/i18n";
import { toast } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { type ActionRun, showRun } from "./runs";
import { durationText } from "./run-text";

const MAX_DETAIL = 200;

/** The toasts of runs that still go on, by run. */
const going = new Map<string, number>();

const outputIsOpen = () => {
  const { terminalOpen, dockView } = useSettingsStore.getState();
  return terminalOpen && dockView === "output";
};

/** One place for each action, so running it again replaces what the last run said. */
const placeOf = (run: ActionRun) => `action-run:${run.actionId}`;

function progressText({ action: { name }, steps }: ActionRun): string {
  if (steps.length === 1) return i18n.t(($) => $.automation.run.running, { name });
  const step = Math.max(1, steps.findIndex(({ state }) => state === "running") + 1);
  return i18n.t(($) => $.automation.run.runningStep, { name, step, total: steps.length });
}

/** Programs say what went wrong at the end. A reason of our own says more than that. */
function reasonOf(run: ActionRun): string {
  const step = run.steps.filter(({ state }) => state === "failed").at(-1);
  if (!step) return "";
  const last = step.code === null ? "" : (step.log.text().trimEnd().split("\n").at(-1) ?? "").trim();
  const reason = last || step.note;
  return reason.length > MAX_DETAIL ? `${reason.slice(0, MAX_DETAIL)}…` : reason;
}

function resultText(run: ActionRun): string {
  const { name } = run.action;
  if (run.state === "ok") {
    const note = run.steps.filter(({ state }) => state === "ok").at(-1)?.note ?? "";
    return `${i18n.t(($) => $.automation.run.finished, { name, duration: durationText(run.endedAt - run.startedAt) })} ${note}`.trim();
  }
  const failed = run.steps.length === 1 ? i18n.t(($) => $.automation.run.failed, { name }) : i18n.t(($) => $.automation.run.failedAt, { name, step: run.steps.map(({ state }) => state).lastIndexOf("failed") + 1 });
  return `${failed} ${reasonOf(run)}`.trim();
}

/** Oleafly's own commands, a window with the result and the terminal show for themselves that they worked. */
const worksUnseen = (steps: readonly Step[]) => steps.some((step) => isCommandStep(step) && step.output !== "popup" && step.output !== "terminal");

export function openRunOutput(id: string): void {
  showRun(id);
  useSettingsStore.getState().showActionOutput();
}

export function dismissRunToasts(): void {
  for (const id of going.values()) toast.dismiss(id);
  going.clear();
}

export function sayProgress(run: ActionRun, stop: () => void): void {
  if (outputIsOpen()) return;
  const shown = going.get(run.id);
  if (shown !== undefined) toast.update(shown, progressText(run));
  else going.set(run.id, toast.infoUnique(placeOf(run), progressText(run), { label: i18n.t(($) => $.automation.run.stop), onClick: stop }, true));
}

export function sayResult(run: ActionRun, steps: readonly Step[], watched: boolean): void {
  const shown = going.get(run.id);
  going.delete(run.id);
  const tell = run.state === "failed" || (run.state === "ok" && watched && worksUnseen(steps));
  if (!tell || outputIsOpen() || useFilesStore.getState().projectId !== run.projectId) {
    if (shown !== undefined) toast.dismiss(shown);
    return;
  }
  const show = run.state === "ok" ? toast.successUnique : toast.errorUnique;
  show(placeOf(run), resultText(run), { label: i18n.t(($) => $.automation.output.show), onClick: () => openRunOutput(run.id) });
}
