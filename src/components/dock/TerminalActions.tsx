import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Columns2, Minus, Plus, Rows2, Settings2, Trash2, Workflow } from "lucide-react";
import { type GroupAction, groupControl, ToolbarGroup } from "@/components/ui/toolbar-group";
import { closeTerminals } from "@/lib/terminal-lifecycle";
import { useRunStore } from "@/features/actions/runs";
import { useSettingsStore } from "@/store/settings";
import { useShortcutKey } from "@/store/shortcuts";
import { TERMINAL_LIMIT, terminalLimitMessage, useTerminalsStore } from "@/store/terminals";
import { groupOf, splitRefusal, splitTerminal, useTerminalGroups } from "./terminal-groups";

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
  const actions: GroupAction[] = [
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
  return (
    <ToolbarGroup
      controls={actions.map((action) => groupControl(action, `dock-terminal-${action.id}`))}
      label={t(($) => $.shell.toolbar.moreActions)}
      lead={lead}
      showAllUntilMeasured
      data-testid="dock-terminal-actions"
    />
  );
}
