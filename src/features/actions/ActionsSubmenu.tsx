import { Workflow } from "lucide-react";
import { Fragment, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { logError } from "@/lib/log";
import { ActionIcon } from "./icons";
import { useProjectLanguage } from "./language";
import { groupRecords, usableActions } from "./library-view";
import { openActionSettings } from "./open-settings";
import { useActionStore } from "./store";

/** Actions in the editor's own menu, where the selection is already made. */
export function ActionsSubmenu() {
  const { t } = useTranslation(["shell"]);
  const language = useProjectLanguage();
  const records = useActionStore((state) => state.records);
  const state = useActionStore((store) => store.state);
  const groups = useMemo(() => groupRecords(usableActions({ records, state }, language)), [language, records, state]);
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger data-testid="context-actions">
        <Workflow className="mr-2 size-4" /> {t(($) => $.shell.actions.label)}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-h-[70vh] w-64 overflow-y-auto">
        {groups.map((group) => (
          <Fragment key={group.key}>
            {group.records.map((record) => (
              <ContextMenuItem
                key={record.id}
                keys={record.keys || undefined}
                onClick={() =>
                  // The menu gives the editor its focus back first.
                  setTimeout(() => void import("./runner").then((runner) => runner.runAction(record)).catch((error: unknown) => void logError("run an action from the editor menu", error)))
                }
              >
                <ActionIcon name={record.icon} className="mr-2" /> <span className="min-w-0 truncate">{record.name}</span>
              </ContextMenuItem>
            ))}
            <ContextMenuSeparator />
          </Fragment>
        ))}
        <ContextMenuItem onClick={openActionSettings}>{t(($) => $.shell.actions.manage)}</ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
