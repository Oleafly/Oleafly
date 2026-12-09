import type { AcpConfigOption, AcpModeOption, AcpSession } from "@/lib/acp";
import { modelConfigOption } from "./acp-picker-source";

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

export function groupControls(controls: AcpSession["controls"]): ControlGroups {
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
