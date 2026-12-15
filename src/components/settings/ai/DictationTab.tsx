import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { InlineAlert } from "@/components/ui/inline-alert";
import { SectionHeading } from "@/components/ui/section-heading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InfoHint } from "@/components/ui/info-hint";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { DictationModelTable } from "@/components/ai/composer/DictationModelTable";
import { currentLocale } from "@/i18n";
import {
  AUTO_LANGUAGE,
  DEFAULT_MICROPHONE,
  type DictationDevice,
  dictationDevices,
  dictationStatus,
  WHISPER_LANGUAGES,
  whisperLanguageName,
} from "@/lib/dictation";
import { logError } from "@/lib/log";
import { type DictationEnterAction, useDictationStore } from "@/store/dictation";

const TRIGGER = "w-56";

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
  const hold = useDictationStore((state) => state.hold);
  const setPreference = useDictationStore((state) => state.setPreference);
  const [unsupported, setUnsupported] = useState<"system" | "processor" | null>(null);
  const heading = useId();
  useEffect(() => {
    let live = true;
    void dictationStatus().then((status) => {
      if (live) setUnsupported(status.supported ? null : (status.unsupported ?? "system"));
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <div data-testid="ai-dictation-settings" className="space-y-4">
      {unsupported && (
        <InlineAlert tone="warning" live={false}>
          {unsupported === "processor"
            ? t(($) => $.settings.ai.dictation.unsupportedProcessor)
            : t(($) => $.settings.ai.dictation.unsupported)}
        </InlineAlert>
      )}
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <SectionHeading id={heading}>{t(($) => $.settings.ai.dictation.model.label)}</SectionHeading>
          <InfoHint label={t(($) => $.settings.ai.dictation.about)} side="right">
            {t(($) => $.settings.ai.dictation.description)}
          </InfoHint>
        </div>
        <p className="text-xs text-muted-foreground">{t(($) => $.settings.ai.dictation.model.description)}</p>
        <DictationModelTable />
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
      <SettingsToggleRow
        label={t(($) => $.settings.ai.dictation.hold.label)}
        description={t(($) => $.settings.ai.dictation.hold.description)}
        checked={hold}
        onChange={(value) => setPreference({ hold: value })}
        testId="dictation-hold"
      />
    </div>
  );
}
