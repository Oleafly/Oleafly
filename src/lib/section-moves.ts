import {
  changeSection,
  type SectionAction,
  type SectionHost,
  type SectionProblem,
  setSectionHost,
  setSectionProblemReporter,
} from "@oleafly/editor";
import { getEditorView, waitForEditorDocument } from "@/components/editor/cm/controller";
import { i18n } from "@/i18n";
import { sourceLanguageForPath } from "@/lib/document-engine";
import { toast } from "@/lib/toast";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

const CLASS = /\\documentclass[ \t]*(?:\[[^\]]*\][ \t]*)?\{([^}]*)\}/u;
const HAS_CHAPTERS = /book|rep(?:ort|rt)?\b|memoir|thesis|dissertation|scrreprt|diss\b/iu;

function usesChapters(path: string): boolean {
  const { texts, index } = useIndexStore.getState();
  if (index?.defs.some((definition) => definition.kind === "section" && definition.level === 0)) return true;
  const files = useFilesStore.getState().files;
  const main = resolveEffectiveMainDoc().mainDoc;
  const source = files[main]?.content ?? texts[main] ?? files[path]?.content ?? "";
  return HAS_CHAPTERS.test(CLASS.exec(source)?.[1] ?? "");
}

export function sectionHostFor(path: string | null): SectionHost | null {
  const language = path ? sourceLanguageForPath(path) : null;
  if (!path || !language) return null;
  return { language, chapters: language === "latex" && usesChapters(path) };
}

function report(problem: SectionProblem): void {
  toast.error(i18n.t(($) => $.workspace.structure.sectionProblems[problem]));
}

setSectionHost(() => sectionHostFor(useFilesStore.getState().activePath));
setSectionProblemReporter(report);

export function sectionActionsAvailable(): boolean {
  const view = getEditorView();
  return view ? !view.state.readOnly && sectionHostFor(useFilesStore.getState().activePath) !== null : false;
}

export async function runSectionAction(path: string, at: number, title: string, action: SectionAction): Promise<void> {
  if (useFilesStore.getState().activePath !== path) await useFilesStore.getState().openFile(path);
  const view = await waitForEditorDocument(path);
  if (!view) return;
  const line = at <= view.state.doc.length ? view.state.doc.lineAt(at) : null;
  if (!line || (title && !line.text.includes(title.slice(0, 12)))) {
    toast.error(i18n.t(($) => $.workspace.structure.sectionProblems.changed));
    return;
  }
  const problem = changeSection(view, action, at);
  if (problem) report(problem);
  else view.focus();
}
