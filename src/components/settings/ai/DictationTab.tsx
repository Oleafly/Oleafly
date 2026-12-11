import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { SectionHeading } from "@/components/ui/section-heading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SettingsNote } from "@/components/settings/SettingsNote";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { currentLocale } from "@/i18n";
import {
  AUTO_LANGUAGE,
  DEFAULT_MICROPHONE,
  DICTATION_MODELS,
  type DictationDevice,
  type DictationModelId,
  dictationDevices,
  dictationStatus,
  modelMegabytes,
  WHISPER_LANGUAGES,
  whisperLanguageName,
} from "@/lib/dictation";
import { formatNumber } from "@/lib/intl";
import { logError } from "@/lib/log";
import { type DictationEnterAction, useDictationStore } from "@/store/dictation";

const TRIGGER = "w-56";

function ModelRow({ id }: Readonly<{ id: DictationModelId }>) {
  const { t } = useTranslation(["common", "settings"]);
  const info = useDictationStore((state) => state.models?.find((model) => model.id === id));
  const progress = useDictationStore((state) => state.progress[id]);
  const failure = useDictationStore((state) => state.failures[id]);
  const download = useDictationStore((state) => state.download);
  const cancelDownload = useDictationStore((state) => state.cancelDownload);
  const remove = useDictationStore((state) => state.remove);
  const radio = useId();
  const size = info
    ? t(($) => $.settings.downloads.size.megabytes, { value: formatNumber(modelMegabytes(info.bytes)) })
    : "";
  const names = {
    base: t(($) => $.settings.ai.dictation.model.fast, { size }),
    small: t(($) => $.settings.ai.dictation.model.accurate, { size }),
    "large-v3-turbo": t(($) => $.settings.ai.dictation.model.best, { size }),
  } satisfies Record<DictationModelId, string>;
  const downloading = progress !== undefined;
  const ready = !downloading && info?.state === "ready";
  return (
    <div data-testid={`dictation-model-${id}`} className="flex flex-wrap items-center gap-3 border-b px-3 py-2.5 last:border-b-0">
      <RadioGroupItem id={radio} value={id} />
      <label htmlFor={radio} className="min-w-0 flex-1 cursor-pointer text-sm font-medium">
        {names[id]}
      </label>
      {info && (
        <Badge variant={ready ? "success" : "muted"} size="sm">
          {downloading
            ? t(($) => $.settings.ai.dictation.model.downloading, {
                progress: formatNumber(progress, { style: "percent", maximumFractionDigits: 0 }),
              })
            : ready
              ? t(($) => $.settings.ai.dictation.model.ready)
              : t(($) => $.settings.ai.dictation.model.missing)}
        </Badge>
      )}
      {downloading ? (
        <Button size="xs" variant="outline" onClick={() => cancelDownload(id)} data-testid={`dictation-model-cancel-${id}`}>
          {t(($) => $.common.actions.cancel)}
        </Button>
      ) : ready ? (
        <Button danger size="xs" variant="outline" onClick={() => void remove(id)} data-testid={`dictation-model-remove-${id}`}>
          {t(($) => $.common.actions.remove)}
        </Button>
      ) : (
        info && (
          <Button size="xs" variant="outline" onClick={() => void download(id)} data-testid={`dictation-model-download-${id}`}>
            {t(($) => $.settings.ai.dictation.model.download)}
          </Button>
        )
      )}
      {failure && (
        <InlineAlert className="basis-full">
          {t(($) => $.settings.ai.dictation.model.downloadFailed, { message: failure })}
        </InlineAlert>
      )}
    </div>
  );
}

function LanguageSelect() {
  const { t } = useTranslation(["common", "settings"]);
  const language = useDictationStore((state) => state.language);
  const setPreference = useDictationStore((state) => state.setPreference);
  const [query, setQuery] = useState("");
  const locale = currentLocale();
  const languages = useMemo(
    () =>
      WHISPER_LANGUAGES.map((code) => ({ code, name: whisperLanguageName(code, locale) })).sort((left, right) =>
        left.name.localeCompare(right.name, locale),
      ),
    [locale],
  );
  const needle = query.trim().toLocaleLowerCase(locale);
  const shown = needle
    ? languages.filter(({ code, name }) => name.toLocaleLowerCase(locale).includes(needle) || code === needle)
    : languages;
  const auto = t(($) => $.settings.ai.dictation.language.auto);
  const choose = (value: string) => {
    setQuery("");
    setPreference({ language: value });
  };
  return (
    <Select value={language} onValueChange={choose}>
      <SelectTrigger data-testid="dictation-language" aria-label={t(($) => $.settings.ai.dictation.language.label)} className={TRIGGER}>
        <SelectValue>{language === AUTO_LANGUAGE ? auto : whisperLanguageName(language, locale)}</SelectValue>
      </SelectTrigger>
      <SelectContent
        align="end"
        className="max-h-80"
        search={{
          value: query,
          onChange: setQuery,
          label: t(($) => $.settings.ai.dictation.language.search),
          onEnter: () => {
            const first = shown[0];
            if (first) choose(first.code);
          },
        }}
      >
        {!needle && <SelectItem value={AUTO_LANGUAGE}>{auto}</SelectItem>}
        {shown.map(({ code, name }) => (
          <SelectItem key={code} value={code}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function MicrophoneSelect() {
  const { t } = useTranslation(["common", "settings"]);
  const device = useDictationStore((state) => state.device);
  const setPreference = useDictationStore((state) => state.setPreference);
  const [devices, setDevices] = useState<DictationDevice[]>([]);
  useEffect(() => {
    let live = true;
    dictationDevices()
      .then((found) => {
        if (live) setDevices(found);
      })
      .catch((error: unknown) => void logError("list microphones", error));
    return () => {
      live = false;
    };
  }, []);
  const fallback = t(($) => $.settings.ai.dictation.microphone.default);
  const chosen = devices.find((entry) => entry.id === device);
  return (
    <Select value={chosen ? device : DEFAULT_MICROPHONE} onValueChange={(value) => setPreference({ device: value })}>
      <SelectTrigger data-testid="dictation-microphone" aria-label={t(($) => $.settings.ai.dictation.microphone.label)} className={TRIGGER}>
        <SelectValue>{chosen?.name ?? fallback}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value={DEFAULT_MICROPHONE}>{fallback}</SelectItem>
        {devices.map((entry) => (
          <SelectItem key={entry.id} value={entry.id}>
            {entry.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function EnterSelect() {
  const { t } = useTranslation(["common", "settings"]);
  const enter = useDictationStore((state) => state.enter);
  const setPreference = useDictationStore((state) => state.setPreference);
  const labels: Record<DictationEnterAction, string> = {
    insert: t(($) => $.settings.ai.dictation.enter.insert),
    send: t(($) => $.settings.ai.dictation.enter.send),
  };
  return (
    <Select value={enter} onValueChange={(value) => setPreference({ enter: value === "send" ? "send" : "insert" })}>
      <SelectTrigger data-testid="dictation-enter" aria-label={t(($) => $.settings.ai.dictation.enter.label)} className={TRIGGER}>
        <SelectValue>{labels[enter]}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="insert">{labels.insert}</SelectItem>
        <SelectItem value="send">{labels.send}</SelectItem>
      </SelectContent>
    </Select>
  );
}

export function DictationTab() {
  const { t } = useTranslation(["common", "settings"]);
  const model = useDictationStore((state) => state.model);
  const setPreference = useDictationStore((state) => state.setPreference);
  const refreshModels = useDictationStore((state) => state.refreshModels);
  const [supported, setSupported] = useState(true);
  const heading = useId();
  useEffect(() => {
    let live = true;
    void dictationStatus().then((status) => {
      if (live) setSupported(status.supported);
    });
    void refreshModels();
    return () => {
      live = false;
    };
  }, [refreshModels]);
  return (
    <div data-testid="ai-dictation-settings" className="space-y-4">
      <SettingsNote>{t(($) => $.settings.ai.dictation.description)}</SettingsNote>
      {!supported && (
        <InlineAlert tone="warning" live={false}>
          {t(($) => $.settings.ai.dictation.unsupported)}
        </InlineAlert>
      )}
      <div className="space-y-2">
        <SectionHeading id={heading}>{t(($) => $.settings.ai.dictation.model.label)}</SectionHeading>
        <p className="text-xs text-muted-foreground">{t(($) => $.settings.ai.dictation.model.description)}</p>
        <RadioGroup
          aria-labelledby={heading}
          value={model}
          onValueChange={(value) => setPreference({ model: value as DictationModelId })}
          className="gap-0 overflow-hidden rounded-lg border bg-card"
        >
          {DICTATION_MODELS.map((id) => (
            <ModelRow key={id} id={id} />
          ))}
        </RadioGroup>
      </div>
      <SettingsRow
        label={t(($) => $.settings.ai.dictation.language.label)}
        description={t(($) => $.settings.ai.dictation.language.description)}
        control={<LanguageSelect />}
      />
      <SettingsRow
        label={t(($) => $.settings.ai.dictation.microphone.label)}
        description={t(($) => $.settings.ai.dictation.microphone.description)}
        control={<MicrophoneSelect />}
      />
      <SettingsRow
        label={t(($) => $.settings.ai.dictation.enter.label)}
        description={t(($) => $.settings.ai.dictation.enter.description)}
        control={<EnterSelect />}
      />
    </div>
  );
}
