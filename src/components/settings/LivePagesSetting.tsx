import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Button } from "@/components/ui/button";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { useTexyonStore } from "@/features/live-pages/latex/install";
import { formatBytes } from "@/lib/format-bytes";
import { useSettingsStore } from "@/store/settings";

export function LivePagesSetting() {
  const { t } = useTranslation(["shell"]);
  const enabled = useSettingsStore((state) => state.livePages);
  const setEnabled = useSettingsStore((state) => state.setLivePages);
  const { install, failure, refresh, remove } = useTexyonStore();

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const engine = () => {
    if (!install) return null;
    if (!install.offered) return t(($) => $.shell.settings.experimentation.livePages.unsupported);
    if (install.installed) {
      return t(($) => $.shell.settings.experimentation.livePages.installed, {
        version: install.version,
        license: install.license,
      });
    }
    return t(($) => $.shell.settings.experimentation.livePages.download, { size: formatBytes(install.downloadBytes ?? 0) });
  };
  const line = engine();

  return (
    <>
      <SettingsToggleRow
        testId="settings-live-pages"
        label={t(($) => $.shell.settings.experimentation.livePages.label)}
        description={t(($) => $.shell.settings.experimentation.livePages.description)}
        checked={enabled}
        onChange={setEnabled}
        details={line ? <p className="mt-1 text-xs text-muted-foreground">{line}</p> : undefined}
      />
      {install?.installed && !enabled ? (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={() => void remove()}>
            {t(($) => $.shell.settings.experimentation.livePages.remove)}
          </Button>
        </div>
      ) : null}
      {failure ? <InlineAlert>{failure}</InlineAlert> : null}
    </>
  );
}
