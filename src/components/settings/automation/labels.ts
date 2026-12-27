import type { ActionLanguage, ActionTrigger, StepFolder, StepKind } from "@oleafly/actions";
import { i18n } from "@/i18n";

export const LANGUAGE_NAMES: Readonly<Record<ActionLanguage, string>> = { latex: "LaTeX", typst: "Typst", markdown: "Markdown", quarto: "Quarto", calepin: "Calepin" };

export const triggerLabel = (trigger: ActionTrigger): string => i18n.t(($) => $.automation.triggers[trigger].label);
export const triggerAbout = (trigger: ActionTrigger): string => i18n.t(($) => $.automation.triggers[trigger].about);
export const folderLabel = (folder: StepFolder): string => i18n.t(($) => $.automation.folders[folder]);
export const kindLabel = (kind: StepKind): string => i18n.t(($) => $.automation.kinds[kind].label);
export const kindAbout = (kind: StepKind): string => i18n.t(($) => $.automation.kinds[kind].about);
