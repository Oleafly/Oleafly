import { useTranslation } from "react-i18next";
import { SettingsGroup } from "@/components/settings/AppearanceControls";
import { CompilerOptionsSettings } from "@/components/settings/CompilerOptionsSettings";
import { SettingsToggleRow } from "@/components/settings/SettingsToggleRow";
import { logError } from "@/lib/log";
import { useCompileStore } from "@/store/compile";
import { replaceCompilerOptions, useCompilerOptionsStore } from "@/store/compiler-options";

export function useLatexCompileChanged(): boolean {
  const toggled = useCompileStore((s) => s.stopOnFirstError || !s.checkSyntaxBeforeCompile);
  const options = useCompilerOptionsStore((s) => Object.keys(s.lines).length > 0);
  return toggled || options;
}

export function resetLatexCompiling(): void {
  const compile = useCompileStore.getState();
  compile.setStopOnFirstError(false);
  compile.setCheckSyntaxBeforeCompile(true);
  replaceCompilerOptions({}).catch((error: unknown) => void logError("reset the compiler options", error));
}

export function LatexCompileSettings({ revealOptions }: Readonly<{ revealOptions?: number }>) {
  const { t } = useTranslation(["settings"]);
  const stopOnFirstError = useCompileStore((s) => s.stopOnFirstError);
  const setStopOnFirstError = useCompileStore((s) => s.setStopOnFirstError);
  const checkSyntax = useCompileStore((s) => s.checkSyntaxBeforeCompile);
  const setCheckSyntax = useCompileStore((s) => s.setCheckSyntaxBeforeCompile);
  return (
    <SettingsGroup title={t(($) => $.settings.engine.compiling.heading)}>
      <SettingsToggleRow
        testId="settings-compile-despite-errors"
        label={t(($) => $.settings.engine.compiling.despiteErrors.label)}
        description={t(($) => $.settings.engine.compiling.despiteErrors.description)}
        checked={!stopOnFirstError}
        onChange={(despite) => setStopOnFirstError(!despite)}
      />
      <SettingsToggleRow
        testId="settings-compile-check-syntax"
        label={t(($) => $.settings.engine.compiling.checkSyntax.label)}
        description={t(($) => $.settings.engine.compiling.checkSyntax.description)}
        checked={checkSyntax}
        onChange={setCheckSyntax}
      />
      <CompilerOptionsSettings reveal={revealOptions} />
    </SettingsGroup>
  );
}
