import { maskLatexIgnoredRegions } from "@oleafly/editor/latex-analysis";
import {
  bibliographyCandidatePaths,
  bibliographyDeclarations,
  bibliographyEngineForCommand,
  embeddedBibliographiesIn,
  mentionsFilecontents,
  namesBibliographyFile,
  resolveBibliographyPath,
  type BibliographyEngine,
} from "@oleafly/latex";
import { maskComments } from "@/lib/index/parse-file";
import { readString, writeString } from "@/lib/local-storage";
import { basename, dirname } from "@/lib/path-utils";
import { markdownBibliographyPaths } from "@/lib/citation/declarations";
import { isHayagrivaPath } from "@/lib/citation/hayagriva";
import { typstBibliographySources } from "@/lib/citation/typst-bibliography";

export interface BibliographySourceText {
  readonly file: string;
  readonly content: string;
}

export type BibliographyFolders = (file: string) => readonly string[];

export interface BibliographyFiles {
  readonly bibPaths: readonly string[];
  readonly linkedPaths?: readonly string[];
  readonly hayagrivaPaths?: readonly string[];
  readonly folders?: BibliographyFolders;
  readonly elsewhere?: (path: string) => boolean;
}

export interface CitationSources {
  readonly own: readonly BibliographySourceText[];
  readonly others?: readonly BibliographySourceText[];
}

export interface CitationTarget {
  readonly path: string;
  readonly missing?: string;
}

interface Declaration {
  readonly raw: string;
  readonly file: string;
  readonly engine: BibliographyEngine;
  readonly folders?: readonly string[];
}

const STORAGE_PREFIX = "oleafly.citation.bibliography.";
const NEW_BIBLIOGRAPHY = "references.bib";
const BIBTEX_FILE = /\.bib$/i;

function typstDeclaration(raw: string, file: string): Declaration {
  const fromRoot = raw.startsWith("/");
  return { raw: fromRoot ? raw.slice(1) : raw, file: fromRoot ? "" : file, engine: "typst" };
}

function declarations(
  profile: string,
  { file, content }: BibliographySourceText,
  folders?: BibliographyFolders,
): Declaration[] {
  if (profile === "typst") return typstBibliographySources(content).map((raw) => typstDeclaration(raw, file));
  if (profile === "markdown") return markdownBibliographyPaths(content).map((raw) => ({ raw, file, engine: "markdown" }));
  if (profile !== "latex") return [];
  return bibliographyDeclarations(maskComments(content)).map(({ raw, command }) => ({
    raw,
    file,
    engine: bibliographyEngineForCommand(command),
    folders: folders?.(file),
  }));
}

function declaredPath({ raw, file, engine, folders }: Declaration, known: readonly string[]): string | null {
  return resolveBibliographyPath(raw, file, known, engine, folders);
}

export function declaredBibliographyFiles(
  profile: string,
  sources: readonly BibliographySourceText[],
  bibPaths: readonly string[],
  hayagrivaPaths: readonly string[] = [],
  folders?: BibliographyFolders,
): string[] {
  const known = profile === "typst" ? [...bibPaths, ...hayagrivaPaths] : bibPaths;
  const declared = sources.flatMap((source) => declarations(profile, source, folders));
  return [...new Set(declared.flatMap((declaration) => declaredPath(declaration, known) ?? []))];
}

function firstDeclared(declared: readonly Declaration[], known: readonly string[] = []): string | undefined {
  for (const declaration of declared) {
    const path = declaredPath(declaration, known);
    if (path) return path;
  }
  return undefined;
}

function bibtexName({ raw, engine }: Declaration): string | undefined {
  return bibliographyCandidatePaths(raw, "", engine).find((path) => BIBTEX_FILE.test(path));
}

function onlyMatch(paths: readonly string[], matches: (path: string) => boolean): string | undefined {
  const found = paths.filter((path) => matches(path));
  return found.length === 1 ? found[0] : undefined;
}

function sameNamedFile(declaration: Declaration, paths: readonly string[]): string | undefined {
  const name = bibtexName(declaration);
  if (!name) return undefined;
  return (
    onlyMatch(paths, (path) => path.endsWith(`/${name}`)) ??
    onlyMatch(paths, (path) => basename(path) === basename(name))
  );
}

function existingTarget(declared: readonly Declaration[], files: BibliographyFiles): string | undefined {
  const { bibPaths, linkedPaths = [], hayagrivaPaths } = files;
  const paths = bibPaths.filter((path) => !files.elsewhere?.(path));
  const unlinked = declared.filter((declaration) => declaredPath(declaration, linkedPaths) === null);
  return (
    firstDeclared(declared, bibPaths) ??
    unlinked.map((declaration) => sameNamedFile(declaration, paths)).find(Boolean) ??
    firstDeclared(declared, hayagrivaPaths)
  );
}

function missingTargets(declared: readonly Declaration[], files: BibliographyFiles): CitationTarget[] {
  const { linkedPaths = [], hayagrivaPaths } = files;
  const targets: CitationTarget[] = [];
  for (const declaration of [...declared].reverse()) {
    const { raw, file, engine, folders } = declaration;
    if (declaredPath(declaration, linkedPaths) !== null) {
      if (engine === "latex") break;
      continue;
    }
    const macro = (engine === "latex" || engine === "biblatex") && raw.includes("\\");
    if (macro || /^[~$]/.test(raw)) continue;
    const path = bibliographyCandidatePaths(raw, file, engine, folders).find(
      (candidate) => BIBTEX_FILE.test(candidate) || (hayagrivaPaths && isHayagrivaPath(candidate)),
    );
    if (path) targets.push({ path, missing: bibtexName(declaration) });
  }
  return targets;
}

export function citationTargets(
  profile: string,
  { own, others = [] }: CitationSources,
  files: BibliographyFiles,
): CitationTarget[] {
  const { bibPaths, linkedPaths = [], folders } = files;
  const read = (sources: readonly BibliographySourceText[]) =>
    sources.map((source) => declarations(profile, source, folders));
  const missingIn = (sources: readonly (readonly Declaration[])[]) =>
    sources.flatMap((declared) => missingTargets(declared, files));
  const spare = (paths: readonly string[]) => paths.find((path) => !files.elsewhere?.(path));

  const named = read(own);
  const existing = existingTarget(named.flat(), files);
  if (existing) return [{ path: existing }];
  const linked = firstDeclared(named.flat(), linkedPaths);
  if (linked) return [...missingIn(named), { path: linked }];
  const rest = read(others);
  const free = existingTarget(rest.flat(), files) ?? spare(bibPaths);
  if (free) return [...missingIn(named), { path: free }];
  return [...missingIn(named), ...missingIn(rest), { path: spare(linkedPaths) ?? NEW_BIBLIOGRAPHY }];
}

export function latexBibliographyName(main: string, target: string, files: BibliographyFiles): string {
  const folder = `${dirname(main)}/`;
  if (!target.startsWith(folder)) return target;
  const beside = target.slice(folder.length);
  const known = [...files.bibPaths, ...(files.linkedPaths ?? []), target];
  const read = resolveBibliographyPath(beside, main, known, "biblatex", files.folders?.(main));
  return read === target ? beside : target;
}

export interface KeptBibliography {
  readonly file: string;
  readonly entries: string;
  readonly withEntries: (entries: string) => string;
}

export function keptBibliography(
  document: BibliographySourceText | readonly BibliographySourceText[],
  bibPaths: readonly string[],
  folders?: BibliographyFolders,
): KeptBibliography | null {
  const sources = Array.isArray(document) ? document : [document];
  if (!sources.some(({ content }) => mentionsFilecontents(content))) return null;
  const declared = sources.flatMap((source) => declarations("latex", source, folders));
  if (firstDeclared(declared, bibPaths)) return null;
  for (const { file, content } of sources) {
    if (!mentionsFilecontents(content)) continue;
    const blocks = embeddedBibliographiesIn(maskLatexIgnoredRegions(content));
    const kept = blocks.find(({ name }) => declared.some(({ raw, engine }) => namesBibliographyFile(raw, name, engine)));
    if (!kept) continue;
    const lastLine = content.lastIndexOf("\n", kept.to - 1) + 1;
    const to = content.slice(lastLine, kept.to).trim() ? kept.to : lastLine;
    return {
      file,
      entries: content.slice(kept.from, to),
      withEntries: (entries) => content.slice(0, kept.from) + entries + content.slice(to),
    };
  }
  return null;
}

export function rememberedBibliography(projectId: string): string | null {
  return readString(`${STORAGE_PREFIX}${projectId}`);
}

export function rememberBibliography(projectId: string, path: string): void {
  writeString(`${STORAGE_PREFIX}${projectId}`, path);
}

export function preferredBibliography(choices: readonly string[], remembered: string | null): string | null {
  if (remembered && choices.includes(remembered)) return remembered;
  return choices[0] ?? null;
}
