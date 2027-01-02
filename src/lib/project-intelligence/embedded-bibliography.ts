import { maskLatexIgnoredRegions, maskNovalidateRegions } from "@oleafly/editor/latex-analysis";
import {
  type BibliographyEngine,
  bibliographyCandidatePaths,
  type EmbeddedBibliography,
  embeddedBibliographiesIn,
  mentionsFilecontents,
  namesBibliographyFile,
} from "@oleafly/latex";
import { parseBibtexIntelligence } from "./parse-bibtex";
import { bibliographyDefinitions, type DefinitionLookup } from "./resolution";
import { engineForPath, pathFoldKey, stableId } from "./source";
import type { FileAnalysis, ProjectDefinition, ProjectUse } from "./types";

type EmbeddedEntries = Pick<FileAnalysis, "definitions" | "uses" | "bibliographyEntries"> & {
  readonly embeddedBibliographies: readonly EmbeddedBibliography[];
};

function withoutTextAround(blocks: readonly EmbeddedBibliography[], source: string): string {
  const around = [...blocks, { from: source.length }].map(({ from }, index) => ({
    from: index === 0 ? 0 : blocks[index - 1].to,
    to: from,
  }));
  return maskNovalidateRegions(source, around);
}

export interface WrittenBibliography {
  readonly name: string;
  readonly file: string;
  readonly text: string;
}

export function bibliographiesWrittenIn(file: string, source: string): WrittenBibliography[] {
  if (!mentionsFilecontents(source)) return [];
  return embeddedBibliographiesIn(maskLatexIgnoredRegions(source)).map((block) => ({
    name: block.name,
    file,
    text: withoutTextAround([block], source),
  }));
}

export function embeddedBibliographyEntries(
  file: string,
  source: string,
  blocks: readonly EmbeddedBibliography[],
  sourceRevision: number,
): EmbeddedEntries | null {
  if (blocks.length === 0) return null;
  const { definitions, uses, bibliographyEntries } = parseBibtexIntelligence(
    file,
    withoutTextAround(blocks, source),
    sourceRevision,
  );
  return {
    definitions: definitions.filter(({ kind }) => kind === "bibentry"),
    uses,
    bibliographyEntries,
    embeddedBibliographies: blocks,
  };
}

export function embeddedEntryKeys(definitions: readonly ProjectDefinition[]): ReadonlySet<string> {
  return new Set(
    definitions
      .filter(
        ({ kind, engine, location }) =>
          kind === "bibentry" && engine === "bibtex" && engineForPath(location.file) === "latex",
      )
      .map(({ name }) => name),
  );
}

export type BibliographyWriters = (rawTarget: string, engine: BibliographyEngine) => readonly string[];

export function bibliographyWriters(files: readonly FileAnalysis[]): BibliographyWriters {
  const written = files.flatMap(({ file, embeddedBibliographies = [] }) =>
    embeddedBibliographies.map(({ name }) => ({ name, file })),
  );
  return (rawTarget, engine) => [
    ...new Set(written.filter(({ name }) => namesBibliographyFile(rawTarget, name, engine)).map(({ file }) => file)),
  ];
}

function mentionOf(copy: ProjectDefinition, entries: readonly ProjectDefinition[]): ProjectUse {
  const { file, range } = copy.location;
  return {
    id: stableId("use", "local", file, range.from, "bibentry", copy.name),
    source: "local",
    engine: "bibtex",
    kind: "bibentry",
    name: copy.name,
    location: copy.location,
    resolution: "resolved",
    definitionIds: entries.map(({ id }) => id),
  };
}

export function withoutCopiedEntries(
  file: FileAnalysis,
  elsewhere: DefinitionLookup,
  folders?: readonly string[],
): FileAnalysis {
  const blocks = (file.embeddedBibliographies ?? []).map(({ name, from, to }) => ({
    from,
    to,
    paths: new Set(bibliographyCandidatePaths(name, file.file, "latex", folders).map((path) => pathFoldKey(path))),
  }));
  const mentions = new Map<number, ProjectUse>();
  for (const definition of blocks.length > 0 ? file.definitions : []) {
    const at = definition.location.range.from;
    const block = blocks.find(({ from, to }) => from <= at && at < to);
    if (definition.kind !== "bibentry" || !block) continue;
    const onDisk = bibliographyDefinitions(elsewhere, definition.name).filter(({ location }) =>
      block.paths.has(pathFoldKey(location.file)),
    );
    if (onDisk.length > 0) mentions.set(at, mentionOf(definition, onDisk));
  }
  if (mentions.size === 0) return file;
  return {
    ...file,
    definitions: file.definitions.filter(
      ({ kind, location }) => kind !== "bibentry" || !mentions.has(location.range.from),
    ),
    uses: [...file.uses, ...mentions.values()],
    bibliographyEntries: file.bibliographyEntries.filter(({ keyRange }) => !mentions.has(keyRange.from)),
  };
}
