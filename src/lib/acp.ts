import { i18n } from "@/i18n";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { decodeAppError, errorText } from "@/lib/app-error";

export interface AcpPackageDistribution {
  package: string;
  cmd?: string | null;
  args?: string[];
  nodeMajor?: number | null;
  env?: Record<string, string>;
}
export interface AcpDefinition {
  id: string;
  name: string;
  version: string;
  description: string;
  builtin: boolean;
  distribution: {
    npx?: AcpPackageDistribution | null;
    uvx?: AcpPackageDistribution | null;
    binary?: Record<string, { archive: string; cmd: string; sha256?: string | null; args?: string[] }>;
    command?: { executable: string; args?: string[] } | null;
  };
}
export interface AcpAgentStatus {
  definition: AcpDefinition;
  platform: string;
  installed: boolean;
  executable: string | null;
  installedVersion: string | null;
  managed: boolean;
  canInstall: boolean;
  reason: string | null;
  signInHint: string | null;
  taskUnavailableReason: string | null;
  cli: AcpCliStatus | null;
  bridgeSharedWithCli: boolean;
  programOverride?: string | null;
  cliRequired?: boolean;
  runtime?: AcpAgentRuntimeInfo | null;
}
export interface AcpAuthMethod {
  id: string;
  name: string;
  description: string | null;
  kind?: string | null;
  args?: string[];
  env?: Record<string, string>;
  apiKeyProvider?: string | null;
  terminalCommand?: { command: string; args: string[]; label: string | null } | null;
}
export interface AcpAgentRuntimeInfo {
  protocol: number;
  protocolLabel: string;
  providers: boolean;
  providersSupported: string[];
  steering: boolean;
  sessionList: boolean;
  sessionFork: boolean;
  sessionDelete: boolean;
  logout: boolean;
  authMethods: AcpAuthMethod[];
  checkedAt: number;
  image?: boolean | null;
  models?: { modelId: string; name: string }[] | null;
  readOnly?: boolean | null;
}
export type AcpRejectReason = "not_found" | "is_directory" | "not_executable" | "unsupported_script" | "gui_program" | "interpreter" | "network_path";
export interface AcpRejectedCandidate { path: string; reason: AcpRejectReason }
export interface AcpCliStatus {
  command: string;
  displayName: string;
  path: string | null;
  version: string | null;
  signInCommand: string;
  source?: "auto" | "override" | null;
  rejected?: AcpRejectedCandidate[];
}
export type AcpCheckCode =
  | "ready" | "not_found" | "is_directory" | "unsupported_script" | "not_executable" | "gui_program" | "interpreter"
  | "network_path" | "cli_missing" | "bridge_missing" | "node_missing" | "node_too_old" | "start_failed" | "timeout"
  | "exited" | "not_acp" | "needs_sign_in" | "session_failed";
export interface AcpAgentCheck {
  ok: boolean;
  code: AcpCheckCode;
  detail: string | null;
  program: string | null;
  version: string | null;
  agentName: string | null;
  authMethods?: AcpAuthMethod[];
  signedIn?: boolean;
}
export type AcpReadiness = "ready" | "bridge-missing" | "cli-missing" | "unavailable";
export function acpReadiness(agent: AcpAgentStatus): AcpReadiness {
  if (agent.cliRequired && !agent.cli?.path) return "cli-missing";
  if (agent.installed) return "ready";
  if (agent.cli && !agent.cli.path) return "cli-missing";
  if (agent.canInstall || agent.cli?.path) return "bridge-missing";
  return "unavailable";
}
export function acpUsable(agent: AcpAgentStatus): boolean {
  return acpReadiness(agent) === "ready";
}
const READINESS_LABELS: Record<AcpReadiness, () => string> = {
  ready: () => i18n.t(($) => $.core.acp.readiness.ready),
  "bridge-missing": () => i18n.t(($) => $.core.acp.readiness.bridgeMissing),
  "cli-missing": () => i18n.t(($) => $.core.acp.readiness.cliMissing),
  unavailable: () => i18n.t(($) => $.core.acp.readiness.unavailable),
};
export function acpReadinessLabel(readiness: AcpReadiness): string {
  return READINESS_LABELS[readiness]();
}
export interface AcpRegistryEntry {
  id: string;
  name: string;
  description: string;
  version: string;
  definition: AcpDefinition | null;
  reason: string | null;
  builtinId?: string | null;
}
export type AcpSessionStatus = "connecting" | "auth_required" | "ready" | "running" | "cancelling" | "cancelled" | "disconnected" | "failed";
export interface AcpSession {
  id: string;
  projectId: string;
  projectPath: string;
  agentId: string;
  agentVersion: string | null;
  nativeSessionId: string | null;
  parentSessionId: string | null;
  taskId: string | null;
  title: string;
  status: AcpSessionStatus;
  createdAt: number;
  updatedAt: number;
  turnId: string | null;
  capabilities: {
    loadSession: boolean;
    resume: boolean;
    image: boolean;
    audio: boolean;
    embeddedContext: boolean;
    additionalDirectories: boolean;
    mcpHttp: boolean;
    list?: boolean;
    close?: boolean;
    delete?: boolean;
    fork?: boolean;
    mcpSse?: boolean;
    logout?: boolean;
    providers?: boolean;
    steering?: boolean;
    authStatus?: boolean;
    protocol?: number;
  };
  controls: {
    models: { modelId: string; name: string }[];
    modelId: string | null;
    modelConfigId: string | null;
    options?: AcpConfigOption[];
    modes?: AcpModeOption[];
    modeId?: string | null;
    legacyModels?: boolean;
  };
  authMethods: AcpAuthMethod[];
  error: string | null;
  lastSequence: number;
  startRevision?: string | null;
  startDirty?: boolean | null;
  usage?: AcpSessionUsage | null;
  availableCommands?: AcpCommand[];
  titleLocked?: boolean;
  commits?: AcpTurnCommit[];
  forkedFrom?: string | null;
  permissionProfile?: string | null;
  remote?: { host: string; folder: string } | null;
  routedProvider?: string | null;
  surface?: string;
  messageCount?: number;
  launch?: AcpLaunchState | null;
}
export interface AcpLaunchState { autoCompactTokens: number | null; autoCompactSupported: boolean; pending: boolean }
export interface AcpLaunchOptions { autoCompactTokens: number | null }
export interface AcpModelCatalog {
  agentId: string;
  models: { modelId: string; name: string }[];
  options: AcpConfigOption[];
  checkedAt: number | null;
  error: string | null;
}
export type AcpInstallSource = "npm" | "homebrew" | "native" | "unknown";
export interface AcpAgentUpdate { agentId: string; installed: string | null; latest: string | null; source: AcpInstallSource; command: string | null; oneClick: boolean }
export interface AcpAgentUpdateResult { agentId: string; before: string | null; after: string | null; changed: boolean; error: string | null }
export interface AcpSelectChoice { value: string; name: string; description: string | null; group: string | null; blocked: boolean }
export type AcpConfigKind =
  | { type: "select"; currentValue: string | null; options: AcpSelectChoice[] }
  | { type: "boolean"; currentValue: boolean }
  | { type: "unsupported"; rawType: string };
export interface AcpConfigOption { id: string; name: string; description: string | null; category: string | null; kind: AcpConfigKind }
export interface AcpModeOption { id: string; name: string; description: string | null; blocked: boolean }
export type AcpConfigValue = string | { type: "boolean"; value: boolean };
export interface AcpTurnTokens {
  inputTokens?: number | null;
  outputTokens?: number | null;
  thoughtTokens?: number | null;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
  totalTokens?: number | null;
}
export interface AcpRateLimitWindow {
  id: string;
  status: string;
  utilization?: number | null;
  resetsAt?: number | null;
  overageStatus?: string | null;
  usingOverage?: boolean | null;
}
export interface AcpAuthStatus { kind: string; label: string; detail?: string | null; plan?: string | null }
export interface AcpSessionUsage {
  contextUsed?: number | null;
  contextSize?: number | null;
  costAmount?: number | null;
  costCurrency?: string | null;
  lastTurn?: AcpTurnTokens | null;
  sessionTokens?: AcpTurnTokens | null;
  modelUsage?: { model: string; tokens: AcpTurnTokens }[];
  rateLimits?: AcpRateLimitWindow[];
  auth?: AcpAuthStatus | null;
  planMarkdown?: string | null;
  planMarkdownAt?: number | null;
  model?: string | null;
  updatedAt?: number;
}
export interface AcpCommand { name: string; description: string; hint: string | null }
export interface AcpTurnCommit { turnId: string; commit: string; paths: string[]; message: string; createdAt: number }
export type AcpFieldKind =
  | { type: "string"; minLength: number | null; maxLength: number | null; format: string | null }
  | { type: "number"; integer: boolean; minimum: number | null; maximum: number | null }
  | { type: "boolean" }
  | { type: "choice"; options: [string, string][]; multiple: boolean };
export interface AcpElicitationField {
  name: string;
  title: string | null;
  description: string | null;
  kind: AcpFieldKind;
  required: boolean;
  default: unknown;
  secret: boolean;
}
export interface AcpElicitation {
  id: string;
  mode: "form" | "url";
  message: string;
  url: string | null;
  fields: AcpElicitationField[];
  sessionId: string | null;
  toolCallId: string | null;
  expiresAt: number;
}
export interface AcpPermission {
  id: string;
  sessionId: string;
  turnId: string;
  title: string;
  toolCallId: string | null;
  options: { optionId: string; name: string; kind: string }[];
  expiresAt: number;
  /** The ACP tool kind (for example "edit"), when reported. */
  kind?: string | null;
  locations?: string[];
  diffs?: AcpPermissionDiff[];
  grant?: { folder: string; write: boolean };
}
export interface AcpPermissionDiff { path: string; oldText: string | null; newText: string | null; truncated: boolean }
export interface AcpSnapshot { session: AcpSession; permissions: AcpPermission[]; elicitations?: AcpElicitation[] }
export interface AcpEvent {
  sessionId: string;
  projectId: string;
  agentId: string;
  modelId: string | null;
  taskId: string | null;
  turnId: string | null;
  sequence: number;
  timestamp: number;
  kind: string;
  data: Record<string, unknown>;
}
export interface AcpEventPage { events: AcpEvent[]; hasMore: boolean }
export interface AcpImage { mimeType: string; data: string }
export type AcpPromptFile = { kind: "stored"; sha256: string; name: string; mime: string } | { kind: "project"; path: string };
export interface AcpPromptInput {
  text: string;
  images: AcpImage[];
  files: AcpPromptFile[];
  selections: { path: string | null; text: string }[];
  skillId: string | null;
}
export interface AcpSessionPage { sessions: AcpSession[]; hasMore: boolean }
export interface AcpAgentSessionInfo { nativeSessionId: string; title: string | null; updatedAt: string | null; cwd: string; imported: boolean }
export interface AcpAgentSessionPage { sessions: AcpAgentSessionInfo[]; nextCursor: string | null }
export interface AcpDeleteOutcome { agentDeleted: boolean; agentError: string | null }
export interface AcpTerminalSignIn { title: string; program: string; args: string[]; env: Record<string, string> }
export type AcpSteerOutcome = "injected" | "promptRequired";
export interface AcpPreferences {
  experimentalV2: boolean;
  experimentalProviders: boolean;
  inactivityMinutes: number;
  lowerAgentPriority?: boolean;
  hiddenAgents?: string[];
  agentOrder?: string[];
  checkAgentUpdates?: boolean;
}
export interface AcpRememberedChoice { value: string; name: string }
export interface AcpAgentPreferences {
  effort: AcpRememberedChoice | null;
  mode: AcpRememberedChoice | null;
  provider: string | null;
  loadUserMcpServers?: boolean;
}
export interface AcpProviderChoice { id: string; label: string; apiType: string }
export interface AcpRemoteHermes { host: string; port: number | null; folder: string; command: string; profile: string | null }
export interface AcpHermesSettings {
  mode: "default" | "project" | "remote";
  profile: string | null;
  memory: boolean;
  toolGateway: boolean;
  remote: AcpRemoteHermes | null;
}
export interface AcpHermesStatus {
  mode: "default" | "project" | "remote";
  profile: string | null;
  exists: boolean;
  gateway: "ready" | "starting" | "stopped" | "unknown" | "outdated";
  reason: string | null;
  memory: boolean;
  toolGateway: boolean;
}
export interface AcpSessionSummary {
  projectId: string;
  sessionId: string;
  agentId: string;
  title: string;
  status: AcpSessionStatus;
  updatedAt: number;
  lastSequence: number;
}
export interface AcpBufferRequest { requestId: string; projectId: string; path: string }

export const ACP_START_CANCELLED = "acp.start.cancelled";

function optionalText(text: string | null): string | null {
  return text === null ? null : errorText(text);
}

function decodedStatus(status: AcpAgentStatus): AcpAgentStatus {
  if (!status) return status;
  return { ...status, reason: optionalText(status.reason), signInHint: optionalText(status.signInHint) };
}

function decodedCheck(check: AcpAgentCheck): AcpAgentCheck {
  if (!check) return check;
  return { ...check, detail: optionalText(check.detail) };
}

export const acpCatalog = (probe = false) => invoke<AcpAgentStatus[]>("acp_catalog", { probe })
  .then((statuses) => (Array.isArray(statuses) ? statuses.map(decodedStatus) : statuses));
export const acpRegistrySearch = (query: string) => invoke<AcpRegistryEntry[]>("acp_registry_search", { query });
async function changedCatalog<T>(promise: Promise<T>): Promise<T> {
  const result = await promise;
  window.dispatchEvent(new Event("oleafly:acp-catalog-changed"));
  return result;
}
export const acpRegister = (definitionJson: string) => changedCatalog(invoke<AcpDefinition>("acp_register", { definitionJson }));
export const acpRemoveAgent = (agentId: string) => changedCatalog(invoke<void>("acp_remove_agent", { agentId }));
export const acpInstall = (agentId: string) => changedCatalog(invoke<AcpAgentStatus>("acp_install", { agentId }).then(decodedStatus));
export const acpStart = (projectId: string, agentId: string, surface?: string, slot?: string) =>
  invoke<AcpSnapshot>("acp_start", { projectId, agentId, surface: surface ?? null, slot: slot ?? null });
export const acpCancelStart = (projectId: string, slot?: string) =>
  invoke<boolean>("acp_cancel_start", { projectId, slot: slot ?? null });
export const acpReconnect = (projectId: string, sessionId: string) => invoke<AcpSnapshot>("acp_reconnect", { projectId, sessionId });
export const acpPrompt = (projectId: string, sessionId: string, input: AcpPromptInput) => invoke<AcpSnapshot>("acp_prompt", { projectId, sessionId, input });
export const acpCancel = (projectId: string, sessionId: string) => invoke<void>("acp_cancel", { projectId, sessionId });
export const acpDisconnect = (projectId: string, sessionId: string) => invoke<void>("acp_disconnect", { projectId, sessionId });
export const acpAuthenticate = (projectId: string, sessionId: string, methodId: string, apiKey: string | null = null) => invoke<AcpSnapshot>("acp_authenticate", { projectId, sessionId, methodId, apiKey });
export const acpSetModel = (projectId: string, sessionId: string, modelId: string) => invoke<AcpSnapshot>("acp_set_model", { projectId, sessionId, modelId });
export const acpPermission = (projectId: string, sessionId: string, permissionId: string, optionId: string | null) => invoke<void>("acp_permission", { projectId, sessionId, permissionId, optionId });
export const acpDelegatedPermission = (projectId: string, sessionId: string, parentSessionId: string, permissionId: string, optionId: string | null) => invoke<void>("acp_delegated_permission", { projectId, sessionId, parentSessionId, permissionId, optionId });
export const acpSessionPage = (
  projectId: string,
  options: { surface?: string; query?: string; before?: number; beforeId?: string; limit?: number } = {},
) =>
  invoke<AcpSessionPage>("acp_sessions", {
    projectId, query: options.query ?? null, before: options.before ?? null, beforeId: options.beforeId ?? null, limit: options.limit ?? null,
    surface: options.surface ?? null,
  });
export const acpSessions = (projectId: string) => acpSessionPage(projectId, { limit: 200 }).then((page) => page.sessions);
export const acpSnapshot = (projectId: string, sessionId: string) => invoke<AcpSnapshot>("acp_snapshot", { projectId, sessionId });
export const acpEvents = (projectId: string, sessionId: string, after = 0, limit = 300) => invoke<AcpEventPage>("acp_events", { projectId, sessionId, after, limit });

export const acpCheckAgent = (agentId: string, path: string | null = null) => invoke<AcpAgentCheck>("acp_check_agent", { agentId, path }).then(decodedCheck);
export const acpPickAgentProgram = (agentId: string) => invoke<string | null>("acp_pick_agent_program", { agentId });
export const acpSetAgentProgram = (agentId: string, path: string | null) => changedCatalog(invoke<AcpAgentStatus>("acp_set_agent_program", { agentId, path }).then(decodedStatus));

export const acpSessionExport = (projectId: string, sessionId: string, path: string) => invoke<void>("acp_session_export", { projectId, sessionId, path });
export const acpSessionEventsAll = (projectId: string, sessionId: string) => invoke<AcpEvent[]>("acp_session_events_all", { projectId, sessionId });

export const acpSetConfigOption = (projectId: string, sessionId: string, configId: string, value: AcpConfigValue) => invoke<AcpSnapshot>("acp_set_config_option", { projectId, sessionId, configId, value });
export const acpSetMode = (projectId: string, sessionId: string, modeId: string) => invoke<AcpSnapshot>("acp_set_mode", { projectId, sessionId, modeId });
export const acpSteer = (projectId: string, sessionId: string, text: string) => invoke<AcpSteerOutcome>("acp_steer", { projectId, sessionId, text });
export const acpRefreshPlanUsage = (projectId: string, sessionId: string) => invoke<AcpSnapshot>("acp_refresh_plan_usage", { projectId, sessionId });
export const acpSignInCommand = (projectId: string | null, agentId: string, sessionId: string | null, methodId: string) => invoke<AcpTerminalSignIn>("acp_sign_in_command", { projectId, agentId, sessionId, methodId });
export const acpLogout = (projectId: string, sessionId: string) => invoke<AcpSnapshot>("acp_logout", { projectId, sessionId });
export const acpElicitationRespond = (projectId: string, sessionId: string, elicitationId: string, action: "accept" | "decline" | "cancel", content: Record<string, unknown> | null = null) =>
  invoke<void>("acp_elicitation_respond", { projectId, sessionId, elicitationId, action, content });
export const acpSessionRename = (projectId: string, sessionId: string, title: string) => invoke<AcpSession>("acp_session_rename", { projectId, sessionId, title });
export const acpSessionDelete = (projectId: string, sessionId: string, fromAgent: boolean) => invoke<AcpDeleteOutcome>("acp_session_delete", { projectId, sessionId, fromAgent });
export const acpAgentSessions = (projectId: string, agentId: string, cursor: string | null = null) => invoke<AcpAgentSessionPage>("acp_agent_sessions", { projectId, agentId, cursor });
export const acpSessionImport = (projectId: string, agentId: string, nativeSessionIds: string[]) => invoke<AcpSession[]>("acp_session_import", { projectId, agentId, nativeSessionIds });
export const acpFork = (projectId: string, sessionId: string) => invoke<AcpSnapshot>("acp_fork", { projectId, sessionId });
export const acpCommitTurn = (projectId: string, sessionId: string, turnId: string, message: string, paths: string[]) => invoke<AcpTurnCommit>("acp_commit_turn", { projectId, sessionId, turnId, message, paths });
export const acpPreferences = () => invoke<AcpPreferences>("acp_preferences");
export const acpSetPreferences = (prefs: AcpPreferences) => invoke<AcpPreferences>("acp_set_preferences", { prefs });
export const acpAgentPreferences = (agentId: string) => invoke<AcpAgentPreferences>("acp_agent_preferences", { agentId });
export const acpSetAgentPreference = (
  agentId: string,
  slot: "effort" | "mode" | "provider" | "loadUserMcpServers",
  value: AcpRememberedChoice | string | boolean | null,
) => invoke<AcpAgentPreferences>("acp_set_agent_preference", { agentId, slot, value });
export const acpSetLaunchOptions = (projectId: string, sessionId: string, options: AcpLaunchOptions) =>
  invoke<AcpSnapshot>("acp_set_launch_options", { projectId, sessionId, options });
export const acpRefreshModels = (agentId: string, force: boolean) => invoke<AcpModelCatalog>("acp_refresh_models", { agentId, force });
export const acpAgentUpdates = (force: boolean) => invoke<AcpAgentUpdate[]>("acp_agent_updates", { force });
export const acpUpdateAgent = (agentId: string) => invoke<AcpAgentUpdateResult>("acp_update_agent", { agentId });
export const acpProviderChoices = (agentId: string) => invoke<AcpProviderChoice[]>("acp_provider_choices", { agentId });
export const acpHermesSettings = (projectId: string) => invoke<AcpHermesSettings>("acp_hermes_settings", { projectId });
export const acpSetHermesSettings = (projectId: string, settings: AcpHermesSettings) => invoke<AcpHermesStatus>("acp_set_hermes_settings", { projectId, settings });
export const acpHermesStatus = (projectId: string) => invoke<AcpHermesStatus>("acp_hermes_status", { projectId });
export const acpHermesSetOption = (projectId: string, option: "memory" | "toolGateway", enabled: boolean) => invoke<AcpHermesStatus>("acp_hermes_set_option", { projectId, option, enabled });
export const acpTestRemoteHermes = (projectId: string, remote: AcpRemoteHermes) => invoke<string>("acp_test_remote_hermes", { projectId, remote });
export const acpBufferReply = (requestId: string, content: string | null) => invoke<void>("acp_buffer_reply", { requestId, content });

export const onAcpEvent = (listener: (event: AcpEvent) => void) => listen<AcpEvent>("acp:event", ({ payload }) => listener(payload));
export const onAcpResync = (listener: () => void) => listen("acp:resync", listener);
export const onAcpSession = (listener: (summary: AcpSessionSummary) => void) => listen<AcpSessionSummary>("acp:session", ({ payload }) => listener(payload));
export const onAcpBufferRequest = (listener: (request: AcpBufferRequest) => void) => listen<AcpBufferRequest>("acp:buffer-request", ({ payload }) => listener(payload));

export function acpError(error: unknown): string {
  const message = errorMessage(error);
  if (message === null) return i18n.t(($) => $.core.acp.requestFailed);
  return errorText(message);
}

export function acpStartCancelled(error: unknown): boolean {
  const message = errorMessage(error);
  return message !== null && decodeAppError(message)?.code === ACP_START_CANCELLED;
}

function errorMessage(error: unknown): string | null {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return null;
}

export function acpPromptDelivered(error: unknown): boolean | null {
  if (typeof error === "string") return null;
  if (error && typeof error === "object" && typeof (error as { delivered?: unknown }).delivered === "boolean") {
    return (error as { delivered: boolean }).delivered;
  }
  return null;
}
