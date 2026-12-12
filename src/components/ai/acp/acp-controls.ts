import type { AcpConfigKind, AcpConfigOption, AcpModeOption, AcpModelCatalog, AcpSession } from "@/lib/acp";

type Controls = AcpSession["controls"];

export type ModelControl =
  | { kind: "config"; option: AcpConfigOption }
  | { kind: "legacy"; models: { modelId: string; name: string }[]; current: string | null };
export type ModeControl =
  | { kind: "config"; option: AcpConfigOption }
  | { kind: "legacy"; modes: AcpModeOption[]; current: string | null };

export interface ControlGroups {
  model: ModelControl | null;
  modelConfig: AcpConfigOption[];
  effort: AcpConfigOption | null;
  mode: ModeControl | null;
  more: AcpConfigOption[];
}

export function modelConfigOption(controls: Controls): AcpConfigOption | undefined {
  return controls.options?.find((option) => option.category === "model" && option.kind.type === "select");
}

export function groupControls(controls: Controls): ControlGroups {
  const model = modelConfigOption(controls);
  const groups: ControlGroups = { model: null, modelConfig: [], effort: null, mode: null, more: [] };
  for (const option of controls.options ?? []) {
    if (option !== model && option.kind.type !== "unsupported") placeOption(groups, option);
  }
  if (model) groups.model = { kind: "config", option: model };
  else if (controls.models.length > 0) groups.model = { kind: "legacy", models: controls.models, current: controls.modelId };
  if (!groups.mode && (controls.modes?.length ?? 0) > 0) {
    groups.mode = { kind: "legacy", modes: controls.modes ?? [], current: controls.modeId ?? null };
  }
  if (groups.mode && repeatsEffort(groups.mode, groups.effort)) groups.mode = null;
  return groups;
}

function placeOption(groups: ControlGroups, option: AcpConfigOption) {
  if (option.category === "model_config") {
    groups.modelConfig.push(option);
  } else if (option.category === "thought_level" && !groups.effort) {
    groups.effort = option;
  } else if (option.category === "mode" && option.kind.type === "select" && !groups.mode) {
    groups.mode = { kind: "config", option };
  } else {
    groups.more.push(option);
  }
}

function repeatsEffort(mode: ModeControl, effort: AcpConfigOption | null): boolean {
  if (effort?.kind.type !== "select") return false;
  const levels = effort.kind.options;
  const choices = modeChoices(mode);
  return choices.length > 0
    && choices.every((choice) => levels.some((level) => level.value === choice.id || level.name === choice.name));
}

export function currentName(option: AcpConfigOption): string | null {
  if (option.kind.type === "select") {
    const current = option.kind.currentValue;
    if (current === null) return null;
    return option.kind.options.find((choice) => choice.value === current)?.name ?? current;
  }
  if (option.kind.type === "boolean") return option.kind.currentValue ? option.name : null;
  return null;
}

export function currentModelId(model: ModelControl | null): string | null {
  if (model?.kind === "config" && model.option.kind.type === "select") return model.option.kind.currentValue;
  return model?.kind === "legacy" ? model.current : null;
}

export function modelIds(model: ModelControl | null): string[] {
  if (model?.kind === "legacy") return model.models.map((entry) => entry.modelId);
  if (model?.option.kind.type !== "select") return [];
  return model.option.kind.options.filter((choice) => !choice.blocked).map((choice) => choice.value);
}

const LONG_CONTEXT = /\[1m\]$/iu;

export interface ContextWindow {
  readonly standard: string;
  readonly long: string;
  readonly current: string;
}

export function contextWindow(ids: readonly string[], current: string | null): ContextWindow | null {
  if (current === null) return null;
  const standard = current.replace(LONG_CONTEXT, "");
  const long = ids.find((id) => id !== standard && id.replace(LONG_CONTEXT, "") === standard);
  return long && ids.includes(standard) ? { standard, long, current } : null;
}

export function shownModelId(ids: readonly string[], id: string): string {
  return LONG_CONTEXT.test(id) ? (contextWindow(ids, id)?.standard ?? id) : id;
}

export function keepContextWindow(ids: readonly string[], current: string | null, picked: string): string {
  const window = contextWindow(ids, current);
  if (!window || window.current !== window.long) return picked;
  return contextWindow(ids, picked)?.long ?? picked;
}

export function standardContextWindow(controls: Controls): Controls {
  const model = modelConfigOption(controls);
  const kind = model?.kind.type === "select" ? model.kind : null;
  const ids = kind ? kind.options.map((choice) => choice.value) : controls.models.map((entry) => entry.modelId);
  const current = kind ? kind.currentValue : controls.modelId;
  const standard = current === null ? null : shownModelId(ids, current);
  if (standard === current) return controls;
  return {
    ...controls,
    modelId: standard,
    options: kind ? controls.options?.map((option) => (option === model ? { ...option, kind: { ...kind, currentValue: standard } } : option)) : controls.options,
  };
}

function keptValue(option: AcpConfigOption, was: AcpConfigKind | undefined): AcpConfigOption {
  if (option.kind.type === "boolean" && was?.type === "boolean") return { ...option, kind: { ...option.kind, currentValue: was.currentValue } };
  if (option.kind.type !== "select" || was?.type !== "select") return option;
  const value = was.currentValue;
  if (value === null || !option.kind.options.some((choice) => choice.value === value && !choice.blocked)) return option;
  return { ...option, kind: { ...option.kind, currentValue: value } };
}

export function probedControls(catalog: AcpModelCatalog | undefined, current: Controls | null): Controls | null {
  if (!catalog || (catalog.models.length === 0 && catalog.options.length === 0)) return current;
  const was = new Map<string, AcpConfigKind>((current?.options ?? []).map((option) => [option.id, option.kind]));
  const model = current ? currentModelId(groupControls(current).model) : null;
  const options = catalog.options.map((option) => keptValue(
    option,
    option.category === "model" && model !== null ? { type: "select", currentValue: model, options: [] } : was.get(option.id),
  ));
  const config = options.find((option) => option.category === "model" && option.kind.type === "select");
  const listed = model !== null && catalog.models.some((entry) => entry.modelId === model) ? model : null;
  return {
    models: catalog.models,
    modelId: config?.kind.type === "select" ? config.kind.currentValue : listed,
    modelConfigId: config?.id ?? null,
    options,
  };
}

export interface ModeChoice {
  id: string;
  name: string;
  description: string | null;
  blocked: boolean;
}

export function modeChoices(mode: ModeControl): ModeChoice[] {
  if (mode.kind === "legacy") return mode.modes;
  if (mode.option.kind.type !== "select") return [];
  return mode.option.kind.options.map((choice) => ({
    id: choice.value, name: choice.name, description: choice.description, blocked: choice.blocked,
  }));
}

export function currentModeId(mode: ModeControl): string | null {
  if (mode.kind === "legacy") return mode.current;
  return mode.option.kind.type === "select" ? mode.option.kind.currentValue : null;
}
