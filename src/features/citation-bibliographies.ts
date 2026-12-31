import {
  citationTargets,
  declaredBibliographyFiles,
  keptBibliography,
  latexBibliographyName,
  preferredBibliography,
  rememberedBibliography,
  type BibliographyFiles,
  type BibliographySourceText,
  type CitationSources,
  type KeptBibliography,
} from "@/lib/citation/bibliography-choices";
import { ensureMarkdownBibliography, ensureTypstBibliography } from "@/lib/citation/declarations";
import { isHayagrivaPath } from "@/lib/citation/hayagriva";
import { hasTypstBibliography } from "@/lib/citation/typst-bibliography";
import { logError } from "@/lib/log";
import { documentFamily } from "@/lib/main-document";
import { relativeFilePath } from "@/lib/path-utils";
import { latexSearchFolders } from "@/lib/project-intelligence/latex-units";
import { readFileContent, texHasBibliography } from "@/lib/tauri";
import { onlyInOtherDocuments, resolveEffectiveMainDoc } from "@/lib/tex-root";
import { ensureLatexBibliography, latexHasBibliography } from "@/lib/zotero/bib-text";
import { useCompileRootStore } from "@/store/compile-root";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

export type ReadText = (path: string) => string | undefined;

function profile(): string {
  return useFilesStore.getState().engine.capabilities.formatting_profile;
}

export function citedDocument(): string {
  return profile() === "latex" ? resolveEffectiveMainDoc().mainDoc : useFilesStore.getState().mainDoc;
}

export function readWith(document: BibliographySourceText): ReadText {
  const { files } = useFilesStore.getState();
  const { texts } = useIndexStore.getState();
  return (path) => (path === document.file ? document.content : (files[path]?.content ?? texts[path]));
}

function bibliographyFiles(document: string, hayagriva = true): BibliographyFiles {
  const kind = profile();
  const { compileFolder } = useIndexStore.getState();
  const files = useFilesStore.getState().tree.filter((entry) => !entry.is_dir);
  const writable = files.filter((entry) => !entry.read_only).map((entry) => entry.path);
  const linked = files.filter((entry) => entry.read_only).map((entry) => entry.path);
  const isBibtex = (path: string) => /\.bib$/i.test(path);
  return {
    bibPaths: writable.filter((path) => isBibtex(path)),
    linkedPaths: linked.filter((path) => isBibtex(path)),
    hayagrivaPaths: hayagriva && kind === "typst" ? writable.filter(isHayagrivaPath) : undefined,
    folders: kind === "latex" ? (file) => latexSearchFolders(compileFolder, document, file) : undefined,
    elsewhere: (path) => onlyInOtherDocuments(document, path),
  };
}

export function isCitationFile(document: string, path: string): boolean {
  const { bibPaths, linkedPaths = [], hayagrivaPaths = [] } = bibliographyFiles(document);
  return bibPaths.includes(path) || linkedPaths.includes(path) || hayagrivaPaths.includes(path);
}

function documentSources(document: string, read: ReadText): Required<CitationSources> {
  const kind = profile();
  const { files, projectId } = useFilesStore.getState();
  const { parts } = useCompileRootStore.getState();
  const included = parts?.projectId === projectId ? parts.files : null;
  const own = [{ file: document, content: read(document) ?? "" }];
  const others: BibliographySourceText[] = [];
  if (kind === "markdown") return { own, others };
  for (const file of new Set([...Object.keys(useIndexStore.getState().texts), ...Object.keys(files)])) {
    if (file === document || documentFamily(file) !== kind || onlyInOtherDocuments(document, file)) continue;
    const content = read(file);
    if (content) (included?.has(file) === false ? others : own).push({ file, content });
  }
  return { own, others };
}

export function sourceTexts(document: string, read: ReadText): BibliographySourceText[] {
  const { own, others } = documentSources(document, read);
  return [...own, ...others];
}

export function bibliographyInDocument(
  document: BibliographySourceText,
  read: ReadText = readWith(document),
): KeptBibliography | null {
  if (profile() !== "latex") return null;
  const { bibPaths, linkedPaths = [], folders } = bibliographyFiles(document.file);
  const { own } = documentSources(document.file, read);
  return keptBibliography(own, [...bibPaths, ...linkedPaths], folders);
}

export function declaredBibliographies(document: string, read: ReadText): string[] {
  const { bibPaths, hayagrivaPaths, folders } = bibliographyFiles(document);
  return declaredBibliographyFiles(profile(), sourceTexts(document, read), bibPaths, hayagrivaPaths, folders);
}

function outsideProject(name: string | undefined): Promise<boolean> {
  if (!name || profile() !== "latex") return Promise.resolve(false);
  return texHasBibliography(name, useFilesStore.getState().engine.id === "latexmk").catch((error: unknown) => {
    void logError("look for a bibliography outside the project", error);
    return false;
  });
}

export async function citationBibliography(document: string, read: ReadText, hayagriva = true): Promise<string> {
  const targets = citationTargets(profile(), documentSources(document, read), bibliographyFiles(document, hayagriva));
  const checked = new Map<string, boolean>();
  for (const target of targets) {
    if (!target.missing) return target.path;
    let isOutside = checked.get(target.missing);
    if (isOutside === undefined) {
      isOutside = await outsideProject(target.missing);
      checked.set(target.missing, isOutside);
    }
    if (!isOutside) return target.path;
  }
  return targets[targets.length - 1].path;
}

export function latexNameOf(document: string, bibliography: string): string {
  return latexBibliographyName(document, bibliography, bibliographyFiles(document));
}

export function declareBibliography(document: BibliographySourceText, bibliography: string, read: ReadText): string {
  const { file, content } = document;
  const kind = profile();
  const path = relativeFilePath(file, bibliography);
  if (kind === "markdown") return ensureMarkdownBibliography(content, path);
  const declared = (has: (text: string) => boolean) => sourceTexts(file, read).some((source) => has(source.content));
  if (kind === "typst" && !declared(hasTypstBibliography)) return ensureTypstBibliography(content, path);
  if (kind === "latex" && !declared(latexHasBibliography)) {
    return ensureLatexBibliography(content, latexNameOf(file, bibliography));
  }
  return content;
}

export async function citationBibliographyChoices(): Promise<string[]> {
  const { files, projectId } = useFilesStore.getState();
  if (!projectId || profile() === "none") return [];
  const file = citedDocument();
  const content = files[file]?.content ?? (await readFileContent(projectId, file, true).catch(() => ""));
  const current = () => useFilesStore.getState().projectId === projectId;
  if (!current()) return [];
  const document = { file, content };
  const read = readWith(document);
  const declared = declaredBibliographies(file, read);
  if (declared.length > 1) return declared;
  const kept = bibliographyInDocument(document, read);
  if (kept) return [kept.file];
  const target = await citationBibliography(file, read);
  return current() ? [target] : [];
}

export async function preferredCitationBibliography(): Promise<string | null> {
  const projectId = useFilesStore.getState().projectId;
  if (!projectId) return null;
  const choices = await citationBibliographyChoices();
  if (choices.length < 2 || useFilesStore.getState().projectId !== projectId) return null;
  return preferredBibliography(choices, rememberedBibliography(projectId));
}
