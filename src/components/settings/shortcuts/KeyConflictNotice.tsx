import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { keyActionLabel } from "@/components/settings/shortcuts/key-labels";
import { announce } from "@/components/ui/announcer";
import { Button } from "@/components/ui/button";
import { TONES } from "@/components/ui/tones";
import { formatList } from "@/lib/intl";
import { keyText } from "@/lib/keyboard";
import { actionId, actionsMeet, assignKey, type KeyAction, type KeyConflict, sameAction } from "@/lib/keymap-conflicts";
import { cn } from "@/lib/utils";

/** Two actions waiting for one key, which an older setup or a file can bring along. */
export function KeyConflictNotice({ conflicts }: Readonly<{ conflicts: readonly KeyConflict[] }>) {
  const { t } = useTranslation(["common", "settings"]);
  if (conflicts.length === 0) return null;

  const keep = (conflict: KeyConflict, kept: KeyAction) => {
    for (const other of conflict.actions) {
      if (!sameAction(other, kept) && actionsMeet(other, kept)) assignKey(other, "");
    }
    announce(
      t(($) => $.settings.shortcuts.application.recorded, {
        action: keyActionLabel(kept),
        shortcut: keyText(conflict.key),
      }),
    );
  };

  return (
    <div className="flex flex-col gap-2" data-testid="key-conflicts">
      {conflicts.map((conflict) => (
        <SettingsRow
          key={conflict.key}
          icon={<TriangleAlert aria-hidden className={cn("mt-0.5 size-4 shrink-0", TONES.amber.icon)} />}
          label={t(($) => $.settings.shortcuts.conflicts.shared, {
            shortcut: keyText(conflict.key),
            actions: formatList(conflict.actions.map(keyActionLabel)),
          })}
          footer={
            <div className="flex flex-wrap justify-end gap-2">
              {conflict.actions.map((action) => (
                <Button key={actionId(action)} type="button" size="sm" variant="outline" onClick={() => keep(conflict, action)}>
                  {t(($) => $.settings.shortcuts.conflicts.keep, { action: keyActionLabel(action) })}
                </Button>
              ))}
            </div>
          }
        />
      ))}
    </div>
  );
}
