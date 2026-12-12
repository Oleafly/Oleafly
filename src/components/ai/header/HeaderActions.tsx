import { useTranslation } from "react-i18next";
import type { HeaderAction } from "@/components/ai/assistant-contracts";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  CONTROL_GAP,
  ICON_BUTTON_WIDTH,
  MENU_ICON,
  MORE_BUTTON_WIDTH,
  type ToolbarControl,
  ToolbarMore,
  ToolbarOverflow,
  fitWidth,
} from "@/components/ui/toolbar-overflow";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";

const CRUMB_RESERVE_REM = 8;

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

export function HeaderActionsMenu({ actions }: Readonly<{ actions: readonly HeaderAction[] }>) {
  const { t } = useTranslation(["shell"]);
  if (actions.length === 0) return null;
  return (
    <div data-testid="assistant-header-actions" className="ml-auto flex shrink-0">
      <ToolbarMore label={t(($) => $.shell.toolbar.moreActions)} hidden={actions.map(headerControl)} />
    </div>
  );
}

export function HeaderActions({ actions }: Readonly<{ actions: readonly HeaderAction[] }>) {
  const { t } = useTranslation(["shell"]);
  if (actions.length === 0) return null;
  const controls = actions.map(headerControl);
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
      className="justify-end"
      style={{ minWidth: `min(${natural / 16}rem, max(${MORE_BUTTON_WIDTH / 16}rem, calc(100% - ${CRUMB_RESERVE_REM}rem)))` }}
    />
  );
}
