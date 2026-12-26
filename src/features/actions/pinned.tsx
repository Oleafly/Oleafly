import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/spinner";
import { dividerControl, ICON_BUTTON_WIDTH, type ToolbarControl, ToolbarMenuItem } from "@/components/ui/toolbar-overflow";
import { Tooltip } from "@/components/ui/tooltip";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { logError } from "@/lib/log";
import { ACTION_ICONS, ActionIcon } from "./icons";
import { fitsLanguage, useProjectLanguage } from "./language";
import { useRunStore } from "./runs";
import { findAction, groupKey, useActionStore } from "./store";

function toggle(id: string, runId: string | undefined): void {
  void import("./runner")
    .then((runner) => {
      const record = findAction(id);
      if (runId) runner.stopRun(runId);
      else if (record) return runner.runAction(record);
    })
    .catch((error: unknown) => void logError("run a pinned action", error));
}

/** Pinned actions as buttons that fold into the toolbar's menu like the others. */
export function usePinnedActions(): ToolbarControl[] {
  const { t } = useTranslation(["shell"]);
  const records = useActionStore((state) => state.records);
  const offGroups = useActionStore((state) => state.state.offGroups);
  const runs = useRunStore((state) => state.runs);
  const language = useProjectLanguage();
  return useMemo(() => {
    const pinned = records.filter((record) => record.pinned && !offGroups.includes(groupKey(record)) && fitsLanguage(record, language));
    if (pinned.length === 0) return [];
    return [
      dividerControl("divider-actions"),
      ...pinned.map(({ id, name, icon, keys }): ToolbarControl => {
        const running = runs.find((run) => run.actionId === id && run.state === "running")?.id;
        const label = running ? t(($) => $.shell.actions.stop, { name }) : name;
        return {
          id: `action:${id}`,
          width: ICON_BUTTON_WIDTH,
          active: running !== undefined,
          render: () => (
            <Tooltip label={label} keys={keys || undefined} side="bottom">
              <button
                type="button"
                data-testid="pinned-action"
                aria-label={label}
                aria-keyshortcuts={ariaKeyShortcuts(keys || undefined)}
                // The selection the action works on stays in the editor.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => toggle(id, running)}
                className="flex size-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-focus focus-visible:text-focus-foreground"
              >
                {running ? <Spinner size="sm" /> : <ActionIcon name={icon} />}
              </button>
            </Tooltip>
          ),
          renderMenu: () => <ToolbarMenuItem key={id} icon={ACTION_ICONS[icon] ?? ACTION_ICONS.play} label={label} keys={keys || undefined} onSelect={() => toggle(id, running)} />,
        };
      }),
    ];
  }, [language, offGroups, records, runs, t]);
}
