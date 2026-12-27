import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/spinner";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { Button } from "@/components/ui/button";
import { Input, LITERAL_INPUT } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { currentLocale } from "@/i18n";
import { describeError } from "@/lib/app-error";
import { dictionaryLabel } from "@/lib/proofreading/dictionary-catalog";
import {
  forgetLanguageTool,
  LANGUAGE_TOOL_LOCAL,
  LANGUAGE_TOOL_PUBLIC,
  languageToolCode,
  languageToolLanguages,
} from "@/lib/proofreading/language-tool";
import { useSettingsStore } from "@/store/settings";

type Place = "local" | "public" | "custom";
type Test = { state: "idle" } | { state: "testing" } | { state: "done"; checks: boolean } | { state: "failed"; message: string };

function placeOf(server: string): Place {
  if (server === LANGUAGE_TOOL_LOCAL) return "local";
  return server === LANGUAGE_TOOL_PUBLIC ? "public" : "custom";
}

export function LanguageToolSettings() {
  const { t } = useTranslation(["common", "shell"]);
  const enabled = useSettingsStore((state) => state.languageTool);
  const setEnabled = useSettingsStore((state) => state.setLanguageTool);
  const server = useSettingsStore((state) => state.languageToolServer);
  const setServer = useSettingsStore((state) => state.setLanguageToolServer);
  const english = useSettingsStore((state) => state.languageToolForEnglish);
  const setEnglish = useSettingsStore((state) => state.setLanguageToolForEnglish);
  const offline = useSettingsStore((state) => state.offline);
  const locale = useSettingsStore((state) => state.dictionaryLocale);
  const [place, setPlace] = useState<Place>(() => placeOf(server));
  const [draft, setDraft] = useState(server);
  const [test, setTest] = useState<Test>({ state: "idle" });
  const latest = useRef(0);

  useEffect(() => {
    setDraft(server);
    setTest({ state: "idle" });
    latest.current += 1;
  }, [server]);

  const choose = (next: Place) => {
    setPlace(next);
    if (next !== "custom") setServer(next === "local" ? LANGUAGE_TOOL_LOCAL : LANGUAGE_TOOL_PUBLIC);
  };

  const runTest = async () => {
    const run = ++latest.current;
    setTest({ state: "testing" });
    forgetLanguageTool();
    try {
      const languages = await languageToolLanguages(server, offline);
      if (run === latest.current) setTest({ state: "done", checks: languageToolCode(locale, languages) !== null });
    } catch (error) {
      if (run === latest.current) setTest({ state: "failed", message: describeError(error) });
    }
  };

  const language = dictionaryLabel({ id: locale, language: locale, region: null }, currentLocale());
  const help = {
    local: t(($) => $.shell.settings.general.languageTool.localHelp, { address: LANGUAGE_TOOL_LOCAL }),
    public: t(($) => $.shell.settings.general.languageTool.publicHelp),
    custom: t(($) => $.shell.settings.general.languageTool.customHelp),
  }[place];

  return (
    <>
      <SettingsToggleRow
        testId="settings-row-language-tool"
        label={t(($) => $.shell.settings.general.languageTool.label)}
        description={t(($) => $.shell.settings.general.languageTool.description)}
        checked={enabled}
        onChange={setEnabled}
      />
      {enabled ? (
        <>
          <SettingsRow
            testId="settings-row-language-tool-server"
            label={t(($) => $.shell.settings.general.languageTool.where)}
            description={help}
            details={
              <div className="mt-2 space-y-2">
                {place === "custom" ? (
                  <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setServer(draft);
                    }}
                  >
                    <Input
                      {...LITERAL_INPUT}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      aria-label={t(($) => $.shell.settings.general.languageTool.address)}
                      placeholder={LANGUAGE_TOOL_LOCAL}
                      maxLength={300}
                      className="min-w-0 flex-1 font-mono text-xs"
                    />
                    <Button type="submit" variant="secondary" size="sm" disabled={!draft.trim() || draft.trim() === server}>
                      {t(($) => $.shell.settings.general.languageTool.save)}
                    </Button>
                  </form>
                ) : null}
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={test.state === "testing"}
                    onClick={() => void runTest()}
                    data-testid="language-tool-test"
                  >
                    {test.state === "testing" ? <Spinner size="sm" aria-hidden /> : null}
                    {test.state === "testing"
                      ? t(($) => $.shell.settings.general.languageTool.testing)
                      : t(($) => $.shell.settings.general.languageTool.test)}
                  </Button>
                  <output className="select-text text-xs text-muted-foreground" data-testid="language-tool-result">
                    {test.state === "done"
                      ? test.checks
                        ? t(($) => $.shell.settings.general.languageTool.works, { language })
                        : t(($) => $.shell.settings.general.languageTool.worksWithout, { language })
                      : null}
                    {test.state === "failed" ? <span className="text-destructive">{test.message}</span> : null}
                  </output>
                </div>
              </div>
            }
            control={
              <Select value={place} onValueChange={(value) => choose(value as Place)}>
                <SelectTrigger aria-label={t(($) => $.shell.settings.general.languageTool.where)} className="w-[200px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="local">{t(($) => $.shell.settings.general.languageTool.local)}</SelectItem>
                  <SelectItem value="public">{t(($) => $.shell.settings.general.languageTool.public)}</SelectItem>
                  <SelectItem value="custom">{t(($) => $.shell.settings.general.languageTool.custom)}</SelectItem>
                </SelectContent>
              </Select>
            }
          />
          <SettingsToggleRow
            label={t(($) => $.shell.settings.general.languageTool.english)}
            description={t(($) => $.shell.settings.general.languageTool.englishDescription)}
            checked={english}
            onChange={setEnglish}
          />
        </>
      ) : null}
    </>
  );
}
