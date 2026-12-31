import { create } from "zustand";
import { i18n } from "@/i18n";
import type { ProjectIndex } from "@/lib/index/types";
import { isHayagrivaPath } from "@/lib/citation/hayagriva";
import {
  acceptsBibliographyYaml,
  referencedBibliographyYaml,
} from "@/lib/project-intelligence/bibliography-yaml";
import { lazyLegacyIndex } from "@/lib/project-intelligence/legacy-index";
import { mergeLanguageServiceIntelligence } from "@/lib/project-intelligence/merge-language-service";
import {
  isProjectIntelligencePath,
  normalizeProjectPath,
} from "@/lib/project-intelligence/source";
import type {
  BibliographyEntryDetail,
  ExternalProjectIntelligence,
  ProjectEdge,
  ProjectIntelligenceIdentity,
  ProjectIntelligenceReason,
  ProjectIntelligenceSnapshot,
  ProjectIntelligenceState,
} from "@/lib/project-intelligence/types";
import {
  ProjectIntelligenceWorkerClient,
  ProjectIntelligenceWorkerError,
  type ProjectIntelligenceAnalyzeInput,
} from "@/lib/project-intelligence/worker-client";
import {
  PROJECT_INTELLIGENCE_LIMITS,
  type ProjectFileUpsert,
  type ProjectUnreadableFile,
} from "@/lib/project-intelligence/worker-protocol";
import {
  readProjectSourcesBatch,
  resetProjectSourcesCache,
} from "@/lib/project-sources";
import { existingProjectFiles } from "@/lib/tauri";
import { resolveEffectiveMainDoc } from "@/lib/tex-root";
import { useCompileRootStore } from "@/store/compile-root";
import { isVendoredTypstPackagePath } from "@oleafly/editor/typst-syntax";
import { useFilesStore } from "@/store/files";

const PROJECT_ANALYSIS_IDLE_MS = 300;
const MAX_UNLISTED_ASSET_CHECKS = 200;

export interface IndexStore {
  index: ProjectIndex | null;
  indexedTexts: Record<string, string>;
  texts: Record<string, string>;
  compileFolder: string;
  building: boolean;
  projectRevision: number;
  requestGeneration: number;
  intelligenceState: ProjectIntelligenceState;
  rebuildFromDisk: () => Promise<void>;
  invalidateFilesystem: () => void;
  setCompileFolder: (folder: string | null) => void;
  updateFile: (path: string, text: string) => void;
  deleteFile: (path: string) => void;
  renameFile: (from: string, to: string) => void;
  mergeLanguageService: (
    contribution: ExternalProjectIntelligence,
  ) => boolean;
  retryIntelligence: () => Promise<void>;
  reset: () => void;
  dispose: () => void;
}

interface ScheduledAnalysis {
  readonly identity: ProjectIntelligenceIdentity;
  readonly input: Omit<
    ProjectIntelligenceAnalyzeInput,
    "identity"
  >;
}

let rebuildSequence = 0;
let newestRebuild = 0;
let activeProjectId: string | null = null;
let projectRevision = 0;
let filesystemEpoch = 0;
let requestGeneration = 0;
let workerProjectId: string | null = null;
let workerNeedsReset = true;
let workerKnownSourceFiles = new Set<string>();
let knownFilesSignature = "";
let unreadableFiles = new Set<string>();
let sourceRevisions = new Map<string, number>();
let analysisTimer: ReturnType<typeof setTimeout> | null = null;
let scheduledAnalysis: ScheduledAnalysis | null = null;
let workerClient: ProjectIntelligenceWorkerClient | null = null;
let externalContribution: ExternalProjectIntelligence | null = null;
// Assets a source names inside hidden or generated folders, which the file
// tree leaves out, that were found on disk. They join the known files so
// `#image(".typ-img/plot.png")` resolves.
let unlistedAssets = new Set<string>();
let unlistedAssetGeneration = 0;

const initialIntelligenceState = (
  reason: ProjectIntelligenceReason = { key: "noProject" },
): ProjectIntelligenceState => ({
  status: "not_run",
  identity: null,
  data: null,
  stale: false,
  reason,
});

function getWorkerClient(): ProjectIntelligenceWorkerClient {
  workerClient ??= new ProjectIntelligenceWorkerClient();
  return workerClient;
}

function holdScheduledAnalysis(): void {
  if (analysisTimer === null) return;
  clearTimeout(analysisTimer);
  analysisTimer = null;
}

function stopAnalysisTimer(): void {
  holdScheduledAnalysis();
  scheduledAnalysis = null;
}

function resetRuntimeState(): void {
  newestRebuild = 0;
  stopAnalysisTimer();
  resetProjectSourcesCache();
  activeProjectId = null;
  projectRevision = 0;
  filesystemEpoch = 0;
  requestGeneration = 0;
  workerProjectId = null;
  workerNeedsReset = true;
  workerKnownSourceFiles = new Set();
  knownFilesSignature = "";
  unreadableFiles = new Set();
  sourceRevisions = new Map();
  externalContribution = null;
  unlistedAssets = new Set();
  unlistedAssetGeneration++;
}

function ensureProject(projectId: string): void {
  if (activeProjectId === projectId) return;
  stopAnalysisTimer();
  resetProjectSourcesCache();
  activeProjectId = projectId;
  projectRevision = 0;
  filesystemEpoch = 0;
  requestGeneration = 0;
  workerNeedsReset = true;
  workerKnownSourceFiles = new Set();
  knownFilesSignature = "";
  unreadableFiles = new Set();
  sourceRevisions = new Map();
  externalContribution = null;
  unlistedAssets = new Set();
  unlistedAssetGeneration++;
}

function nextSourceRevision(path: string): number {
  const next = (sourceRevisions.get(path) ?? 0) + 1;
  sourceRevisions.set(path, next);
  return next;
}

function currentSourceRevision(path: string): number {
  return sourceRevisions.get(path) ?? nextSourceRevision(path);
}

function compareKnownPaths(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

type TreePaths = Readonly<{
  tree: ReturnType<typeof useFilesStore.getState>["tree"];
  paths: readonly string[];
  listed: ReadonlySet<string>;
}>;

let treePathsCache: TreePaths | null = null;

function treePathsEntry(): TreePaths {
  const tree = useFilesStore.getState().tree;
  if (treePathsCache?.tree !== tree) {
    const paths = tree
      .filter((entry) => !entry.is_dir)
      .map((entry) => normalizeProjectPath(entry.path))
      .filter((path): path is string => path !== null && !isVendoredTypstPackagePath(path));
    const listed = new Set(paths);
    treePathsCache = { tree, paths: [...listed].sort(compareKnownPaths), listed };
  }
  return treePathsCache;
}

function treePaths(): readonly string[] {
  return treePathsEntry().paths;
}

type KnownFiles = Readonly<{
  tree: readonly string[];
  additions: readonly string[];
  files: readonly string[];
  candidates: readonly string[];
}>;

let knownFilesCache: KnownFiles | null = null;

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((path, index) => path === right[index]);
}

function knownFilesWith(extraPaths: readonly string[], removedPaths: ReadonlySet<string>): readonly string[] {
  const { paths: tree, listed } = treePathsEntry();
  const additions = [...new Set(extraPaths.filter((path) => !listed.has(path)))].sort(compareKnownPaths);
  const cached = knownFilesCache;
  if (removedPaths.size === 0 && cached?.tree === tree && sameList(cached.additions, additions)) {
    return cached.files;
  }
  const files = Object.freeze(
    [...tree, ...additions].filter((path) => !removedPaths.has(path)).sort(compareKnownPaths),
  );
  if (removedPaths.size === 0) {
    knownFilesCache = { tree, additions, files, candidates: Object.freeze(files.filter(isProjectIntelligencePath)) };
  }
  return files;
}

function extraKnownPath(
  paths: readonly string[],
  extraPath?: string,
): string | null {
  const normalizedExtra = extraPath
    ? normalizeProjectPath(extraPath)
    : null;
  if (
    !normalizedExtra ||
    isVendoredTypstPackagePath(normalizedExtra) ||
    paths.includes(normalizedExtra)
  ) {
    return null;
  }
  return normalizedExtra;
}

function withUnlistedAssets(knownFiles: readonly string[]): readonly string[] {
  if (unlistedAssets.size === 0) return knownFiles;
  const listed = new Set(knownFiles);
  const extra = [...unlistedAssets].filter((path) => !listed.has(path));
  if (
    extra.length === 0 ||
    knownFiles.length + extra.length > PROJECT_INTELLIGENCE_LIMITS.maxKnownFiles
  ) {
    return knownFiles;
  }
  return [...knownFiles, ...extra].sort(compareKnownPaths);
}

function unlistedAssetPaths(snapshot: ProjectIntelligenceSnapshot): string[] {
  const paths = new Set<string>();
  for (const edge of snapshot.hierarchy.edges) {
    for (const path of edge.unlistedPaths ?? []) paths.add(path);
  }
  return [...paths].slice(0, MAX_UNLISTED_ASSET_CHECKS);
}

/**
 * Drops unlisted assets that are gone, since nothing watches their folders.
 * Says whether any went.
 */
async function recheckUnlistedAssets(projectId: string): Promise<boolean> {
  if (unlistedAssets.size === 0) return false;
  const generation = ++unlistedAssetGeneration;
  let found: readonly string[];
  try {
    found = await existingProjectFiles(projectId, [...unlistedAssets]);
  } catch {
    return false;
  }
  if (generation !== unlistedAssetGeneration || activeProjectId !== projectId) return false;
  const gone = found.length < unlistedAssets.size;
  unlistedAssets = new Set(found);
  return gone;
}

function currentKnownFiles(extraPath?: string): string[] {
  const paths = treePaths();
  const extra = extraKnownPath(paths, extraPath);
  return extra ? [...paths, extra].sort(compareKnownPaths) : [...paths];
}

let treeCandidatesCache: Readonly<{
  paths: readonly string[];
  candidates: readonly string[];
}> | null = null;

function treeCandidatePaths(paths: readonly string[]): readonly string[] {
  if (treeCandidatesCache?.paths !== paths) {
    treeCandidatesCache = { paths, candidates: candidatePathsFromKnown(paths) };
  }
  return treeCandidatesCache.candidates;
}

function candidatePathsFromKnown(
  knownFiles: readonly string[],
): readonly string[] {
  if (knownFilesCache?.files === knownFiles) return knownFilesCache.candidates;
  return knownFiles.filter(isProjectIntelligencePath);
}

function sourcePathsFromKnown(
  knownFiles: readonly string[],
  texts: Readonly<Record<string, string>>,
): string[] {
  return candidatePathsFromKnown(knownFiles).filter((path) => isIndexedSource(path, texts));
}

function acceptsSourceText(
  path: string,
  text: string,
  texts: Readonly<Record<string, string>>,
): boolean {
  return (
    !isHayagrivaPath(path) ||
    acceptsBibliographyYaml(text, () => referencedBibliographyYaml(texts).has(path))
  );
}

function withBibliographyYaml(
  texts: Readonly<Record<string, string>>,
  yamlTexts: Readonly<Record<string, string>>,
): Record<string, string> {
  const merged = { ...texts };
  let referenced: Set<string> | null = null;
  for (const [path, text] of Object.entries(yamlTexts)) {
    const isReferenced = () => {
      referenced ??= referencedBibliographyYaml(texts);
      return referenced.has(path);
    };
    if (acceptsBibliographyYaml(text, isReferenced)) merged[path] = text;
  }
  return merged;
}

export function candidateSourcePaths(
  extraPath?: string,
): readonly string[] {
  const paths = treePaths();
  const extra = extraKnownPath(paths, extraPath);
  return extra
    ? candidatePathsFromKnown([...paths, extra].sort(compareKnownPaths))
    : treeCandidatePaths(paths);
}

function isIndexedSource(
  path: string,
  texts: Readonly<Record<string, string>>,
): boolean {
  return !isHayagrivaPath(path) || texts[path] !== undefined;
}

export function currentProjectSourcePaths(
  extraPath?: string,
): string[] {
  const { texts } = useIndexStore.getState();
  return candidateSourcePaths(extraPath).filter((path) => isIndexedSource(path, texts));
}

export function projectSourcesIndexed(): boolean {
  return knownFilesSignature !== "";
}

export function projectFilesystemEpoch(): number {
  return filesystemEpoch;
}

export function bibliographyEntryDetails(
  snapshot: ProjectIntelligenceSnapshot,
  entryIds: readonly string[],
): Promise<readonly BibliographyEntryDetail[]> {
  if (entryIds.length === 0) return Promise.resolve([]);
  if (!workerClient) {
    return Promise.reject(
      new ProjectIntelligenceWorkerError(
        "staleSnapshot",
        "stale_snapshot",
        false,
      ),
    );
  }
  return workerClient.bibliographyEntries(snapshot.identity, entryIds);
}

/** True when an edit came in while the newest rebuild was reading. The files it read still have to reach the index. */
function rebuildOvertakenByEdit(sequence: number, projectId: string): boolean {
  return (
    sequence !== rebuildSequence &&
    sequence === newestRebuild &&
    useFilesStore.getState().projectId === projectId
  );
}

function rebuildSuperseded(
  sequence: number,
  projectId: string,
  knownFiles: readonly string[],
): boolean {
  if (sequence !== rebuildSequence) return true;
  if (useFilesStore.getState().projectId !== projectId) return true;
  return (
    normalizedKnownSignature(currentKnownFiles()) !==
    normalizedKnownSignature(knownFiles)
  );
}

function rebuildDelta(
  previousTexts: Readonly<Record<string, string>>,
  loaded: { readonly texts: Record<string, string>; readonly unreadable: ReadonlySet<string> },
  nextKnownSignature: string,
): { changedPaths: string[]; removedPaths: string[]; projectChanged: boolean } {
  const previousPaths = new Set(Object.keys(previousTexts));
  const nextPaths = new Set(Object.keys(loaded.texts));
  const changedPaths = Object.entries(loaded.texts)
    .filter(
      ([path, text]) => previousTexts[path] !== text || !sourceRevisions.has(path),
    )
    .map(([path]) => path);
  const removedPaths = [...previousPaths].filter((path) => !nextPaths.has(path));
  const unreadableChanged =
    [...loaded.unreadable].some((path) => !unreadableFiles.has(path)) ||
    [...unreadableFiles].some((path) => !loaded.unreadable.has(path));
  const projectChanged =
    projectRevision === 0 ||
    changedPaths.length > 0 ||
    removedPaths.length > 0 ||
    unreadableChanged ||
    nextKnownSignature !== knownFilesSignature;
  return { changedPaths, removedPaths, projectChanged };
}

function bumpRebuiltSourceRevisions(
  changedPaths: readonly string[],
  loadedUnreadable: ReadonlySet<string>,
  removedPaths: readonly string[],
): void {
  for (const path of changedPaths) nextSourceRevision(path);
  for (const path of loadedUnreadable) {
    if (!unreadableFiles.has(path)) nextSourceRevision(path);
  }
  for (const path of removedPaths) nextSourceRevision(path);
}

function rebuiltIntelligenceReusable(
  projectChanged: boolean,
  before: ProjectIntelligenceState,
): boolean {
  if (projectChanged) return false;
  if (!before.data || before.stale) return false;
  if (before.status !== "success" && before.status !== "partial") return false;
  return !workerNeedsReset;
}

function upsertsForReset(
  knownFiles: readonly string[],
  explicitUpserts: readonly ProjectFileUpsert[],
  analysisTexts: Readonly<Record<string, string>>,
): ProjectFileUpsert[] {
  const readableByPath = new Map(explicitUpserts.map((file) => [file.file, file]));
  const resolved: ProjectFileUpsert[] = [];
  for (const file of candidatePathsFromKnown(knownFiles)) {
    const explicit = readableByPath.get(file);
    if (explicit) {
      resolved.push(explicit);
      continue;
    }
    const text = analysisTexts[file];
    if (text === undefined) continue;
    resolved.push({ file, sourceRevision: currentSourceRevision(file), text });
  }
  return resolved;
}

function mergeScheduledInput(
  carryOver: ScheduledAnalysis | null,
  upserts: readonly ProjectFileUpsert[],
  removals: readonly string[],
  unreadable: readonly ProjectUnreadableFile[],
): {
  upserts: Map<string, ProjectFileUpsert>;
  removals: Set<string>;
  unreadable: Map<string, ProjectUnreadableFile>;
} {
  const combinedUpserts = new Map<string, ProjectFileUpsert>();
  for (const file of carryOver?.input.upserts ?? []) combinedUpserts.set(file.file, file);
  for (const file of upserts) combinedUpserts.set(file.file, file);
  const combinedRemovals = new Set<string>(carryOver?.input.removals ?? []);
  for (const file of removals) combinedRemovals.add(file);
  for (const file of combinedUpserts.keys()) combinedRemovals.delete(file);
  const combinedUnreadable = new Map<string, ProjectUnreadableFile>();
  for (const file of carryOver?.input.unreadable ?? []) combinedUnreadable.set(file.file, file);
  for (const file of unreadable) {
    combinedUnreadable.set(file.file, file);
    combinedUpserts.delete(file.file);
  }
  for (const file of combinedRemovals) combinedUnreadable.delete(file);
  return { upserts: combinedUpserts, removals: combinedRemovals, unreadable: combinedUnreadable };
}

function sameIdentity(
  left: ProjectIntelligenceIdentity | null,
  right: ProjectIntelligenceIdentity,
): boolean {
  return (
    left !== null &&
    left.projectId === right.projectId &&
    left.projectRevision === right.projectRevision &&
    left.requestGeneration === right.requestGeneration
  );
}

function runningState(
  previous: ProjectIntelligenceState,
  identity: ProjectIntelligenceIdentity,
  currentFileFallbackAllowed = false,
): ProjectIntelligenceState {
  const retained = previous.data;
  return {
    status: "running",
    identity,
    data: retained,
    stale: retained !== null,
    currentFileFallbackAllowed,
    reason: retained ? { key: "retainedStale" } : { key: "analyzing" },
  };
}

function failureState(
  previous: ProjectIntelligenceState,
  identity: ProjectIntelligenceIdentity,
  error: unknown,
): ProjectIntelligenceState {
  const workerError =
    error instanceof ProjectIntelligenceWorkerError ? error : null;
  const unavailable = workerError?.code === "worker_unavailable";
  return {
    status: unavailable ? "unavailable" : "error",
    identity,
    data: previous.data,
    stale: previous.data !== null,
    reason: unavailable ? { key: "workerUnavailable" } : { key: "analysisFailed" },
    failure: {
      name:
        error instanceof Error
          ? error.name
          : "ProjectIntelligenceError",
      message:
        error instanceof Error
          ? error.message
          : i18n.t(($) => $.core.intelligence.failed),
      ...(workerError?.reasonKey ? { reason: { key: workerError.reasonKey } } : {}),
      retryable: workerError?.retryable ?? true,
    },
  };
}

function normalizedKnownSignature(paths: readonly string[]): string {
  return paths.join("\0");
}

export async function readProjectSources(
  projectId: string,
  paths: readonly string[],
  options: { readonly diskForDirty?: boolean; readonly skipOversized?: boolean } = {},
): Promise<{
  texts: Record<string, string>;
  unreadable: Set<string>;
}> {
  const texts: Record<string, string> = {};
  const files = useFilesStore.getState();
  const diskPaths: string[] = [];
  for (const path of paths) {
    const open = files.files[path];
    if (open && (!options.diskForDirty || !open.dirty)) {
      texts[path] = open.content;
    } else {
      diskPaths.push(path);
    }
  }
  const loaded = await readProjectSourcesBatch(projectId, diskPaths, {
    skipOversized: options.skipOversized ?? false,
  });
  Object.assign(texts, loaded.texts);
  return { texts, unreadable: loaded.unreadable };
}

export async function readIndexSources(
  projectId: string,
  paths: readonly string[],
  options: { readonly diskForDirty?: boolean } = {},
): Promise<{ texts: Record<string, string>; unreadable: Set<string> }> {
  const loaded = await readProjectSources(
    projectId,
    paths.filter((path) => !isHayagrivaPath(path)),
    options,
  );
  const yaml = await readProjectSources(
    projectId,
    paths.filter(isHayagrivaPath),
    { ...options, skipOversized: true },
  );
  return {
    texts: withBibliographyYaml(loaded.texts, yaml.texts),
    unreadable: loaded.unreadable,
  };
}

export const useIndexStore = create<IndexStore>((set, get) => {
  const runScheduledAnalysis = async (
    scheduled: ScheduledAnalysis,
  ): Promise<void> => {
    let snapshot: ProjectIntelligenceSnapshot;
    try {
      snapshot = await getWorkerClient().analyze({
        ...scheduled.input,
        identity: scheduled.identity,
      });
    } catch (error) {
      workerNeedsReset = true;
      const current = get();
      if (
        !sameIdentity(
          current.intelligenceState.identity,
          scheduled.identity,
        ) ||
        useFilesStore.getState().projectId !==
          scheduled.identity.projectId
      ) {
        return;
      }
      set({
        building: false,
        intelligenceState: failureState(
          current.intelligenceState,
          scheduled.identity,
          error,
        ),
      });
      return;
    }

    const current = get();
    if (
      !sameIdentity(
        current.intelligenceState.identity,
        scheduled.identity,
      ) ||
      useFilesStore.getState().projectId !==
        scheduled.identity.projectId
    ) {
      return;
    }
    const merged =
      externalContribution &&
      sameIdentity(externalContribution.identity, scheduled.identity)
        ? mergeLanguageServiceIntelligence(
            snapshot,
            externalContribution,
          )
        : snapshot;
    set({
      index: lazyLegacyIndex(merged),
      indexedTexts: current.texts,
      building: false,
      intelligenceState: {
        status: merged.status,
        identity: merged.identity,
        data: merged,
        stale: false,
        ...(merged.reason ? { reason: merged.reason } : {}),
      },
    });
    void findUnlistedAssets(scheduled, merged);
  };

  const findUnlistedAssets = async (
    scheduled: ScheduledAnalysis,
    snapshot: ProjectIntelligenceSnapshot,
  ): Promise<void> => {
    const paths = unlistedAssetPaths(snapshot);
    if (paths.length === 0) return;
    const { projectId } = scheduled.identity;
    const generation = unlistedAssetGeneration;
    let found: readonly string[];
    try {
      found = await existingProjectFiles(projectId, paths);
    } catch {
      return;
    }
    if (generation !== unlistedAssetGeneration || activeProjectId !== projectId) return;
    const analysed = new Set(scheduled.input.knownFiles);
    let added = false;
    for (const path of found) {
      unlistedAssets.add(path);
      if (!analysed.has(path)) added = true;
    }
    // A newer analysis already on its way reads the set when it is scheduled,
    // and its own result checks again for anything it missed.
    if (!added || !sameIdentity(get().intelligenceState.identity, scheduled.identity)) return;
    scheduleCurrentTexts(projectId, [], { immediate: true });
  };

  const scheduleAnalysis = (
    projectId: string,
    options: {
      readonly knownFiles: readonly string[];
      readonly upserts: readonly ProjectFileUpsert[];
      readonly removals: readonly string[];
      readonly unreadable: readonly ProjectUnreadableFile[];
      readonly mainDocument?: string;
      readonly immediate?: boolean;
      readonly texts?: Record<string, string>;
      readonly currentFileFallbackAllowed?: boolean;
    },
  ): ProjectIntelligenceIdentity => {
    ensureProject(projectId);
    const priorScheduled = scheduledAnalysis;
    const identity: ProjectIntelligenceIdentity = {
      projectId,
      projectRevision,
      requestGeneration: ++requestGeneration,
    };
    const reset =
      workerNeedsReset || workerProjectId !== projectId;
    if (reset) {
      workerNeedsReset = false;
      workerProjectId = projectId;
    }
    const { compileFolder, texts } = get();
    const analysisTexts = options.texts ?? texts;
    const upserts = reset
      ? upsertsForReset(options.knownFiles, options.upserts, analysisTexts)
      : options.upserts;
    const carryOver =
      priorScheduled?.identity.projectId === projectId ? priorScheduled : null;
    const carriedReset = carryOver === null ? false : carryOver.input.reset;
    const {
      upserts: combinedUpserts,
      removals: combinedRemovals,
      unreadable: combinedUnreadable,
    } = mergeScheduledInput(carryOver, upserts, options.removals, options.unreadable);

    const scheduled: ScheduledAnalysis = {
      identity,
      input: {
        reset: reset || carriedReset,
        ...(options.mainDocument
          ? { mainDocument: options.mainDocument }
          : {}),
        ...(compileFolder ? { compileFolder } : {}),
        knownFiles: [...withUnlistedAssets(options.knownFiles)],
        upserts: [...combinedUpserts.values()],
        removals: reset ? [] : [...combinedRemovals],
        unreadable: [...combinedUnreadable.values()],
      },
    };
    workerKnownSourceFiles = new Set(
      sourcePathsFromKnown(options.knownFiles, analysisTexts),
    );
    stopAnalysisTimer();
    scheduledAnalysis = scheduled;
    set((state) => ({
      ...(options.texts ? { texts: options.texts } : {}),
      building: true,
      projectRevision,
      requestGeneration,
      intelligenceState: runningState(
        state.intelligenceState,
        identity,
        options.currentFileFallbackAllowed ?? false,
      ),
    }));
    const dispatch = () => {
      if (scheduledAnalysis !== scheduled) return;
      scheduledAnalysis = null;
      analysisTimer = null;
      void runScheduledAnalysis(scheduled);
    };
    if (options.immediate) dispatch();
    else analysisTimer = setTimeout(dispatch, PROJECT_ANALYSIS_IDLE_MS);
    return identity;
  };

  const scheduleCurrentTexts = (
    projectId: string,
    changedPaths: readonly string[],
    options: {
      readonly immediate?: boolean;
      readonly removedPaths?: readonly string[];
      readonly texts?: Record<string, string>;
      readonly currentFileFallbackAllowed?: boolean;
    } = {},
  ): void => {
    const current = get();
    const analysisTexts = options.texts ?? current.texts;
    const removedPaths = new Set(options.removedPaths ?? []);
    const knownFiles = knownFilesWith(
      [...Object.keys(analysisTexts), ...changedPaths],
      removedPaths,
    );
    const sourcePaths = new Set(sourcePathsFromKnown(knownFiles, analysisTexts));
    const removals = [...workerKnownSourceFiles].filter(
      (path) => !sourcePaths.has(path),
    );
    const upserts = changedPaths
      .filter((path) => sourcePaths.has(path))
      .map((file) => ({
        file,
        sourceRevision: currentSourceRevision(file),
        text: analysisTexts[file],
      }))
      .filter(
        (file): file is ProjectFileUpsert =>
          file.text !== undefined,
      );
    scheduleAnalysis(projectId, {
      knownFiles,
      upserts,
      removals,
      unreadable: [...unreadableFiles]
        .filter((file) => sourcePaths.has(file))
        .map((file) => ({
          file,
          sourceRevision: currentSourceRevision(file),
          message: { key: "projectFileUnreadable" as const },
        })),
      mainDocument: resolveEffectiveMainDoc().mainDoc,
      ...(options.immediate === undefined
        ? {}
        : { immediate: options.immediate }),
      ...(options.texts ? { texts: options.texts } : {}),
      currentFileFallbackAllowed:
        options.currentFileFallbackAllowed ?? false,
    });
  };

  return {
    index: null,
    indexedTexts: {},
    texts: {},
    compileFolder: "",
    building: false,
    projectRevision: 0,
    requestGeneration: 0,
    intelligenceState: initialIntelligenceState(),

    setCompileFolder: (folder) => {
      const compileFolder = folder ?? "";
      if (compileFolder === get().compileFolder) return;
      set({ compileFolder });
      // Nothing on disk changed, so a rebuild would stop short. Before the first
      // analysis there is nothing to redo, and that analysis reads the folder.
      const { projectId } = useFilesStore.getState();
      if (projectId && workerProjectId === projectId) {
        scheduleCurrentTexts(projectId, [], { immediate: true });
      }
    },

    invalidateFilesystem: () => {
      const projectId = useFilesStore.getState().projectId;
      if (!projectId) return;
      ensureProject(projectId);
      rebuildSequence++;
      holdScheduledAnalysis();
      projectRevision = Math.max(1, projectRevision + 1);
      filesystemEpoch++;
      externalContribution = null;
      const identity: ProjectIntelligenceIdentity = {
        projectId,
        projectRevision,
        requestGeneration: ++requestGeneration,
      };
      set((state) => ({
        building: true,
        projectRevision,
        requestGeneration,
        intelligenceState: {
          ...runningState(state.intelligenceState, identity),
          reason: { key: "sourceGraphRefreshing" },
        },
      }));
    },

    rebuildFromDisk: async () => {
      const sequence = ++rebuildSequence;
      newestRebuild = sequence;
      const files = useFilesStore.getState();
      const projectId = files.projectId;
      if (!projectId) return;
      ensureProject(projectId);
      const intelligenceBeforeRead = get().intelligenceState;
      set((state) => ({
        building: true,
        intelligenceState: {
          status: "running",
          identity: state.intelligenceState.identity,
          data: state.intelligenceState.data,
          stale: state.intelligenceState.data !== null,
          reason: { key: "sourceSnapshotsLoading" },
        },
      }));

      const knownFiles = currentKnownFiles();
      try {
        const [loaded, unlistedAssetsGone] = await Promise.all([
          readIndexSources(projectId, candidatePathsFromKnown(knownFiles)),
          recheckUnlistedAssets(projectId),
        ]);
        if (rebuildOvertakenByEdit(sequence, projectId)) {
          await get().rebuildFromDisk();
          return;
        }
        if (rebuildSuperseded(sequence, projectId, knownFiles)) {
          return;
        }

        const previous = get();
        const nextKnownSignature = normalizedKnownSignature(knownFiles);
        const delta = rebuildDelta(previous.texts, loaded, nextKnownSignature);
        const { changedPaths, removedPaths } = delta;
        const projectChanged = delta.projectChanged || unlistedAssetsGone;

        bumpRebuiltSourceRevisions(changedPaths, loaded.unreadable, removedPaths);
        unreadableFiles = loaded.unreadable;
        knownFilesSignature = nextKnownSignature;
        if (rebuiltIntelligenceReusable(projectChanged, intelligenceBeforeRead)) {
          set({
            texts: loaded.texts,
            building: false,
            intelligenceState: intelligenceBeforeRead,
          });
          return;
        }
        if (projectChanged) {
          projectRevision++;
          externalContribution = null;
        }

        const reset =
          workerNeedsReset || workerProjectId !== projectId;
        const pathsToSend = reset
          ? Object.keys(loaded.texts)
          : changedPaths;
        const sourcePaths = new Set(sourcePathsFromKnown(knownFiles, loaded.texts));
        const workerRemovals = [...workerKnownSourceFiles].filter(
          (path) => !sourcePaths.has(path),
        );
        scheduleAnalysis(projectId, {
          knownFiles,
          upserts: pathsToSend.map((file) => ({
            file,
            sourceRevision: currentSourceRevision(file),
            text: loaded.texts[file],
          })),
          removals: workerRemovals,
          unreadable: [...loaded.unreadable].map((file) => ({
            file,
            sourceRevision: currentSourceRevision(file),
            message: { key: "projectFileUnreadable" as const },
          })),
          mainDocument: resolveEffectiveMainDoc().mainDoc,
          immediate: true,
          texts: loaded.texts,
        });
      } catch (error) {
        if (
          sequence !== rebuildSequence ||
          useFilesStore.getState().projectId !== projectId
        ) {
          return;
        }
        if (projectRevision === 0) projectRevision = 1;
        const identity: ProjectIntelligenceIdentity = {
          projectId,
          projectRevision,
          requestGeneration: ++requestGeneration,
        };
        const current = get();
        set({
          building: false,
          projectRevision,
          requestGeneration,
          intelligenceState: failureState(
            current.intelligenceState,
            identity,
            error,
          ),
        });
      }
    },

    updateFile: (rawPath, text) => {
      const path = normalizeProjectPath(rawPath);
      if (!path || !isProjectIntelligencePath(path)) return;
      const projectId = useFilesStore.getState().projectId;
      if (!projectId) return;
      ensureProject(projectId);
      const current = get();
      if (current.texts[path] === text) return;
      const accepted = acceptsSourceText(path, text, current.texts);
      if (!accepted && current.texts[path] === undefined) return;
      const currentFileFallbackAllowed =
        current.intelligenceState.currentFileFallbackAllowed === true ||
        (!current.intelligenceState.stale &&
          (current.intelligenceState.status === "success" ||
            current.intelligenceState.status === "partial"));
      rebuildSequence++;
      nextSourceRevision(path);
      projectRevision = Math.max(1, projectRevision + 1);
      externalContribution = null;
      unreadableFiles.delete(path);
      const texts = { ...current.texts, [path]: text };
      if (!accepted) delete texts[path];
      scheduleCurrentTexts(projectId, accepted ? [path] : [], {
        texts,
        currentFileFallbackAllowed,
      });
    },

    deleteFile: (rawPath) => {
      const path = normalizeProjectPath(rawPath);
      const projectId = useFilesStore.getState().projectId;
      if (!path || !projectId) return;
      ensureProject(projectId);
      const current = get();
      if (!(path in current.texts) && !sourceRevisions.has(path)) return;
      rebuildSequence++;
      const texts = { ...current.texts };
      delete texts[path];
      nextSourceRevision(path);
      unreadableFiles.delete(path);
      projectRevision = Math.max(1, projectRevision + 1);
      filesystemEpoch++;
      externalContribution = null;
      scheduleCurrentTexts(projectId, [], {
        removedPaths: [path],
        texts,
      });
    },

    renameFile: (rawFrom, rawTo) => {
      const from = normalizeProjectPath(rawFrom);
      const to = normalizeProjectPath(rawTo);
      const projectId = useFilesStore.getState().projectId;
      if (!from || !to || !projectId || from === to) return;
      ensureProject(projectId);
      const current = get();
      const texts = { ...current.texts };
      const content = texts[from];
      delete texts[from];
      const moved =
        content !== undefined &&
        isProjectIntelligencePath(to) &&
        acceptsSourceText(to, content, texts);
      if (moved) {
        texts[to] = content;
      }
      const priorRevision = sourceRevisions.get(from);
      const targetRevision = sourceRevisions.get(to);
      nextSourceRevision(from);
      if (moved) {
        sourceRevisions.set(
          to,
          Math.max(priorRevision ?? 0, targetRevision ?? 0) + 1,
        );
      }
      unreadableFiles.delete(from);
      projectRevision = Math.max(1, projectRevision + 1);
      filesystemEpoch++;
      externalContribution = null;
      rebuildSequence++;
      scheduleCurrentTexts(
        projectId,
        moved ? [to] : [],
        { removedPaths: [from], texts },
      );
    },

    mergeLanguageService: (contribution) => {
      const current = get();
      const snapshot = current.intelligenceState.data;
      if (
        !sameIdentity(
          current.intelligenceState.identity,
          contribution.identity,
        )
      ) {
        return false;
      }
      externalContribution = contribution;
      if (
        !snapshot ||
        current.intelligenceState.stale ||
        !sameIdentity(snapshot.identity, contribution.identity)
      ) {
        return true;
      }
      const merged = mergeLanguageServiceIntelligence(
        snapshot,
        contribution,
      );
      set({
        index: lazyLegacyIndex(merged),
        intelligenceState: {
          ...current.intelligenceState,
          data: merged,
        },
      });
      return true;
    },

    retryIntelligence: async () => {
      workerNeedsReset = true;
      await get().rebuildFromDisk();
    },

    reset: () => {
      rebuildSequence++;
      resetRuntimeState();
      set({
        index: null,
        indexedTexts: {},
        texts: {},
        compileFolder: "",
        building: false,
        projectRevision: 0,
        requestGeneration: 0,
        intelligenceState: initialIntelligenceState(),
      });
    },

    dispose: () => {
      rebuildSequence++;
      resetRuntimeState();
      workerClient?.dispose();
      workerClient = null;
      set({
        index: null,
        indexedTexts: {},
        texts: {},
        compileFolder: "",
        building: false,
        projectRevision: 0,
        requestGeneration: 0,
        intelligenceState: initialIntelligenceState({ key: "stopped" }),
      });
    },
  };
});

function includedFiles(edges: readonly ProjectEdge[]): ReadonlySet<string> {
  const files = new Set<string>();
  for (const edge of edges) {
    if (edge.kind !== "include" && edge.kind !== "import") continue;
    for (const target of edge.targetFile ? [edge.targetFile] : edge.candidateFiles) {
      if (target !== edge.fromFile) files.add(target);
    }
  }
  return files;
}

useIndexStore.subscribe((state, previous) => {
  const data = state.intelligenceState.data;
  const before = previous.intelligenceState.data;
  const roots = useCompileRootStore.getState();
  if (data?.latexUnits !== before?.latexUnits) {
    roots.setLatexUnits(data?.latexUnits ? { projectId: data.identity.projectId, units: data.latexUnits } : null);
  }
  if (data?.hierarchy !== before?.hierarchy) {
    const files = data ? includedFiles(data.hierarchy.edges) : null;
    const known = roots.parts;
    const same =
      files !== null &&
      known !== null &&
      known.projectId === data?.identity.projectId &&
      known.files.size === files.size &&
      [...files].every((file) => known.files.has(file));
    if (!same) roots.setParts(data && files ? { projectId: data.identity.projectId, files } : null);
  }
});
