import {
  type Action,
  ACTION_LANGUAGES,
  ACTION_SYSTEMS,
  ACTION_TRIGGERS,
  type ActionProblem,
  type ActionSystem,
  APP_COMMANDS,
  isOneOf,
  SCRIPT_LANGUAGES,
  type Step,
  STEP_FOLDERS,
  STEP_INPUTS,
  STEP_OUTPUTS,
} from "./types";

export const MAX_ACTIONS = 500;
export const MAX_STEPS = 50;
const MAX_TEXT = 64 * 1024;
const MAX_NAME = 120;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const ICON = /^[a-z][a-z0-9-]{0,39}$/u;
const SLASH = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/u;

type Raw = Record<string, unknown>;

function isRaw(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, limit = MAX_TEXT): string | null {
  return typeof value === "string" && value.length <= limit ? value : null;
}

function choice<T extends string>(values: readonly T[], value: unknown, fallback: T): T | null {
  if (value === undefined) return fallback;
  return isOneOf(values, value) ? value : null;
}

function commandOptions(raw: Raw) {
  const folder = choice(STEP_FOLDERS, raw.in, "project");
  const input = choice(STEP_INPUTS, raw.reads, "none");
  const output = choice(STEP_OUTPUTS, raw.output, "log");
  if (folder === null || input === null || output === null) return null;
  const outputFile = raw.outputFile === undefined ? undefined : text(raw.outputFile, 1024);
  if (outputFile === null) return null;
  return { folder, input, output, ...(outputFile === undefined ? {} : { outputFile }), keepGoing: raw.keepGoing === true };
}

function otherSystems(raw: unknown): Partial<Record<ActionSystem, string>> | null | undefined {
  if (raw === undefined) return undefined;
  if (!isRaw(raw)) return null;
  const other: Partial<Record<ActionSystem, string>> = {};
  for (const system of ACTION_SYSTEMS) {
    if (raw[system] === undefined) continue;
    const command = text(raw[system]);
    if (command === null) return null;
    other[system] = command;
  }
  return other;
}

function stepBody(raw: Raw): Step | null {
  if (raw.run !== undefined) {
    const command = text(raw.run);
    const options = commandOptions(raw);
    const other = otherSystems(raw.on);
    if (command === null || !options || other === null) return null;
    return { kind: "program", command, ...options, ...(other ? { other } : {}), detached: raw.detached === true };
  }
  if (raw.script !== undefined) {
    const code = text(raw.code);
    const args = raw.args === undefined ? "" : text(raw.args);
    const options = commandOptions(raw);
    if (!isOneOf(SCRIPT_LANGUAGES, raw.script) || code === null || args === null || !options) return null;
    return { kind: "script", language: raw.script, code, args, ...options };
  }
  if (raw.app !== undefined) return isOneOf(APP_COMMANDS, raw.app) ? { kind: "app", command: raw.app } : null;
  const named = (["snippet", "action", "assistant"] as const).find((key) => raw[key] !== undefined);
  if (!named) return null;
  const value = text(raw[named], named === "assistant" ? MAX_TEXT : MAX_NAME);
  if (value === null) return null;
  if (named === "snippet") return { kind: "snippet", snippet: value };
  if (named === "action") return { kind: "action", action: value };
  return { kind: "assistant", prompt: value };
}

function parseStep(raw: unknown): Step | null {
  if (!isRaw(raw)) return null;
  const step = stepBody(raw);
  if (!step || raw.onlyIf === undefined) return step;
  const onlyIf = text(raw.onlyIf, 1024);
  return onlyIf === null ? null : { ...step, onlyIf };
}

function parseLabels(raw: unknown): Record<string, string> | null {
  if (raw === undefined) return {};
  if (!isRaw(raw)) return null;
  const labels: Record<string, string> = {};
  for (const [number, label] of Object.entries(raw)) {
    if (!/^\d{1,2}$/u.test(number) || text(label, MAX_NAME) === null) return null;
    labels[number] = label as string;
  }
  return labels;
}

export function parseAction(raw: unknown): Action | null {
  if (!isRaw(raw)) return null;
  const id = text(raw.id, 80);
  const name = text(raw.name, MAX_NAME)?.trim();
  if (!id || !ID.test(id) || !name || !Array.isArray(raw.steps) || raw.steps.length > MAX_STEPS) return null;
  const steps = raw.steps.map(parseStep);
  const labels = parseLabels(raw.labels);
  const runs = choice(ACTION_TRIGGERS, raw.runs, "manual");
  if (steps.includes(null) || labels === null || runs === null) return null;
  const languages =
    raw.languages === undefined || raw.languages === "any"
      ? ("any" as const)
      : Array.isArray(raw.languages)
        ? ACTION_LANGUAGES.filter((language) => (raw.languages as unknown[]).includes(language))
        : null;
  if (languages === null || languages.length === 0) return null;
  const slash = text(raw.slash, 40) ?? "";
  const icon = text(raw.icon, 40) ?? "";
  return {
    id,
    name,
    icon: ICON.test(icon) ? icon : "play",
    group: text(raw.group, MAX_NAME)?.trim() ?? "",
    languages,
    steps: steps as Step[],
    labels,
    keys: text(raw.keys, 40) ?? "",
    slash: SLASH.test(slash) ? slash : "",
    pinned: raw.pinned === true,
    confirm: raw.confirm === true,
    runs,
  };
}

export interface ParsedActionFile {
  actions: Action[];
  problems: ActionProblem[];
}

export function parseActionFile(source: string): ParsedActionFile {
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^\uFEFF/u, ""));
  } catch {
    return { actions: [], problems: [{ code: "json" }] };
  }
  const list = isRaw(value) ? value.actions : value;
  if (!Array.isArray(list)) return { actions: [], problems: [{ code: "not-actions" }] };
  const actions: Action[] = [];
  const problems: ActionProblem[] = [];
  const ids = new Set<string>();
  if (list.length > MAX_ACTIONS) problems.push({ code: "too-many" });
  list.slice(0, MAX_ACTIONS).forEach((raw: unknown, index) => {
    const action = parseAction(raw);
    const label = isRaw(raw) && typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, MAX_NAME) : String(index + 1);
    if (!action) problems.push({ code: "bad-action", action: label });
    else if (ids.has(action.id)) problems.push({ code: "duplicate", action: label });
    else {
      ids.add(action.id);
      actions.push(action);
    }
  });
  return { actions, problems };
}

function writtenOptions(step: Extract<Step, { kind: "program" | "script" }>): Raw {
  return {
    ...(step.folder === "project" ? {} : { in: step.folder }),
    ...(step.input === "none" ? {} : { reads: step.input }),
    ...(step.output === "log" ? {} : { output: step.output }),
    ...(step.outputFile ? { outputFile: step.outputFile } : {}),
    ...(step.keepGoing ? { keepGoing: true } : {}),
  };
}

function writtenStep(step: Step): Raw {
  const guard = step.onlyIf === undefined ? {} : { onlyIf: step.onlyIf };
  switch (step.kind) {
    case "program":
      return {
        run: step.command,
        ...(step.other && Object.keys(step.other).length > 0 ? { on: step.other } : {}),
        ...writtenOptions(step),
        ...(step.detached ? { detached: true } : {}),
        ...guard,
      };
    case "script":
      return { script: step.language, code: step.code, ...(step.args ? { args: step.args } : {}), ...writtenOptions(step), ...guard };
    case "app":
      return { app: step.command, ...guard };
    case "snippet":
      return { snippet: step.snippet, ...guard };
    case "action":
      return { action: step.action, ...guard };
    case "assistant":
      return { assistant: step.prompt, ...guard };
  }
}

export function writtenAction(action: Action): Raw {
  return {
    id: action.id,
    name: action.name,
    icon: action.icon,
    ...(action.group ? { group: action.group } : {}),
    ...(action.languages === "any" ? {} : { languages: action.languages }),
    steps: action.steps.map(writtenStep),
    ...(Object.keys(action.labels).length > 0 ? { labels: action.labels } : {}),
    ...(action.keys ? { keys: action.keys } : {}),
    ...(action.slash ? { slash: action.slash } : {}),
    ...(action.pinned ? { pinned: true } : {}),
    ...(action.confirm ? { confirm: true } : {}),
    ...(action.runs === "manual" ? {} : { runs: action.runs }),
  };
}

export function serializeActionFile(actions: readonly Action[]): string {
  return `${JSON.stringify({ version: 1, actions: actions.map(writtenAction) }, null, 2)}\n`;
}
