import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Mic, Settings2 } from "lucide-react";
import {
  COMPOSER_CHEVRON,
  COMPOSER_CONTROL,
  COMPOSER_ICON,
  COMPOSER_ICON_CONTROL,
} from "@/components/ai/model-picker/composer-control";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { currentLocale } from "@/i18n";
import {
  AUTO_LANGUAGE,
  DEFAULT_MICROPHONE,
  type DictationDevice,
  dictationDevices,
  WHISPER_LANGUAGES,
  whisperLanguageName,
} from "@/lib/dictation";
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { logError } from "@/lib/log";
import { cn } from "@/lib/utils";
import { useDictationStore } from "@/store/dictation";
import { useSettingsStore } from "@/store/settings";
import { DictationModelTable, useDictationModelNames } from "./DictationModelTable";

interface DictationButtonProps {
  readonly label: string;
  readonly keys: string;
  readonly onStart: () => void;
  readonly onRelease: () => void;
}

function openDictationSettings() {
  const settings = useSettingsStore.getState();
  settings.setSettingsInitialSection("ai");
  settings.setSettingsScrollTarget("ai-dictation");
  settings.setSettingsOpen(true);
}

function DictationMenu() {
  const { t } = useTranslation(["common", "ai", "settings"]);
  const device = useDictationStore((state) => state.device);
  const language = useDictationStore((state) => state.language);
  const model = useDictationStore((state) => state.model);
  const hold = useDictationStore((state) => state.hold);
  const setPreference = useDictationStore((state) => state.setPreference);
  const refreshModels = useDictationStore((state) => state.refreshModels);
  const names = useDictationModelNames();
  const [devices, setDevices] = useState<DictationDevice[] | null>(null);
  const locale = currentLocale();
  const languages = useMemo(
    () =>
      WHISPER_LANGUAGES.map((code) => ({ code, name: whisperLanguageName(code, locale) })).sort((left, right) =>
        left.name.localeCompare(right.name, locale),
      ),
    [locale],
  );
  const auto = t(($) => $.settings.ai.dictation.language.auto);
  const languageName = language === AUTO_LANGUAGE ? auto : whisperLanguageName(language, locale);
  const load = (open: boolean) => {
    if (!open) return;
    void refreshModels();
    dictationDevices()
      .then(setDevices)
      .catch((error: unknown) => void logError("list dictation microphones", error));
  };
  return (
    <DropdownMenu onOpenChange={load}>
      <Tooltip label={t(($) => $.ai.composer.dictation.settingsMenu)} side="top">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t(($) => $.ai.composer.dictation.settingsMenu)}
            data-testid="composer-dictate-menu"
            className={cn(COMPOSER_CONTROL, "w-4 justify-center px-0")}
          >
            <ChevronDown aria-hidden className={COMPOSER_CHEVRON} />
          </button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent align="end" side="top" className="w-72">
        <DropdownMenuLabel>{t(($) => $.settings.ai.dictation.microphone.label)}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={device} onValueChange={(value) => setPreference({ device: value })}>
          <DropdownMenuRadioItem value={DEFAULT_MICROPHONE}>
            {t(($) => $.settings.ai.dictation.microphone.default)}
          </DropdownMenuRadioItem>
          {(devices ?? []).map((entry) => (
            <DropdownMenuRadioItem key={entry.id} value={entry.id}>
              {entry.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <span className="min-w-0 flex-1 truncate">{t(($) => $.settings.ai.dictation.language.label)}</span>
            <span className="ml-2 max-w-28 truncate text-xs text-muted-foreground">{languageName}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 w-56 overflow-y-auto">
            <DropdownMenuRadioGroup value={language} onValueChange={(value) => setPreference({ language: value })}>
              <DropdownMenuRadioItem value={AUTO_LANGUAGE}>{auto}</DropdownMenuRadioItem>
              {languages.map((entry) => (
                <DropdownMenuRadioItem key={entry.code} value={entry.code}>
                  {entry.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <span className="min-w-0 flex-1 truncate">{t(($) => $.ai.composer.dictation.model)}</span>
            <span className="ml-2 max-w-28 truncate text-xs text-muted-foreground">{names[model]}</span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-[min(40rem,calc(100vw-2rem))] p-2">
            <DictationModelTable removable />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          onSelect={(event) => {
            event.preventDefault();
            setPreference({ hold: !hold });
          }}
          data-testid="composer-dictate-hold"
        >
          <span className="min-w-0 flex-1">{t(($) => $.settings.ai.dictation.hold.label)}</span>
          <Switch checked={hold} tabIndex={-1} aria-hidden className="pointer-events-none" />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openDictationSettings}>
          <Settings2 aria-hidden className="size-4 text-muted-foreground" />
          {t(($) => $.ai.composer.dictation.moreSettings)}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DictationButton({ label, keys, onStart, onRelease }: DictationButtonProps) {
  const hold = useDictationStore((state) => state.hold);
  const holdKey = (key: string) => key === " " || key === "Enter";
  return (
    <span className="flex shrink-0 items-center">
      <Tooltip label={label} keys={keys} side="top">
        <button
          type="button"
          aria-label={label}
          aria-keyshortcuts={ariaKeyShortcuts(keys)}
          data-testid="composer-dictate"
          data-hold={hold || undefined}
          onClick={hold ? undefined : onStart}
          onPointerDown={(event) => {
            if (!hold || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            onStart();
          }}
          onPointerUp={hold ? onRelease : undefined}
          onPointerCancel={hold ? onRelease : undefined}
          onKeyDown={(event) => {
            if (!hold || !holdKey(event.key)) return;
            event.preventDefault();
            if (!event.repeat) onStart();
          }}
          onKeyUp={(event) => {
            if (!hold || !holdKey(event.key)) return;
            event.preventDefault();
            onRelease();
          }}
          className={cn(COMPOSER_CONTROL, COMPOSER_ICON_CONTROL)}
        >
          <Mic aria-hidden className={COMPOSER_ICON} />
        </button>
      </Tooltip>
      <DictationMenu />
    </span>
  );
}
