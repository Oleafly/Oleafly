import { type ActionRecord, type AppCommandId, commandOn, type ScriptLanguage, type Step, type StepInput, type StepOutput } from "@oleafly/actions";
import { i18n } from "@/i18n";
import { snippetName } from "@/features/snippets/records";
import { useSnippetStore } from "@/features/snippets/store";
import { packName, packOf } from "./packs";
import { findAction } from "./store";
import { currentSystem } from "./system";

const APP_LABELS: Readonly<Record<AppCommandId, () => string>> = {
  recompile: () => i18n.t(($) => $.automation.app.recompile),
  "recompile-from-scratch": () => i18n.t(($) => $.automation.app.recompileFromScratch),
  "save-all": () => i18n.t(($) => $.automation.app.saveAll),
  "show-pdf": () => i18n.t(($) => $.automation.app.showPdf),
  "go-to-pdf": () => i18n.t(($) => $.automation.app.goToPdf),
  "open-pdf": () => i18n.t(($) => $.automation.app.openPdf),
  "show-log": () => i18n.t(($) => $.automation.app.showLog),
  "format-document": () => i18n.t(($) => $.automation.app.formatDocument),
  "save-version": () => i18n.t(($) => $.automation.app.saveVersion),
};

export const appCommandLabel = (command: AppCommandId): string => APP_LABELS[command]();

const SCRIPT_NAMES: Readonly<Record<ScriptLanguage, string>> = { python: "Python", shell: "Bash", powershell: "PowerShell", node: "JavaScript", r: "R" };
export const scriptName = (language: ScriptLanguage): string => SCRIPT_NAMES[language];

export const inputLabel = (input: StepInput): string => i18n.t(($) => $.automation.inputs[input]);
export const outputLabel = (output: StepOutput): string => i18n.t(($) => $.automation.outputs[output]);

export function snippetLabel(id: string): string | null {
  const record = useSnippetStore.getState().library.byId(id);
  return record ? snippetName(record) : null;
}

/** One line that says what a step does. */
export function stepSummary(step: Step): string {
  switch (step.kind) {
    case "program":
      return commandOn(step, currentSystem());
    case "script":
      return i18n.t(($) => $.automation.step.script, { language: scriptName(step.language) });
    case "app":
      return appCommandLabel(step.command);
    case "snippet":
      return i18n.t(($) => $.automation.step.snippet, { name: snippetLabel(step.snippet) ?? step.snippet });
    case "action":
      return i18n.t(($) => $.automation.step.action, { name: findAction(step.action)?.name ?? step.action });
    case "assistant":
      return i18n.t(($) => $.automation.step.assistant);
  }
}

/** Actions made without a group go together under one name. */
export function groupName(record: Pick<ActionRecord, "group" | "source">): string {
  if (record.source === "project") return i18n.t(($) => $.automation.groups.project);
  const pack = packOf(record.group);
  if (pack) return packName(pack);
  return record.group || i18n.t(($) => $.automation.groups.mine);
}
