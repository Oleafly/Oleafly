import { EmptyState } from "@/components/ui/empty";
import { EmptyArt } from "@/components/ui/empty-art";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { useTranslation } from "react-i18next";
import { CircleArrowDown, Info, Search, Trash2 } from "lucide-react";
import type { DictionaryInfo } from "@oleafly/backend-port";
import { Tooltip } from "@/components/ui/tooltip";
import { currentLocale } from "@/i18n";
import { formatDownloadSize } from "@/lib/download-size";
import { logError } from "@/lib/log";
import {
  DEFAULT_DICTIONARY_LOCALE,
  dictionaryLabel,
  loadDictionaryCatalog,
  matchesDictionaryQuery,
  normalizeDictionaryLocale,
  refreshDictionaryCatalog,
} from "@/lib/proofreading/dictionary-catalog";
import { forgetProofreadingDictionary } from "@/lib/proofreading/client";
import { notifyError } from "@/lib/toast";
import { removeDictionary, resetProjectDictionaryLocaleOnDeviceCmd } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { notifyProofreadingSettingsChanged, useSettingsStore } from "@/store/settings";
import { useProofreadingStore } from "@/store/proofreading";
import { useDictionaryDownload } from "./DictionaryLocalePicker";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { useScrollTopOnChange } from "@/hooks/use-scroll-top-on-change";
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
  const { t } = useTranslation(["common", "settings", "shell"]);
  const [entries, setEntries] = useState<DictionaryInfo[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const listRef = useScrollTopOnChange<HTMLDivElement>(query);
  const { busy, download } = useDictionaryDownload();
  const locked = busyId !== null || busy !== null;
  const selected = useSettingsStore((state) => state.dictionaryLocale);
  // Keep the keyboard traversal order stable as the radio selection changes.
  const [initialDefault] = useState(selected);
  const setDictionaryLocale = useSettingsStore((state) => state.setDictionaryLocale);
  const missing = useProofreadingStore((state) => state.source.missingDictionaryLocales);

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
        notifyProofreadingSettingsChanged("dictionaryRemoved", useSettingsStore.getState());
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
  const catalog = useMemo(() => {
    const collator = new Intl.Collator(uiLocale);
    const rank = (entry: DictionaryInfo) => {
      if (missing?.includes(entry.id)) return 0;
      if (entry.id === initialDefault) return 1;
      return entry.state === "available" ? 3 : 2;
    };
    return entries.map((entry) => ({ entry, label: dictionaryLabel(entry, uiLocale) }))
      .sort((a, b) => rank(a.entry) - rank(b.entry) || collator.compare(a.label, b.label));
  }, [entries, missing, initialDefault, uiLocale]);
  const visible = catalog.filter(({ entry }) => matchesDictionaryQuery(entry, uiLocale, query));
  const install = (entry: DictionaryInfo) => download(entry, (next) => {
    setEntries(next);
    notifyProofreadingSettingsChanged("dictionaryInstalled", useSettingsStore.getState());
  });

  return (
    <div className="flex flex-col gap-3">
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

      <p className="text-xs leading-relaxed text-muted-foreground">
        {t(($) => $.settings.downloads.dictionaries.note)}
      </p>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          className="pl-9"
          aria-label={t(($) => $.settings.downloads.dictionaries.search)}
          placeholder={t(($) => $.settings.downloads.dictionaries.search)}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <RadioGroup
        ref={listRef}
        className="max-h-60 gap-0 overflow-y-auto rounded-lg border bg-card"
        aria-label={t(($) => $.shell.settings.general.dictionary.ariaLabel)}
        value={selected}
        onValueChange={setDictionaryLocale}
        disabled={locked}
      >
        {visible.length === 0 ? (
          <EmptyState
            size="compact"
            className="px-3 py-6"
            icon={<EmptyArt name="languages" className="max-w-[10rem]" />}
            description={t(($) => $.settings.downloads.dictionaries.empty)}
          />
        ) : (
          visible.map(({ entry, label }) => (
            <div
              key={entry.id}
              data-testid={entry.state === "installed" ? `dictionary-row-${entry.id}` : undefined}
              className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0"
            >
              {entry.state === "available" ? (
                <CircleArrowDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <RadioGroupItem id={`spelling-pack-${entry.id}`} value={entry.id} aria-label={label} />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {entry.state === "available" ? (
                    <span className="text-sm font-medium">{label}</span>
                  ) : (
                    <label className="cursor-pointer text-sm font-medium" htmlFor={`spelling-pack-${entry.id}`}>{label}</label>
                  )}
                  {entry.id === selected && (
                    <Badge variant="primaryGhost" size="sm">{t(($) => $.common.state.default)}</Badge>
                  )}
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
              {entry.state === "available" && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={locked}
                  aria-label={`${t(($) => $.settings.downloads.actions.download)} ${label}`}
                  onClick={() => void install(entry)}
                >
                  {busy?.id === entry.id && <Spinner size="xs" />}
                  {t(($) => $.settings.downloads.actions.download)}
                </Button>
              )}
              {entry.state === "installed" && (
                <Button
                  variant="secondary"
                  size="sm"
                  danger
                  type="button"
                  data-testid={`dictionary-remove-${entry.id}`}
                  onClick={() => void remove(entry)}
                  disabled={locked}
                  aria-label={`${t(($) => $.common.actions.remove)} ${label}`}
                >
                  <Trash2 className="size-3.5" /> {t(($) => $.common.actions.remove)}
                </Button>
              )}
            </div>
          ))
        )}
      </RadioGroup>
    </div>
  );
}
