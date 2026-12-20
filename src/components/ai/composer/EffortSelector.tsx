import { Gauge } from "lucide-react";
import type { EffortLevel } from "@oleafly/ai-core";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { choicePickerControl } from "@/components/ai/model-picker/ChoicePicker";
import type { PickerT } from "@/components/ai/model-picker/composer-control";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";

export const AUTO_EFFORT = "auto";
const AUTO = AUTO_EFFORT;

export interface EffortControlInput {
  readonly t: PickerT;
  readonly levels: readonly EffortLevel[];
  readonly defaultLevel?: EffortLevel | null;
  readonly value: EffortLevel | typeof AUTO_EFFORT | undefined;
  readonly onChange: (next: EffortLevel | undefined) => void;
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly foldOrder?: number;
  readonly shortcut?: boolean;
}

export function thinkingSwitch(levels: readonly EffortLevel[]): boolean {
  return levels.length === 1 && levels[0] === "none";
}

function levelLabel(t: PickerT, level: EffortLevel, levels: readonly EffortLevel[]): string {
  if (level === "none" && thinkingSwitch(levels)) return t(($) => $.common.state.off);
  return t(($) => $.ai.effort.levels[level]);
}

export function chosenEffortLabel(
  t: PickerT,
  value: EffortLevel | undefined,
  levels: readonly EffortLevel[],
): string | undefined {
  return value !== undefined && levels.includes(value) ? levelLabel(t, value, levels) : undefined;
}

function shownDefault(levels: readonly EffortLevel[], defaultLevel: EffortLevel | null | undefined): EffortLevel | null {
  return defaultLevel && levels.includes(defaultLevel) ? defaultLevel : null;
}

function effortItems(t: PickerT, levels: readonly EffortLevel[], defaultLevel: EffortLevel | null): ChoiceItem[] {
  const badge = t(($) => $.common.state.default);
  if (thinkingSwitch(levels)) {
    const offByDefault = defaultLevel === "none";
    return [
      { value: "none", label: levelLabel(t, "none", levels), ...(offByDefault ? { badge } : {}) },
      { value: AUTO, label: t(($) => $.common.state.on), ...(offByDefault ? {} : { badge }) },
    ];
  }
  const rows: ChoiceItem[] = levels.map((level) => ({
    value: level,
    label: levelLabel(t, level, levels),
    ...(level === defaultLevel ? { badge } : {}),
  }));
  if (defaultLevel) return rows;
  return [{ value: AUTO, label: t(($) => $.ai.effort.auto), badge }, ...rows];
}

function currentValue(
  levels: readonly EffortLevel[],
  defaultLevel: EffortLevel | null,
  value: EffortLevel | typeof AUTO | undefined,
): string {
  if (value === AUTO) return thinkingSwitch(levels) || !defaultLevel ? AUTO : defaultLevel;
  if (value !== undefined && levels.includes(value)) return value;
  return defaultLevel ?? AUTO;
}

export function effortControl({
  t,
  levels,
  defaultLevel,
  value,
  onChange,
  disabled,
  reason,
  foldOrder,
  shortcut = true,
}: EffortControlInput): ToolbarControl | null {
  if (levels.length === 0) return null;
  const fallback = shownDefault(levels, defaultLevel);
  const items = effortItems(t, levels, fallback);
  const current = currentValue(levels, fallback, value);
  const shown = items.find((item) => item.value === current)?.label ?? "";
  const name = t(($) => $.ai.effort.ariaLabel, { level: shown });
  return choicePickerControl({
    id: "effort",
    items,
    value: current,
    onChange: (next) => onChange(next === AUTO ? undefined : levels.find((level) => level === next)),
    name,
    icon: Gauge,
    heading: t(($) => $.ai.effort.heading),
    tooltip: [name, t(($) => $.ai.effort.tooltip)],
    disabled,
    reason: reason ?? t(($) => $.ai.composer.lockedWhileRunning),
    card: shortcut ? { shortcut: "assistantEffort" } : {},
    testId: "ai-effort-selector",
    foldOrder,
  });
}
