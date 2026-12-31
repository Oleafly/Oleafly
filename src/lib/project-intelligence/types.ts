import type { LatexSearchPaths } from "@oleafly/editor/file-references";
import type { BibliographyEngine, EmbeddedBibliography } from "@oleafly/latex";

export const PROJECT_INTELLIGENCE_PROTOCOL_VERSION = 2 as const;

export type ProjectIntelligenceEngine =
  | "latex"
  | "markdown"
  | "typst"
  | "bibtex";

export type ProjectIntelligenceStatus =
  | "unsupported"
  | "unavailable"
  | "not_run"
  | "running"
  | "error"
  | "partial"
  | "success";

export interface ProjectIntelligenceIdentity {
  readonly projectId: string;
  readonly projectRevision: number;
  readonly requestGeneration: number;
}

/**
 * Offsets are UTF-16 offsets, matching CodeMirror and JavaScript strings.
 * Lines are one-based for display/navigation; columns are zero-based.
 */
export interface SourceRange {
  readonly from: number;
  readonly to: number;
  readonly startLine: number;
  readonly startColumn: number;
  readonly endLine: number;
  readonly endColumn: number;
}

export interface SourceLocation {
  readonly file: string;
  readonly range: SourceRange;
}

export type ProjectDiagnosticMessageKey =
  | "analysisFailed"
  | "beginIsHere"
  | "beginWithoutEnd"
  | "bibliographyFileMissing"
  | "citationHasManyDefinitions"
  | "citationKeyDuplicated"
  | "citationUnresolved"
  | "definedHere"
  | "duplicateTargetDefined"
  | "endWithoutBegin"
  | "entryMissingFieldList"
  | "expectedEndBefore"
  | "fieldIncompleteValue"
  | "fieldMissingEquals"
  | "fieldRepeated"
  | "fileNotLoaded"
  | "fileUnreadable"
  | "incompleteEntry"
  | "invalidYear"
  | "malformedDirective"
  | "missingCitationKey"
  | "missingRequiredField"
  | "possibleTarget"
  | "projectFileUnreadable"
  | "referenceHasManyDefinitions"
  | "referenceUnresolved"
  | "targetMatchesManyFiles"
  | "targetUnresolved"
  | "typeDelimiterExpected"
  | "unclosedDelimiter"
  | "unclosedDirective"
  | "unclosedEntry"
  | "unclosedEntryNamed"
  | "unclosedFence"
  | "unclosedFrontMatter"
  | "unclosedString"
  | "unclosedTypstComment"
  | "unexpectedClosingDelimiter"
  | "unknownEntryType"
  | "unparsableField"
  | "unparsableFieldNamed";

export interface ProjectDiagnosticMessage {
  readonly key: ProjectDiagnosticMessageKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

export type ProjectDefinitionKind =
  | "file"
  | "section"
  | "label"
  | "anchor"
  | "macro"
  | "environment"
  | "glossary"
  | "bibentry";

export type ProjectUseKind =
  | "reference"
  | "citation"
  | "include"
  | "import"
  | "link"
  | "asset"
  | "bibliography"
  | "bibentry"
  | "macro"
  | "environment"
  | "glossary";

export function isFileUseKind(
  kind: ProjectUseKind,
): kind is ProjectEdge["kind"] {
  return (
    kind === "include" ||
    kind === "import" ||
    kind === "link" ||
    kind === "asset" ||
    kind === "bibliography"
  );
}

export type ResolutionStatus =
  | "resolved"
  | "unresolved"
  | "duplicate"
  | "external";

export interface LatexDefinitionArguments {
  readonly syntax: "classic" | "xparse" | "tex-def";
  readonly requiredCount: number;
  readonly optionalCount: number;
  readonly optionalDefault?: string;
  readonly xparseSpecification?: string;
  readonly completionSnippet: string;
}

export interface ProjectDefinition {
  readonly id: string;
  readonly source: "local" | "texlab" | "tinymist";
  readonly engine: ProjectIntelligenceEngine;
  readonly kind: ProjectDefinitionKind;
  readonly name: string;
  readonly location: SourceLocation;
  readonly detail?: string;
  readonly level?: number;
  readonly latexArguments?: LatexDefinitionArguments;
}

export interface ProjectUse {
  readonly id: string;
  readonly source: "local" | "texlab" | "tinymist";
  readonly engine: ProjectIntelligenceEngine;
  readonly kind: ProjectUseKind;
  readonly name: string;
  readonly location: SourceLocation;
  readonly target?: string;
  readonly syntax?: "typst-at" | "explicit" | "candidate" | "counter" | "latex-ref";
  readonly resolution: ResolutionStatus;
  readonly definitionIds: readonly string[];
}

export interface OutlineNode {
  readonly id: string;
  readonly file: string;
  readonly title: string;
  readonly kind:
    | "file"
    | "section"
    | "label"
    | "anchor"
    | "macro"
    | "environment"
    | "glossary"
    | "bibentry";
  readonly level: number;
  readonly parentId: string | null;
  readonly range: SourceRange;
  readonly definitionId?: string;
}

export interface ProjectHierarchyNode {
  readonly id: string;
  readonly file: string;
  readonly title: string;
  readonly engine: ProjectIntelligenceEngine;
  readonly range: SourceRange;
  readonly status: "available" | "partial" | "unreadable";
}

export interface ProjectEdge {
  readonly id: string;
  readonly kind: "include" | "import" | "link" | "asset" | "bibliography";
  readonly fromFile: string;
  readonly location: SourceLocation;
  readonly rawTarget: string;
  readonly targetFile: string | null;
  readonly resolution: ResolutionStatus;
  readonly candidateFiles: readonly string[];
  readonly bibliographyEngine?: BibliographyEngine;
  readonly searchPath?: "graphics" | "svg";
  /**
   * For an unresolved asset: the paths it may have inside folders the
   * project file list leaves out (`.typ-img/plot.png`). The app checks them
   * on disk and reanalyses with the ones that exist.
   */
  readonly unlistedPaths?: readonly string[];
}

export interface ProjectHierarchy {
  readonly roots: readonly string[];
  readonly nodes: readonly ProjectHierarchyNode[];
  readonly edges: readonly ProjectEdge[];
}

export interface ProjectRelatedLocation {
  readonly message: ProjectDiagnosticMessage;
  readonly location: SourceLocation;
}

export interface ProjectDiagnostic {
  readonly id: string;
  readonly source: "project-intelligence";
  readonly severity: "error" | "warning" | "information";
  readonly code:
    | "duplicate-definition"
    | "duplicate-citation-key"
    | "unresolved-reference"
    | "unresolved-citation"
    | "unresolved-target"
    | "malformed-source"
    | "malformed-bibtex"
    | "bibtex-validation"
    | "unreadable-file"
    | "analysis-limit";
  readonly message: ProjectDiagnosticMessage;
  readonly location: SourceLocation;
  readonly related: readonly ProjectRelatedLocation[];
}

export interface BibliographyField {
  readonly name: string;
  readonly value: string;
  readonly range: SourceRange;
  readonly valueRange: SourceRange;
  readonly valueStyle: "braced" | "quoted" | "bare";
  readonly complete: boolean;
}

export interface BibliographyEntrySummary {
  readonly author?: string;
  readonly title?: string;
  readonly year?: string;
  readonly display: string;
}

export interface BibliographyEntry extends BibliographyEntrySummary {
  readonly id: string;
  readonly key: string;
  readonly type: string;
  readonly file: string;
  readonly range: SourceRange;
  readonly keyRange: SourceRange;
  readonly complete: boolean;
  readonly duplicate: boolean;
  readonly duplicateIndex: number;
  readonly duplicateCount: number;
}

export interface BibliographyEntryDetail extends BibliographyEntry {
  readonly typeRange: SourceRange;
  readonly fields: readonly BibliographyField[];
}

export interface BibliographyDuplicate {
  readonly key: string;
  readonly entryIds: readonly string[];
  readonly locations: readonly SourceLocation[];
}

export interface BibliographyCatalog {
  readonly entries: readonly BibliographyEntry[];
  readonly duplicates: readonly BibliographyDuplicate[];
  readonly declarationUseIds: readonly string[];
}

export interface PackageReference {
  readonly name: string;
  readonly kind: "package" | "class";
  readonly location: SourceLocation;
}

export interface ProjectFileState {
  readonly file: string;
  readonly engine: ProjectIntelligenceEngine;
  readonly sourceRevision: number;
  readonly contentHash: string;
  readonly status: "success" | "partial" | "error";
  readonly statusReason?: string;
  readonly packageRefs?: readonly PackageReference[];
  readonly latexSearchPaths?: LatexSearchPaths;
}

export interface FileIntelligence extends ProjectFileState {
  readonly outline: readonly OutlineNode[];
  readonly definitions: readonly ProjectDefinition[];
  readonly uses: readonly ProjectUse[];
  readonly edges: readonly ProjectEdge[];
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly bibliographyEntries: readonly BibliographyEntry[];
}

export interface LatexUnitInclude {
  readonly raw: string;
  /** Starts from the enclosing import path: `\\subimport` and friends. */
  readonly local?: true;
  /** The folder of an `\\import` or `\\subfile`, which joins TeX's search path. */
  readonly folder?: string;
}

/** What one LaTeX file adds to the compilation-unit graph. */
export interface LatexUnitFacts {
  readonly document?: true;
  /** Set on every subfile. Empty when the class names no parent. */
  readonly subfilesParent?: string;
  readonly magicRoot?: string;
  readonly includes?: readonly LatexUnitInclude[];
  readonly packages?: readonly string[];
  /** The file may pull in sources the graph cannot see. */
  readonly open?: true;
}

export interface FileAnalysis extends FileIntelligence {
  readonly bibliographyEntries: readonly BibliographyEntryDetail[];
  readonly embeddedBibliographies?: readonly EmbeddedBibliography[];
  readonly latexUnit?: LatexUnitFacts;
}

/**
 * The compilation units of a project with two or more independent LaTeX
 * documents. A unit id is an index into `roots`. Files reached by the same
 * roots share a group, and a file with no group belongs to no unit.
 */
export interface LatexUnits {
  readonly roots: readonly string[];
  readonly groups: readonly (readonly number[])[];
  readonly fileGroups: Readonly<Record<string, number>>;
  readonly openUnits: readonly number[];
  readonly bibliographies?: Readonly<Record<string, readonly string[]>>;
}

export interface ProjectIntelligenceStats {
  readonly fileCount: number;
  readonly characterCount: number;
  readonly parsedFileCount: number;
  readonly reusedFileCount: number;
  readonly durationMs: number;
}

export type ProjectIntelligenceReasonKey =
  | "analysisFailed"
  | "analyzing"
  | "couldNotSend"
  | "disposed"
  | "disposedDuringRequest"
  | "failed"
  | "identityMismatch"
  | "malformedResponse"
  | "malformedSnapshotIdentity"
  | "noProject"
  | "partialFiles"
  | "retainedStale"
  | "sourceGraphRefreshing"
  | "sourceSnapshotsLoading"
  | "staleSnapshot"
  | "stopped"
  | "timedOut"
  | "typeMismatch"
  | "unexpectedResponse"
  | "workerFailed"
  | "workerRestarted"
  | "workerUnavailable";

export interface ProjectIntelligenceReason {
  readonly key: ProjectIntelligenceReasonKey;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface ProjectIntelligenceSnapshot {
  readonly protocolVersion: typeof PROJECT_INTELLIGENCE_PROTOCOL_VERSION;
  readonly identity: ProjectIntelligenceIdentity;
  readonly status: "partial" | "success";
  readonly reason?: ProjectIntelligenceReason;
  readonly fileStates: Readonly<Record<string, ProjectFileState>>;
  readonly definitions: readonly ProjectDefinition[];
  readonly uses: readonly ProjectUse[];
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly outlines: Readonly<Record<string, readonly OutlineNode[]>>;
  readonly hierarchy: ProjectHierarchy;
  readonly bibliography: BibliographyCatalog;
  readonly stats: ProjectIntelligenceStats;
  readonly detectedPackages: readonly string[];
  readonly documentClasses: readonly string[];
  readonly latexUnits?: LatexUnits;
}

export interface ProjectIntelligenceFailure {
  readonly name: string;
  readonly message: string;
  readonly reason?: ProjectIntelligenceReason;
  readonly retryable: boolean;
}

export interface ProjectIntelligenceState {
  readonly status: ProjectIntelligenceStatus;
  readonly identity: ProjectIntelligenceIdentity | null;
  readonly data: ProjectIntelligenceSnapshot | null;
  readonly stale: boolean;
  readonly currentFileFallbackAllowed?: boolean;
  readonly reason?: ProjectIntelligenceReason;
  readonly failure?: ProjectIntelligenceFailure;
}

export interface CitationCompletion {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly detail: string;
  readonly type: string;
  readonly author?: string;
  readonly title?: string;
  readonly year?: string;
  readonly location: SourceLocation;
  readonly duplicate: boolean;
  readonly duplicateIndex: number;
  readonly duplicateCount: number;
}

export interface ExternalProjectIntelligence {
  readonly identity: ProjectIntelligenceIdentity;
  readonly definitions: readonly ProjectDefinition[];
  readonly uses: readonly ProjectUse[];
}
