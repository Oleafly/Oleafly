import { latexUnitScope, type LatexUnitScope } from "./latex-units";
import {
  definitionCandidatesForUse,
  definitionsByKey,
  resolutionForUse,
} from "./resolution";
import { stableId } from "./source";
import type {
  ExternalProjectIntelligence,
  OutlineNode,
  ProjectDefinition,
  ProjectIntelligenceSnapshot,
  ProjectUse,
} from "./types";
import { sameProjectIntelligenceIdentity } from "./worker-protocol";

function definitionSignature(definition: ProjectDefinition): string {
  return [
    definition.kind,
    definition.name,
    definition.location.file,
    definition.location.range.from,
    definition.location.range.to,
  ].join("\0");
}

function useSignature(use: ProjectUse): string {
  return [
    use.kind,
    use.name,
    use.location.file,
    use.location.range.from,
    use.location.range.to,
  ].join("\0");
}

function startsInLocalHeading(
  { outlines }: ProjectIntelligenceSnapshot,
  { kind, location: { file, range } }: ProjectDefinition,
): boolean {
  return (
    kind === "section" &&
    (outlines[file] ?? []).some(
      (node) =>
        node.kind === "section" &&
        node.range.from <= range.from &&
        range.from < node.range.to,
    )
  );
}

function definitionsOnlyFromServer(
  snapshot: ProjectIntelligenceSnapshot,
  external: readonly ProjectDefinition[],
): ProjectDefinition[] {
  const local = snapshot.definitions;
  const signatures = new Set(local.map(definitionSignature));
  const localRangesBySymbol = new Map<
    string,
    ProjectDefinition[]
  >();
  for (const definition of local) {
    const key = [
      definition.kind,
      definition.name,
      definition.location.file,
    ].join("\0");
    const existing = localRangesBySymbol.get(key);
    if (existing) existing.push(definition);
    else localRangesBySymbol.set(key, [definition]);
  }
  const semanticallyLocal = (
    candidate: ProjectDefinition,
  ): boolean => {
    const key = [
      candidate.kind,
      candidate.name,
      candidate.location.file,
    ].join("\0");
    return (localRangesBySymbol.get(key) ?? []).some(
      (definition) =>
        definition.location.range.from <
          candidate.location.range.to &&
        candidate.location.range.from <
          definition.location.range.to,
    );
  };
  return external.filter((definition) => {
    const signature = definitionSignature(definition);
    if (
      signatures.has(signature) ||
      semanticallyLocal(definition) ||
      startsInLocalHeading(snapshot, definition)
    ) {
      return false;
    }
    signatures.add(signature);
    return true;
  });
}

function resolveAgainstMergedDefinitions(
  use: ProjectUse,
  byKey: ReadonlyMap<string, readonly ProjectDefinition[]>,
  scope: LatexUnitScope | undefined,
): ProjectUse {
  if (
    use.kind !== "reference" &&
    use.kind !== "citation" &&
    use.kind !== "macro" &&
    use.kind !== "environment"
  ) {
    return use;
  }
  const candidates = definitionCandidatesForUse(use, byKey, scope);
  if (candidates.length === 0) return use;
  return {
    ...use,
    resolution: resolutionForUse(use, candidates, scope),
    definitionIds: candidates.map((definition) => definition.id),
  };
}

function deduplicateUses(
  local: readonly ProjectUse[],
  external: readonly ProjectUse[],
  definitions: readonly ProjectDefinition[],
  scope: LatexUnitScope | undefined,
): ProjectUse[] {
  const signatures = new Set(local.map(useSignature));
  const byKey = definitionsByKey(definitions);
  return [
    ...local,
    ...external.filter((use) => {
      const signature = useSignature(use);
      if (signatures.has(signature)) return false;
      signatures.add(signature);
      return true;
    }),
  ]
    .map((use) =>
      resolveAgainstMergedDefinitions(use, byKey, scope),
    )
    .sort(
      (left, right) =>
        left.location.file.localeCompare(right.location.file) ||
        left.location.range.from - right.location.range.from ||
        left.id.localeCompare(right.id),
    );
}

function mergeOutlines(
  snapshot: ProjectIntelligenceSnapshot,
  serverDefinitions: readonly ProjectDefinition[],
): Readonly<Record<string, readonly OutlineNode[]>> {
  const outlines = Object.fromEntries(
    Object.entries(snapshot.outlines).map(([file, nodes]) => [
      file,
      [...nodes],
    ]),
  );
  for (const definition of serverDefinitions) {
    if (
      definition.kind !== "section" &&
      definition.kind !== "macro" &&
      definition.kind !== "environment"
    ) {
      continue;
    }
    const nodes = outlines[definition.location.file] ?? [];
    nodes.push({
      id: stableId(
        "outline",
        definition.source,
        definition.location.file,
        definition.location.range.from,
        definition.kind,
      ),
      file: definition.location.file,
      title: definition.name,
      kind: definition.kind,
      level: definition.level ?? 0,
      parentId: null,
      range: definition.location.range,
      definitionId: definition.id,
    });
    outlines[definition.location.file] = nodes;
  }
  for (const nodes of Object.values(outlines)) {
    nodes.sort(
      (left, right) =>
        left.range.from - right.range.from ||
        left.id.localeCompare(right.id),
    );
  }
  return outlines;
}

export function mergeLanguageServiceIntelligence(
  snapshot: ProjectIntelligenceSnapshot,
  external: ExternalProjectIntelligence,
): ProjectIntelligenceSnapshot {
  if (
    !sameProjectIntelligenceIdentity(
      snapshot.identity,
      external.identity,
    )
  ) {
    return snapshot;
  }
  const acceptedUses = external.uses.filter(
    (use) =>
      use.source === "texlab" || use.source === "tinymist",
  );
  const serverDefinitions = definitionsOnlyFromServer(
    snapshot,
    external.definitions.filter(
      (definition) =>
        definition.source === "texlab" ||
        definition.source === "tinymist",
    ),
  );
  const definitions = [...snapshot.definitions, ...serverDefinitions].sort(
    (left, right) =>
      left.location.file.localeCompare(right.location.file) ||
      left.location.range.from - right.location.range.from ||
      left.id.localeCompare(right.id),
  );
  const uses = deduplicateUses(
    snapshot.uses,
    acceptedUses,
    definitions,
    latexUnitScope(snapshot.latexUnits),
  );
  const unresolvedLocations = new Set(
    uses
      .filter(
        (use) =>
          (use.kind === "reference" || use.kind === "citation") &&
          use.resolution === "unresolved",
      )
      .map(
        (use) =>
          `${use.location.file}:${use.location.range.from}:${use.location.range.to}`,
      ),
  );
  const diagnostics = snapshot.diagnostics.filter((diagnostic) => {
    if (
      diagnostic.code !== "unresolved-reference" &&
      diagnostic.code !== "unresolved-citation"
    ) {
      return true;
    }
    return unresolvedLocations.has(
      `${diagnostic.location.file}:${diagnostic.location.range.from}:${diagnostic.location.range.to}`,
    );
  });
  return {
    ...snapshot,
    definitions,
    uses,
    diagnostics,
    outlines: mergeOutlines(snapshot, serverDefinitions),
  };
}
