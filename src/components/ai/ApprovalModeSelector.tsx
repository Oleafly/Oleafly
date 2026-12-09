import { Lock, LockOpen, Settings2, ShieldCheck, SlidersHorizontal, type LucideIcon } from "lucide-react";
import type { ApprovalMode } from "@oleafly/ai-tools";
import type { ChoiceItem } from "@/components/ai/assistant-contracts";
import { choicePickerControl } from "@/components/ai/model-picker/ChoicePicker";
import type { PickerT } from "@/components/ai/model-picker/composer-control";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";

type ApprovalModeKey = "askForApproval" | "approveForMe" | "fullAccess" | "custom";

const MODE_OPTIONS: Array<{
  mode: ApprovalMode;
  key: ApprovalModeKey;
  access: LucideIcon;
}> = [
  { mode: "ask-for-approval", key: "askForApproval", access: Lock },
  { mode: "approve-for-me", key: "approveForMe", access: ShieldCheck },
  { mode: "full-access", key: "fullAccess", access: LockOpen },
  { mode: "custom", key: "custom", access: SlidersHorizontal },
];

export function builtInAccessChoices(t: PickerT): readonly ChoiceItem[] {
  return MODE_OPTIONS.map(({ mode, key, access }) => ({
    value: mode,
    label: t(($) => $.ai.approval.modes[key].label),
    description: t(($) => $.ai.approval.modes[key].description),
    icon: access,
    destructive: mode === "full-access",
    testId: `ai-access-${mode}`,
  }));
}

export interface AccessControlInput {
  readonly t: PickerT;
  readonly items: readonly ChoiceItem[];
  readonly mode: string;
  readonly onChange: (mode: ApprovalMode) => void;
  readonly onOpenProjectRules: () => void;
  readonly disabled?: boolean;
}

export function accessControl({
  t,
  items,
  mode,
  onChange,
  onOpenProjectRules,
  disabled,
}: AccessControlInput): ToolbarControl | null {
  const current = items.find((item) => item.value === mode) ?? items[0];
  return choicePickerControl({
    id: "access",
    items,
    value: current?.value ?? null,
    onChange: (next) => {
      const picked = MODE_OPTIONS.find((option) => option.mode === next);
      if (picked) onChange(picked.mode);
    },
    name: t(($) => $.ai.approval.selectorAriaLabel, { mode: current?.label ?? "" }),
    icon: Lock,
    showIcon: true,
    tooltip: [current?.label, current?.description].filter((line): line is string => Boolean(line)),
    disabled,
    reason: t(($) => $.ai.composer.lockedWhileRunning),
    action: {
      label: t(($) => $.ai.approval.editProjectRules),
      icon: Settings2,
      onSelect: onOpenProjectRules,
      testId: "ai-access-project-rules",
    },
    testId: "ai-access-picker",
  });
}
