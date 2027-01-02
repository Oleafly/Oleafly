import type { ProjectIndex, Sym } from "@/lib/index/types";
import { analyzeProjectFile } from "./analyze-file";
import { assembleProjectIntelligence } from "./assemble";
import { byCodePoint } from "./latex-units";
import type { ProjectIntelligenceSnapshot, ProjectUse } from "./types";

const DOC = "\\documentclass{article}\n\\begin{document}\n";
export const END = "\n\\end{document}\n";
export const paper = (body: string) => `${DOC}${body}${END}`;

export function project(
  sources: Readonly<Record<string, string>>,
  mainDocument: string | undefined = Object.keys(sources)[0],
): ProjectIntelligenceSnapshot {
  return assembleProjectIntelligence({
    identity: { projectId: "project", projectRevision: 1, requestGeneration: 1 },
    files: Object.fromEntries(
      Object.entries(sources).map(([file, source]) => [
        file,
        analyzeProjectFile(file, source, 1),
      ]),
    ),
    knownFiles: Object.keys(sources),
    ...(mainDocument ? { mainDocument } : {}),
    stats: {
      fileCount: 0,
      characterCount: 0,
      parsedFileCount: 0,
      reusedFileCount: 0,
      durationMs: 0,
    },
  });
}

export function codes(snapshot: ProjectIntelligenceSnapshot) {
  return snapshot.diagnostics.map((diagnostic) => `${diagnostic.code} ${diagnostic.location.file}`).sort(byCodePoint);
}

export function referencesIn(snapshot: ProjectIntelligenceSnapshot, file: string): ProjectUse[] {
  return snapshot.uses.filter((use) => use.kind === "reference" && use.location.file === file);
}

export function definitionFiles(snapshot: ProjectIntelligenceSnapshot, use: ProjectUse): string[] {
  return use.definitionIds.map(
    (id) => snapshot.definitions.find((definition) => definition.id === id)?.location.file ?? "?",
  );
}

export function symbol(index: ProjectIndex, file: string, kind: Sym["kind"], name: string): Sym {
  const found = [...index.uses, ...index.defs].find(
    (sym) => sym.file === file && sym.kind === kind && sym.name === name,
  );
  if (!found) throw new Error(`no ${kind} ${name} in ${file}`);
  return found;
}

export function editedFiles(index: ProjectIndex, sym: Sym, name = "new") {
  return index.renamePlan(sym, name).edits.map((edit) => edit.file).sort(byCodePoint);
}
