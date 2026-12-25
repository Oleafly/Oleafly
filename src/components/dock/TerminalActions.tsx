import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Columns2, type LucideIcon, Minus, Plus, Rows2, Settings2, Trash2, Workflow } from "lucide-react";
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button";
import { GROUP_BUTTON, GROUP_BUTTON_WIDTH, ToolbarGroup } from "@/components/ui/toolbar-group";
import { ToolbarMenuItem, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import { closeTerminals } from "@/lib/terminal-lifecycle";
import { useRunStore } from "@/features/actions/runs";
import { useSettingsStore } from "@/store/settings";
import { useShortcutKey } from "@/store/shortcuts";
import { TERMINAL_LIMIT, terminalLimitMessage, useTerminalsStore } from "@/store/terminals";
import { groupOf, splitRefusal, splitTerminal, useTerminalGroups } from "./terminal-groups";

interface TerminalAction {
  id: string;
  icon: LucideIcon;
  label: string;
  keys?: string;
  refusal?: string | null;
  foldOrder?: number;
  run: () => void;
}

function ActionButton({ action }: Readonly<{ action: TerminalAction }>) {
  const refused = Boolean(action.refusal);
  return (
    <TooltipIconButton
      label={action.label}
      tooltip={action.refusal ?? action.label}
      keys={refused ? undefined : action.keys}
      aria-disabled={refused || undefined}
      data-testid={`dock-terminal-${action.id}`}
      onClick={() => {
        if (!refused) action.run();
      }}
      className={GROUP_BUTTON}
    >
      <action.icon aria-hidden />
    </TooltipIconButton>
  );
}

export function TerminalActions({ withClose, lead }: Readonly<{ withClose: boolean; lead?: ReactNode }>) {
  const { t } = useTranslation(["shell", "workspace"]);
  const total = useTerminalsStore((state) => state.tabs.length);
  const activeId = useTerminalsStore((state) => state.activeId);
  const groups = useTerminalGroups();
  const sideBySideKey = useShortcutKey("splitTerminalSideBySide");
  const stackedKey = useShortcutKey("splitTerminalStacked");
  const newKey = useShortcutKey("newTerminal");
  const closeKey = useShortcutKey("closeTerminal");
  const actionsRan = useRunStore((state) => state.runs.length > 0);
  const splitRefused = splitRefusal(groupOf(groups, activeId), total);
  const actions: TerminalAction[] = [
    ...(actionsRan
      ? [
          {
            id: "action-output",
            icon: Workflow,
            label: t(($) => $.shell.actions.showOutput),
            foldOrder: 4,
            run: () => useSettingsStore.getState().showActionOutput(),
          },
        ]
      : []),
    {
      id: "split-side-by-side",
      icon: Columns2,
      label: t(($) => $.workspace.terminal.splitSideBySide),
      keys: sideBySideKey,
      refusal: splitRefused,
      foldOrder: 3,
      run: () => splitTerminal("sideBySide"),
    },
    {
      id: "split-stacked",
      icon: Rows2,
      label: t(($) => $.workspace.terminal.splitStacked),
      keys: stackedKey,
      refusal: splitRefused,
      foldOrder: 2,
      run: () => splitTerminal("stacked"),
    },
    {
      id: "new",
      icon: Plus,
      label: t(($) => $.workspace.terminal.newTerminal),
      keys: newKey,
      refusal: total >= TERMINAL_LIMIT ? terminalLimitMessage() : null,
      run: () => useTerminalsStore.getState().addTerminal(),
    },
    ...(withClose
      ? [
          {
            id: "close",
            icon: Trash2,
            label: t(($) => $.workspace.terminal.closeActive),
            keys: closeKey,
            run: () => {
              if (activeId) void closeTerminals([activeId]);
            },
          },
        ]
      : []),
    {
      id: "settings",
      icon: Settings2,
      label: t(($) => $.workspace.terminal.settings),
      foldOrder: 1,
      run: () => useSettingsStore.getState().openSettingsAt("appearance", "terminal"),
    },
    {
      id: "minimize",
      icon: Minus,
      label: t(($) => $.workspace.terminal.minimize),
      run: () => useSettingsStore.getState().setTerminalOpen(false),
    },
  ];
  const controls: ToolbarControl[] = actions.map((action) => ({
    id: action.id,
    width: GROUP_BUTTON_WIDTH,
    foldOrder: action.foldOrder,
    render: () => <ActionButton action={action} />,
    renderMenu: () => (
      <ToolbarMenuItem
        key={action.id}
        icon={action.icon}
        label={action.label}
        keys={action.keys}
        disabled={Boolean(action.refusal)}
        onSelect={action.run}
      />
    ),
  }));
  return (
    <ToolbarGroup
      controls={controls}
      label={t(($) => $.shell.toolbar.moreActions)}
      lead={lead}
      showAllUntilMeasured
      data-testid="dock-terminal-actions"
    />
  );
}
