import { Drama, Globe, Lightbulb } from "lucide-react";
import type { ReactNode } from "react";
import { defaultEffortFor, type EffortLevel } from "@oleafly/ai-core";
import type { ApprovalMode } from "@oleafly/ai-tools";
import { accessControl, builtInAccessChoices } from "@/components/ai/ApprovalModeSelector";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { choicePickerControl, toggleControl } from "@/components/ai/model-picker/ChoicePicker";
import type { PickerT } from "@/components/ai/model-picker/composer-control";
import { openWebSearchSettings } from "@/components/ai/web-search-settings";
import type { AttachedNoticeItem } from "@/components/ui/attached-notice";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { personaGradient } from "@/lib/persona-colors";
import { effortControl } from "./EffortSelector";

const NO_PERSONA = "";

const FOLD = { persona: 1, effort: 2, web: 3, plan: 4 } as const;

interface PersonaChoice {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

export interface BuiltInRowInput {
  readonly t: PickerT;
  readonly locked: boolean;
  readonly effort: {
    readonly provider: string;
    readonly model: string;
    readonly levels: readonly EffortLevel[];
    readonly value: EffortLevel | undefined;
    readonly onChange: (next: EffortLevel | undefined) => void;
  };
  readonly access: {
    readonly mode: string;
    readonly onChange: (mode: ApprovalMode) => void;
    readonly onOpenProjectRules: () => void;
  };
  readonly plan: { readonly on: boolean; readonly onToggle: () => void };
  readonly web: { readonly on: boolean; readonly needsKey: boolean; readonly onChange: (on: boolean) => void };
  readonly persona: {
    readonly personas: readonly PersonaChoice[];
    readonly activeId: string | null;
    readonly onSelect: (id: string | null) => void;
  };
}

function personaSwatch(color: string | null): ReactNode {
  return color ? (
    <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: personaGradient(color) }} />
  ) : (
    <span aria-hidden className="size-3 shrink-0 rounded-full border border-muted-foreground/40" />
  );
}

function personaItems(t: PickerT, personas: readonly PersonaChoice[]): ChoiceItem[] {
  return [
    {
      value: NO_PERSONA,
      label: t(($) => $.ai.composer.personaNone),
      barLabel: t(($) => $.ai.composer.persona),
      marker: personaSwatch(null),
      testId: "ai-persona-none",
    },
    ...personas.map((persona) => ({
      value: persona.id,
      label: persona.name,
      marker: personaSwatch(persona.color),
      testId: `ai-persona-${persona.name}`,
    })),
  ];
}

function personaControl(t: PickerT, input: BuiltInRowInput["persona"]): ToolbarControl | null {
  if (input.personas.length === 0) return null;
  const active = input.personas.find((persona) => persona.id === input.activeId) ?? null;
  const name = t(($) => $.ai.composer.personaAriaLabel, { name: active?.name ?? t(($) => $.ai.composer.personaNone) });
  return choicePickerControl({
    id: "persona",
    items: personaItems(t, input.personas),
    value: active?.id ?? NO_PERSONA,
    onChange: (next) => input.onSelect(next === NO_PERSONA ? null : next),
    name,
    icon: Drama,
    showIcon: true,
    heading: t(($) => $.ai.composer.persona),
    tooltip: active ? [name, t(($) => $.ai.composer.personaActiveTooltip, { name: active.name })] : [name],
    testId: "ai-persona-picker",
    foldOrder: FOLD.persona,
  });
}

function webTooltip(t: PickerT, web: BuiltInRowInput["web"]): string[] {
  const state = web.on ? t(($) => $.ai.web.on) : t(($) => $.ai.web.off);
  return [t(($) => $.ai.web.ariaLabel), state, ...(web.on && web.needsKey ? [t(($) => $.ai.web.needsKey)] : [])];
}

export function builtInRowControls({ t, locked, effort, access, plan, web, persona }: BuiltInRowInput): ToolbarControl[] {
  const reason = t(($) => $.ai.composer.lockedWhileRunning);
  const controls = [
    effortControl({
      t,
      levels: effort.levels,
      defaultLevel: defaultEffortFor(effort.provider, effort.model),
      value: effort.value,
      onChange: effort.onChange,
      disabled: locked,
      foldOrder: FOLD.effort,
    }),
    accessControl({
      t,
      items: builtInAccessChoices(t),
      mode: access.mode,
      onChange: access.onChange,
      onOpenProjectRules: access.onOpenProjectRules,
      disabled: locked,
    }),
    toggleControl({
      id: "plan",
      label: t(($) => $.ai.composer.plan),
      name: t(($) => $.ai.composer.planModeAriaLabel),
      icon: Lightbulb,
      pressed: plan.on,
      onChange: plan.onToggle,
      tooltip: [t(($) => $.ai.composer.planModeAriaLabel), t(($) => $.ai.composer.planModeHint)],
      disabled: locked,
      reason,
      testId: "ai-plan-mode",
      foldOrder: FOLD.plan,
    }),
    toggleControl({
      id: "web",
      label: t(($) => $.ai.web.label),
      name: t(($) => $.ai.web.ariaLabel),
      icon: Globe,
      pressed: web.on,
      onChange: web.onChange,
      tooltip: webTooltip(t, web),
      disabled: locked,
      reason,
      attention: web.on && web.needsKey,
      testId: "ai-web-toggle",
      foldOrder: FOLD.web,
    }),
    personaControl(t, persona),
  ];
  return controls.filter((control): control is ToolbarControl => control !== null);
}

export function webKeyNotice(t: PickerT, web: Pick<BuiltInRowInput["web"], "on" | "needsKey">): AttachedNoticeItem | null {
  if (!web.on || !web.needsKey) return null;
  return {
    id: "web-key",
    group: "attention",
    tone: "warning",
    title: t(($) => $.ai.web.needsKey),
    actions: [
      { id: "add-key", label: t(($) => $.ai.web.addSearchKey), onSelect: openWebSearchSettings, testId: "ai-web-add-key" },
    ],
    testId: "ai-web-key-notice",
  };
}
