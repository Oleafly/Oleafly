import { linter, type Action, type Diagnostic } from "@codemirror/lint";
import { attachProofreadingCard } from "@oleafly/editor";
import { maskCodeChunks } from "@oleafly/latex";
import { looksLikeResumeSource, message, runSourceRules, withoutIgnored, type Finding } from "@oleafly/preflight";
import type { WritingSettings } from "@oleafly/preflight/writing/settings";
import { preflightDetail, preflightMessage } from "@/components/preflight/message";
import { ignoreFinding } from "@/features/writing-fixes";
import { i18n } from "@/i18n";
import { notifyError } from "@/lib/toast";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";

export type PreflightSourceLanguage = "latex" | "typst";

const LATEX_SOURCE = /\.(?:tex|ltx|sty|cls)$/i;

function fixAction(finding: Finding): Action | null {
  const fix = finding.fix;
  const anchor = finding.from;
  if (!fix || anchor === undefined || (fix.otherFiles?.length ?? 0) > 0) return null;
  return {
    name: preflightMessage(fix.label),
    apply: (view, from) => {
      if (view.state.readOnly) return;
      const shift = from - anchor;
      const changes = [...fix.edits]
        .sort((left, right) => left.from - right.from)
        .map((edit) => ({ from: edit.from + shift, to: edit.to + shift, insert: edit.insert }));
      if (changes.some((change) => change.from < 0 || change.to > view.state.doc.length)) return;
      view.dispatch({ changes });
    },
  };
}

function ignoreAction(finding: Finding): Action | null {
  if (!finding.fingerprint) return null;
  return {
    name: preflightMessage(message("finding.ignore")),
    apply: () => {
      ignoreFinding(finding).catch((error) => notifyError("ignore Preflight finding", error));
    },
  };
}

function toDiagnostics(findings: readonly Finding[]): Diagnostic[] {
  const diags: Diagnostic[] = [];
  for (const f of findings) {
    if (typeof f.from !== "number" || typeof f.to !== "number") continue;
    const fix = fixAction(f);
    const ignore = ignoreAction(f);
    const actions = [fix, ignore].filter((action): action is Action => action !== null);
    const diagnostic: Diagnostic = {
      from: f.from,
      to: f.to,
      severity: f.severity,
      message: i18n.t(($) => $.intelligence.diagnostics.finding, {
        title: preflightMessage(f.title),
        detail: preflightDetail(f),
      }),
      source: "preflight",
      ...(actions.length > 0 ? { actions } : {}),
    };
    diags.push(
      attachProofreadingCard(diagnostic, {
        word: "",
        message: diagnostic.message,
        severity: diagnostic.severity,
        suggestions: fix ? [{ label: fix.name, action: fix }] : [],
        ignores: ignore ? [{ label: ignore.name, icon: "project", action: ignore }] : [],
      }),
    );
  }
  return diags;
}

type WritingModule = typeof import("@oleafly/preflight/writing");
type WritingContext = import("@oleafly/preflight/writing").WritingContext;

let projectContextCache: {
  texts: Record<string, string>;
  settings: WritingSettings;
  context: WritingContext;
} | null = null;

function editorWritingContext(writing: WritingModule): WritingContext {
  const settings = useFilesStore.getState().projectWritingSettings;
  const texts = useIndexStore.getState().texts;
  if (projectContextCache?.texts !== texts || projectContextCache.settings !== settings) {
    const sources = Object.entries(texts)
      .filter(([path]) => LATEX_SOURCE.test(path))
      .map(([, content]) => content);
    projectContextCache = {
      texts,
      settings,
      context: sources.length > 0 ? { settings, ...writing.writingContextFor(sources, settings) } : { settings },
    };
  }
  return projectContextCache.context;
}

function shownHints(findings: Finding[]): Finding[] {
  return withoutIgnored(findings, useFilesStore.getState().projectWritingSettings.ignored);
}

function resumeSource(text: string): boolean {
  if (looksLikeResumeSource(text)) return true;
  const { files, mainDoc } = useFilesStore.getState();
  const main = files[mainDoc]?.content;
  return main !== undefined && main !== text && looksLikeResumeSource(main);
}

function latexEditorDiagnostics(text: string): Diagnostic[] | Promise<Diagnostic[]> {
  const source = useSettingsStore.getState().showPreflightHints ? runSourceRules(text) : [];
  const resume = source.some((finding) => finding.lens === "ats") && resumeSource(text);
  const findings = shownHints(source.filter((finding) => finding.lens !== "ats" || resume));
  if (!useFilesStore.getState().projectWritingSettings.underlines) return toDiagnostics(findings);
  return import("@oleafly/preflight/writing").then((writing) =>
    toDiagnostics([...findings, ...writing.runWritingRules(text, editorWritingContext(writing))]),
  );
}

export function preflightDiagnostics(
  text: string,
  language: PreflightSourceLanguage,
): Diagnostic[] | Promise<Diagnostic[]> {
  if (useFilesStore.getState().engine.capabilities.source_preflight_profile !== language) return [];
  if (language === "latex") return latexEditorDiagnostics(maskCodeChunks(text));
  if (!useSettingsStore.getState().showPreflightHints) return [];
  return import("@/store/preflight-typst").then(({ typstEditorFindings }) =>
    toDiagnostics(shownHints(typstEditorFindings(text, useFilesStore.getState().engine))),
  );
}

export function createPreflightLinter(language: PreflightSourceLanguage = "latex") {
  return linter(
    (view) => preflightDiagnostics(view.state.doc.toString(), language),
    {
      delay: 900,
      tooltipFilter: () => [],
    },
  );
}
