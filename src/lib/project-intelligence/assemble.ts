import {
  type BibliographyEngine,
  bibliographyCandidatePaths,
  bibliographyDisplayName,
} from "@oleafly/latex";
import { summarizeBibliographyEntry } from "./bibliography-summary";
import {
  buildLatexUnits,
  combineUnits,
  typstDocumentUnits,
  latexSearchFolders,
  latexUnitScope,
  type LatexUnitScope,
} from "./latex-units";
import { type BibliographyWriters, bibliographyWriters, withoutCopiedEntries } from "./embedded-bibliography";
import {
  collidingDefinitions,
  definitionCandidatesForUse,
  definitionsByKey,
  isProjectWideKey,
  resolutionForUse,
} from "./resolution";
import type { LatexSearchPaths } from "@oleafly/editor/file-references";
import { dirname } from "@/lib/path-utils";
import {
  engineForPath,
  isInUnlistedFolder,
  normalizeProjectPath,
  pathFoldKey,
  resolveProjectPathFrom,
  stableId,
} from "./source";
import {
  isFileUseKind,
  PROJECT_INTELLIGENCE_PROTOCOL_VERSION,
  type BibliographyCatalog,
  type BibliographyDuplicate,
  type BibliographyEntryDetail,
  type FileAnalysis,
  type LatexUnitFacts,
  type LatexUnits,
  type OutlineNode,
  type ProjectDefinition,
  type ProjectDiagnostic,
  type ProjectDiagnosticMessage,
  type ProjectEdge,
  type ProjectFileState,
  type ProjectHierarchy,
  type ProjectHierarchyNode,
  type ProjectIntelligenceIdentity,
  type ProjectIntelligenceSnapshot,
  type ProjectIntelligenceStats,
  type ProjectRelatedLocation,
  type ProjectUse,
  type ResolutionStatus,
} from "./types";

export interface AssembleProjectIntelligenceInput {
  readonly identity: ProjectIntelligenceIdentity;
  readonly files: Readonly<Record<string, FileAnalysis>>;
  readonly knownFiles: readonly string[];
  readonly mainDocument?: string;
  /** The folder TeX runs in when it is not the project root. */
  readonly compileFolder?: string;
  readonly stats: ProjectIntelligenceStats;
}

export interface AssembledProjectIntelligence {
  readonly snapshot: ProjectIntelligenceSnapshot;
  readonly bibliographyDetails: readonly BibliographyEntryDetail[];
}

const TARGET_DEFINITION_KINDS: ReadonlySet<string> = new Set([
  "glossary",
  "label",
  "anchor",
  "bibentry",
  "macro",
  "environment",
]);

// One name defined N times gives N diagnostics. Listing every other place in
// each would send N squared locations through the worker boundary, and the
// count in the message stays exact either way.
const MAX_RELATED_DEFINITIONS = 20;

function relatedDefinitions(
  definitions: readonly ProjectDefinition[],
  currentId?: string,
): ProjectRelatedLocation[] {
  const related: ProjectRelatedLocation[] = [];
  for (const definition of definitions) {
    if (definition.id === currentId) continue;
    related.push({
      message: {
        key: "definedHere",
        params: { kind: definition.kind, name: definition.name },
      },
      location: definition.location,
    });
    if (related.length === MAX_RELATED_DEFINITIONS) break;
  }
  return related;
}

function diagnosticForDefinitionDuplicate(
  definition: ProjectDefinition,
  candidates: readonly ProjectDefinition[],
): ProjectDiagnostic {
  const citation = definition.kind === "bibentry";
  return {
    id: stableId(
      "diag",
      definition.location.file,
      definition.location.range.from,
      citation ? "duplicate-citation-key" : "duplicate-definition",
      definition.name,
    ),
    source: "project-intelligence",
    severity: "error",
    code: citation
      ? "duplicate-citation-key"
      : "duplicate-definition",
    message: citation
      ? {
          key: "citationKeyDuplicated" as const,
          params: { name: definition.name, count: candidates.length },
        }
      : {
          key: "duplicateTargetDefined" as const,
          params: {
            kind: definition.kind,
            name: definition.name,
            count: candidates.length,
          },
        },
    location: definition.location,
    related: relatedDefinitions(candidates, definition.id),
  };
}

function diagnosticForUse(
  use: ProjectUse,
  definitions: readonly ProjectDefinition[],
): ProjectDiagnostic {
  const duplicate = definitions.length > 1;
  const citation = use.kind === "citation";
  const duplicateCode = citation
    ? "duplicate-citation-key"
    : "duplicate-definition";
  const unresolvedCode = citation
    ? "unresolved-citation"
    : "unresolved-reference";
  return {
    id: stableId(
      "diag",
      use.location.file,
      use.location.range.from,
      duplicate ? "duplicate-use-target" : "unresolved-use",
      use.kind,
      use.name,
    ),
    source: "project-intelligence",
    severity: "error",
    code: duplicate ? duplicateCode : unresolvedCode,
    message: duplicate
      ? {
          key: citation
            ? ("citationHasManyDefinitions" as const)
            : ("referenceHasManyDefinitions" as const),
          params: { name: use.name, count: definitions.length },
        }
      : {
          key: citation
            ? ("citationUnresolved" as const)
            : ("referenceUnresolved" as const),
          params: { name: use.name },
        },
    location: use.location,
    related: relatedDefinitions(definitions),
  };
}

function resolutionForCandidateCount(count: number): ResolutionStatus {
  if (count === 0) return "unresolved";
  if (count === 1) return "resolved";
  return "duplicate";
}

function hierarchyStatusFor(
  status: ProjectFileState["status"],
): ProjectHierarchyNode["status"] {
  if (status === "success") return "available";
  if (status === "partial") return "partial";
  return "unreadable";
}

function diagnosticForEdge(edge: ProjectEdge): ProjectDiagnostic {
  const duplicate = edge.resolution === "duplicate";
  const unresolvedMessage: ProjectDiagnosticMessage =
    edge.kind === "bibliography"
      ? {
          key: "bibliographyFileMissing" as const,
          params: {
            file: bibliographyDisplayName(
              edge.rawTarget,
              bibliographyEngineFor(edge),
            ),
          },
        }
      : {
          key: "targetUnresolved" as const,
          params: { kind: edge.kind, target: edge.rawTarget },
        };
  return {
    id: stableId(
      "diag",
      edge.fromFile,
      edge.location.range.from,
      "unresolved-target",
      edge.rawTarget,
    ),
    source: "project-intelligence",
    severity: "error",
    code: "unresolved-target",
    message: duplicate
      ? {
          key: "targetMatchesManyFiles" as const,
          params: {
            kind: edge.kind,
            target: edge.rawTarget,
            count: edge.candidateFiles.length,
          },
        }
      : unresolvedMessage,
    location: edge.location,
    related: duplicate
      ? edge.candidateFiles.map((file) => ({
          message: { key: "possibleTarget" as const, params: { file } },
          location: {
            file,
            range: {
              from: 0,
              to: 0,
              startLine: 1,
              startColumn: 0,
              endLine: 1,
              endColumn: 0,
            },
          },
        }))
      : [],
  };
}

function bibliographyEngineFor(edge: ProjectEdge): BibliographyEngine {
  if (edge.bibliographyEngine) return edge.bibliographyEngine;
  const engine = engineForPath(edge.fromFile);
  if (engine === "markdown" || engine === "typst") return engine;
  return "latex";
}

function matchingProjectFiles(
  candidate: string,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  const matches = new Set<string>();
  if (known.has(candidate)) matches.add(candidate);
  for (const match of knownByLower.get(pathFoldKey(candidate)) ?? []) {
    matches.add(match);
  }
  return [...matches].sort((a, b) => Number(a > b) - Number(a < b));
}

const INCLUDE_EXTENSIONS = [
  ".tex",
  ".ltx",
  ".latex",
  ".typ",
  ".md",
  ".markdown",
];
const ASSET_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".svg",
  ".pdf",
  ".webp",
  ".eps",
];

function bibliographyTargetFiles(
  edge: ProjectEdge,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
  directories?: readonly string[],
): readonly string[] {
  for (const candidate of bibliographyCandidatePaths(
    edge.rawTarget,
    edge.fromFile,
    bibliographyEngineFor(edge),
    directories,
  )) {
    const matches = matchingProjectFiles(candidate, known, knownByLower);
    if (matches.length > 0) return matches;
  }
  return [];
}

function addExtensionCandidates(
  normalized: string,
  edge: ProjectEdge,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
  candidates: Set<string>,
): void {
  const extensions =
    edge.kind === "include" || edge.kind === "import"
      ? INCLUDE_EXTENSIONS
      : ASSET_EXTENSIONS;
  for (const extension of extensions) {
    const withExtension = `${normalized}${extension}`;
    if (known.has(withExtension)) candidates.add(withExtension);
    for (
      const candidate of
      knownByLower.get(pathFoldKey(withExtension)) ?? []
    ) {
      candidates.add(candidate);
    }
  }
}

interface AssetSearch {
  readonly folders: (file: string) => readonly string[];
  readonly mainDocumentFiles: ReadonlySet<string>;
  readonly mainDocumentPaths: LatexSearchPaths;
  readonly files: Readonly<Record<string, FileAnalysis>>;
}

const NO_SEARCH_PATHS: LatexSearchPaths = { graphics: [], svg: [] };

function searchesFromMainDirectory(edge: ProjectEdge): boolean {
  return (edge.kind === "include" || edge.kind === "bibliography") && engineForPath(edge.fromFile) === "latex";
}

function linkDocuments(
  edges: readonly ProjectEdge[],
  mainDocument: string | undefined,
  compileFolder: string,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
): { linked: ProjectEdge[]; mainDocumentFiles: ReadonlySet<string> } {
  const linked = edges.map((edge) => (edge.searchPath ? edge : resolveEdge(edge, known, knownByLower)));
  const reachable = new Set<string>();
  if (!mainDocument) return { linked, mainDocumentFiles: reachable };
  const byFile = new Map<string, number[]>();
  linked.forEach((edge, index) => {
    if (edge.kind === "asset" || edge.kind === "link") return;
    const indices = byFile.get(edge.fromFile) ?? [];
    indices.push(index);
    byFile.set(edge.fromFile, indices);
  });
  const pending = [mainDocument];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (reachable.has(file)) continue;
    reachable.add(file);
    for (const index of byFile.get(file) ?? []) {
      const original = edges[index];
      if (searchesFromMainDirectory(original)) {
        linked[index] = resolveEdgeIn(
          original,
          latexSearchFolders(compileFolder, mainDocument, original.fromFile),
          known,
          knownByLower,
        );
      }
      const edge = linked[index];
      const followed = edge.kind !== "bibliography" && edge.resolution === "resolved";
      if (followed && edge.targetFile) pending.push(edge.targetFile);
    }
  }
  return { linked, mainDocumentFiles: reachable };
}

function projectSearchPaths(files: readonly FileAnalysis[]): LatexSearchPaths {
  const graphics: string[] = [];
  const svg: string[] = [];
  for (const file of files) {
    for (const path of file.latexSearchPaths?.graphics ?? []) {
      if (!graphics.includes(path)) graphics.push(path);
    }
    for (const path of file.latexSearchPaths?.svg ?? []) {
      if (!svg.includes(path)) svg.push(path);
    }
  }
  return { graphics, svg };
}

function assetSearchDirectories(edge: ProjectEdge, search: AssetSearch): string[] {
  const inMainDocument = search.mainDocumentFiles.has(edge.fromFile);
  const declared = inMainDocument
    ? search.mainDocumentPaths
    : search.files[edge.fromFile]?.latexSearchPaths ?? NO_SEARCH_PATHS;
  const paths = edge.searchPath === "svg" ? [...declared.svg, ...declared.graphics] : declared.graphics;
  const bases = inMainDocument
    ? search.folders(edge.fromFile)
    : [dirname(edge.fromFile)];
  const directories: string[] = [];
  for (const base of bases) {
    for (const directory of [base, ...paths.map((path) => (base ? `${base}/${path}` : path))]) {
      if (!directories.includes(directory)) directories.push(directory);
    }
  }
  return directories;
}

function filesInDirectories(
  edge: ProjectEdge,
  directories: readonly string[],
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  for (const directory of directories) {
    const target = resolveProjectPathFrom(directory, edge.rawTarget);
    const candidates = target ? candidatesForPath(target, edge, known, knownByLower) : [];
    if (candidates.length > 0) return candidates;
  }
  return [];
}

function assetLookupTargets(edge: ProjectEdge, search: AssetSearch): string[] {
  if (edge.searchPath) {
    return assetSearchDirectories(edge, search)
      .map((directory) => resolveProjectPathFrom(directory, edge.rawTarget))
      .filter((target): target is string => target !== null);
  }
  const target = edge.targetFile ? normalizeProjectPath(edge.targetFile) : null;
  return target ? [target] : [];
}

function withUnlistedPaths(edge: ProjectEdge, search: AssetSearch): ProjectEdge {
  if (edge.kind !== "asset" || edge.resolution !== "unresolved") return edge;
  const paths: string[] = [];
  for (const target of assetLookupTargets(edge, search)) {
    if (!isInUnlistedFolder(target)) continue;
    const spellings = /\.[a-z0-9]+$/i.test(target)
      ? [target]
      : [target, ...ASSET_EXTENSIONS.map((extension) => `${target}${extension}`)];
    for (const path of spellings) {
      if (!paths.includes(path)) paths.push(path);
    }
  }
  return paths.length > 0 ? { ...edge, unlistedPaths: paths } : edge;
}

function candidateTargetFiles(
  edge: ProjectEdge,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
  search?: AssetSearch,
): readonly string[] {
  if (!edge.targetFile) return [];
  if (edge.kind === "bibliography") {
    return bibliographyTargetFiles(edge, known, knownByLower);
  }
  if (edge.searchPath && search) {
    return filesInDirectories(edge, assetSearchDirectories(edge, search), known, knownByLower);
  }
  const normalized = normalizeProjectPath(edge.targetFile);
  if (!normalized) return [];
  return candidatesForPath(normalized, edge, known, knownByLower);
}

const HAS_EXTENSION = /\.[a-z0-9]+$/i;

/**
 * What TeX opens for `\\input{name}`: `name.tex` first, then `name` itself,
 * then the other source extensions when the name has none. So `intro.v2` finds
 * `intro.v2.tex`, and `intro` finds `intro.tex` even beside an `intro.md`.
 * `Known::latex_input_candidates` in `oleafly-core` is the same rule.
 */
function latexInputCandidates(
  normalized: string,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  const tex = matchingProjectFiles(`${normalized}.tex`, known, knownByLower);
  if (tex.length > 0) return tex;
  const own = matchingProjectFiles(normalized, known, knownByLower);
  if (own.length > 0 || HAS_EXTENSION.test(normalized)) return own;
  const found = new Set<string>();
  for (const extension of INCLUDE_EXTENSIONS) {
    if (extension === ".tex") continue;
    for (const match of matchingProjectFiles(
      `${normalized}${extension}`,
      known,
      knownByLower,
    )) {
      found.add(match);
    }
  }
  return [...found].sort((a, b) => Number(a > b) - Number(a < b));
}

function candidatesForPath(
  normalized: string,
  edge: ProjectEdge,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  if (
    (edge.kind === "include" || edge.kind === "import") &&
    engineForPath(edge.fromFile) === "latex"
  ) {
    return latexInputCandidates(normalized, known, knownByLower);
  }
  const candidates = new Set<string>();
  if (known.has(normalized)) candidates.add(normalized);
  for (const candidate of knownByLower.get(pathFoldKey(normalized)) ?? []) {
    candidates.add(candidate);
  }

  if (!HAS_EXTENSION.test(normalized)) {
    addExtensionCandidates(normalized, edge, known, knownByLower, candidates);
  }
  return [...candidates].sort((a, b) => Number(a > b) - Number(a < b));
}

function resolveEdge(
  edge: ProjectEdge,
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
  search?: AssetSearch,
): ProjectEdge {
  if (edge.resolution === "external" || !edge.targetFile) return edge;
  return withCandidates(edge, candidateTargetFiles(edge, known, knownByLower, search));
}

function resolveEdgeIn(
  edge: ProjectEdge,
  directories: readonly string[],
  known: ReadonlySet<string>,
  knownByLower: ReadonlyMap<string, readonly string[]>,
): ProjectEdge {
  if (edge.resolution === "external" || !edge.targetFile) return edge;
  const files =
    edge.kind === "bibliography"
      ? bibliographyTargetFiles(edge, known, knownByLower, directories)
      : filesInDirectories(edge, directories, known, knownByLower);
  return withCandidates(edge, files);
}

const DISTRIBUTED_EXAMPLES = new Set([
  "example-grid-100x100bp",
  "example-grid-100x100pt",
  "example-image",
  "example-image-1x1",
  "example-image-4x3",
  "example-image-9x16",
  "example-image-10x16",
  "example-image-16x9",
  "example-image-16x10",
  "example-image-a",
  "example-image-a3",
  "example-image-a3-landscape",
  "example-image-a4",
  "example-image-a4-landscape",
  "example-image-a4-numbered",
  "example-image-a5",
  "example-image-a5-landscape",
  "example-image-b",
  "example-image-c",
  "example-image-empty",
  "example-image-golden",
  "example-image-golden-upright",
  "example-image-letter",
  "example-image-letter-landscape",
  "example-image-letter-numbered",
  "example-image-plain",
  "example-movie",
]);

function distributedExample(edge: ProjectEdge): boolean {
  if (edge.kind !== "asset") return false;
  return DISTRIBUTED_EXAMPLES.has(edge.rawTarget.trim().replace(/\.(?:pdf|png|jpe?g|eps|mp4)$/i, ""));
}

function withCandidates(edge: ProjectEdge, candidates: readonly string[]): ProjectEdge {
  const resolution: ResolutionStatus =
    candidates.length === 0 && distributedExample(edge)
      ? "external"
      : resolutionForCandidateCount(candidates.length);
  return {
    ...edge,
    targetFile: candidates.length === 1 ? candidates[0] : edge.targetFile,
    resolution,
    candidateFiles: candidates,
  };
}

function resolvedUse(
  original: ProjectUse,
  byKey: ReadonlyMap<string, readonly ProjectDefinition[]>,
  scope: LatexUnitScope | undefined,
  edge?: ProjectEdge,
): ProjectUse | null {
  if (original.kind === "bibentry") return original;
  if (isFileUseKind(original.kind)) {
    return {
      ...original,
      target: edge?.targetFile ?? original.target,
      resolution: edge?.resolution ?? "unresolved",
      definitionIds: [],
    };
  }
  const candidates = definitionCandidatesForUse(original, byKey, scope);
  if (
    (original.kind === "macro" ||
      original.kind === "environment" ||
      original.kind === "glossary") &&
    candidates.length === 0
  ) {
    return null;
  }
  let kind = original.kind;
  if (
    original.syntax === "typst-at" &&
    candidates.length > 0 &&
    candidates.every(
      (definition) => definition.kind === "bibentry",
    )
  ) {
    kind = "citation";
  }
  return {
    ...original,
    kind,
    resolution: resolutionForUse(original, candidates, scope),
    definitionIds: candidates.map((definition) => definition.id),
  };
}

function withBibliographyDuplicateMetadata(
  entries: readonly BibliographyEntryDetail[],
): {
  entries: BibliographyEntryDetail[];
  duplicates: BibliographyDuplicate[];
} {
  const byKey = new Map<string, BibliographyEntryDetail[]>();
  for (const entry of entries) {
    const values = byKey.get(entry.key) ?? [];
    values.push(entry);
    byKey.set(entry.key, values);
  }
  const normalized: BibliographyEntryDetail[] = [];
  const duplicates: BibliographyDuplicate[] = [];
  for (const [key, values] of [...byKey].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    const ordered = [...values].sort(
      (left, right) =>
        left.file.localeCompare(right.file) ||
        left.keyRange.from - right.keyRange.from,
    );
    if (ordered.length > 1) {
      duplicates.push({
        key,
        entryIds: ordered.map((entry) => entry.id),
        locations: ordered.map((entry) => ({
          file: entry.file,
          range: entry.keyRange,
        })),
      });
    }
    normalized.push(
      ...ordered.map((entry, index) => ({
        ...entry,
        duplicate: ordered.length > 1,
        duplicateIndex: index,
        duplicateCount: ordered.length,
      })),
    );
  }
  return { entries: normalized, duplicates };
}

function fileStateOf(file: FileAnalysis): ProjectFileState {
  return {
    file: file.file,
    engine: file.engine,
    sourceRevision: file.sourceRevision,
    contentHash: file.contentHash,
    status: file.status,
    ...(file.statusReason === undefined
      ? {}
      : { statusReason: file.statusReason }),
    ...(file.packageRefs ? { packageRefs: file.packageRefs } : {}),
  };
}

function hierarchyFor(
  files: Readonly<Record<string, FileAnalysis>>,
  edges: readonly ProjectEdge[],
  mainDocument?: string,
): ProjectHierarchy {
  const nodes: ProjectHierarchyNode[] = Object.values(files)
    .map((file) => {
      const firstRange =
        file.outline[0]?.range ??
        file.definitions[0]?.location.range ?? {
          from: 0,
          to: 0,
          startLine: 1,
          startColumn: 0,
          endLine: 1,
          endColumn: 0,
        };
      return {
        id: stableId("file", file.file),
        file: file.file,
        title: file.file.split("/").at(-1) ?? file.file,
        engine: file.engine,
        range: firstRange,
        status: hierarchyStatusFor(file.status),
      } satisfies ProjectHierarchyNode;
    })
    .sort((left, right) => left.file.localeCompare(right.file));
  const nodeFiles = new Set(nodes.map((node) => node.file));
  const incoming = new Set(
    edges
      .filter(
        (edge) =>
          edge.resolution === "resolved" &&
          edge.targetFile &&
          nodeFiles.has(edge.targetFile),
      )
      .map((edge) => edge.targetFile as string),
  );
  const roots = nodes
    .filter(
      (node) =>
        node.file === mainDocument || !incoming.has(node.file),
    )
    .sort((left, right) => {
      if (left.file === mainDocument) return -1;
      if (right.file === mainDocument) return 1;
      return left.file.localeCompare(right.file);
    })
    .map((node) => node.file);
  return { roots, nodes, edges };
}

function knownFileIndex(knownFiles: readonly string[]): {
  known: Set<string>;
  knownByLower: Map<string, string[]>;
} {
  const known = new Set(
    knownFiles
      .map((file) => normalizeProjectPath(file))
      .filter((file): file is string => file !== null),
  );
  const knownByLower = new Map<string, string[]>();
  for (const file of [...known].sort((a, b) => Number(a > b) - Number(a < b))) {
    const lower = pathFoldKey(file);
    knownByLower.set(lower, [...(knownByLower.get(lower) ?? []), file]);
  }
  return { known, knownByLower };
}

function resolveUses(
  files: readonly FileAnalysis[],
  byKey: ReadonlyMap<string, readonly ProjectDefinition[]>,
  scope: LatexUnitScope | undefined,
  edgeByLocation: ReadonlyMap<string, ProjectEdge>,
): ProjectUse[] {
  const uses: ProjectUse[] = [];
  for (const original of files.flatMap((file) => file.uses)) {
    const edge = edgeByLocation.get(
      `${original.location.file}:${original.location.range.from}:${original.kind}`,
    );
    const resolved = resolvedUse(original, byKey, scope, edge);
    if (resolved) uses.push(resolved);
  }
  uses.sort(
    (left, right) =>
      left.location.file.localeCompare(right.location.file) ||
      left.location.range.from - right.location.range.from ||
      left.id.localeCompare(right.id),
  );
  return uses;
}

function duplicateDefinitionDiagnostics(
  byKey: ReadonlyMap<string, readonly ProjectDefinition[]>,
  scope: LatexUnitScope | undefined,
): ProjectDiagnostic[] {
  const out: ProjectDiagnostic[] = [];
  for (const [key, candidates] of byKey) {
    if (isProjectWideKey(key)) continue;
    if (
      candidates.length < 2 ||
      !candidates.every((definition) =>
        TARGET_DEFINITION_KINDS.has(definition.kind),
      )
    ) {
      continue;
    }
    // Multiple macro definitions commonly represent an intentional
    // new/renew chain. TexLab owns semantic validity for those commands.
    if (candidates.every((definition) => definition.kind === "macro")) {
      continue;
    }
    if (
      candidates.every(
        (definition) => definition.engine === "typst" && definition.kind === "label",
      )
    ) {
      continue;
    }
    out.push(...duplicatesWithinScope(candidates, scope));
  }
  return out;
}

function duplicatesWithinScope(
  candidates: readonly ProjectDefinition[],
  scope: LatexUnitScope | undefined,
): ProjectDiagnostic[] {
  return candidates.flatMap((definition) => {
    const peers = scope ? collidingDefinitions(definition, candidates, scope) : candidates;
    return peers.length > 1 ? [diagnosticForDefinitionDuplicate(definition, peers)] : [];
  });
}

function unresolvedUseDiagnostics(
  uses: readonly ProjectUse[],
  definitionsById: ReadonlyMap<string, ProjectDefinition>,
): ProjectDiagnostic[] {
  const out: ProjectDiagnostic[] = [];
  for (const use of uses) {
    if (use.kind !== "reference" && use.kind !== "citation") continue;
    if (use.resolution === "resolved") continue;
    out.push(
      diagnosticForUse(
        use,
        use.definitionIds
          .map((id) => definitionsById.get(id))
          .filter(
            (definition): definition is ProjectDefinition =>
              definition !== undefined,
          ),
      ),
    );
  }
  return out;
}

function edgeDiagnostics(edges: readonly ProjectEdge[]): ProjectDiagnostic[] {
  const out: ProjectDiagnostic[] = [];
  for (const edge of edges) {
    if (
      edge.resolution === "unresolved" ||
      edge.resolution === "duplicate"
    ) {
      out.push(diagnosticForEdge(edge));
    }
  }
  return out;
}

function fileStatesAndOutlines(files: readonly FileAnalysis[]): {
  fileStates: Record<string, ProjectFileState>;
  outlines: Record<string, readonly OutlineNode[]>;
} {
  const fileStates: Record<string, ProjectFileState> = {};
  const outlines: Record<string, readonly OutlineNode[]> = {};
  for (const file of files) {
    fileStates[file.file] = fileStateOf(file);
    outlines[file.file] = [...file.outline].sort(
      (left, right) =>
        left.range.from - right.range.from ||
        left.id.localeCompare(right.id),
    );
  }
  return { fileStates, outlines };
}

function packageRefNames(
  files: readonly FileAnalysis[],
  kind: "package" | "class",
): string[] {
  return [
    ...new Set(
      files.flatMap((file) =>
        (file.packageRefs ?? [])
          .filter((ref) => ref.kind === kind)
          .map((ref) => ref.name),
      ),
    ),
  ].sort((a, b) => Number(a > b) - Number(a < b));
}

function projectLatexUnits(
  files: readonly FileAnalysis[],
  known: ReadonlySet<string>,
  mainDocument: string | undefined,
  compileFolder: string,
): LatexUnits | undefined {
  const facts = new Map<string, LatexUnitFacts>();
  const read = new Set<string>();
  for (const file of files) {
    if (file.status === "error") continue;
    read.add(file.file);
    if (file.latexUnit) facts.set(file.file, file.latexUnit);
  }
  return buildLatexUnits({
    facts,
    read,
    known,
    compileFolder,
    ...(mainDocument ? { mainDocument } : {}),
  });
}

const NO_UNITS: LatexUnits = { roots: [], groups: [], fileGroups: {}, openUnits: [] };

function linkedFiles(start: string, neighbours: ReadonlyMap<string, readonly string[]>, seen: Set<string>): string[] {
  const files: string[] = [];
  const pending = [start];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    files.push(file);
    pending.push(...(neighbours.get(file) ?? []));
  }
  return files;
}

function writersFor(edge: ProjectEdge, writers: BibliographyWriters): readonly string[] {
  if (edge.kind !== "bibliography" || engineForPath(edge.fromFile) !== "latex") return [];
  return writers(edge.rawTarget, bibliographyEngineFor(edge));
}

function writtenByTheDocument(edge: ProjectEdge, writers: BibliographyWriters): ProjectEdge {
  return edge.resolution === "unresolved" && writersFor(edge, writers).length > 0
    ? { ...edge, resolution: "external" }
    : edge;
}

function documentBibliographies(
  edges: readonly ProjectEdge[],
  writers: BibliographyWriters,
): Record<string, readonly string[]> {
  const neighbours = new Map<string, string[]>();
  const named = new Map<string, string[]>();
  const written = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, value: string) => {
    const values = map.get(key);
    if (values) values.push(value);
    else map.set(key, [value]);
  };
  for (const edge of edges) {
    for (const writer of writersFor(edge, writers)) add(written, edge.fromFile, writer);
    if (edge.resolution !== "resolved" || !edge.targetFile) continue;
    if (edge.kind === "bibliography") {
      add(named, edge.fromFile, edge.targetFile);
    } else if (edge.kind === "include" || edge.kind === "import") {
      add(neighbours, edge.fromFile, edge.targetFile);
      add(neighbours, edge.targetFile, edge.fromFile);
    }
  }
  const bibliographies: Record<string, readonly string[]> = {};
  const seen = new Set<string>();
  for (const start of [...named.keys(), ...written.keys()]) {
    if (seen.has(start)) continue;
    const document = linkedFiles(start, neighbours, seen);
    const writing = document.flatMap((file) => written.get(file) ?? []);
    const own = writing.filter((file) => document.includes(file));
    const files = [
      ...new Set([...document.flatMap((file) => named.get(file) ?? []), ...(own.length > 0 ? own : writing)]),
    ].sort((a, b) => Number(a > b) - Number(a < b));
    for (const file of document) bibliographies[file] = files;
  }
  return bibliographies;
}

function withBibliographies(
  units: LatexUnits | undefined,
  bibliographies: Record<string, readonly string[]>,
): LatexUnits | undefined {
  if (Object.keys(bibliographies).length === 0) return units;
  return { ...(units ?? NO_UNITS), bibliographies };
}

function projectTypstUnits(
  files: readonly FileAnalysis[],
  edges: readonly ProjectEdge[],
  mainDocument: string | undefined,
): LatexUnits | undefined {
  const typst = new Set(files.filter((file) => file.engine === "typst").map((file) => file.file));
  const includes = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.kind !== "include" && edge.kind !== "import") continue;
    if (edge.resolution !== "resolved" || !edge.targetFile) continue;
    if (!typst.has(edge.fromFile) || !typst.has(edge.targetFile)) continue;
    const targets = includes.get(edge.fromFile) ?? [];
    targets.push(edge.targetFile);
    includes.set(edge.fromFile, targets);
  }
  return typstDocumentUnits([...typst], includes, mainDocument);
}

function withoutCopies(
  files: readonly FileAnalysis[],
  compileFolder: string,
  mainDocument?: string,
): readonly FileAnalysis[] {
  if (!files.some((file) => file.embeddedBibliographies)) return files;
  const onDisk = definitionsByKey(
    files.filter((file) => file.engine === "bibtex").flatMap((file) => file.definitions),
  );
  return files.map((file) =>
    withoutCopiedEntries(file, onDisk, latexSearchFolders(compileFolder, mainDocument ?? "", file.file)),
  );
}

export function assembleProjectIntelligenceResult(
  input: AssembleProjectIntelligenceInput,
): AssembledProjectIntelligence {
  const orderedFiles = Object.fromEntries(
    Object.entries(input.files).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
  const compileFolder = input.compileFolder ?? "";
  const fileList = withoutCopies(Object.values(orderedFiles), compileFolder, input.mainDocument);
  const definitions: ProjectDefinition[] = fileList
    .flatMap((file) => file.definitions)
    .sort(
      (left, right) =>
        left.location.file.localeCompare(right.location.file) ||
        left.location.range.from - right.location.range.from ||
        left.id.localeCompare(right.id),
    );
  const definitionsById = new Map(
    definitions.map((definition) => [definition.id, definition]),
  );
  const byKey = definitionsByKey(definitions);

  const { known, knownByLower } = knownFileIndex(input.knownFiles);
  const { linked: located, mainDocumentFiles } = linkDocuments(
    fileList.flatMap((file) => file.edges),
    input.mainDocument,
    compileFolder,
    known,
    knownByLower,
  );
  const writers = bibliographyWriters(fileList);
  const linked = located.map((edge) => writtenByTheDocument(edge, writers));
  const latexUnits = withBibliographies(
    combineUnits(
      projectLatexUnits(fileList, known, input.mainDocument, compileFolder),
      projectTypstUnits(fileList, linked, input.mainDocument),
    ),
    documentBibliographies(linked, writers),
  );
  const scope = latexUnitScope(latexUnits);
  const search: AssetSearch = {
    folders: (file) => latexSearchFolders(compileFolder, input.mainDocument ?? "", file),
    mainDocumentFiles,
    mainDocumentPaths: projectSearchPaths(fileList.filter((file) => mainDocumentFiles.has(file.file))),
    files: orderedFiles,
  };
  const edges = linked
    .map((edge) => (edge.searchPath ? resolveEdge(edge, known, knownByLower, search) : edge))
    .map((edge) => withUnlistedPaths(edge, search))
    .sort(
      (left, right) =>
        left.fromFile.localeCompare(right.fromFile) ||
        left.location.range.from - right.location.range.from ||
        left.id.localeCompare(right.id),
    );
  const edgeByLocation = new Map(
    edges.map((edge) => [
      `${edge.fromFile}:${edge.location.range.from}:${edge.kind}`,
      edge,
    ]),
  );

  const uses = resolveUses(fileList, byKey, scope, edgeByLocation);

  const diagnostics: ProjectDiagnostic[] = fileList.flatMap(
    (file) => file.diagnostics,
  );
  diagnostics.push(
    ...duplicateDefinitionDiagnostics(byKey, scope),
    ...unresolvedUseDiagnostics(uses, definitionsById),
    ...edgeDiagnostics(edges),
  );
  diagnostics.sort(
    (left, right) =>
      left.location.file.localeCompare(right.location.file) ||
      left.location.range.from - right.location.range.from ||
      left.code.localeCompare(right.code) ||
      left.id.localeCompare(right.id),
  );

  const rawEntries = fileList.flatMap(
    (file) => file.bibliographyEntries,
  );
  const bibliographyMetadata =
    withBibliographyDuplicateMetadata(rawEntries);
  const bibliography: BibliographyCatalog = {
    entries: bibliographyMetadata.entries.map(summarizeBibliographyEntry),
    duplicates: bibliographyMetadata.duplicates,
    declarationUseIds: uses
      .filter((use) => use.kind === "bibliography")
      .map((use) => use.id),
  };
  const { fileStates, outlines } = fileStatesAndOutlines(fileList);
  const partialFiles = fileList.filter((file) => file.status !== "success");
  const status = partialFiles.length > 0 ? "partial" : "success";
  const hierarchy = hierarchyFor(
    orderedFiles,
    edges,
    input.mainDocument,
  );
  const detectedPackages = packageRefNames(fileList, "package");
  const documentClasses = packageRefNames(fileList, "class");

  const snapshot: ProjectIntelligenceSnapshot = {
    protocolVersion: PROJECT_INTELLIGENCE_PROTOCOL_VERSION,
    identity: { ...input.identity },
    status,
    ...(status === "partial"
      ? {
          reason: {
            key: "partialFiles" as const,
            params: { count: partialFiles.length },
          },
        }
      : {}),
    fileStates,
    definitions,
    uses,
    diagnostics,
    outlines,
    hierarchy,
    bibliography,
    stats: { ...input.stats },
    detectedPackages,
    documentClasses,
    ...(latexUnits ? { latexUnits } : {}),
  };
  return {
    snapshot,
    bibliographyDetails: bibliographyMetadata.entries,
  };
}

export function assembleProjectIntelligence(
  input: AssembleProjectIntelligenceInput,
): ProjectIntelligenceSnapshot {
  return assembleProjectIntelligenceResult(input).snapshot;
}

export function unreadableFileIntelligence(
  file: string,
  sourceRevision: number,
  message: ProjectDiagnosticMessage = { key: "fileUnreadable" },
): FileAnalysis | null {
  const engine = engineForPath(file);
  if (!engine) return null;
  const range = {
    from: 0,
    to: 0,
    startLine: 1,
    startColumn: 0,
    endLine: 1,
    endColumn: 0,
  };
  return {
    file,
    engine,
    sourceRevision,
    contentHash: "",
    status: "error",
    statusReason: message.key,
    outline: [],
    definitions: [],
    uses: [],
    edges: [],
    diagnostics: [
      {
        id: stableId("diag", file, 0, "unreadable-file"),
        source: "project-intelligence",
        severity: "error",
        code: "unreadable-file",
        message,
        location: { file, range },
        related: [],
      },
    ],
    bibliographyEntries: [],
  };
}
