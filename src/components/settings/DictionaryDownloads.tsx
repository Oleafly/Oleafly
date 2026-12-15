import { EmptyState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "react-i18next";
import { BookA, Info, Trash2 } from "lucide-react";
import type { DictionaryInfo } from "@oleafly/backend-port";
import { Tooltip } from "@/components/ui/tooltip";
import { currentLocale } from "@/i18n";
import { formatDownloadSize } from "@/lib/download-size";
import { logError } from "@/lib/log";
import {
  DEFAULT_DICTIONARY_LOCALE,
  dictionaryLabel,
  loadDictionaryCatalog,
  normalizeDictionaryLocale,
  refreshDictionaryCatalog,
} from "@/lib/proofreading/dictionary-catalog";
import { forgetProofreadingDictionary } from "@/lib/proofreading/client";
import { notifyError } from "@/lib/toast";
import { removeDictionary, resetProjectDictionaryLocaleOnDeviceCmd } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { SectionHeading } from "@/components/ui/section-heading";
import { Button } from "@/components/ui/button";

async function resetOpenProjectLocale(locale: string): Promise<boolean> {
  const { projectId, projectDictionaryLocale } = useFilesStore.getState();
  if (
    !projectId ||
    !projectDictionaryLocale ||
    normalizeDictionaryLocale(projectDictionaryLocale) !== locale
  ) {
    return false;
  }
  try {
    const meta = await resetProjectDictionaryLocaleOnDeviceCmd(projectId);
    if (useFilesStore.getState().projectId !== projectId) return false;
    const next = meta.dictionary_locale ?? null;
    useFilesStore.setState({ projectDictionaryLocale: next });
    return next !== projectDictionaryLocale;
  } catch (error) {
    void logError("reset the project spelling language", error);
    return false;
  }
}

export function DictionaryDownloads() {
  const { t } = useTranslation(["common", "settings"]);
  const [entries, setEntries] = useState<DictionaryInfo[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    loadDictionaryCatalog()
      .then(setEntries)
      .catch((error) => void logError("list spelling dictionaries", error));
  }, []);

  const remove = useCallback(
    async (entry: DictionaryInfo) => {
      setBusyId(entry.id);
      try {
        await removeDictionary(entry.id);
      } catch (error) {
        notifyError(
          "remove the spelling dictionary",
          error,
          t(($) => $.settings.engine.packages.error.remove, {
            name: dictionaryLabel(entry, currentLocale()),
          }),
        );
        setBusyId(null);
        return;
      }
      const removed = normalizeDictionaryLocale(entry.id);
      const restarted = forgetProofreadingDictionary(removed);
      const settings = useSettingsStore.getState();
      let announced = false;
      if (normalizeDictionaryLocale(settings.dictionaryLocale) === removed) {
        settings.setDictionaryLocale(DEFAULT_DICTIONARY_LOCALE);
        announced = true;
      }
      if (await resetOpenProjectLocale(removed)) announced = true;
      if (restarted && !announced) {
        const current = useSettingsStore.getState();
        window.dispatchEvent(
          new CustomEvent("oleafly:proofreading-settings-changed", {
            detail: {
              setting: "dictionaryRemoved",
              spellcheck: current.spellcheck,
              harper: current.harper,
            },
          }),
        );
      }
      try {
        setEntries(await refreshDictionaryCatalog());
      } catch (error) {
        void logError("list spelling dictionaries", error);
      } finally {
        setBusyId(null);
      }
    },
    [t],
  );

  const uiLocale = currentLocale();
  const installed = entries.filter((entry) => entry.state === "installed");

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center gap-1.5">
        <SectionHeading>
          {t(($) => $.settings.downloads.dictionaries.heading)}
        </SectionHeading>
        <Tooltip
          wide
          side="right"
          label={t(($) => $.settings.downloads.dictionaries.tooltip)}
        >
          <Info className="size-3.5 cursor-help text-muted-foreground/60 hover:text-muted-foreground" />
        </Tooltip>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {installed.length === 0 ? (
          <EmptyState
            size="compact"
            className="px-3 py-6"
            icon={<EmptyArt name="languages" className="max-w-[10rem]" />}
            description={t(($) => $.settings.downloads.dictionaries.empty)}
          />
        ) : (
          installed.map((entry) => (
            <div
              key={entry.id}
              data-testid={`dictionary-row-${entry.id}`}
              className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
            >
              <BookA className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">
                    {dictionaryLabel(entry, uiLocale)}
                  </span>
                  {entry.bytes > 0 && (
                    <Badge variant="countTint" size="sm" className="tabular-nums">
                      {formatDownloadSize(entry.bytes)}
                    </Badge>
                  )}
                </div>
                <p className="truncate text-[0.6875rem] text-muted-foreground">
                  {entry.id}
                  {entry.license.id ? ` · ${entry.license.id}` : ""}
                </p>
              </div>
              <Button variant="secondary" size="sm" danger
                type="button"
                data-testid={`dictionary-remove-${entry.id}`}
                onClick={() => void remove(entry)}
                disabled={busyId !== null}
              >
                <Trash2 className="size-3.5" /> {t(($) => $.common.actions.remove)}
              </Button>
            </div>
          ))
        )}
      </div>

      <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
        {t(($) => $.settings.downloads.dictionaries.note)}
      </p>
    </div>
  );
}
