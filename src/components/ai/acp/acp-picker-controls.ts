import { SlidersHorizontal, ToggleLeft, ToggleRight } from "lucide-react";
import type { ChoiceItem, ModelPickerModel, PickerStatus } from "@/components/ai/assistant-contracts";
import { choicePickerControl, toggleControl } from "@/components/ai/model-picker/ChoicePicker";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { i18n } from "@/i18n";
import {
  acpSetConfigOption, acpSetMode,
  type AcpConfigOption, type AcpConfigValue, type AcpSession, type AcpSessionStatus, type AcpSnapshot,
} from "@/lib/acp";
import type { AcpControls } from "@/store/acp-agent-memory";
import { currentModeId, currentModelId, currentName, groupControls, modeChoices } from "./acp-controls";
import { acpEntryId, sessionModelName } from "./acp-picker-source";

type SetOption = (option: AcpConfigOption, value: AcpConfigValue) => void;
type Shown = AcpControls | null | undefined;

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

function effortOption(controls: Shown): AcpConfigOption | null {
  return controls ? groupControls(controls).effort : null;
}

export function acpEffortId(controls: Shown): string | null {
  return effortOption(controls)?.id ?? null;
}

export function acpEffortValue(controls: Shown): string | null {
  const effort = effortOption(controls);
  return effort?.kind.type === "select" ? effort.kind.currentValue : null;
}

export function acpEffortItems(controls: Shown): readonly ChoiceItem[] {
  return selectChoices(effortOption(controls))
    .filter((choice) => !choice.blocked)
    .map((choice) => choiceItem(choice, `acp-effort-${choice.id}`));
}

export function acpEffortRequest(projectId: string, session: AcpSession, value: string): Promise<AcpSnapshot> | null {
  const effort = effortOption(session.controls);
  if (effort?.kind.type !== "select" || effort.kind.currentValue === value) return null;
  return acpSetConfigOption(projectId, session.id, effort.id, value);
}

export function acpModeRequest(projectId: string, session: AcpSession, value: string): Promise<AcpSnapshot> | null {
  const mode = groupControls(session.controls).mode;
  if (!mode || currentModeId(mode) === value) return null;
  return mode.kind === "config"
    ? acpSetConfigOption(projectId, session.id, mode.option.id, value)
    : acpSetMode(projectId, session.id, value);
}

export function acpAccessItems(controls: Shown): AcpAccessItems {
  const mode = controls ? groupControls(controls).mode : null;
  const choices = mode ? modeChoices(mode) : [];
  const items = choices.filter((choice) => !choice.blocked).map((choice) => choiceItem(choice, `acp-mode-${choice.id}`));
  return {
    items,
    value: mode ? currentModeId(mode) : null,
    ...(choices.some((choice) => choice.blocked) ? { footer: i18n.t(($) => $.ai.acp.controls.blockedModeHint) } : {}),
  };
}

const OPTION_FOLD = 1;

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

export function acpOptionControls(controls: Shown, set: SetOption, lock: AcpOptionLock): ToolbarControl[] {
  if (!controls) return [];
  const groups = groupControls(controls);
  return [...groups.modelConfig, ...groups.more].flatMap((option) => {
    const control = optionControl(option, set, lock);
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
  controls: Shown,
  ctx: AcpPickerModelContext,
): AcpPickerModelParts {
  const own = session && session.agentId === ctx.agentId ? session : undefined;
  const groups = controls ? groupControls(controls) : null;
  let modelId: string | null = null;
  if (controls && groups) modelId = groups.model?.kind === "config" ? currentModelId(groups.model) : controls.modelId;
  const modelName = controls ? sessionModelName(controls) : null;
  const effort = groups?.effort ? currentName(groups.effort) : null;
  return {
    runtime: "acp",
    selectedEntryId: ctx.agentId ? acpEntryId(ctx.agentId) : null,
    selectedModelId: modelId,
    selectedLabel: modelName ?? ctx.agentName,
    ...(effort ? { effortLabel: effort } : {}),
    status: acpStatus(own, ctx.agentName, ctx.connecting),
    disabled: ctx.disabled ?? false,
  };
}
