import type { JsonRpcMessage } from "./json-rpc";

export type LanguageServiceKind = "texlab" | "tinymist";

export interface LanguageServiceSession {
  session: string;
  kind: LanguageServiceKind;
  generation: number;
}

export interface LanguageServiceRuntimeSession
  extends LanguageServiceSession {
  projectId: string;
  workspaceRoot: string;
}

export interface LanguageServiceStartOptions {
  kind: LanguageServiceKind;
  projectId: string;
}

export type LanguageServiceInstallState =
  | "installed"
  | "already_installed";

export type LanguageServiceInstallStatusState =
  | "installed"
  | "missing"
  | "installing"
  | "failed";

export interface LanguageServiceInstallResult {
  kind: LanguageServiceKind;
  version: string;
  state: LanguageServiceInstallState;
}

export interface LanguageServiceInstallStatus {
  kind: LanguageServiceKind;
  version: string;
  state: LanguageServiceInstallStatusState;
  message?: string;
  external?: true;
}

export type LanguageServiceTransportState =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "exited"
  | "error";

export interface LanguageServiceTransportStatus {
  state: LanguageServiceTransportState;
  session: LanguageServiceRuntimeSession | null;
  error?: string;
  letGoAfterMs?: number;
}

interface TaggedTransportEvent extends LanguageServiceSession {
  sequence: number;
}

export interface LanguageServiceMessageEvent extends TaggedTransportEvent {
  type: "message";
  message: unknown;
}

export interface LanguageServiceErrorEvent extends TaggedTransportEvent {
  type: "error";
  error: string;
}

export interface LanguageServiceExitEvent extends TaggedTransportEvent {
  type: "exit";
  code: number | null;
  signal: number | null;
}

export interface LanguageServiceLogEvent extends TaggedTransportEvent {
  type: "log";
  stream: "stdout" | "stderr";
  message: string;
}

export type LanguageServiceTransportEvent =
  | LanguageServiceMessageEvent
  | LanguageServiceErrorEvent
  | LanguageServiceExitEvent
  | LanguageServiceLogEvent;

export type LanguageServiceEventSink = (
  event: LanguageServiceTransportEvent,
) => void;

export interface LanguageServiceTransport {
  status(): LanguageServiceTransportStatus;
  start(
    options: LanguageServiceStartOptions,
    sink: LanguageServiceEventSink,
  ): Promise<LanguageServiceRuntimeSession>;
  send(
    session: LanguageServiceSession,
    message: JsonRpcMessage,
  ): Promise<void>;
  refreshStatus(
    session: LanguageServiceSession,
  ): Promise<LanguageServiceTransportStatus>;
  stop(session: LanguageServiceSession): Promise<void>;
  cleanup(): Promise<void>;
  install?(
    kind: LanguageServiceKind,
    projectId?: string,
  ): Promise<LanguageServiceInstallResult>;
  installStatus?(
    kind: LanguageServiceKind,
    projectId?: string,
  ): Promise<LanguageServiceInstallStatus>;
}
