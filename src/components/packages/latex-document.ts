import { isolateHistory } from "@codemirror/commands";
import { getEditorView } from "@/components/editor/cm/controller";
import { readDocumentSources } from "@/lib/document-sources";
import { editOpenFile } from "@/lib/edit-project-file";
import { loadedPackageNames, tikzLibraryEdit, usepackageEdit } from "@/lib/latex-package-index";
import { readFileContent } from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { useFilesStore } from "@/store/files";
import { sharedBaseOption } from "@/lib/shared-document-writes";
import { useIndexStore } from "@/store/project-index";

export type InsertOutcome = "editor" | "file" | "loaded" | "no-preamble";

export function latexMainDocument(): string | null {
  if (!useFilesStore.getState().projectId) return null;
  return resolveEffectiveMainDoc().mainDoc;
}

export async function documentPackages(mainDoc: string): Promise<Set<string>> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return new Set();
  const sources = await readDocumentSources(projectId, useIndexStore.getState().index, mainDoc);
  return loadedPackageNames(sources.texts);
}

export function readMainText(projectId: string, mainDoc: string): Promise<string> {
  const files = useFilesStore.getState();
  const view = getEditorView();
  if (view && files.activePath === mainDoc) return Promise.resolve(view.state.doc.toString());
  const open = files.files[mainDoc]?.content;
  if (typeof open === "string") return Promise.resolve(open);
  return readFileContent(projectId, mainDoc);
}

type PreambleEdit = (text: string) => ReturnType<typeof usepackageEdit>;

export function insertUsepackage(mainDoc: string, name: string, options: string): Promise<InsertOutcome> {
  return applyPreambleEdit(mainDoc, (text) => usepackageEdit(text, name, options));
}

async function applyPreambleEdit(mainDoc: string, preambleEdit: PreambleEdit): Promise<InsertOutcome> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return "no-preamble";
  const text = await readMainText(projectId, mainDoc);
  const edit = preambleEdit(text);
  if (typeof edit === "string") return edit;
  const view = getEditorView();
  if (view && useFilesStore.getState().activePath === mainDoc && view.state.doc.toString() === text) {
    view.dispatch({ changes: edit, annotations: isolateHistory.of("full") });
    return "editor";
  }
  const next = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  const files = useFilesStore.getState();
  if (files.files[mainDoc] !== undefined && editOpenFile(mainDoc, next, { changes: [edit] })) {
    await useFilesStore.getState().saveFile(mainDoc);
  } else {
    await useFilesStore.getState().writeProjectFile(projectId, mainDoc, next, ...sharedBaseOption(projectId, text));
  }
  return "file";
}

export async function insertUsepackages(
  mainDoc: string,
  packages: readonly { name: string; options: string }[],
  from = 0,
): Promise<void> {
  if (from >= packages.length) return;
  await insertUsepackage(mainDoc, packages[from].name, packages[from].options);
  await insertUsepackages(mainDoc, packages, from + 1);
}

export async function ensureLatexPreamble(
  packages: readonly string[],
  tikzLibraries: readonly string[] = [],
): Promise<void> {
  const mainDoc = latexMainDocument();
  if (!mainDoc) return;
  const loaded = await documentPackages(mainDoc);
  const missing = packages.filter((name) => !loaded.has(name));
  await insertUsepackages(mainDoc, missing.map((name) => ({ name, options: "" })));
  if (tikzLibraries.length > 0) await applyPreambleEdit(mainDoc, (text) => tikzLibraryEdit(text, tikzLibraries));
}
