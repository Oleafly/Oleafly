import type {
  BibliographyEntry,
  OutlineNode,
  ProjectDefinition,
  ProjectDiagnostic,
  ProjectEdge,
  ProjectHierarchyNode,
  ProjectIntelligenceEngine,
  ProjectIntelligenceSnapshot,
  ProjectUse,
  SourceLocation,
} from "@/lib/project-intelligence/types";
import { latexUnitScope } from "@/lib/project-intelligence/latex-units";
import { projectDiagnosticText } from "@/lib/project-intelligence/reason";
import { definitionFile } from "@/lib/project-intelligence/resolution";
import { citationsByKey } from "@/lib/project-intelligence/selectors";
import { basename } from "@/lib/path-utils";
import type {
  IntelligenceNodeKind,
  IntelligenceNodeTone,
  IntelligenceTreeNode,
} from "@/components/layout/IntelligenceTree";
import { i18n } from "@/i18n";
import type { ReferenceLocation } from "@/store/references";

function locationTarget(location: SourceLocation) {
  return {
    path: location.file,
    from: location.range.from,
    to: location.range.to,
  };
}

function rangeTarget(file: string, range: { from: number; to: number }) {
  return { path: file, from: range.from, to: range.to };
}

function provenance(location: SourceLocation): string {
  return `${basename(location.file)}:${location.range.startLine}:${location.range.startColumn + 1}`;
}

function kindLabel(kind: string): string {
  switch (kind) {
    case "file":
      return i18n.t(($) => $.workspace.intelligence.kinds.file);
    case "section":
      return i18n.t(($) => $.workspace.intelligence.kinds.section);
    case "label":
      return i18n.t(($) => $.workspace.intelligence.kinds.label);
    case "anchor":
      return i18n.t(($) => $.workspace.intelligence.kinds.anchor);
    case "macro":
      return i18n.t(($) => $.workspace.intelligence.kinds.macro);
    case "environment":
      return i18n.t(($) => $.workspace.intelligence.kinds.environment);
    case "glossary":
      return i18n.t(($) => $.workspace.intelligence.kinds.glossary);
    case "bibentry":
      return i18n.t(($) => $.workspace.intelligence.kinds.bibentry);
    case "citation":
      return i18n.t(($) => $.workspace.intelligence.kinds.citation);
    case "reference":
      return i18n.t(($) => $.workspace.intelligence.kinds.reference);
    case "include":
      return i18n.t(($) => $.workspace.intelligence.kinds.include);
    case "import":
      return i18n.t(($) => $.workspace.intelligence.kinds.import);
    case "link":
      return i18n.t(($) => $.workspace.intelligence.kinds.link);
    case "asset":
      return i18n.t(($) => $.workspace.intelligence.kinds.asset);
    case "bibliography":
      return i18n.t(($) => $.workspace.intelligence.kinds.bibliography);
    default:
      return kind.replaceAll("-", " ");
  }
}

interface Labels {
  readonly inFile: (kind: string, file: string) => string;
  readonly fromFile: (kind: string, file: string) => string;
}

function createLabels(): Labels {
  const known = new Map<string, string>();
  const remember = (key: string, compute: () => string): string => {
    const cached = known.get(key);
    if (cached !== undefined) return cached;
    const value = compute();
    known.set(key, value);
    return value;
  };
  const kind = (value: string) => remember(`kind\0${value}`, () => kindLabel(value));
  return {
    inFile: (value, file) =>
      remember(`in\0${value}\0${file}`, () =>
        i18n.t(($) => $.workspace.intelligence.inFile, { kind: kind(value), file }),
      ),
    fromFile: (value, file) =>
      remember(`from\0${value}\0${file}`, () =>
        i18n.t(($) => $.workspace.intelligence.fromFile, { kind: kind(value), file }),
      ),
  };
}

function outlineKind(kind: OutlineNode["kind"]): IntelligenceNodeKind {
  return kind === "anchor" ? "label" : kind;
}

function projectUseKind(kind: ProjectUse["kind"]): IntelligenceNodeKind {
  switch (kind) {
    case "citation":
      return "citation";
    case "include":
    case "import":
      return "include";
    case "macro":
      return "macro";
    case "environment":
      return "environment";
    default:
      return "reference";
  }
}

function definitionKind(
  kind: ProjectDefinition["kind"],
): IntelligenceNodeKind {
  if (kind === "anchor") return "label";
  return kind;
}

function resolutionTone(
  resolution: ProjectUse["resolution"] | ProjectEdge["resolution"],
): IntelligenceNodeTone {
  if (resolution === "unresolved") return "danger";
  if (resolution === "duplicate") return "warning";
  if (resolution === "external") return "muted";
  return "default";
}

function resolutionBadge(
  resolution: ProjectUse["resolution"] | ProjectEdge["resolution"],
): string | undefined {
  if (resolution === "unresolved") return i18n.t(($) => $.workspace.intelligence.badges.missing);
  if (resolution === "duplicate") return i18n.t(($) => $.workspace.intelligence.badges.ambiguous);
  if (resolution === "external") return i18n.t(($) => $.workspace.intelligence.badges.external);
  return undefined;
}

interface MutableOutlineTreeNode {
  item: OutlineNode;
  children: MutableOutlineTreeNode[];
}

function nestOutline(items: readonly OutlineNode[]): MutableOutlineTreeNode[] {
  const byId = new Map<string, MutableOutlineTreeNode>();
  const roots: MutableOutlineTreeNode[] = [];

  for (const item of items) {
    byId.set(item.id, { item, children: [] });
  }

  for (const item of items) {
    const node = byId.get(item.id);
    if (!node) continue;
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const sortNodes = (nodes: MutableOutlineTreeNode[]) => {
    nodes.sort((left, right) => left.item.range.from - right.item.range.from);
    for (const node of nodes) sortNodes(node.children);
  };
  sortNodes(roots);
  return roots;
}

function presentOutlineNode(
  node: MutableOutlineTreeNode,
  idPrefix: string,
  labels: Labels,
): IntelligenceTreeNode {
  return {
    id: `${idPrefix}:outline:${node.item.id}`,
    label: node.item.title,
    kind: outlineKind(node.item.kind),
    description: labels.inFile(node.item.kind, node.item.file),
    provenance: `${basename(node.item.file)}:${node.item.range.startLine}:${node.item.range.startColumn + 1}`,
    searchText: `${node.item.file} ${node.item.kind}`,
    defaultExpanded: node.item.kind === "file" || node.item.kind === "section",
    target: rangeTarget(node.item.file, node.item.range),
    children: node.children.map((child) =>
      presentOutlineNode(child, idPrefix, labels),
    ),
  };
}

function presentEdge(
  edge: ProjectEdge,
  idPrefix: string,
  labels: Labels,
): IntelligenceTreeNode {
  return {
    id: `${idPrefix}:edge:${edge.id}`,
    label: edge.rawTarget,
    kind: edge.kind === "include" || edge.kind === "import" ? "include" : "reference",
    description: labels.fromFile(edge.kind, edge.fromFile),
    provenance: provenance(edge.location),
    badge: resolutionBadge(edge.resolution),
    tone: resolutionTone(edge.resolution),
    searchText: `${edge.fromFile} ${edge.targetFile ?? ""} ${edge.kind}`,
    target: locationTarget(edge.location),
  };
}

function fileNodeForProject(
  context: {
    snapshot: ProjectIntelligenceSnapshot;
    nodesByFile: ReadonlyMap<string, ProjectHierarchyNode>;
    outgoingByFile: ReadonlyMap<string, readonly ProjectEdge[]>;
    labels: Labels;
    rendered: number;
  },
  file: string,
  occurrenceId: string,
  ancestry: ReadonlySet<string>,
): IntelligenceTreeNode {
  context.rendered += 1;
  const { snapshot } = context;
  const hierarchyNode = context.nodesByFile.get(file);
  const fileData = snapshot.fileStates[file];
  const nextAncestry = new Set(ancestry).add(file);
  const outlineChildren = nestOutline(snapshot.outlines[file] ?? []).map(
    (node) => presentOutlineNode(node, `${occurrenceId}:${file}`, context.labels),
  );
  const outgoing = context.outgoingByFile.get(file) ?? [];

  const dependencyChildren = outgoing.map((edge) => {
    const edgeNode = presentEdge(edge, `${occurrenceId}:${file}`, context.labels);
    const target = edge.targetFile;
    if (!target || ancestry.has(target) || target === file) {
      return {
        ...edgeNode,
        badge:
          target && (ancestry.has(target) || target === file)
            ? i18n.t(($) => $.workspace.intelligence.badges.cycle)
            : edgeNode.badge,
      };
    }
    if (context.rendered >= 5_000 || ancestry.size >= 32) {
      return {
        ...edgeNode,
        badge: i18n.t(($) => $.workspace.intelligence.badges.folded),
        tone: "warning" as const,
        children: [
          {
            id: `${occurrenceId}:${file}:edge:${edge.id}:render-limit`,
            label: i18n.t(($) => $.workspace.intelligence.folded.label),
            kind: "warning" as const,
            description: i18n.t(($) => $.workspace.intelligence.folded.description),
            tone: "warning" as const,
          },
        ],
      };
    }
    return {
      ...edgeNode,
      defaultExpanded: edge.kind === "include" || edge.kind === "import",
      children: [
        fileNodeForProject(
          context,
          target,
          `${occurrenceId}:via:${edge.id}`,
          nextAncestry,
        ),
      ],
    };
  });

  const children = [...outlineChildren];
  if (dependencyChildren.length) {
    children.push({
      id: `${occurrenceId}:${file}:dependencies`,
      label: i18n.t(($) => $.workspace.intelligence.groups.dependencies),
      kind: "group",
      badge: String(dependencyChildren.length),
      defaultExpanded: true,
      children: dependencyChildren,
    });
  }

  const status = hierarchyNode?.status ?? fileData?.status ?? "error";
  const nonFatalTone: IntelligenceNodeTone =
    status === "partial" ? "warning" : "default";
  const statusTone: IntelligenceNodeTone =
    status === "unreadable" || status === "error" ? "danger" : nonFatalTone;
  const line = hierarchyNode?.range.startLine ?? 1;
  const column = hierarchyNode?.range.startColumn ?? 0;
  const range = hierarchyNode?.range ?? {
    from: 0,
    to: 0,
  };

  return {
    id: `${occurrenceId}:file:${file}`,
    label: basename(file),
    kind: "file",
    description: file,
    provenance: `${basename(file)}:${line}:${column + 1}`,
    badge: status === "available" || status === "success" ? undefined : status,
    tone: statusTone,
    searchText: file,
    defaultExpanded: ancestry.size === 0,
    target: rangeTarget(file, range),
    children,
  };
}

function outsideProject(
  snapshot: ProjectIntelligenceSnapshot,
  projectEngine: ProjectIntelligenceEngine | undefined,
): (file: string) => boolean {
  if (projectEngine !== "latex" && projectEngine !== "typst") return () => false;
  const engines = new Map(snapshot.hierarchy.nodes.map((node) => [node.file, node.engine]));
  return (file) => engines.get(file) === "markdown";
}

export function buildProjectStructureNodes(
  snapshot: ProjectIntelligenceSnapshot,
  projectEngine?: ProjectIntelligenceEngine,
): readonly IntelligenceTreeNode[] {
  const outside = outsideProject(snapshot, projectEngine);
  const roots = snapshot.hierarchy.roots.filter((file) => !outside(file));
  const rootFiles = new Set(snapshot.hierarchy.roots);
  const referencedFiles = new Set(
    snapshot.hierarchy.edges.flatMap((edge) =>
      edge.targetFile ? [edge.targetFile] : [],
    ),
  );
  const disconnected = snapshot.hierarchy.nodes
    .map((node) => node.file)
    .filter((file) => !rootFiles.has(file) && !referencedFiles.has(file) && !outside(file))
    .sort((left, right) => left.localeCompare(right));

  const nodesByFile = new Map(
    snapshot.hierarchy.nodes.map((node) => [node.file, node]),
  );
  const outgoingByFile = new Map<string, ProjectEdge[]>();
  for (const edge of snapshot.hierarchy.edges) {
    const existing = outgoingByFile.get(edge.fromFile);
    if (existing) existing.push(edge);
    else outgoingByFile.set(edge.fromFile, [edge]);
  }
  for (const edges of outgoingByFile.values()) {
    edges.sort(
      (left, right) =>
        left.location.range.from - right.location.range.from,
    );
  }
  const context = {
    snapshot,
    nodesByFile,
    outgoingByFile,
    labels: createLabels(),
    rendered: 0,
  };

  const nodes: IntelligenceTreeNode[] = roots.map((file) =>
    fileNodeForProject(
      context,
      file,
      `project:root:${file}`,
      new Set(),
    ),
  );
  if (disconnected.length) {
    nodes.push({
      id: "project:unlinked",
      label: i18n.t(($) => $.workspace.intelligence.groups.unlinked),
      kind: "group",
      badge: String(disconnected.length),
      defaultExpanded: false,
      children: disconnected.map((file) =>
        fileNodeForProject(
          context,
          file,
          `project:unlinked:${file}`,
          new Set(),
        ),
      ),
    });
  }
  return nodes;
}

function bibliographyMetadata(entry: BibliographyEntry): {
  description: string;
  badge: string;
} {
  const description = [entry.title, entry.author].filter(Boolean).join(", ");
  return {
    description:
      description ||
      i18n.t(($) => $.workspace.intelligence.bibEntryIn, {
        type: entry.type,
        file: entry.file,
      }),
    badge: entry.year || entry.type,
  };
}

function presentUse(
  use: ProjectUse,
  idPrefix: string,
  labels: Labels,
): IntelligenceTreeNode {
  return {
    id: `${idPrefix}:use:${use.id}`,
    label: use.name,
    kind: projectUseKind(use.kind),
    description: labels.inFile(use.kind, use.location.file),
    provenance: provenance(use.location),
    badge: resolutionBadge(use.resolution),
    tone: resolutionTone(use.resolution),
    searchText: `${use.location.file} ${use.kind} ${use.target ?? ""}`,
    target: locationTarget(use.location),
  };
}

function groupUsesByFile(
  uses: readonly ProjectUse[],
  idPrefix: string,
  labels: Labels,
): readonly IntelligenceTreeNode[] {
  const groups = new Map<string, ProjectUse[]>();
  for (const use of uses) {
    const existing = groups.get(use.location.file);
    if (existing) existing.push(use);
    else groups.set(use.location.file, [use]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([file, fileUses]) => ({
      id: `${idPrefix}:file:${file}`,
      label: basename(file),
      kind: "file" as const,
      description: file,
      badge: String(fileUses.length),
      defaultExpanded: true,
      searchText: file,
      children: [...fileUses]
        .sort(
          (left, right) =>
            left.location.range.from - right.location.range.from,
        )
        .map((use) => presentUse(use, `${idPrefix}:${file}`, labels)),
    }));
}

export function buildCitationNodes(
  snapshot: ProjectIntelligenceSnapshot,
): readonly IntelligenceTreeNode[] {
  const labels = createLabels();
  const citations = snapshot.uses.filter((use) => use.kind === "citation");
  const unresolved = citations.filter(
    (use) => use.resolution === "unresolved",
  );
  const duplicateUses = citations.filter(
    (use) => use.resolution === "duplicate",
  );
  const nodes: IntelligenceTreeNode[] = [];

  if (unresolved.length) {
    nodes.push({
      id: "citations:unresolved",
      label: i18n.t(($) => $.workspace.intelligence.groups.unresolvedCitations),
      kind: "warning",
      badge: String(unresolved.length),
      tone: "danger",
      defaultExpanded: true,
      children: groupUsesByFile(unresolved, "citations:unresolved", labels),
    });
  }

  if (snapshot.bibliography.duplicates.length || duplicateUses.length) {
    const duplicateKeys = snapshot.bibliography.duplicates.map((duplicate) => ({
      id: `citations:duplicate:${duplicate.key}`,
      label: duplicate.key,
      kind: "bibentry" as const,
      badge: i18n.t(($) => $.workspace.intelligence.badges.definitions, {
        count: duplicate.locations.length,
      }),
      tone: "warning" as const,
      defaultExpanded: true,
      searchText: duplicate.locations.map((item) => item.file).join(" "),
      children: duplicate.locations.map((location) => ({
        id: `citations:duplicate:${duplicate.key}:${location.file}:${location.range.from}:${location.range.to}`,
        label: basename(location.file),
        kind: "bibentry" as const,
        provenance: provenance(location),
        description: i18n.t(($) => $.workspace.intelligence.duplicateKeyIn, {
          key: duplicate.key,
          file: location.file,
        }),
        target: locationTarget(location),
      })),
    }));
    nodes.push({
      id: "citations:duplicates",
      label: i18n.t(($) => $.workspace.intelligence.groups.duplicateCitations),
      kind: "warning",
      badge: String(
        Math.max(snapshot.bibliography.duplicates.length, duplicateUses.length),
      ),
      tone: "warning",
      defaultExpanded: true,
      children: [
        ...duplicateKeys,
        ...groupUsesByFile(duplicateUses, "citations:ambiguous", labels),
      ],
    });
  }

  const entriesByFile = new Map<string, BibliographyEntry[]>();
  const citedKeys = citationsByKey(snapshot);
  for (const entry of snapshot.bibliography.entries) {
    const existing = entriesByFile.get(entry.file);
    if (existing) existing.push(entry);
    else entriesByFile.set(entry.file, [entry]);
  }
  const entryFiles = [...entriesByFile.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([file, entries]) => ({
      id: `citations:bibliography:file:${file}`,
      label: basename(file),
      kind: "file" as const,
      description: file,
      badge: String(entries.length),
      defaultExpanded: true,
      searchText: file,
      children: entries.map((entry) => {
        const metadata = bibliographyMetadata(entry);
        const entryCitations = citedKeys.get(entry.key) ?? [];
        const completeBadge = entry.complete
          ? metadata.badge
          : i18n.t(($) => $.workspace.intelligence.badges.incomplete);
        const completeTone = entry.complete ? ("default" as const) : ("warning" as const);
        return {
          id: `citations:entry:${entry.id}`,
          label: entry.key,
          kind: "bibentry" as const,
          description: [
            entry.duplicate ? i18n.t(($) => $.workspace.intelligence.duplicateKey) : "",
            entry.complete ? "" : i18n.t(($) => $.workspace.intelligence.incompleteEntry),
            metadata.description,
          ]
            .filter(Boolean)
            .join(" "),
          provenance: `${basename(entry.file)}:${entry.range.startLine}:${entry.range.startColumn + 1}`,
          badge: entry.duplicate ? `${entry.duplicateIndex + 1}/${entry.duplicateCount}` : completeBadge,
          tone: entry.duplicate ? ("warning" as const) : completeTone,
          searchText: `${entry.file} ${entry.type} ${entry.display}`,
          target: rangeTarget(entry.file, entry.keyRange),
          defaultExpanded: false,
          children: entryCitations.length
            ? groupUsesByFile(
                entryCitations,
                `citations:entry:${entry.id}:uses`,
                labels,
              )
            : undefined,
        };
      }),
    }));

  if (entryFiles.length) {
    nodes.push({
      id: "citations:bibliography",
      label: i18n.t(($) => $.workspace.intelligence.groups.bibliography),
      kind: "group",
      badge: String(snapshot.bibliography.entries.length),
      defaultExpanded: true,
      children: entryFiles,
    });
  }

  return nodes;
}

function presentDefinition(
  definition: ProjectDefinition,
  idPrefix: string,
  duplicate: boolean,
  labels: Labels,
): IntelligenceTreeNode {
  return {
    id: `${idPrefix}:definition:${definition.id}`,
    label: definition.name,
    kind: definitionKind(definition.kind),
    description: definition.detail ?? labels.inFile(definition.kind, definition.location.file),
    provenance: provenance(definition.location),
    badge: duplicate ? i18n.t(($) => $.workspace.intelligence.badges.duplicate) : undefined,
    tone: duplicate ? "warning" : "default",
    searchText: `${definition.location.file} ${definition.kind} ${definition.detail ?? ""}`,
    target: locationTarget(definition.location),
  };
}

function diagnosticNode(
  diagnostic: ProjectDiagnostic,
  idPrefix: string,
): IntelligenceTreeNode {
  const tone: IntelligenceNodeTone =
    diagnostic.severity === "error" ? "danger" : "warning";
  return {
    id: `${idPrefix}:diagnostic:${diagnostic.id}`,
    label: projectDiagnosticText(diagnostic.message),
    kind: "warning",
    description: `${diagnostic.code} in ${diagnostic.location.file}`,
    provenance: provenance(diagnostic.location),
    tone,
    searchText: `${diagnostic.location.file} ${diagnostic.code}`,
    target: locationTarget(diagnostic.location),
    defaultExpanded: true,
    children: diagnostic.related.map((related) => ({
      id: `${idPrefix}:diagnostic:${diagnostic.id}:related:${related.location.file}:${related.location.range.from}:${related.location.range.to}`,
      label: projectDiagnosticText(related.message),
      kind: "reference",
      description: related.location.file,
      provenance: provenance(related.location),
      target: locationTarget(related.location),
    })),
  };
}

export function buildSymbolNodes(
  snapshot: ProjectIntelligenceSnapshot,
): readonly IntelligenceTreeNode[] {
  const labels = createLabels();
  const nodes: IntelligenceTreeNode[] = [];
  const referenceIssues = snapshot.uses.filter(
    (use) =>
      use.kind !== "citation" &&
      (use.resolution === "unresolved" || use.resolution === "duplicate"),
  );
  const definitionDiagnostics = snapshot.diagnostics.filter(
    (diagnostic) =>
      diagnostic.code === "duplicate-definition" ||
      diagnostic.code === "unresolved-reference" ||
      diagnostic.code === "unresolved-target",
  );

  if (referenceIssues.length || definitionDiagnostics.length) {
    nodes.push({
      id: "symbols:issues",
      label: i18n.t(($) => $.workspace.intelligence.groups.unresolvedDuplicate),
      kind: "warning",
      badge: String(referenceIssues.length + definitionDiagnostics.length),
      tone: referenceIssues.some((use) => use.resolution === "unresolved")
        ? "danger"
        : "warning",
      defaultExpanded: true,
      children: [
        ...groupUsesByFile(referenceIssues, "symbols:issues", labels),
        ...definitionDiagnostics.map((diagnostic) =>
          diagnosticNode(diagnostic, "symbols:issues"),
        ),
      ],
    });
  }

  const sameName = new Map<string, ProjectDefinition[]>();
  for (const definition of snapshot.definitions) {
    const key = `${definition.kind}\0${definition.name}`;
    const named = sameName.get(key);
    if (named) named.push(definition);
    else sameName.set(key, [definition]);
  }
  const scope = latexUnitScope(snapshot.latexUnits);
  const isDuplicate = (definition: ProjectDefinition): boolean => {
    const named = sameName.get(`${definition.kind}\0${definition.name}`) ?? [];
    if (named.length < 2) return false;
    return (
      !scope ||
      scope.peers(definition.location.file, named, definitionFile).length > 1
    );
  };

  const groups: readonly {
    id: string;
    label: string;
    kinds: readonly ProjectDefinition["kind"][];
  }[] = [
    {
      id: "sections",
      label: i18n.t(($) => $.workspace.intelligence.groups.sections),
      kinds: ["section"],
    },
    {
      id: "labels",
      label: i18n.t(($) => $.workspace.intelligence.groups.labels),
      kinds: ["label", "anchor"],
    },
    {
      id: "macros",
      label: i18n.t(($) => $.workspace.intelligence.groups.commands),
      kinds: ["macro"],
    },
    {
      id: "environments",
      label: i18n.t(($) => $.workspace.intelligence.groups.environments),
      kinds: ["environment"],
    },
    {
      id: "bibliography",
      label: i18n.t(($) => $.workspace.intelligence.groups.bibtexEntries),
      kinds: ["bibentry"],
    },
  ];

  for (const group of groups) {
    const definitions = snapshot.definitions
      .filter((definition) => group.kinds.includes(definition.kind))
      .sort(
        (left, right) =>
          left.location.file.localeCompare(right.location.file) ||
          left.location.range.from - right.location.range.from,
      );
    if (!definitions.length) continue;
    nodes.push({
      id: `symbols:${group.id}`,
      label: group.label,
      kind: "group",
      badge: String(definitions.length),
      defaultExpanded: group.id !== "sections",
      children: definitions.map((definition) =>
        presentDefinition(
          definition,
          `symbols:${group.id}`,
          isDuplicate(definition),
          labels,
        ),
      ),
    });
  }

  return nodes;
}

export function buildReferenceResultNodes(
  definitions: readonly ProjectDefinition[],
  uses: readonly ProjectUse[],
  isDuplicate: (definition: ProjectDefinition) => boolean = () =>
    definitions.length > 1,
): readonly IntelligenceTreeNode[] {
  const labels = createLabels();
  const nodes: IntelligenceTreeNode[] = [];
  if (definitions.length) {
    nodes.push({
      id: "query:definitions",
      label: i18n.t(($) => $.workspace.intelligence.groups.definitions, {
        count: definitions.length,
      }),
      kind: "group",
      badge: String(definitions.length),
      defaultExpanded: true,
      children: definitions.map((definition) =>
        presentDefinition(definition, "query:definitions", isDuplicate(definition), labels),
      ),
    });
  }
  if (uses.length) {
    nodes.push({
      id: "query:references",
      label: i18n.t(($) => $.workspace.intelligence.groups.occurrences),
      kind: "group",
      badge: String(uses.length),
      defaultExpanded: true,
      children: groupUsesByFile(uses, "query:references", labels),
    });
  }
  return nodes;
}

export function buildLocationResultNodes(
  locations: readonly ReferenceLocation[],
): readonly IntelligenceTreeNode[] {
  const groups = new Map<string, ReferenceLocation[]>();
  for (const location of locations) {
    const existing = groups.get(location.path);
    if (existing) existing.push(location);
    else groups.set(location.path, [location]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([file, fileLocations]) => ({
      id: `query:locations:file:${file}`,
      label: basename(file),
      kind: "file" as const,
      description: file,
      badge: String(fileLocations.length),
      defaultExpanded: true,
      searchText: file,
      children: [...fileLocations]
        .sort((left, right) => left.from - right.from)
        .map((location) => ({
          id: `query:locations:${file}:${location.from}:${location.to}`,
          label: location.preview || `${basename(file)}:${location.line}`,
          kind: "reference" as const,
          provenance: `${basename(file)}:${location.line}:${location.column}`,
          searchText: `${file} ${location.preview}`,
          target: { path: file, from: location.from, to: location.to },
        })),
    }));
}

export function projectIssueCount(
  snapshot: ProjectIntelligenceSnapshot,
): number {
  return snapshot.diagnostics.filter(
    (diagnostic) =>
      diagnostic.code === "duplicate-definition" ||
      diagnostic.code === "duplicate-citation-key" ||
      diagnostic.code === "unresolved-reference" ||
      diagnostic.code === "unresolved-citation" ||
      diagnostic.code === "unresolved-target" ||
      diagnostic.code === "malformed-bibtex" ||
      diagnostic.code === "unreadable-file",
  ).length;
}
