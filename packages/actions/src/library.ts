import { valueAsCode } from "./command-line";
import { templateTokens, questionsIn, type Question, withQuestionNumbers } from "./template";
import { type Action, type ActionRecord, type ActionSystem, commandOn, isCommandStep, type Step, type StepGuard } from "./types";

export const MAX_NESTING = 5;
export const MAX_RUN_STEPS = 200;

export interface ActionLayers {
  packs: readonly Action[];
  mine: readonly Action[];
  project: readonly Action[];
}

/** No id in a file has a colon, so a project's action never shares an id with one of yours. */
const PROJECT_PREFIX = "project:";

/**
 * Project files can't take shortcuts, slash words, the toolbar or automatic
 * runs: a shared folder must not change what keys do or start anything.
 */
function fromProject(action: Action): ActionRecord {
  return {
    ...action,
    id: PROJECT_PREFIX + action.id,
    steps: action.steps.map((step) => (step.kind === "action" ? { ...step, action: PROJECT_PREFIX + step.action } : step)),
    group: "",
    keys: "",
    slash: "",
    pinned: false,
    runs: "manual",
    source: "project",
    changed: false,
  };
}

const fileId = (id: string) => (id.startsWith(PROJECT_PREFIX) ? id.slice(PROJECT_PREFIX.length) : id);

/** The action as its file holds it. */
export function actionForFile({ source: _source, changed: _changed, ...action }: ActionRecord): Action {
  return { ...action, id: fileId(action.id), steps: action.steps.map((step) => (step.kind === "action" ? { ...step, action: fileId(step.action) } : step)) };
}

export function actionRecords({ packs, mine, project }: ActionLayers): ActionRecord[] {
  const own = new Map(mine.map((action) => [action.id, action]));
  const packIds = new Set(packs.map((action) => action.id));
  return [
    ...packs.map((action): ActionRecord => {
      const changed = own.get(action.id);
      return { ...(changed ?? action), group: action.group, source: "pack", changed: changed !== undefined };
    }),
    ...mine.filter((action) => !packIds.has(action.id)).map((action): ActionRecord => ({ ...action, source: "mine", changed: false })),
    ...project.map(fromProject),
  ];
}

export type FindAction = (id: string) => Action | undefined;

/** An action as it runs, with the steps of the actions it runs in their place. */
export interface FlatAction {
  steps: Step[];
  labels: Record<string, string>;
  /** Asks every time, because it or an action it runs does. */
  confirm: boolean;
  /** Every other action it runs, by id. */
  reuses: ReadonlyMap<string, Action>;
}

function renumbered(step: Step, numbers: ReadonlyMap<string, string>): Step {
  if (numbers.size === 0) return step;
  const change = (template: string) => withQuestionNumbers(template, numbers);
  const guard = step.onlyIf === undefined ? {} : { onlyIf: change(step.onlyIf) };
  const file = isCommandStep(step) && step.outputFile !== undefined ? { outputFile: change(step.outputFile) } : {};
  if (step.kind === "program") {
    const other = step.other && Object.fromEntries(Object.entries(step.other).map(([system, command]) => [system, change(command)]));
    return { ...step, command: change(step.command), ...(other ? { other } : {}), ...file, ...guard };
  }
  if (step.kind === "script") return { ...step, args: change(step.args), ...file, ...guard };
  return step.kind === "assistant" ? { ...step, prompt: change(step.prompt), ...guard } : { ...step, ...guard };
}

const askedNumbers = (steps: readonly Step[]): string[] =>
  questionsIn(steps.flatMap((step) => [...stepTemplates(step, "windows"), ...(step.kind === "program" ? [step.command, ...Object.values(step.other ?? {})] : [])])).map(({ number }) => number);

/**
 * Two actions that both ask question 1 ask two questions, so a reused action
 * gets free numbers. A step whose action is missing, runs itself or is one too
 * many stays in the list, and the run fails there instead of passing over it.
 */
export function flatAction(action: Pick<Action, "id" | "steps" | "labels" | "confirm">, find: FindAction): FlatAction {
  const labels = { ...action.labels };
  const used = new Set([...askedNumbers(action.steps), ...Object.keys(labels)]);
  const reuses = new Map<string, Action>();
  let confirm = action.confirm;
  let left = MAX_RUN_STEPS;
  let guards = 0;
  const freeNumber = (wanted: string): string => {
    if (!used.has(wanted)) return wanted;
    for (let number = 1; number < 100; number += 1) if (!used.has(String(number))) return String(number);
    return wanted;
  };
  const flatten = (steps: readonly Step[], trail: readonly string[], under: readonly StepGuard[], numbers: ReadonlyMap<string, string>): Step[] =>
    steps.flatMap((written) => {
      const step = renumbered(written, numbers);
      left -= 1;
      const nested = step.kind !== "action" || left < 0 || trail.includes(step.action) || trail.length > MAX_NESTING ? undefined : find(step.action);
      if (step.kind !== "action" || !nested) return [under.length > 0 ? { ...step, under } : step];
      reuses.set(step.action, nested);
      confirm ||= nested.confirm;
      const own = new Map<string, string>();
      for (const number of askedNumbers(nested.steps)) {
        const free = freeNumber(number);
        used.add(free);
        own.set(number, free);
        if (nested.labels[number] !== undefined) labels[free] = nested.labels[number];
      }
      const guarded = step.onlyIf === undefined ? under : [...under, { id: guards++, onlyIf: step.onlyIf }];
      return flatten(nested.steps, [...trail, step.action], guarded, own);
    });
  return { steps: flatten(action.steps, [action.id], [], new Map()), labels, confirm, reuses };
}

export function stepTemplates(step: Step, system: ActionSystem): string[] {
  const guard = [...(step.onlyIf === undefined ? [] : [step.onlyIf]), ...(step.under ?? []).map(({ onlyIf }) => onlyIf)];
  if (step.kind === "program") return [commandOn(step, system), step.outputFile ?? "", ...guard];
  if (step.kind === "script") return [step.args, step.outputFile ?? "", ...guard];
  if (step.kind === "assistant") return [step.prompt, ...guard];
  return guard;
}

export function questionsOf(steps: readonly Step[], system: ActionSystem): Question[] {
  return questionsIn(steps.flatMap((step) => stepTemplates(step, system)));
}

export function needsSelection(steps: readonly Step[], system: ActionSystem): boolean {
  return steps.some(
    (step) =>
      (isCommandStep(step) && step.input === "selection") ||
      stepTemplates(step, system).some((template) => templateTokens(template).some((token) => token.kind === "variable" && token.name === "SELECTION")),
  );
}

export const startsPrograms = (steps: readonly Step[]): boolean => steps.some(isCommandStep);

/** Programs and prompts for the assistant can do things the user has to know about first. */
export const needsApproval = (steps: readonly Step[]): boolean => steps.some((step) => isCommandStep(step) || step.kind === "assistant");

/** A step that lets a value choose the program or become code can do something new each time. */
export function valuesRunAsCode(steps: readonly Step[], system: ActionSystem): boolean {
  return steps.some((step) => step.kind === "program" && valueAsCode(commandOn(step, system)));
}

/**
 * Everything that decides what a run can do on this computer, in one text.
 * An approval holds for exactly this text, so any change asks again.
 */
export function fingerprint(steps: readonly Step[], system: ActionSystem): string {
  return JSON.stringify(
    steps.flatMap((step) => {
      if (step.kind === "assistant") return [["assistant", step.prompt]];
      if (!isCommandStep(step)) return [];
      const rest = [step.folder, step.input, step.output, step.outputFile ?? ""];
      return [step.kind === "program" ? ["program", commandOn(step, system), ...rest] : ["script", step.language, step.code, step.args, ...rest]];
    }),
  );
}
