import type { EffortLevel } from "@oleafly/ai-core";
import { Gauge, ScrollText, Shrink, SlidersHorizontal, ToggleLeft, ToggleRight } from "lucide-react";
import type { ChoiceItem, ModelPickerModel, PickerStatus } from "@/components/ai/assistant-contracts";
import { choicePickerControl, toggleControl } from "@/components/ai/model-picker/ChoicePicker";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { i18n } from "@/i18n";
import {
  acpSetConfigOption, acpSetMode, acpSetModel,
  type AcpConfigOption, type AcpConfigValue, type AcpSession, type AcpSessionStatus, type AcpSnapshot,
} from "@/lib/acp";
import { formatNumber } from "@/lib/intl";
import type { AcpChoices, AcpControls } from "@/store/acp-agent-memory";
import {
  contextWindow, type ControlGroups, currentModeId, currentModelId, currentName, modeChoices, type ModeControl,
  type ModelControl, modelIds, shownModelId,
} from "./acp-controls";
import { acpEntryId, sessionModelChoices } from "./acp-picker-source";

type SetOption = (option: AcpConfigOption, value: AcpConfigValue) => void;
type Groups = ControlGroups | null;

interface AcpAccessItems {
  readonly items: readonly ChoiceItem[];
  readonly value: string | null;
  readonly footer?: string;
}

interface AcpPickerModelContext {
  readonly agentId: string | null;
  readonly agentName: string;
  readonly connecting: boolean;
  readonly disabled?: boolean;
}

interface AcpOptionLock {
  readonly locked: boolean;
  readonly reason?: string;
}

interface AcpPickerModelParts
  extends Pick<ModelPickerModel, "selectedEntryId" | "selectedModelId" | "selectedLabel" | "effortLabel"> {
  readonly runtime: "acp";
  readonly status: PickerStatus;
  readonly disabled: boolean;
}

export interface AcpEffort {
  readonly option: AcpConfigOption;
  readonly items: readonly ChoiceItem[];
  readonly value: string | null;
  readonly defaultValue: string | null;
  readonly fast: AcpConfigOption | null;
}

interface AcpEffortInput {
  readonly effort: AcpEffort;
  readonly queued: AcpChoices | null;
  readonly lock: AcpOptionLock;
  readonly onPick: SetOption;
}

const STATUS_TONE: Record<AcpSessionStatus, PickerStatus["tone"]> = {
  connecting: "busy",
  auth_required: "attention",
  ready: "ready",
  running: "busy",
  cancelling: "busy",
  cancelled: "idle",
  disconnected: "idle",
  failed: "error",
};

const STATUS_WORD: Record<AcpSessionStatus, () => string> = {
  connecting: () => i18n.t(($) => $.ai.acp.sessionStatus.connecting),
  auth_required: () => i18n.t(($) => $.ai.acp.sessionStatus.authRequired),
  ready: () => i18n.t(($) => $.ai.acp.sessionStatus.ready),
  running: () => i18n.t(($) => $.ai.acp.sessionStatus.running),
  cancelling: () => i18n.t(($) => $.ai.acp.sessionStatus.cancelling),
  cancelled: () => i18n.t(($) => $.ai.acp.sessionStatus.cancelled),
  disconnected: () => i18n.t(($) => $.ai.acp.sessionStatus.disconnected),
  failed: () => i18n.t(($) => $.ai.acp.sessionStatus.failed),
};

const EFFORT_LEVELS: ReadonlySet<string> = new Set<EffortLevel>(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);
const DEFAULT_EFFORT = "default";
const FAST_OPTION = "fast";
const AUTO_COMPACT = "auto";
const AUTO_COMPACT_SHARES = [0.5, 0.75, 0.9];
const EFFORT_FOLD = 2;
const OPTION_FOLD = 1;

interface Choice {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly blocked: boolean;
}

function selectChoices(option: AcpConfigOption | null | undefined): Choice[] {
  if (option?.kind.type !== "select") return [];
  return option.kind.options.map((choice) => ({
    id: choice.value, name: choice.name, description: choice.description, blocked: choice.blocked,
  }));
}

function choiceItem(choice: Choice, testId: string): ChoiceItem {
  return {
    value: choice.id,
    label: choice.name,
    ...(choice.description ? { description: choice.description } : {}),
    testId,
  };
}

function levelName(choice: Choice): string {
  return EFFORT_LEVELS.has(choice.id) ? i18n.t(($) => $.ai.effort.levels[choice.id as EffortLevel]) : choice.name;
}

export function acpEffort(groups: Groups): AcpEffort | null {
  const option = groups?.effort;
  if (option?.kind.type !== "select") return null;
  const choices = selectChoices(option).filter((choice) => !choice.blocked);
  const defaultValue = choices.some((choice) => choice.id === DEFAULT_EFFORT) ? DEFAULT_EFFORT : null;
  return {
    option,
    items: choices
      .filter((choice) => choice.id !== defaultValue)
      .map((choice) => ({ value: choice.id, label: levelName(choice), testId: `acp-effort-${choice.id}` })),
    value: option.kind.currentValue,
    defaultValue,
    fast: groups?.modelConfig.find((entry) => entry.id === FAST_OPTION && entry.kind.type === "boolean") ?? null,
  };
}

function effortLabel(effort: AcpEffort | null, value: string | null): string | null {
  if (!effort || value === null) return null;
  if (value === effort.defaultValue) return i18n.t(($) => $.common.state.default);
  const item = effort.items.find((entry) => entry.value === value);
  return item ? item.label : (selectChoices(effort.option).find((choice) => choice.id === value)?.name ?? value);
}

function booleanValue(option: AcpConfigOption | null): boolean {
  return option?.kind.type === "boolean" && option.kind.currentValue;
}

export function acpEffortControl({ effort, queued, lock, onPick }: AcpEffortInput): ToolbarControl | null {
  const { option, fast, defaultValue } = effort;
  const waiting = queued?.[option.id];
  const value = typeof waiting === "string" ? waiting : effort.value;
  const waitingFast = fast ? queued?.[fast.id] : undefined;
  const fastOn = typeof waitingFast === "object" ? waitingFast.value : booleanValue(fast);
  const changed = value !== effort.value || fastOn !== booleanValue(fast);
  const level = effortLabel(effort, value) ?? "";
  const name = i18n.t(($) => $.ai.effort.ariaLabel, { level });
  return choicePickerControl({
    id: "effort",
    items: effort.items,
    value,
    ...(level ? { fallback: level } : {}),
    onChange: (next) => onPick(option, next),
    name,
    icon: Gauge,
    heading: i18n.t(($) => $.ai.effort.heading),
    tooltip: [name, i18n.t(($) => $.ai.effort.tooltip)],
    disabled: lock.locked,
    reason: lock.reason,
    card: {
      status: i18n.t(($) => $.ai.acp.controls.effortStatus, { level }),
      ...(changed ? { note: i18n.t(($) => $.ai.acp.controls.afterTurn) } : {}),
      ...(fast
        ? { toggle: { label: fast.name, pressed: fastOn, onChange: (next) => onPick(fast, { type: "boolean", value: next }), testId: `acp-option-${fast.id}` } }
        : {}),
      ...(defaultValue
        ? {
            reset: {
              label: i18n.t(($) => $.ai.acp.controls.useModelDefault),
              disabled: value === defaultValue,
              onSelect: () => onPick(option, defaultValue),
              testId: "acp-effort-default",
            },
          }
        : {}),
    },
    testId: "acp-effort-picker",
    foldOrder: EFFORT_FOLD,
  });
}

export function acpContextWindowControl(groups: Groups, lock: AcpOptionLock, onPick: (modelId: string) => void): ToolbarControl | null {
  const model = groups?.model ?? null;
  const window = contextWindow(modelIds(model), currentModelId(model));
  if (!window) return null;
  const items: ChoiceItem[] = [
    { value: window.standard, label: i18n.t(($) => $.ai.acp.controls.contextWindow.standard), testId: "acp-context-window-standard" },
    { value: window.long, label: i18n.t(($) => $.ai.acp.controls.contextWindow.long), testId: "acp-context-window-long" },
  ];
  const name = i18n.t(($) => $.ai.acp.controls.contextWindow.ariaLabel, {
    value: items.find((item) => item.value === window.current)?.label ?? "",
  });
  return choicePickerControl({
    id: "context-window",
    items,
    value: window.current,
    onChange: onPick,
    name,
    icon: ScrollText,
    heading: i18n.t(($) => $.ai.acp.controls.contextWindow.heading),
    tooltip: [name],
    footer: i18n.t(($) => $.ai.acp.controls.contextWindow.description),
    disabled: lock.locked,
    reason: lock.reason,
    testId: "acp-context-window-picker",
    foldOrder: EFFORT_FOLD,
  });
}

function compactStops(size: number, current: number | null): number[] {
  const stops = new Set(AUTO_COMPACT_SHARES.map((share) => Math.round((size * share) / 1000) * 1000).filter((tokens) => tokens > 0));
  if (current !== null) stops.add(current);
  return [...stops].sort((left, right) => left - right);
}

export function acpAutoCompactControl(
  session: AcpSession | undefined,
  agentName: string,
  lock: AcpOptionLock,
  onPick: (tokens: number | null) => void,
): ToolbarControl | null {
  const launch = session?.launch;
  const size = session?.usage?.contextSize;
  if (!launch?.autoCompactSupported || !size) return null;
  const current = launch.autoCompactTokens;
  const items: ChoiceItem[] = [
    { value: AUTO_COMPACT, label: i18n.t(($) => $.ai.acp.controls.autoCompact.automatic, { agent: agentName }), testId: "acp-auto-compact-auto" },
    ...compactStops(size, current).map((tokens) => ({
      value: String(tokens),
      label: i18n.t(($) => $.ai.acp.controls.autoCompact.at, { tokens: formatNumber(tokens) }),
      testId: `acp-auto-compact-${tokens}`,
    })),
  ];
  const value = current === null ? AUTO_COMPACT : String(current);
  const name = i18n.t(($) => $.ai.acp.controls.autoCompact.ariaLabel, {
    value: items.find((item) => item.value === value)?.label ?? "",
  });
  return choicePickerControl({
    id: "auto-compact",
    items,
    value,
    onChange: (next) => onPick(next === AUTO_COMPACT ? null : Number(next)),
    name,
    icon: Shrink,
    heading: i18n.t(($) => $.ai.acp.controls.autoCompact.heading),
    tooltip: [name],
    footer: i18n.t(($) => $.ai.acp.controls.autoCompact.footer, { agent: agentName }),
    disabled: lock.locked,
    reason: lock.reason,
    testId: "acp-auto-compact-picker",
    foldOrder: OPTION_FOLD,
  });
}

function sameValue(option: AcpConfigOption, value: AcpConfigValue): boolean {
  if (option.kind.type === "boolean") return typeof value === "object" && option.kind.currentValue === value.value;
  return option.kind.type === "select" && option.kind.currentValue === value;
}

export function acpOptionRequest(
  projectId: string,
  sessionId: string,
  option: AcpConfigOption,
  value: AcpConfigValue,
): Promise<AcpSnapshot> | null {
  return sameValue(option, value) ? null : acpSetConfigOption(projectId, sessionId, option.id, value);
}

export function acpModeRequest(projectId: string, sessionId: string, mode: ModeControl | null, value: string): Promise<AcpSnapshot> | null {
  if (!mode || currentModeId(mode) === value) return null;
  return mode.kind === "config"
    ? acpSetConfigOption(projectId, sessionId, mode.option.id, value)
    : acpSetMode(projectId, sessionId, value);
}

export function acpModelRequest(projectId: string, sessionId: string, model: ModelControl | null, value: string): Promise<AcpSnapshot> | null {
  if (!model || currentModelId(model) === value) return null;
  return model.kind === "config"
    ? acpSetConfigOption(projectId, sessionId, model.option.id, value)
    : acpSetModel(projectId, sessionId, value);
}

export function acpAccessItems(groups: Groups): AcpAccessItems {
  const mode = groups?.mode ?? null;
  const choices = mode ? modeChoices(mode) : [];
  const items = choices.filter((choice) => !choice.blocked).map((choice) => choiceItem(choice, `acp-mode-${choice.id}`));
  const blocked = choices.filter((choice) => choice.blocked).map((choice) => choice.name);
  return {
    items,
    value: mode ? currentModeId(mode) : null,
    ...(blocked.length > 0 ? { footer: i18n.t(($) => $.ai.acp.controls.blockedModeHint, { mode: blocked.join(", ") }) } : {}),
  };
}

function optionTooltip(title: string, description: string | null): string[] {
  return description ? [title, description] : [title];
}

function optionControl(option: AcpConfigOption, set: SetOption, lock: AcpOptionLock): ToolbarControl | null {
  const id = `option-${option.id}`;
  const testId = `acp-option-${option.id}`;
  if (option.kind.type === "boolean") {
    const pressed = option.kind.currentValue;
    return toggleControl({
      id,
      label: option.name,
      name: option.name,
      icon: pressed ? ToggleRight : ToggleLeft,
      pressed,
      onChange: (next) => set(option, { type: "boolean", value: next }),
      tooltip: optionTooltip(option.name, option.description),
      disabled: lock.locked,
      reason: lock.reason,
      testId,
      foldOrder: OPTION_FOLD,
    });
  }
  if (option.kind.type !== "select") return null;
  const items = selectChoices(option)
    .filter((choice) => !choice.blocked)
    .map((choice) => choiceItem(choice, `${testId}-${choice.id}`));
  const name = i18n.t(($) => $.ai.acp.controls.optionValue, { option: option.name, value: currentName(option) ?? "" });
  return choicePickerControl({
    id,
    items,
    value: option.kind.currentValue,
    onChange: (next) => {
      if (!lock.locked) set(option, next);
    },
    name,
    icon: SlidersHorizontal,
    heading: option.name,
    tooltip: optionTooltip(name, option.description),
    disabled: lock.locked,
    reason: lock.reason,
    testId,
    foldOrder: OPTION_FOLD,
  });
}

export function acpOptionControls(groups: Groups, set: SetOption, lock: AcpOptionLock, hosted: AcpConfigOption | null = null): ToolbarControl[] {
  if (!groups) return [];
  return [...groups.modelConfig, ...groups.more].flatMap((option) => {
    const control = option === hosted ? null : optionControl(option, set, lock);
    return control ? [control] : [];
  });
}

export function acpStatus(session: AcpSession | undefined, name: string, connecting: boolean): PickerStatus {
  const status = connecting ? "connecting" : session?.status;
  if (!status) return { tone: "idle", label: name };
  return {
    tone: STATUS_TONE[status],
    label: i18n.t(($) => $.ai.acp.sessionStatusPill, { agent: name, status: STATUS_WORD[status]() }),
  };
}

export function acpPickerModelParts(
  session: AcpSession | undefined,
  controls: AcpControls | null | undefined,
  groups: Groups,
  ctx: AcpPickerModelContext,
): AcpPickerModelParts {
  const own = session && session.agentId === ctx.agentId ? session : undefined;
  const current = groups?.model?.kind === "config" ? currentModelId(groups.model) : (controls?.modelId ?? null);
  const modelId = current === null ? null : shownModelId(modelIds(groups?.model ?? null), current);
  const modelName = controls && modelId !== null
    ? (sessionModelChoices(controls).find((choice) => choice.id === modelId)?.name ?? modelId)
    : null;
  const effort = acpEffort(groups);
  const level = effortLabel(effort, effort?.value ?? null);
  return {
    runtime: "acp",
    selectedEntryId: ctx.agentId ? acpEntryId(ctx.agentId) : null,
    selectedModelId: modelId,
    selectedLabel: modelName ?? ctx.agentName,
    ...(level ? { effortLabel: level } : {}),
    status: acpStatus(own, ctx.agentName, ctx.connecting),
    disabled: ctx.disabled ?? false,
  };
}
