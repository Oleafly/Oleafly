import {
  createTauriLanguageServiceTransport,
  fileUriForProjectPath,
  getLanguageServiceRuntimeProfile,
  isLanguageServiceSetupRequiredError,
  isTauriLanguageServiceAvailable,
  LanguageServiceClient,
  type DidChangeWatchedFilesParams,
  type ExecuteCommandParams,
  type FileEvent,
  type JsonValue,
  type LanguageServiceClientStartOptions,
  type LanguageServiceClientEvent,
  type LanguageServiceClientListener,
  type LanguageServiceClientState,
  type LanguageServiceFeature,
  type LanguageServiceKind,
  type LanguageServiceInstallResult,
  type LanguageServiceInstallStatus,
  type LanguageServiceRequestOptions,
  type LanguageServiceRuntimeProfile,
  type PositionEncoding,
  type TextDocumentItem,
  type WorkspaceSymbolParams,
} from "@/lib/language-service";
import type { ProjectIndex } from "@/lib/index/types";
import {
  normalizeAnalysisFailure,
  PROJECT_ANALYSIS_FEATURES,
  type AnalysisFailure,
  type ProjectAnalysisFeature,
} from "@/lib/analysis/project-snapshot";
import {
  ProjectAnalysisCoordinator,
  ProjectIndexShadowCoordinator,
} from "@/lib/analysis/coordinator";
import {
  LANGUAGE_SERVICE_SETUP_FAILURE_ANALYSIS_REASON,
  LANGUAGE_SERVICE_SETUP_FAILURE_REASON,
} from "@/lib/analysis/language-service-actions";
import {
  analysisReasonEnglishText,
  analysisReasonError,
  type AnalysisReason,
  type LanguageServiceReasonKey,
} from "@/lib/analysis/reason";
import {
  activateInteractiveLanguageService,
  restInteractiveLanguageService,
} from "@/lib/analysis/interactive-language-service";
import {
  absoluteProjectPath,
  languageServiceStartupKey,
  liveLanguageServiceConfiguration,
  runtimeProfileForSettings,
  settingsStoreLanguageServiceSettings,
  TINYMIST_PIN_MAIN_COMMAND,
  typstMainDocument,
  type LanguageServiceSettingsSource,
} from "@/lib/analysis/tinymist-configuration";
import {
  profileForServerVersion,
  tinymistOptionsForVersion,
} from "@/lib/analysis/tinymist-compat";
import { logError, logInfo } from "@/lib/log";
import { languageServiceContribution } from "@/lib/project-intelligence/language-service-contribution";
import type { ProjectIntelligenceIdentity } from "@/lib/project-intelligence/types";
import {
  useProjectAnalysisStore,
  type ProjectAnalysisStoreApi,
} from "@/store/project-analysis";
import { isMarkdownPath } from "@/lib/wysiwyg-mode";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";

export type LanguageServiceEngineId =
  | "latex"
  | "typst"
  | "markdown"
  | "unknown";

export interface LanguageServiceProjectFile {
  content: string;
  dirty?: boolean;
}

export interface LanguageServiceProjectTreeEntry {
  path: string;
  is_dir: boolean;
}

export interface LanguageServiceProjectSnapshot {
  projectId: string | null;
  engineId: LanguageServiceEngineId;
  engineLoaded: boolean;
  mainDoc: string;
  tree: readonly LanguageServiceProjectTreeEntry[];
  files: Readonly<Record<string, LanguageServiceProjectFile>>;
  indexTexts: Readonly<Record<string, string>>;
  index: ProjectIndex | null;
  indexBuilding?: boolean;
  typstVersion?: string | null;
  typstVendorPackages?: boolean;
}

export interface LifecycleLanguageServiceClient {
  readonly state: LanguageServiceClientState;
  readonly generation: number;
  readonly workspaceRoot: string | null;
  readonly rootUri: string | null;
  readonly positionEncoding?: PositionEncoding;
  subscribe(listener: LanguageServiceClientListener): () => void;
  supports(feature: LanguageServiceFeature): boolean;
  setProjectRevision(revision: number): void;
  start(options: LanguageServiceClientStartOptions): Promise<void>;
  stop(): Promise<void>;
  openDocument(
    textDocument: TextDocumentItem,
    projectRevision?: number,
  ): Promise<void>;
  replaceDocument(
    uri: string,
    text: string,
    projectRevision?: number,
  ): Promise<number>;
  acknowledgeDocumentRevision(
    uri: string,
    projectRevision?: number,
  ): void;
  closeDocument(uri: string): Promise<void>;
  requestWorkspaceSymbols?(
    params: WorkspaceSymbolParams,
    options?: LanguageServiceRequestOptions,
  ): Promise<JsonValue>;
  supportsCommand?(command: string): boolean;
  executeCommand?(
    params: ExecuteCommandParams,
    options?: Pick<LanguageServiceRequestOptions, "signal" | "timeoutMs">,
  ): Promise<JsonValue>;
  changeConfiguration?(settings: JsonValue): Promise<void>;
  saveDocument?(uri: string): Promise<void>;
  didChangeWatchedFiles?(params: DidChangeWatchedFilesParams): Promise<void>;
  quietFor?(): number;
  letGoAfter?(): Promise<number | null>;
}

export interface LanguageServiceProvisioner {
  installStatus(
    kind: LanguageServiceKind,
    projectId?: string,
  ): Promise<LanguageServiceInstallStatus>;
  install(
    kind: LanguageServiceKind,
    projectId?: string,
  ): Promise<LanguageServiceInstallResult>;
}

export interface LifecycleAnalysisCoordinator {
  activateProject(project: {
    projectId: string;
    projectRevision: number;
  }): void;
  updateProjectRevision(revision: number): boolean;
  trackDocument(uri: string, version: number): boolean;
  untrackDocument(uri: string): void;
  dispose(): void;
}

export interface LanguageServiceRestartScheduler {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LanguageServiceControllerOptions {
  store?: ProjectAnalysisStoreApi;
  isAvailable?: () => boolean;
  createClient?: (
    kind: LanguageServiceKind,
    projectId: string,
  ) => LifecycleLanguageServiceClient;
  provisioner?: LanguageServiceProvisioner;
  createCoordinator?: (
    client: LifecycleLanguageServiceClient,
    store: ProjectAnalysisStoreApi,
  ) => LifecycleAnalysisCoordinator;
  scheduler?: LanguageServiceRestartScheduler;
  restartBaseDelayMs?: number;
  restartMaxDelayMs?: number;
  maxRestartAttempts?: number;
  restartStableWindowMs?: number;
  settings?: LanguageServiceSettingsSource;
}

interface TrackedDocument {
  path: string;
  uri: string;
  text: string;
  version: number;
}

interface DesiredProject {
  snapshot: LanguageServiceProjectSnapshot;
  projectId: string;
  revision: number;
  effectiveTexts: ReadonlyMap<string, string>;
}

interface ResolvedRuntimeStart {
  profile: ReturnType<typeof getLanguageServiceRuntimeProfile>;
  installStatus: LanguageServiceInstallStatus;
}

interface ActiveRuntime {
  token: number;
  key: string;
  projectId: string;
  projectRevision: number;
  kind: LanguageServiceKind;
  root: string | null;
  rootUri: string | null;
  client: LifecycleLanguageServiceClient;
  coordinator: LifecycleAnalysisCoordinator | null;
  unsubscribe: () => void;
  documents: Map<string, TrackedDocument>;
  syncedTexts: ReadonlyMap<string, string> | null;
  expectedStop: boolean;
  ready: boolean;
  protocolReady: boolean;
  failed: boolean;
  cleanupFailed: boolean;
  restartHandle: unknown;
  stableHandle: unknown;
  intelligenceHandle: unknown;
  restHandle: unknown;
  diskRecheckHandle: unknown;
  diskRecheckStep: number;
  diskRecheckFiles: Map<string, FileEvent>;
  intelligenceIdentityKey: string | null;
  deactivateInteractive: (() => void) | null;
  profile: LanguageServiceRuntimeProfile | null;
  configurationKey: string | null;
  pinnedMain: string | null | undefined;
  stderrTail: string;
}

const RUNTIME_TIMERS = [
  "restartHandle",
  "stableHandle",
  "intelligenceHandle",
  "restHandle",
  "diskRecheckHandle",
] as const;
type RuntimeTimer = (typeof RUNTIME_TIMERS)[number];

interface LastObservedProject {
  projectId: string;
  engineId: LanguageServiceEngineId;
  engineLoaded: boolean;
  mainDoc: string;
  tree: readonly LanguageServiceProjectTreeEntry[];
  files: LanguageServiceProjectSnapshot["files"];
  indexTexts: LanguageServiceProjectSnapshot["indexTexts"];
  effectiveTexts: ReadonlyMap<string, string>;
  typstLine: string;
  typstPackages: string;
}

const DEFAULT_RESTART_BASE_DELAY_MS = 250;
const DEFAULT_RESTART_MAX_DELAY_MS = 4_000;
const DEFAULT_MAX_RESTART_ATTEMPTS = 4;
const DEFAULT_RESTART_STABLE_WINDOW_MS = 30_000;
const SETUP_VERDICT_REUSE_MS = 30_000;
const LANGUAGE_SERVICE_INTELLIGENCE_DELAY_MS = 400;
const CHANGE_QUIET_WINDOW_MS = 300;
const CHANGE_CEILING_MS = 2_000;
const REST_CHECK_MS = 30_000;
const LANGUAGE_SERVICE_INTELLIGENCE_TIMEOUT_MS = 8_000;
const LANGUAGE_SERVICE_COMMAND_TIMEOUT_MS = 5_000;
const STDERR_TAIL_CHARS = 2_000;

class LanguageServiceSetupActionError extends Error {
  constructor() {
    super(LANGUAGE_SERVICE_SETUP_FAILURE_REASON);
    this.name = "LanguageServiceSetupActionError";
  }
}

function safeSetupFailure(): AnalysisFailure {
  return {
    name: "LanguageServiceSetupError",
    message: LANGUAGE_SERVICE_SETUP_FAILURE_REASON,
    reason: LANGUAGE_SERVICE_SETUP_FAILURE_ANALYSIS_REASON,
    retryable: true,
  };
}

function safeCleanupFailure(): AnalysisFailure {
  return {
    name: "LanguageServiceCleanupError",
    message: LANGUAGE_SERVICE_DISPOSE_FAILURE_REASON,
    reason: LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON,
    retryable: true,
  };
}

function safeLanguageServiceFailure(
  error: unknown,
  retryable = true,
): AnalysisFailure {
  const normalized = normalizeAnalysisFailure(error, retryable);
  const code =
    typeof normalized.code === "string" ? normalized.code : undefined;
  const reasonByCode: Readonly<
    Record<string, LanguageServiceReasonKey>
  > = {
    duplicate_session: "duplicateSession",
    invalid_workspace: "invalidWorkspace",
    sidecar_unavailable: "sidecarUnavailable",
    sidecar_setup_required: "sidecarSetupRequired",
    manifest_invalid: "manifestInvalid",
    download_failed: "downloadFailed",
    integrity_failure: "integrityFailure",
    install_failed: "installFailed",
    session_limit: "sessionLimit",
    session_not_found: "sessionNotFound",
    session_not_running: "sessionNotRunning",
    generation_mismatch: "generationMismatch",
    backpressure: "backpressure",
    transport_closed: "transportClosed",
    stop_timeout: "stopTimeout",
    app_shutting_down: "appShuttingDown",
    internal: "internal",
  };
  const timeoutKey: LanguageServiceReasonKey | undefined =
    normalized.name === "LanguageServiceTimeoutError"
      ? "initializeTimeout"
      : undefined;
  const reason: AnalysisReason = {
    key:
      (code ? reasonByCode[code] : undefined) ??
      timeoutKey ??
      "startFailedRetry",
  };
  return {
    ...normalized,
    reason,
    message: analysisReasonEnglishText(reason),
  };
}

export const MARKDOWN_LOCAL_ONLY_ANALYSIS_REASON: AnalysisReason = {
  key: "markdownLocalOnly",
};
export const MARKDOWN_LOCAL_ONLY_REASON = analysisReasonEnglishText(
  MARKDOWN_LOCAL_ONLY_ANALYSIS_REASON,
);
export const BIBTEX_LOCAL_ONLY_ANALYSIS_REASON: AnalysisReason = {
  key: "bibtexLocalOnly",
};
export const BIBTEX_LOCAL_ONLY_REASON = analysisReasonEnglishText(
  BIBTEX_LOCAL_ONLY_ANALYSIS_REASON,
);
export const LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON: AnalysisReason = {
  key: "disposeFailed",
};
export const LANGUAGE_SERVICE_DISPOSE_FAILURE_REASON =
  analysisReasonEnglishText(LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON);
const IPC_UNAVAILABLE_ANALYSIS_REASON: AnalysisReason = {
  key: "ipcUnavailable",
};

const LATEX_DOCUMENT = /\.(?:tex|ltx|latex|sty|cls)$/i;
const TYPST_DOCUMENT = /\.typ$/i;
const BIBTEX_DOCUMENT = /\.bib$/i;

export function languageServiceKindForEngine(
  engineId: LanguageServiceEngineId,
): LanguageServiceKind | null {
  if (engineId === "latex") return "texlab";
  if (engineId === "typst") return "tinymist";
  return null;
}

export function languageServiceLanguageIdForPath(
  kind: LanguageServiceKind,
  path: string,
): "latex" | "typst" | null {
  if (kind === "texlab" && LATEX_DOCUMENT.test(path)) return "latex";
  if (kind === "tinymist" && TYPST_DOCUMENT.test(path)) return "typst";
  return null;
}

const TEXLAB_DISK_DOCUMENT = /\.(?:tex|ltx|latex|sty|cls|bib)$/i;
const TEXLAB_WATCHER_RECHECK_MS = [1_300, 2_600, 5_200] as const;

function diskDocumentPattern(kind: LanguageServiceKind): RegExp | null {
  return kind === "texlab" ? TEXLAB_DISK_DOCUMENT : null;
}

function localOnlyReason(
  engineId: LanguageServiceEngineId,
  path: string,
): AnalysisReason | null {
  if (BIBTEX_DOCUMENT.test(path)) return BIBTEX_LOCAL_ONLY_ANALYSIS_REASON;
  if (engineId === "markdown" && isMarkdownPath(path)) {
    return MARKDOWN_LOCAL_ONLY_ANALYSIS_REASON;
  }
  return null;
}

type LanguageServiceSnapshotFiles = LanguageServiceProjectSnapshot["files"];

function typstLineFor(snapshot: LanguageServiceProjectSnapshot): string {
  if (snapshot.engineId !== "typst") return "";
  const version = snapshot.typstVersion?.trim() ?? "";
  return /^(\d+\.\d+)\./.exec(version)?.[1] ?? version;
}

function typstPackagesFor(snapshot: LanguageServiceProjectSnapshot): string {
  return snapshot.engineId === "typst" && snapshot.typstVendorPackages === true
    ? "vendored"
    : "shared";
}

interface SyncContext {
  readonly operation: number;
  readonly desired: DesiredProject;
  readonly targetRevision: number;
  readonly targetTexts: ReadonlyMap<string, string>;
}

interface WantedDocument {
  path: string;
  uri: string;
  text: string;
  languageId: "latex" | "typst";
}

interface SnapshotDelta {
  projectChanged: boolean;
  revisionChanged: boolean;
  lifecycleChanged: boolean;
  engineBecameUnloaded: boolean;
  effectiveTexts: ReadonlyMap<string, string>;
}

function effectiveProjectTexts(
  snapshot: LanguageServiceProjectSnapshot,
): Map<string, string> {
  const paths =
    snapshot.tree.length === 0
      ? null
      : new Set(
          snapshot.tree
            .filter((entry) => !entry.is_dir)
            .map((entry) => entry.path),
        );
  const texts = new Map<string, string>();
  for (const [path, text] of Object.entries(snapshot.indexTexts)) {
    if (!paths || paths.has(path)) texts.set(path, text);
  }
  for (const [path, file] of Object.entries(snapshot.files)) {
    if (!paths || paths.has(path)) texts.set(path, file.content);
  }
  return texts;
}

function languageServiceOpenPaths(
  snapshot: LanguageServiceProjectSnapshot,
): Set<string> {
  return new Set([snapshot.mainDoc, ...Object.keys(snapshot.files)]);
}

function sameFilePaths(
  left: LanguageServiceSnapshotFiles,
  right: LanguageServiceSnapshotFiles,
): boolean {
  const paths = Object.keys(left);
  return (
    paths.length === Object.keys(right).length &&
    paths.every((path) => Object.hasOwn(right, path))
  );
}

function sameTexts(
  left: ReadonlyMap<string, string>,
  right: ReadonlyMap<string, string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [path, text] of left) {
    if (right.get(path) !== text) return false;
  }
  return true;
}

function sameProjectTree(
  left: readonly LanguageServiceProjectTreeEntry[],
  right: readonly LanguageServiceProjectTreeEntry[],
): boolean {
  if (left.length !== right.length) return false;
  const remaining = new Map<string, number>();
  for (const entry of left) {
    const key = `${entry.is_dir ? "directory" : "file"}\0${entry.path}`;
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  for (const entry of right) {
    const key = `${entry.is_dir ? "directory" : "file"}\0${entry.path}`;
    const count = remaining.get(key);
    if (!count) return false;
    if (count === 1) {
      remaining.delete(key);
    } else {
      remaining.set(key, count - 1);
    }
  }
  return remaining.size === 0;
}

function snapshotDelta(
  previous: LastObservedProject | null,
  snapshot: LanguageServiceProjectSnapshot,
): SnapshotDelta {
  const projectChanged = previous?.projectId !== snapshot.projectId;
  const treeChanged =
    projectChanged ||
    !previous ||
    (previous.tree !== snapshot.tree &&
      !sameProjectTree(previous.tree, snapshot.tree));
  const textInputsChanged =
    projectChanged ||
    previous.tree !== snapshot.tree ||
    previous.files !== snapshot.files ||
    previous.indexTexts !== snapshot.indexTexts;
  const computedEffectiveTexts =
    !textInputsChanged && previous
      ? previous.effectiveTexts
      : effectiveProjectTexts(snapshot);
  const contentsChanged =
    projectChanged ||
    !previous ||
    !sameTexts(previous.effectiveTexts, computedEffectiveTexts);
  const effectiveTexts =
    previous && !contentsChanged
      ? previous.effectiveTexts
      : computedEffectiveTexts;
  const openFilesChanged =
    previous !== null &&
    previous.files !== snapshot.files &&
    !sameFilePaths(previous.files, snapshot.files);
  const revisionChanged =
    projectChanged ||
    previous?.engineId !== snapshot.engineId ||
    previous?.mainDoc !== snapshot.mainDoc ||
    treeChanged ||
    contentsChanged ||
    openFilesChanged;
  return {
    projectChanged,
    revisionChanged,
    lifecycleChanged:
      revisionChanged ||
      previous?.engineLoaded !== snapshot.engineLoaded ||
      previous?.typstLine !== typstLineFor(snapshot) ||
      previous?.typstPackages !== typstPackagesFor(snapshot),
    engineBecameUnloaded:
      !projectChanged &&
      previous?.engineLoaded === true &&
      !snapshot.engineLoaded,
    effectiveTexts,
  };
}

function savedFilePaths(
  previous: LanguageServiceSnapshotFiles,
  next: LanguageServiceSnapshotFiles,
): string[] {
  if (previous === next) return [];
  const saved: string[] = [];
  for (const [path, file] of Object.entries(next)) {
    const before = previous[path];
    if (
      before?.dirty === true &&
      file.dirty !== true &&
      before.content === file.content
    ) {
      saved.push(path);
    }
  }
  return saved;
}

function configurationKey(configuration: JsonValue | null): string | null {
  return configuration === null ? null : JSON.stringify(configuration);
}

function liveConfiguration(
  profile: LanguageServiceRuntimeProfile,
  settings: ReturnType<LanguageServiceSettingsSource["get"]>,
): { [key: string]: JsonValue } | null {
  return tinymistOptionsForVersion(
    liveLanguageServiceConfiguration(profile, settings),
    profile.version,
  );
}

function tinymistDownloadFailure(
  version: string,
  error: unknown,
): AnalysisFailure {
  return {
    ...safeLanguageServiceFailure(error),
    message: `Tinymist ${version} could not be downloaded.`,
    reason: { key: "tinymistDownloadFailed", params: { version } },
    retryable: true,
  };
}

function matchedTinymistVersion(
  kind: LanguageServiceKind,
  profile: LanguageServiceRuntimeProfile,
  installStatus: LanguageServiceInstallStatus,
): string | null {
  return kind === "tinymist" &&
    installStatus.external !== true &&
    installStatus.version !== profile.version
    ? installStatus.version
    : null;
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function localDocumentUri(projectId: string, path: string): string {
  return `oleafly-project://${encodeURIComponent(projectId)}/${encodePathSegments(path)}`;
}

function capabilitiesFor(
  client: LifecycleLanguageServiceClient,
): Record<ProjectAnalysisFeature, boolean> {
  return {
    completion: client.supports("completion"),
    hover: client.supports("hover"),
    definition: client.supports("definition"),
    references: client.supports("references"),
    documentSymbols: client.supports("documentSymbols"),
    workspaceSymbols: client.supports("workspaceSymbols"),
    diagnostics:
      client.supports("documentDiagnostics") ||
      client.supports("workspaceDiagnostics"),
    semanticTokens:
      client.supports("semanticTokensFull") ||
      client.supports("semanticTokensRange"),
  };
}

const defaultScheduler: LanguageServiceRestartScheduler = {
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function defaultCreateClient(
  kind: LanguageServiceKind,
  projectId: string,
): LifecycleLanguageServiceClient {
  return new LanguageServiceClient({
    transport: createTauriLanguageServiceTransport({
      offline: () => useSettingsStore.getState().offline,
    }),
    kind,
    projectId,
    changeQuietWindowMs: CHANGE_QUIET_WINDOW_MS,
    changeCeilingMs: CHANGE_CEILING_MS,
  });
}

function defaultProvisioner(): LanguageServiceProvisioner {
  const transport = createTauriLanguageServiceTransport();
  return {
    installStatus: async (kind, projectId) => {
      if (!transport.installStatus) {
        throw new Error(
          "Language-service install status is unavailable",
        );
      }
      return transport.installStatus(kind, projectId);
    },
    install: async (kind, projectId) => {
      if (!transport.install) {
        throw new Error("Language-service setup is unavailable");
      }
      return transport.install(kind, projectId);
    },
  };
}

function defaultCreateCoordinator(
  client: LifecycleLanguageServiceClient,
  store: ProjectAnalysisStoreApi,
): LifecycleAnalysisCoordinator {
  if (!(client instanceof LanguageServiceClient)) {
    throw new TypeError(
      "The default analysis coordinator requires a LanguageServiceClient",
    );
  }
  return new ProjectAnalysisCoordinator(client, store);
}

export class LanguageServiceController {
  private readonly store: ProjectAnalysisStoreApi;
  private readonly isAvailable: () => boolean;
  private readonly createClient: (
    kind: LanguageServiceKind,
    projectId: string,
  ) => LifecycleLanguageServiceClient;
  private readonly provisioner: LanguageServiceProvisioner;
  private readonly createCoordinator: (
    client: LifecycleLanguageServiceClient,
    store: ProjectAnalysisStoreApi,
  ) => LifecycleAnalysisCoordinator;
  private readonly scheduler: LanguageServiceRestartScheduler;
  private readonly restartBaseDelayMs: number;
  private readonly restartMaxDelayMs: number;
  private readonly maxRestartAttempts: number;
  private readonly restartStableWindowMs: number;
  private readonly indexShadow: ProjectIndexShadowCoordinator;
  private readonly settingsSource: LanguageServiceSettingsSource;
  private readonly unsubscribeSettings: () => void;
  private readonly pendingSaves = new Set<string>();

  private desired: DesiredProject | null = null;
  private lastObserved: LastObservedProject | null = null;
  private hasObservedSnapshot = false;
  private runtime: ActiveRuntime | null = null;
  private work: Promise<void> = Promise.resolve();
  private disposed = false;
  private projectRevision = 0;
  private runtimeToken = 0;
  private operationToken = 0;
  private scheduledReconcileOperation: number | null = null;
  private setupVerdict: {
    operation: number;
    key: string;
    checkedAt: number;
    resolved: ResolvedRuntimeStart;
  } | null = null;
  private restartAttempts = 0;
  private resting = false;
  private forcedRestartToken: number | null = null;
  private tinymistDownload: { version: string } | null = null;
  private tinymistFailure: {
    version: string;
    failure: AnalysisFailure;
  } | null = null;
  private lastIndex:
    | {
        index: ProjectIndex;
        revision: number;
        generation: number;
        building: boolean;
      }
    | null = null;
  private readonly localDocuments = new Map<
    string,
    { uri: string; text: string; version: number }
  >();

  constructor(options: LanguageServiceControllerOptions = {}) {
    this.store = options.store ?? useProjectAnalysisStore;
    this.isAvailable =
      options.isAvailable ?? isTauriLanguageServiceAvailable;
    this.createClient = options.createClient ?? defaultCreateClient;
    this.provisioner = options.provisioner ?? defaultProvisioner();
    this.createCoordinator =
      options.createCoordinator ?? defaultCreateCoordinator;
    this.scheduler = options.scheduler ?? defaultScheduler;
    this.restartBaseDelayMs =
      options.restartBaseDelayMs ?? DEFAULT_RESTART_BASE_DELAY_MS;
    this.restartMaxDelayMs =
      options.restartMaxDelayMs ?? DEFAULT_RESTART_MAX_DELAY_MS;
    this.maxRestartAttempts =
      options.maxRestartAttempts ?? DEFAULT_MAX_RESTART_ATTEMPTS;
    this.restartStableWindowMs =
      options.restartStableWindowMs ??
      DEFAULT_RESTART_STABLE_WINDOW_MS;
    if (
      this.restartBaseDelayMs < 0 ||
      this.restartMaxDelayMs < this.restartBaseDelayMs ||
      !Number.isInteger(this.maxRestartAttempts) ||
      this.maxRestartAttempts < 0 ||
      !Number.isFinite(this.restartStableWindowMs) ||
      this.restartStableWindowMs < 0
    ) {
      throw new RangeError("Invalid language-service restart policy");
    }
    this.indexShadow = new ProjectIndexShadowCoordinator(this.store);
    this.settingsSource =
      options.settings ?? settingsStoreLanguageServiceSettings;
    this.unsubscribeSettings = this.settingsSource.subscribe(() =>
      this.applySettings(),
    );
  }

  private clearProject(): void {
    if (
      this.hasObservedSnapshot &&
      this.lastObserved === null &&
      this.desired === null &&
      this.runtime === null
    ) {
      return;
    }
    const operation = ++this.operationToken;
    this.detachRuntime(this.runtime);
    this.cancelRestart();
    this.desired = null;
    this.lastObserved = null;
    this.hasObservedSnapshot = true;
    this.projectRevision = 0;
    this.restartAttempts = 0;
    this.localDocuments.clear();
    this.pendingSaves.clear();
    this.lastIndex = null;
    this.store.getState().reset();
    this.enqueueReconcile(operation);
  }

  private applyRevisionTransition(
    delta: SnapshotDelta,
    previous: LastObservedProject | null,
    snapshot: LanguageServiceProjectSnapshot,
  ): void {
    if (delta.projectChanged) {
      this.detachRuntime(this.runtime);
      this.cancelRestart();
      this.projectRevision = 1;
      this.restartAttempts = 0;
      this.lastIndex = null;
      this.localDocuments.clear();
      this.pendingSaves.clear();
      this.store.getState().activateProject({
        projectId: snapshot.projectId,
        projectRevision: this.projectRevision,
        languageServiceGeneration: 0,
      });
      return;
    }
    if (!delta.revisionChanged) return;
    this.projectRevision += 1;
    this.store.getState().setProjectRevision(this.projectRevision);
    if (
      languageServiceKindForEngine(previous?.engineId ?? "unknown") !==
      languageServiceKindForEngine(snapshot.engineId)
    ) {
      this.detachRuntime(this.runtime);
      this.cancelRestart();
      this.restartAttempts = 0;
    }
  }

  update(snapshot: LanguageServiceProjectSnapshot): void {
    if (this.disposed) return;
    const previous = this.lastObserved;
    const savedPaths =
      previous?.projectId === snapshot.projectId
        ? savedFilePaths(previous.files, snapshot.files)
        : [];
    this.applySnapshot(snapshot);
    if (savedPaths.length > 0 && !this.disposed) {
      this.forwardSaves(savedPaths);
    }
  }

  private applySnapshot(snapshot: LanguageServiceProjectSnapshot): void {
    if (!snapshot.projectId) {
      this.clearProject();
      return;
    }

    const previous = this.lastObserved;
    const delta = snapshotDelta(previous, snapshot);
    const { effectiveTexts, revisionChanged, lifecycleChanged } = delta;
    const engineBecameUnloaded = delta.engineBecameUnloaded;

    this.applyRevisionTransition(delta, previous, snapshot);
    if (engineBecameUnloaded) {
      this.detachRuntime(this.runtime);
      this.cancelRestart();
      this.restartAttempts = 0;
    }

    this.lastObserved = {
      projectId: snapshot.projectId,
      engineId: snapshot.engineId,
      engineLoaded: snapshot.engineLoaded,
      mainDoc: snapshot.mainDoc,
      tree: snapshot.tree,
      files: snapshot.files,
      indexTexts: snapshot.indexTexts,
      effectiveTexts,
      typstLine: typstLineFor(snapshot),
      typstPackages: typstPackagesFor(snapshot),
    };
    this.hasObservedSnapshot = true;
    const canCoalesceLifecycle =
      revisionChanged &&
      previous?.engineLoaded === true &&
      snapshot.engineLoaded &&
      this.desired?.projectId === snapshot.projectId &&
      languageServiceKindForEngine(
        this.desired.snapshot.engineId,
      ) === languageServiceKindForEngine(snapshot.engineId);
    if (canCoalesceLifecycle && this.desired) {
      this.desired.snapshot = snapshot;
      this.desired.revision = this.projectRevision;
      this.desired.effectiveTexts = effectiveTexts;
      this.publishLocalDocuments(this.desired);
      this.publishIndex(this.desired);
      this.enqueueReconcile(this.operationToken);
      return;
    }
    if (
      !lifecycleChanged &&
      this.desired?.projectId === snapshot.projectId
    ) {
      this.desired.snapshot = snapshot;
      this.desired.effectiveTexts = effectiveTexts;
      this.publishLocalDocuments(this.desired);
      this.publishIndex(this.desired);
      if (this.runtime?.ready) {
        this.scheduleLanguageServiceIntelligence(this.runtime);
      }
      return;
    }

    const operation = ++this.operationToken;
    const desired: DesiredProject = {
      snapshot,
      projectId: snapshot.projectId,
      revision: this.projectRevision,
      effectiveTexts,
    };
    this.desired = desired;
    this.publishLocalDocuments(desired);
    this.publishIndex(desired);
    if (engineBecameUnloaded) {
      this.publishNotRun({ key: "engineDetailsLoading" });
    }
    this.enqueueReconcile(operation);
  }

  whenIdle(): Promise<void> {
    return this.work;
  }

  dispose(): Promise<void> {
    if (this.disposed) return this.work;
    this.disposed = true;
    this.unsubscribeSettings();
    this.pendingSaves.clear();
    const operation = ++this.operationToken;
    this.cancelRestart();
    this.desired = null;
    this.enqueueReconcile(operation, true);
    return this.work;
  }

  retry(): void {
    if (this.disposed || !this.desired) return;
    const operation = ++this.operationToken;
    this.restartAttempts = 0;
    this.tinymistFailure = null;
    this.cancelRestart();
    const runtime = this.runtime;
    this.detachRuntime(runtime);
    if (runtime) this.forcedRestartToken = runtime.token;
    this.enqueueReconcile(operation);
  }

  setup(): Promise<void> {
    if (this.disposed || !this.desired) return this.work;
    const desired = this.desired;
    const kind = languageServiceKindForEngine(
      desired.snapshot.engineId,
    );
    if (!kind) return this.work;
    const operation = ++this.operationToken;
    this.cancelRestart();
    this.detachRuntime(this.runtime);
    this.store.getState().setLanguageService({
      kind,
      readiness: "installing",
      capabilities: null,
      failure: null,
      reason: { key: "installingPinned", params: { kind } },
      restartAttempt: 0,
    });
    const setupOperation = this.work.then(async () => {
      if (!this.operationIsCurrent(operation, desired)) return;
      await this.teardownRuntime(this.runtime);
      if (!this.operationIsCurrent(operation, desired)) return;
      try {
        await this.provisioner.install(kind);
      } catch {
        if (!this.operationIsCurrent(operation, desired)) return;
        this.publishSetupRequired(
          kind,
          safeSetupFailure(),
          LANGUAGE_SERVICE_SETUP_FAILURE_ANALYSIS_REASON,
        );
        throw new LanguageServiceSetupActionError();
      }
      if (!this.operationIsCurrent(operation, desired)) return;
      await this.reconcile(operation);
    });
    this.work = setupOperation.catch(async (error) => {
      if (
        !this.operationIsCurrent(operation, desired) ||
        error instanceof LanguageServiceSetupActionError
      ) {
        return;
      }
      const failedRuntime = this.runtime;
      if (failedRuntime && !failedRuntime.cleanupFailed) {
        try {
          await this.teardownRuntime(failedRuntime);
        } catch {}
      }
      if (!this.operationIsCurrent(operation, desired)) return;
      if (this.runtime?.cleanupFailed) {
        this.publishUnavailable(
          safeCleanupFailure(),
          LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON,
        );
        return;
      }
      this.publishUnavailable(safeSetupFailure(), {
        key: "setupCouldNotSynchronize",
      });
    });
    return setupOperation.catch(() => {
      throw new Error(LANGUAGE_SERVICE_SETUP_FAILURE_REASON);
    });
  }

  private enqueueReconcile(
    operation: number,
    propagateDisposeFailure = false,
  ): void {
    if (this.scheduledReconcileOperation === operation) return;
    this.scheduledReconcileOperation = operation;
    this.work = this.work
      .then(() => {
        if (this.scheduledReconcileOperation === operation) {
          this.scheduledReconcileOperation = null;
        }
        return this.reconcile(operation);
      })
      .catch(async (error) => {
        if (
          propagateDisposeFailure &&
          this.disposed &&
          operation === this.operationToken
        ) {
          throw new Error(LANGUAGE_SERVICE_DISPOSE_FAILURE_REASON);
        }
        if (
          !this.disposed &&
          this.desired &&
          operation === this.operationToken
        ) {
          const failedRuntime = this.runtime;
          if (failedRuntime && !failedRuntime.cleanupFailed) {
            try {
              await this.teardownRuntime(failedRuntime);
            } catch {
              // The retained runtime owns the only identity that can retry its
              // native cleanup; publish that recovery path below.
            }
          }
          if (
            this.disposed ||
            !this.desired ||
            operation !== this.operationToken
          ) {
            return;
          }
          if (this.runtime?.cleanupFailed) {
            this.publishUnavailable(
              safeCleanupFailure(),
              LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON,
            );
          } else {
            this.publishUnavailable(safeLanguageServiceFailure(error), {
              key: "couldNotSynchronize",
            });
          }
        }
      });
  }

  private async reconcileWithoutProject(operation: number): Promise<void> {
    await this.teardownRuntime(this.runtime);
    if (operation !== this.operationToken) return;
    if (this.disposed) {
      this.store.getState().setLanguageService({
        kind: null,
        readiness: "stopped",
        capabilities: null,
        failure: null,
        reason: { key: "lifecycleOwnerUnmounted" },
        restartAttempt: 0,
      });
    }
  }

  private async publishEngineLoading(
    desired: DesiredProject,
    operation: number,
  ): Promise<void> {
    await this.teardownRuntime(this.runtime);
    if (!this.operationIsCurrent(operation, desired)) return;
    this.publishNotRun({ key: "engineDetailsLoading" });
    this.publishLocalDocuments(desired);
    this.publishIndex(desired);
  }

  private async publishNoLanguageServer(
    desired: DesiredProject,
    operation: number,
  ): Promise<void> {
    await this.teardownRuntime(this.runtime);
    if (!this.operationIsCurrent(operation, desired)) return;
    if (desired.snapshot.engineId === "markdown") {
      this.publishLocalOnly(MARKDOWN_LOCAL_ONLY_ANALYSIS_REASON);
    } else {
      this.publishNotRun({ key: "noLanguageServerMapping" });
    }
    this.publishLocalDocuments(desired);
    this.publishIndex(desired);
  }

  private async publishIpcUnavailable(
    desired: DesiredProject,
    operation: number,
  ): Promise<void> {
    await this.teardownRuntime(this.runtime);
    if (!this.operationIsCurrent(operation, desired)) return;
    this.publishUnavailable(
      {
        name: "LanguageServiceUnavailableError",
        message: analysisReasonEnglishText(
          IPC_UNAVAILABLE_ANALYSIS_REASON,
        ),
        reason: IPC_UNAVAILABLE_ANALYSIS_REASON,
        retryable: false,
      },
      IPC_UNAVAILABLE_ANALYSIS_REASON,
    );
    this.publishLocalDocuments(desired);
    this.publishIndex(desired);
  }

  private async teardownStaleRuntime(
    desired: DesiredProject,
    kind: LanguageServiceKind,
    key: string,
    operation: number,
  ): Promise<boolean> {
    if (
      this.runtime &&
      (this.runtime.projectId !== desired.projectId ||
        this.runtime.kind !== kind)
    ) {
      await this.teardownRuntime(this.runtime);
      if (!this.operationIsCurrent(operation, desired)) return false;
    }
    if (
      this.runtime &&
      (this.runtime.key !== key ||
        this.forcedRestartToken === this.runtime.token)
    ) {
      this.forcedRestartToken = null;
      await this.teardownRuntime(this.runtime);
      if (!this.operationIsCurrent(operation, desired)) return false;
    }
    return true;
  }

  private async resolveRuntimeStart(
    desired: DesiredProject,
    kind: LanguageServiceKind,
    operation: number,
  ): Promise<ResolvedRuntimeStart | null> {
    let profile: ReturnType<typeof getLanguageServiceRuntimeProfile>;
    try {
      profile = getLanguageServiceRuntimeProfile(kind);
    } catch (error) {
      if (!this.operationIsCurrent(operation, desired)) return null;
      this.publishUnavailable(normalizeAnalysisFailure(error, false), {
        key: "runtimeProfileInvalid",
      });
      return null;
    }
    let installStatus: LanguageServiceInstallStatus;
    try {
      installStatus =
        kind === "tinymist"
          ? await this.provisioner.installStatus(kind, desired.projectId)
          : await this.provisioner.installStatus(kind);
    } catch (error) {
      if (!this.operationIsCurrent(operation, desired)) return null;
      this.publishUnavailable(safeLanguageServiceFailure(error), {
        key: "setupStatusUncheckable",
      });
      return null;
    }
    if (!this.operationIsCurrent(operation, desired)) return null;
    return { profile, installStatus };
  }

  private reusableSetupVerdict(
    operation: number,
    key: string,
  ): ResolvedRuntimeStart | null {
    const verdict = this.setupVerdict;
    if (
      verdict?.operation !== operation ||
      verdict.key !== key ||
      Date.now() - verdict.checkedAt >= SETUP_VERDICT_REUSE_MS
    ) {
      this.setupVerdict = null;
      return null;
    }
    return verdict.resolved;
  }

  private installBlocksStart(
    kind: LanguageServiceKind,
    profile: ReturnType<typeof getLanguageServiceRuntimeProfile>,
    installStatus: LanguageServiceInstallStatus,
  ): boolean {
    if (installStatus.version !== profile.version) {
      const versionMismatch: AnalysisReason = {
        key: "versionMismatch",
        params: {
          kind,
          expected: profile.version,
          reported: installStatus.version,
        },
      };
      this.publishSetupRequired(
        kind,
        {
          name: "LanguageServiceVersionMismatchError",
          message: `Expected ${kind} ${profile.version}, but setup reported ${installStatus.version}.`,
          reason: versionMismatch,
          retryable: true,
        },
        { key: "pinnedVersionRequired" },
      );
      return true;
    }
    if (installStatus.state === "installing") {
      this.publishInstalling(
        kind,
        installStatus.message === undefined
          ? undefined
          : { text: installStatus.message },
      );
      return true;
    }
    if (installStatus.state !== "installed") {
      const notInstalled: AnalysisReason =
        installStatus.message === undefined
          ? {
              key: "notInstalled",
              params: { kind, version: installStatus.version },
            }
          : { text: installStatus.message };
      this.publishSetupRequired(
        kind,
        {
          name: "LanguageServiceSetupRequiredError",
          message: analysisReasonEnglishText(notInstalled),
          reason: notInstalled,
          code: "sidecar_setup_required",
          retryable: true,
        },
        { key: "setupRequiredBeforeAnalysis" },
      );
      return true;
    }
    return false;
  }

  private startIsBlocked(
    desired: DesiredProject,
    kind: LanguageServiceKind,
    resolved: ResolvedRuntimeStart,
    external: boolean,
    matched: string | null,
  ): boolean {
    if (external) return this.externalBlocksStart(resolved.installStatus);
    if (matched !== null) {
      return this.matchedTinymistBlocksStart(desired, resolved.installStatus);
    }
    return this.installBlocksStart(
      kind,
      resolved.profile,
      resolved.installStatus,
    );
  }

  private externalBlocksStart(
    installStatus: LanguageServiceInstallStatus,
  ): boolean {
    if (installStatus.state === "installed") return false;
    const reason: AnalysisReason =
      installStatus.message === undefined
        ? { key: "startFailed" }
        : { text: installStatus.message };
    this.publishUnavailable(
      {
        name: "LanguageServiceExternalServerError",
        message: analysisReasonEnglishText(reason),
        reason,
        code: "sidecar_unavailable",
        retryable: true,
      },
      reason,
    );
    return true;
  }

  private matchedTinymistBlocksStart(
    desired: DesiredProject,
    installStatus: LanguageServiceInstallStatus,
  ): boolean {
    const version = installStatus.version;
    if (installStatus.state === "installed") {
      if (this.tinymistFailure?.version === version) {
        this.tinymistFailure = null;
      }
      return false;
    }
    const recorded = this.tinymistFailure;
    if (
      recorded?.version === version &&
      installStatus.state !== "installing"
    ) {
      this.publishUnavailable(recorded.failure, recorded.failure.reason ?? {
        key: "tinymistDownloadFailed",
        params: { version },
      });
      return true;
    }
    this.ensureTinymistDownload(desired.projectId, version);
    this.publishInstalling("tinymist", {
      key: "tinymistDownloading",
      params: { version },
    });
    return true;
  }

  private ensureTinymistDownload(projectId: string, version: string): void {
    if (this.tinymistDownload?.version === version) return;
    const download = { version };
    this.tinymistDownload = download;
    void this.provisioner.install("tinymist", projectId).then(
      () => {
        if (this.tinymistFailure?.version === version) {
          this.tinymistFailure = null;
        }
        this.finishTinymistDownload(download, projectId);
      },
      (error: unknown) => {
        this.tinymistFailure = {
          version,
          failure: tinymistDownloadFailure(version, error),
        };
        this.finishTinymistDownload(download, projectId);
      },
    );
  }

  private finishTinymistDownload(
    download: { version: string },
    projectId: string,
  ): void {
    if (this.tinymistDownload === download) this.tinymistDownload = null;
    const desired = this.desired;
    if (
      this.disposed ||
      desired?.projectId !== projectId ||
      languageServiceKindForEngine(desired.snapshot.engineId) !== "tinymist"
    ) {
      return;
    }
    this.enqueueReconcile(++this.operationToken);
  }

  private async startNewRuntime(
    desired: DesiredProject,
    kind: LanguageServiceKind,
    key: string,
    operation: number,
  ): Promise<void> {
    const reused = this.reusableSetupVerdict(operation, key);
    const checkedAt = Date.now();
    const resolved =
      reused ?? (await this.resolveRuntimeStart(desired, kind, operation));
    if (!resolved) return;
    const external = resolved.installStatus.external === true;
    const matched = matchedTinymistVersion(
      kind,
      resolved.profile,
      resolved.installStatus,
    );
    if (this.startIsBlocked(desired, kind, resolved, external, matched)) {
      if (
        !reused &&
        matched === null &&
        resolved.installStatus.state !== "installing"
      ) {
        this.setupVerdict = { operation, key, checkedAt, resolved };
      }
      return;
    }
    await this.startRuntime(
      desired,
      kind,
      key,
      external || matched !== null
        ? profileForServerVersion(
            resolved.profile,
            resolved.installStatus.version,
          )
        : resolved.profile,
      operation,
    );
    if (!this.operationIsCurrent(operation, desired)) return;
    if (this.runtime?.ready) {
      this.publishLocalDocuments(desired);
      this.publishIndex(desired);
    }
  }

  private async syncExistingRuntime(
    desired: DesiredProject,
    key: string,
    operation: number,
  ): Promise<void> {
    const current = this.runtime;
    const latest = this.desired;
    if (
      !current ||
      !latest ||
      current.key !== key ||
      current.failed ||
      !current.protocolReady
    ) {
      this.publishLocalDocuments(latest ?? desired);
      this.publishIndex(latest ?? desired);
      return;
    }
    current.coordinator?.updateProjectRevision(latest.revision);
    if (
      current.ready &&
      current.projectRevision === latest.revision
    ) {
      this.publishLocalDocuments(latest);
      this.publishIndex(latest);
      return;
    }
    if (current.ready) {
      current.ready = false;
      if (current.stableHandle !== null) {
        this.scheduler.clearTimeout(current.stableHandle);
        current.stableHandle = null;
      }
      this.suspendInteractive(current);
    }
    const synchronized = await this.syncDocuments(
      current,
      latest,
      operation,
    );
    if (
      !synchronized ||
      !this.operationIsCurrent(operation, latest) ||
      this.runtime !== current
    ) {
      if (
        !this.runtimeOperationIsCurrent(
          current,
          operation,
          latest,
        ) &&
        !current.failed &&
        this.runtime === current
      ) {
        await this.teardownRuntime(current);
      }
      return;
    }
    this.markRuntimeReady(current);
    this.publishLocalDocuments(latest);
    this.publishIndex(latest);
  }

  private async reconcile(operation: number): Promise<void> {
    const desired = this.desired;
    if (operation !== this.operationToken) return;
    if (this.disposed || !desired) {
      await this.reconcileWithoutProject(operation);
      return;
    }
    if (
      this.runtime?.cleanupFailed &&
      this.forcedRestartToken !== this.runtime.token
    ) {
      this.publishUnavailable(
        safeCleanupFailure(),
        LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON,
      );
      return;
    }

    const kind = languageServiceKindForEngine(
      desired.snapshot.engineId,
    );
    if (!desired.snapshot.engineLoaded) {
      await this.publishEngineLoading(desired, operation);
      return;
    }
    if (!kind) {
      await this.publishNoLanguageServer(desired, operation);
      return;
    }
    if (!this.isAvailable()) {
      await this.publishIpcUnavailable(desired, operation);
      return;
    }

    const key = this.runtimeKey(desired.projectId, kind, desired.snapshot);
    const proceed = await this.teardownStaleRuntime(
      desired,
      kind,
      key,
      operation,
    );
    if (!proceed) return;
    if (!this.runtime) {
      await this.startNewRuntime(desired, kind, key, operation);
      return;
    }
    await this.syncExistingRuntime(desired, key, operation);
  }

  private async startRuntime(
    desired: DesiredProject,
    kind: LanguageServiceKind,
    key: string,
    runtimeProfile: ReturnType<
      typeof getLanguageServiceRuntimeProfile
    >,
    operation: number,
  ): Promise<void> {
    const token = ++this.runtimeToken;
    this.resting = false;
    const client = this.createClient(kind, desired.projectId);
    const settings = this.settingsSource.get();
    const runtime: ActiveRuntime = {
      token,
      key,
      projectId: desired.projectId,
      projectRevision: desired.revision,
      kind,
      root: null,
      rootUri: null,
      client,
      coordinator: null,
      unsubscribe: () => {},
      documents: new Map(),
      syncedTexts: null,
      expectedStop: false,
      ready: false,
      protocolReady: false,
      failed: false,
      cleanupFailed: false,
      restartHandle: null,
      stableHandle: null,
      intelligenceHandle: null,
      restHandle: null,
      diskRecheckHandle: null,
      diskRecheckStep: 0,
      diskRecheckFiles: new Map(),
      intelligenceIdentityKey: null,
      deactivateInteractive: null,
      profile: runtimeProfile,
      configurationKey: configurationKey(
        liveConfiguration(runtimeProfile, settings),
      ),
      pinnedMain: undefined,
      stderrTail: "",
    };
    runtime.unsubscribe = client.subscribe((event) =>
      this.handleClientEvent(runtime, event),
    );
    this.runtime = runtime;
    this.store.getState().setLanguageService({
      kind,
      readiness: this.restartAttempts > 0 ? "restarting" : "starting",
      capabilities: null,
      failure: null,
      reason: { key: "startingAndInitializing" },
      restartAttempt: this.restartAttempts,
    });
    this.store
      .getState()
      .markFeaturesNotRun(PROJECT_ANALYSIS_FEATURES, { key: "starting" });

    try {
      await client.start({
        runtimeProfile: profileForServerVersion(
          runtimeProfileForSettings(runtimeProfile, settings),
          runtimeProfile.version,
        ),
        clientInfo: { name: "Oleafly" },
      });
    } catch (error) {
      if (
        this.operationIsCurrent(operation, desired) &&
        this.runtime === runtime &&
        !runtime.expectedStop
      ) {
        runtime.failed = true;
        if (isLanguageServiceSetupRequiredError(error)) {
          this.publishSetupRequired(
            kind,
            safeLanguageServiceFailure(error),
            { key: "setupRequiredBeforeAnalysis" },
          );
        } else {
          this.logServerFailure(runtime, normalizeAnalysisFailure(error).message);
          this.publishUnavailable(safeLanguageServiceFailure(error), {
            key: "startFailed",
          });
        }
      }
      await this.teardownRuntime(runtime);
      return;
    }

    if (
      !this.operationIsCurrent(operation, desired) ||
      this.runtime !== runtime ||
      !client.workspaceRoot ||
      !client.rootUri
    ) {
      await this.teardownRuntime(runtime);
      return;
    }

    runtime.root = client.workspaceRoot;
    runtime.rootUri = client.rootUri;
    runtime.protocolReady = true;
    this.pushConfiguration(runtime);
    runtime.coordinator = this.createCoordinator(client, this.store);
    runtime.coordinator.activateProject({
      projectId: runtime.projectId,
      projectRevision: desired.revision,
    });
    this.lastIndex = null;
    this.publishLocalDocuments(desired);
    this.publishIndex(desired);
    this.publishSyncing(runtime);
    const synchronized = await this.syncDocuments(
      runtime,
      desired,
      operation,
    );
    if (
      !synchronized ||
      !this.operationIsCurrent(operation, desired) ||
      this.runtime !== runtime
    ) {
      if (
        !this.runtimeOperationIsCurrent(
          runtime,
          operation,
          desired,
        ) &&
        !runtime.failed
      ) {
        await this.teardownRuntime(runtime);
      }
      return;
    }
    this.markRuntimeReady(runtime);
  }

  private syncTargetIsCurrent(
    runtime: ActiveRuntime,
    context: SyncContext,
  ): boolean {
    return this.synchronizationTargetIsCurrent(
      runtime,
      context.operation,
      context.desired,
      context.targetRevision,
      context.targetTexts,
    );
  }

  private wantedSyncDocuments(
    runtime: ActiveRuntime,
    root: string,
    targetTexts: ReadonlyMap<string, string>,
    openPaths: ReadonlySet<string>,
  ): Map<string, WantedDocument> {
    const wanted = new Map<string, WantedDocument>();
    for (const [path, text] of targetTexts) {
      if (!openPaths.has(path)) continue;
      const languageId = languageServiceLanguageIdForPath(
        runtime.kind,
        path,
      );
      if (!languageId) continue;
      const uri = fileUriForProjectPath(root, path);
      wanted.set(uri, { path, uri, text, languageId });
    }
    return wanted;
  }

  private async closeRemovedDocuments(
    runtime: ActiveRuntime,
    wanted: ReadonlyMap<string, WantedDocument>,
    context: SyncContext,
  ): Promise<boolean> {
    for (const uri of runtime.documents.keys()) {
      if (wanted.has(uri)) continue;
      if (runtime.client.state === "ready") {
        await runtime.client.closeDocument(uri);
      }
      runtime.documents.delete(uri);
      runtime.coordinator?.untrackDocument(uri);
      if (!this.syncTargetIsCurrent(runtime, context)) return false;
    }
    return true;
  }

  private async openSyncDocument(
    runtime: ActiveRuntime,
    document: WantedDocument,
    context: SyncContext,
    synchronizedUris: Set<string>,
  ): Promise<void> {
    const version = 1;
    runtime.coordinator?.trackDocument(document.uri, version);
    await runtime.client.openDocument(
      {
        uri: document.uri,
        languageId: document.languageId,
        version,
        text: document.text,
      },
      context.targetRevision,
    );
    runtime.documents.set(document.uri, {
      path: document.path,
      uri: document.uri,
      text: document.text,
      version,
    });
    synchronizedUris.add(document.uri);
  }

  private async replaceSyncDocument(
    runtime: ActiveRuntime,
    tracked: { path: string; uri: string; text: string; version: number },
    document: WantedDocument,
    context: SyncContext,
    synchronizedUris: Set<string>,
  ): Promise<void> {
    const expectedVersion = tracked.version + 1;
    runtime.coordinator?.trackDocument(
      document.uri,
      expectedVersion,
    );
    const version = await runtime.client.replaceDocument(
      document.uri,
      document.text,
      context.targetRevision,
    );
    if (version !== expectedVersion) {
      throw new Error(
        "Language-service document version did not advance as expected",
      );
    }
    runtime.documents.set(document.uri, {
      ...tracked,
      text: document.text,
      version,
    });
    synchronizedUris.add(document.uri);
  }

  private async syncWantedDocuments(
    runtime: ActiveRuntime,
    wanted: ReadonlyMap<string, WantedDocument>,
    synchronizedUris: Set<string>,
    context: SyncContext,
  ): Promise<boolean> {
    for (const document of wanted.values()) {
      const tracked = runtime.documents.get(document.uri);
      if (!tracked) {
        await this.openSyncDocument(
          runtime,
          document,
          context,
          synchronizedUris,
        );
      } else {
        if (tracked.text === document.text) continue;
        await this.replaceSyncDocument(
          runtime,
          tracked,
          document,
          context,
          synchronizedUris,
        );
      }
      if (!this.syncTargetIsCurrent(runtime, context)) return false;
    }
    return true;
  }

  private async reportChangedDiskFiles(
    runtime: ActiveRuntime,
    root: string,
    wanted: ReadonlyMap<string, WantedDocument>,
    context: SyncContext,
  ): Promise<boolean> {
    const previous = runtime.syncedTexts;
    runtime.syncedTexts = context.targetTexts;
    const pattern = diskDocumentPattern(runtime.kind);
    if (
      !previous ||
      previous === context.targetTexts ||
      !runtime.client.didChangeWatchedFiles ||
      !pattern
    ) {
      return true;
    }
    const files = context.desired.snapshot.files;
    const changes: FileEvent[] = [];
    for (const [path, text] of context.targetTexts) {
      const before = previous.get(path);
      if (before === undefined || before === text) continue;
      if (files[path]?.dirty === true || !pattern.test(path)) continue;
      const uri = fileUriForProjectPath(root, path);
      if (!wanted.has(uri)) changes.push({ uri, type: 2 });
    }
    if (changes.length === 0) return true;
    await this.tellServerFilesChanged(runtime, changes);
    return this.syncTargetIsCurrent(runtime, context);
  }

  private async tellServerFilesChanged(
    runtime: ActiveRuntime,
    changes: FileEvent[],
  ): Promise<void> {
    const didChangeWatchedFiles = runtime.client.didChangeWatchedFiles;
    if (!didChangeWatchedFiles || changes.length === 0) return;
    for (const change of changes) {
      runtime.diskRecheckFiles.set(change.uri, change);
    }
    if (runtime.diskRecheckHandle === null || runtime.diskRecheckStep > 0) {
      this.clearTimers(runtime, "diskRecheckHandle");
      this.armDiskRecheck(runtime, 0);
    }
    await didChangeWatchedFiles.call(runtime.client, { changes });
  }

  private armDiskRecheck(runtime: ActiveRuntime, step: number): void {
    runtime.diskRecheckStep = step;
    runtime.diskRecheckHandle = this.scheduler.setTimeout(
      () => this.recheckDiskFiles(runtime),
      TEXLAB_WATCHER_RECHECK_MS[step] -
        (step === 0 ? 0 : TEXLAB_WATCHER_RECHECK_MS[step - 1]),
    );
  }

  private recheckDiskFiles(runtime: ActiveRuntime): void {
    runtime.diskRecheckHandle = null;
    const files = runtime.diskRecheckFiles;
    for (const uri of files.keys()) {
      if (runtime.documents.has(uri)) files.delete(uri);
    }
    const didChangeWatchedFiles = runtime.client.didChangeWatchedFiles;
    if (
      this.disposed ||
      !didChangeWatchedFiles ||
      !this.runtimeAcceptsRequests(runtime) ||
      files.size === 0
    ) {
      files.clear();
      return;
    }
    const changes = [...files.values()];
    const step = runtime.diskRecheckStep + 1;
    if (step < TEXLAB_WATCHER_RECHECK_MS.length) {
      this.armDiskRecheck(runtime, step);
    } else {
      files.clear();
    }
    void didChangeWatchedFiles
      .call(runtime.client, { changes })
      .catch((error: unknown) =>
        logError(
          `language service ${runtime.kind} could not report changed files again`,
          error,
        ),
      );
  }

  private async syncDocuments(
    runtime: ActiveRuntime,
    desired: DesiredProject,
    operation: number,
  ): Promise<boolean> {
    const targetRevision = desired.revision;
    const targetTexts = desired.effectiveTexts;
    const context: SyncContext = {
      operation,
      desired,
      targetRevision,
      targetTexts,
    };
    const root = runtime.root;
    if (!root || !this.syncTargetIsCurrent(runtime, context)) return false;
    const wanted = this.wantedSyncDocuments(
      runtime,
      root,
      targetTexts,
      languageServiceOpenPaths(desired.snapshot),
    );
    const synchronizedUris = new Set<string>();

    if (!(await this.closeRemovedDocuments(runtime, wanted, context))) {
      return false;
    }
    if (!(await this.reportChangedDiskFiles(runtime, root, wanted, context))) {
      return false;
    }
    if (
      !(await this.syncWantedDocuments(
        runtime,
        wanted,
        synchronizedUris,
        context,
      ))
    ) {
      return false;
    }
    if (runtime.projectRevision !== targetRevision) {
      for (const uri of wanted.keys()) {
        if (synchronizedUris.has(uri)) continue;
        runtime.client.acknowledgeDocumentRevision(
          uri,
          targetRevision,
        );
      }
    }
    runtime.projectRevision = targetRevision;
    return this.syncTargetIsCurrent(runtime, context);
  }

  private publishLocalDocuments(desired: DesiredProject): void {
    const wanted = new Set<string>();
    for (const [path, text] of desired.effectiveTexts) {
      const reason = localOnlyReason(desired.snapshot.engineId, path);
      if (!reason) continue;
      wanted.add(path);
      const prior = this.localDocuments.get(path);
      const next = {
        uri: localDocumentUri(desired.projectId, path),
        text,
        version:
          prior && prior.text !== text ? prior.version + 1 : prior?.version ?? 1,
      };
      this.localDocuments.set(path, next);
      this.store
        .getState()
        .setLocalDocument(next.uri, next.version, reason);
    }
    for (const [path, document] of this.localDocuments) {
      if (wanted.has(path)) continue;
      this.localDocuments.delete(path);
      this.store.getState().removeDocument(document.uri);
    }
  }

  private publishIndex(desired: DesiredProject): void {
    const index = desired.snapshot.index;
    if (!index) return;
    const identity = this.store.getState().snapshot.identity;
    if (
      identity.projectId !== desired.projectId ||
      identity.projectRevision !== desired.revision
    ) {
      return;
    }
    const building = desired.snapshot.indexBuilding === true;
    if (
      this.lastIndex?.index === index &&
      this.lastIndex.revision === desired.revision &&
      this.lastIndex.generation ===
        identity.languageServiceGeneration &&
      this.lastIndex.building === building
    ) {
      return;
    }
    if (
      this.indexShadow.sync(index, {
        ...(building
          ? {
              partialReason: { key: "indexRebuilding" },
            }
          : {}),
      })
    ) {
      this.lastIndex = {
        index,
        revision: desired.revision,
        generation: identity.languageServiceGeneration,
        building,
      };
    }
  }

  private operationIsCurrent(
    operation: number,
    desired: DesiredProject,
  ): boolean {
    return (
      !this.disposed &&
      operation === this.operationToken &&
      this.desired === desired
    );
  }

  private runtimeOperationIsCurrent(
    runtime: ActiveRuntime,
    operation: number,
    desired: DesiredProject,
  ): boolean {
    return (
      this.operationIsCurrent(operation, desired) &&
      this.runtime === runtime &&
      !runtime.expectedStop &&
      !runtime.failed &&
      runtime.client.state === "ready"
    );
  }

  private synchronizationTargetIsCurrent(
    runtime: ActiveRuntime,
    operation: number,
    desired: DesiredProject,
    targetRevision: number,
    targetTexts: ReadonlyMap<string, string>,
  ): boolean {
    return (
      this.runtimeOperationIsCurrent(runtime, operation, desired) &&
      desired.revision === targetRevision &&
      desired.effectiveTexts === targetTexts
    );
  }

  private suspendInteractive(runtime: ActiveRuntime): void {
    runtime.deactivateInteractive?.();
    runtime.deactivateInteractive = null;
  }

  private publishSyncing(runtime: ActiveRuntime): void {
    this.suspendInteractive(runtime);
    this.store.getState().setLanguageService({
      kind: runtime.kind,
      readiness: "syncing",
      capabilities: capabilitiesFor(runtime.client),
      failure: null,
      reason: { key: "initializedAndSynchronizing" },
      restartAttempt: this.restartAttempts,
    });
  }

  private markRuntimeReady(runtime: ActiveRuntime): void {
    if (runtime !== this.runtime || runtime.expectedStop) return;
    runtime.ready = true;
    runtime.failed = false;
    runtime.deactivateInteractive?.();
    runtime.deactivateInteractive = null;
    if (runtime.client instanceof LanguageServiceClient) {
      runtime.deactivateInteractive =
        activateInteractiveLanguageService({
          owner: runtime,
          projectId: runtime.projectId,
          projectRevision: runtime.projectRevision,
          kind: runtime.kind,
          positionEncoding: runtime.client.positionEncoding,
          client: runtime.client,
          documentForPath: (path) => {
            const normalizedPath = path.replaceAll("\\", "/");
            for (const document of runtime.documents.values()) {
              if (
                document.path.replaceAll("\\", "/") === normalizedPath
              ) {
                return { ...document };
              }
            }
            return null;
          },
        });
    }
    this.store.getState().setLanguageService({
      kind: runtime.kind,
      readiness: "ready",
      capabilities: capabilitiesFor(runtime.client),
      failure: null,
      reason: { key: "synchronizedAndReady" },
      restartAttempt: this.restartAttempts,
    });
    this.scheduleLanguageServiceIntelligence(runtime);
    this.pinMainDocument(runtime);
    this.flushPendingSaves();
    if (runtime.stableHandle !== null) {
      this.scheduler.clearTimeout(runtime.stableHandle);
    }
    runtime.stableHandle = this.scheduler.setTimeout(() => {
      if (
        runtime !== this.runtime ||
        runtime.expectedStop ||
        runtime.failed ||
        !runtime.ready
      ) {
        return;
      }
      runtime.stableHandle = null;
      this.restartAttempts = 0;
      this.store.getState().setLanguageService({
        restartAttempt: 0,
      });
    }, this.restartStableWindowMs);
    this.scheduleRestCheck(runtime);
  }

  private scheduleRestCheck(
    runtime: ActiveRuntime,
    delayMs = REST_CHECK_MS,
  ): void {
    if (!runtime.client.quietFor || !runtime.client.letGoAfter) return;
    this.clearTimers(runtime, "restHandle");
    runtime.restHandle = this.scheduler.setTimeout(() => {
      runtime.restHandle = null;
      void this.restIfQuiet(runtime);
    }, delayMs);
  }

  private mayRest(runtime: ActiveRuntime): boolean {
    return (
      !this.disposed &&
      runtime === this.runtime &&
      !runtime.expectedStop &&
      !runtime.failed
    );
  }

  private async restIfQuiet(runtime: ActiveRuntime): Promise<void> {
    if (!this.mayRest(runtime)) return;
    const quiet = () => runtime.client.quietFor?.() ?? 0;
    const limit =
      runtime.ready && quiet() >= REST_CHECK_MS
        ? await Promise.resolve(runtime.client.letGoAfter?.()).catch(() => null)
        : null;
    if (!this.mayRest(runtime)) return;
    if (limit === null || limit === undefined || !runtime.ready) {
      this.scheduleRestCheck(runtime);
      return;
    }
    const left = limit - quiet();
    if (left > 0) {
      this.scheduleRestCheck(runtime, Math.min(left, REST_CHECK_MS));
      return;
    }
    this.work = this.work.then(() => this.rest(runtime, limit));
  }

  private async rest(runtime: ActiveRuntime, limit: number): Promise<void> {
    if (!this.mayRest(runtime) || !runtime.ready) return;
    if ((runtime.client.quietFor?.() ?? 0) < limit) {
      this.scheduleRestCheck(runtime);
      return;
    }
    this.resting = true;
    restInteractiveLanguageService(runtime, () => this.wake());
    try {
      await this.teardownRuntime(runtime);
    } catch {
      if (this.runtime?.cleanupFailed) {
        this.publishUnavailable(
          safeCleanupFailure(),
          LANGUAGE_SERVICE_DISPOSE_ANALYSIS_REASON,
        );
      }
      return;
    }
    void logInfo(
      `language service ${runtime.kind}`,
      `stopped after ${Math.round(limit / 1000)} quiet seconds to free its memory. It starts again when the editor is used.`,
    );
  }

  private wake(): void {
    if (this.disposed || !this.desired || !this.resting) return;
    this.resting = false;
    this.enqueueReconcile(this.operationToken);
  }

  private runtimeKey(
    projectId: string,
    kind: LanguageServiceKind,
    snapshot: LanguageServiceProjectSnapshot,
  ): string {
    return [
      projectId,
      kind,
      languageServiceStartupKey(kind, this.settingsSource.get()),
      kind === "tinymist"
        ? `typst:${typstLineFor(snapshot)}:${typstPackagesFor(snapshot)}`
        : "",
    ].join("\0");
  }

  private runtimeAcceptsRequests(runtime: ActiveRuntime): boolean {
    return (
      runtime === this.runtime &&
      !runtime.expectedStop &&
      !runtime.failed &&
      runtime.protocolReady &&
      runtime.client.state === "ready"
    );
  }

  private applySettings(): void {
    if (this.disposed) return;
    const runtime = this.runtime;
    const desired = this.desired;
    if (!runtime || runtime.expectedStop || !desired) return;
    if (
      runtime.projectId === desired.projectId &&
      runtime.key !==
        this.runtimeKey(runtime.projectId, runtime.kind, desired.snapshot)
    ) {
      this.enqueueReconcile(++this.operationToken);
      return;
    }
    this.pushConfiguration(runtime);
  }

  private pushConfiguration(runtime: ActiveRuntime): void {
    const changeConfiguration = runtime.client.changeConfiguration;
    if (
      !runtime.profile ||
      !changeConfiguration ||
      !this.runtimeAcceptsRequests(runtime)
    ) {
      return;
    }
    const configuration = liveConfiguration(
      runtime.profile,
      this.settingsSource.get(),
    );
    const key = configurationKey(configuration);
    if (configuration === null || key === runtime.configurationKey) return;
    runtime.configurationKey = key;
    void changeConfiguration
      .call(runtime.client, configuration)
      .catch(() => {
        if (runtime.configurationKey === key) {
          runtime.configurationKey = null;
        }
      });
  }

  private pinMainDocument(runtime: ActiveRuntime): void {
    const executeCommand = runtime.client.executeCommand;
    if (
      runtime.kind !== "tinymist" ||
      !runtime.root ||
      !executeCommand ||
      !runtime.client.supportsCommand?.(TINYMIST_PIN_MAIN_COMMAND) ||
      !this.runtimeAcceptsRequests(runtime)
    ) {
      return;
    }
    const mainDoc = typstMainDocument(this.desired?.snapshot.mainDoc);
    const target = mainDoc ? absoluteProjectPath(runtime.root, mainDoc) : null;
    if (runtime.pinnedMain === target) return;
    if (runtime.pinnedMain === undefined && target === null) {
      runtime.pinnedMain = null;
      return;
    }
    runtime.pinnedMain = target;
    void executeCommand
      .call(
        runtime.client,
        { command: TINYMIST_PIN_MAIN_COMMAND, arguments: [target] },
        { timeoutMs: LANGUAGE_SERVICE_COMMAND_TIMEOUT_MS },
      )
      .catch(() => {
        if (runtime.pinnedMain === target) runtime.pinnedMain = undefined;
      });
  }

  private forwardSaves(paths: readonly string[]): void {
    for (const path of paths) this.pendingSaves.add(path);
    this.flushPendingSaves();
  }

  private flushPendingSaves(): void {
    const runtime = this.runtime;
    const saveDocument = runtime?.client.saveDocument;
    const didChangeWatchedFiles = runtime?.client.didChangeWatchedFiles;
    if (
      !runtime?.ready ||
      !runtime.root ||
      (!saveDocument && !didChangeWatchedFiles) ||
      !this.runtimeAcceptsRequests(runtime)
    ) {
      return;
    }
    const files = this.desired?.snapshot.files ?? {};
    const changes: FileEvent[] = [];
    for (const path of this.pendingSaves) {
      const file = files[path];
      const uri = fileUriForProjectPath(runtime.root, path);
      const tracked = runtime.documents.get(uri);
      if (!file || file.dirty === true || !tracked) {
        this.pendingSaves.delete(path);
        if (
          file &&
          file.dirty !== true &&
          diskDocumentPattern(runtime.kind)?.test(path)
        ) {
          changes.push({ uri, type: 2 });
        }
        continue;
      }
      if (tracked.text !== file.content) continue;
      this.pendingSaves.delete(path);
      void saveDocument?.call(runtime.client, tracked.uri).catch(() => {});
    }
    void this.tellServerFilesChanged(runtime, changes).catch((error: unknown) =>
      logError(
        `language service ${runtime.kind} could not report saved files`,
        error,
      ),
    );
  }

  private scheduleLanguageServiceIntelligence(
    runtime: ActiveRuntime,
  ): void {
    const desired = this.desired;
    const requestWorkspaceSymbols =
      runtime.client.requestWorkspaceSymbols;
    if (
      runtime !== this.runtime ||
      runtime.expectedStop ||
      !runtime.ready ||
      desired?.projectId !== runtime.projectId ||
      desired?.revision !== runtime.projectRevision ||
      !runtime.root ||
      !requestWorkspaceSymbols ||
      !runtime.client.supports("workspaceSymbols")
    ) {
      return;
    }
    const identity =
      useIndexStore.getState().intelligenceState.identity;
    if (identity?.projectId !== runtime.projectId) {
      return;
    }
    const identityKey = [
      identity.projectId,
      identity.projectRevision,
      identity.requestGeneration,
      runtime.projectRevision,
      runtime.client.generation,
    ].join("\0");
    if (runtime.intelligenceIdentityKey === identityKey) return;
    runtime.intelligenceIdentityKey = identityKey;
    if (runtime.intelligenceHandle !== null) {
      this.scheduler.clearTimeout(runtime.intelligenceHandle);
    }
    runtime.intelligenceHandle = this.scheduler.setTimeout(() => {
      runtime.intelligenceHandle = null;
      void this.mergeLanguageServiceIntelligence(
        runtime,
        desired,
        identity,
        identityKey,
      );
    }, LANGUAGE_SERVICE_INTELLIGENCE_DELAY_MS);
  }

  private async mergeLanguageServiceIntelligence(
    runtime: ActiveRuntime,
    desired: DesiredProject,
    identity: ProjectIntelligenceIdentity,
    identityKey: string,
  ): Promise<void> {
    const requestWorkspaceSymbols =
      runtime.client.requestWorkspaceSymbols;
    if (
      !requestWorkspaceSymbols ||
      runtime !== this.runtime ||
      runtime.expectedStop ||
      !runtime.ready ||
      this.desired !== desired ||
      desired.revision !== runtime.projectRevision ||
      !runtime.root
    ) {
      return;
    }
    try {
      const symbols = await requestWorkspaceSymbols.call(
        runtime.client,
        { query: "" },
        {
          projectRevision: runtime.projectRevision,
          timeoutMs: LANGUAGE_SERVICE_INTELLIGENCE_TIMEOUT_MS,
        },
      );
      const latestIdentity =
        useIndexStore.getState().intelligenceState.identity;
      if (
        runtime !== this.runtime ||
        runtime.expectedStop ||
        !runtime.ready ||
        this.desired !== desired ||
        desired.revision !== runtime.projectRevision ||
        latestIdentity?.projectId !== identity.projectId ||
        latestIdentity?.projectRevision !==
          identity.projectRevision ||
        latestIdentity?.requestGeneration !==
          identity.requestGeneration
      ) {
        return;
      }
      useIndexStore.getState().mergeLanguageService(
        languageServiceContribution({
          identity,
          provider: runtime.kind,
          workspaceRoot: runtime.root,
          texts: desired.effectiveTexts,
          positionEncoding: runtime.client.positionEncoding,
          symbols,
        }),
      );
    } catch {
      if (runtime.intelligenceIdentityKey === identityKey) {
        runtime.intelligenceIdentityKey = null;
      }
    }
  }

  private handleClientEvent(
    runtime: ActiveRuntime,
    event: LanguageServiceClientEvent,
  ): void {
    if (event.type === "log" && event.stream === "stderr") {
      runtime.stderrTail = `${runtime.stderrTail}${event.message}`.slice(-STDERR_TAIL_CHARS);
      return;
    }
    if (
      event.type !== "status" ||
      runtime !== this.runtime ||
      runtime.expectedStop ||
      event.generation !== runtime.client.generation ||
      !runtime.protocolReady
    ) {
      return;
    }
    if (event.state !== "exited" && event.state !== "error") return;
    if (runtime.failed || runtime.restartHandle !== null) return;
    runtime.failed = true;
    runtime.ready = false;
    runtime.deactivateInteractive?.();
    runtime.deactivateInteractive = null;
    this.clearTimers(
      runtime,
      "stableHandle",
      "intelligenceHandle",
      "restHandle",
      "diskRecheckHandle",
    );
    const failure = normalizeAnalysisFailure(
      event.error ?? analysisReasonError({ key: "processExited" }),
    );
    this.logServerFailure(runtime, failure.message);
    if (this.restartAttempts >= this.maxRestartAttempts) {
      this.publishUnavailable(
        { ...failure, retryable: false },
        { key: "restartStopped" },
      );
      return;
    }

    const attempt = ++this.restartAttempts;
    const delay = Math.min(
      this.restartMaxDelayMs,
      this.restartBaseDelayMs * 2 ** (attempt - 1),
    );
    this.store.getState().setLanguageService({
      kind: runtime.kind,
      readiness: "restarting",
      capabilities: null,
      failure,
      reason: { key: "exitedRestartScheduled", params: { attempt } },
      restartAttempt: attempt,
    });
    runtime.restartHandle = this.scheduler.setTimeout(() => {
      if (
        runtime !== this.runtime ||
        runtime.expectedStop ||
        this.disposed
      ) {
        return;
      }
      runtime.restartHandle = null;
      this.forcedRestartToken = runtime.token;
      const operation = ++this.operationToken;
      this.enqueueReconcile(operation);
    }, delay);
  }

  private async teardownRuntime(
    runtime: ActiveRuntime | null,
  ): Promise<void> {
    if (!runtime) return;
    runtime.cleanupFailed = false;
    runtime.expectedStop = true;
    this.clearTimers(runtime, ...RUNTIME_TIMERS);
    runtime.unsubscribe();
    runtime.deactivateInteractive?.();
    runtime.deactivateInteractive = null;
    runtime.coordinator?.dispose();
    runtime.coordinator = null;
    if (runtime.client.state === "ready") {
      for (const uri of runtime.documents.keys()) {
        try {
          await runtime.client.closeDocument(uri);
        } catch {
          // Continue closing the remaining documents and stop the process.
        }
      }
    }
    runtime.documents.clear();
    let stopFailure: unknown = null;
    try {
      await runtime.client.stop();
    } catch {
      try {
        await runtime.client.stop();
      } catch (error) {
        stopFailure = error;
      }
    }
    if (stopFailure) {
      runtime.cleanupFailed = true;
      throw stopFailure;
    }
    if (this.runtime === runtime) this.runtime = null;
  }

  private detachRuntime(runtime: ActiveRuntime | null): void {
    if (!runtime || runtime.expectedStop) return;
    runtime.expectedStop = true;
    this.clearTimers(runtime, ...RUNTIME_TIMERS);
    runtime.unsubscribe();
    runtime.deactivateInteractive?.();
    runtime.deactivateInteractive = null;
    runtime.coordinator?.dispose();
    runtime.coordinator = null;
  }

  private clearTimers(
    runtime: ActiveRuntime,
    ...timers: readonly RuntimeTimer[]
  ): void {
    for (const timer of timers) {
      if (runtime[timer] === null) continue;
      this.scheduler.clearTimeout(runtime[timer]);
      runtime[timer] = null;
    }
  }

  private cancelRestart(): void {
    const runtime = this.runtime;
    if (runtime?.restartHandle !== null && runtime?.restartHandle !== undefined) {
      this.scheduler.clearTimeout(runtime.restartHandle);
      runtime.restartHandle = null;
    }
    this.forcedRestartToken = null;
  }

  private publishLocalOnly(reason: AnalysisReason): void {
    this.store.getState().setLanguageService({
      kind: null,
      readiness: "local_only",
      capabilities: null,
      failure: null,
      reason,
      restartAttempt: 0,
    });
    this.store
      .getState()
      .markFeaturesUnsupported(PROJECT_ANALYSIS_FEATURES, reason);
  }

  private publishInstalling(
    kind: LanguageServiceKind,
    reason?: AnalysisReason,
  ): void {
    this.store.getState().setLanguageService({
      kind,
      readiness: "installing",
      capabilities: null,
      failure: null,
      reason: reason ?? { key: "beingInstalled" },
      restartAttempt: 0,
    });
    this.store
      .getState()
      .markFeaturesNotRun(PROJECT_ANALYSIS_FEATURES, { key: "setupRunning" });
  }

  private publishSetupRequired(
    kind: LanguageServiceKind,
    failure: AnalysisFailure,
    reason: AnalysisReason,
  ): void {
    this.store.getState().setLanguageService({
      kind,
      readiness: "setup_required",
      capabilities: null,
      failure,
      reason,
      restartAttempt: 0,
    });
    const featureReason: AnalysisReason = failure.reason ?? {
      text: failure.message,
    };
    this.store
      .getState()
      .markFeaturesUnavailable(PROJECT_ANALYSIS_FEATURES, featureReason, true);
  }

  private publishNotRun(reason: AnalysisReason): void {
    this.store.getState().setLanguageService({
      kind: null,
      readiness: "not_run",
      capabilities: null,
      failure: null,
      reason,
      restartAttempt: 0,
    });
    this.store
      .getState()
      .markFeaturesNotRun(PROJECT_ANALYSIS_FEATURES, reason);
  }

  private logServerFailure(runtime: ActiveRuntime, message: string): void {
    const detail = `${message}\n${runtime.stderrTail}`.trim();
    void logError(`language service ${runtime.kind} stopped`, detail);
  }

  private publishUnavailable(
    failure: AnalysisFailure,
    reason: AnalysisReason,
  ): void {
    this.store.getState().setLanguageService({
      kind: this.runtime?.kind ?? null,
      readiness: "unavailable",
      capabilities: null,
      failure,
      reason,
      restartAttempt: this.restartAttempts,
    });
    const featureReason: AnalysisReason = failure.reason ?? {
      text: failure.message,
    };
    this.store
      .getState()
      .markFeaturesUnavailable(
        PROJECT_ANALYSIS_FEATURES,
        featureReason,
        failure.retryable,
      );
  }
}
