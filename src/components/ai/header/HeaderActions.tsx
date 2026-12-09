import { useTranslation } from "react-i18next";
import type { HeaderAction } from "@/components/ai/assistant-contracts";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  CONTROL_GAP,
  ICON_BUTTON_WIDTH,
  MENU_ICON,
  MORE_BUTTON_WIDTH,
  type ToolbarControl,
  ToolbarOverflow,
  fitWidth,
} from "@/components/ui/toolbar-overflow";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { cn } from "@/lib/utils";

const CRUMB_RESERVE_REM = 8;
const SHARED_SLOT: Readonly<Record<string, string>> = { "agent-setup": "settings" };

const slotOf = (id: string): string => SHARED_SLOT[id] ?? id;

export function headerActionSlots(lists: readonly (readonly HeaderAction[])[]): string[] {
  const slots: string[] = [];
  for (const list of lists) {
    let at = 0;
    for (const action of list) {
      const slot = slotOf(action.id);
      const index = slots.indexOf(slot);
      if (index >= 0) at = index + 1;
      else slots.splice(at++, 0, slot);
    }
  }
  return slots;
}

function slotSpacer(slot: string): ToolbarControl {
  return {
    id: `slot-${slot}`,
    width: ICON_BUTTON_WIDTH,
    render: () => <span aria-hidden data-header-slot={slot} className="size-7 shrink-0" />,
    renderMenu: () => null,
  };
}

function slottedControls(actions: readonly HeaderAction[], slots: readonly string[] | undefined): ToolbarControl[] {
  if (!slots) return actions.map(headerControl);
  const bySlot = new Map(actions.map((action) => [slotOf(action.id), action]));
  const known = new Set(slots);
  return [
    ...slots.map((slot) => {
      const action = bySlot.get(slot);
      return action ? headerControl(action) : slotSpacer(slot);
    }),
    ...actions.filter((action) => !known.has(slotOf(action.id))).map(headerControl),
  ];
}

function headerControl(action: HeaderAction): ToolbarControl {
  const Icon = action.icon;
  return {
    id: action.id,
    width: ICON_BUTTON_WIDTH,
    render: () => (
      <TooltipIconButton
        label={action.label}
        tone="muted"
        disabled={action.disabled}
        data-testid={action.testId}
        data-tour={action.dataTour}
        onClick={action.onSelect}
      >
        <Icon />
      </TooltipIconButton>
    ),
    renderMenu: () => (
      <DropdownMenuItem
        key={action.id}
        disabled={action.disabled}
        data-testid={action.testId}
        data-tour={action.dataTour}
        onSelect={action.onSelect}
      >
        <Icon className={MENU_ICON} />
        {action.label}
      </DropdownMenuItem>
    ),
  };
}

export function HeaderActions({
  actions,
  slots,
  reserveRem = CRUMB_RESERVE_REM,
  className,
}: Readonly<{ actions: readonly HeaderAction[]; slots?: readonly string[]; reserveRem?: number; className?: string }>) {
  const { t } = useTranslation(["shell"]);
  const controls = slottedControls(actions, slots);
  if (controls.length === 0) return null;
  const natural = fitWidth(
    controls,
    { visible: controls.length, collapsed: false },
    { gap: CONTROL_GAP, more: MORE_BUTTON_WIDTH, frame: 0 },
  );
  return (
    <ToolbarOverflow
      controls={controls}
      label={t(($) => $.shell.toolbar.moreActions)}
      showAllUntilMeasured
      data-testid="assistant-header-actions"
      className={cn("justify-end", className)}
      style={{ minWidth: `min(${natural / 16}rem, max(${MORE_BUTTON_WIDTH / 16}rem, calc(100% - ${reserveRem}rem)))` }}
    />
  );
}
