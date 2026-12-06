import { invoke } from "@tauri-apps/api/core";
import type { PendingOpenRequest } from "@oleafly/backend-port";

export const LEAD_WINDOW_EVENT = "window:lead";
export const OPEN_FILE_EVENT = "window:open-file";
export const WINDOW_CLOSED_EVENT = "window:closed";

export type WindowLaunch =
  | { kind: "project"; projectId: string }
  | { kind: "request"; request: PendingOpenRequest };

export interface WindowClaim {
  granted: boolean;
  window: string | null;
}

export interface OpenedWindow {
  window: string;
  focused: boolean;
}

export const windowClaimProject = (projectId: string) =>
  invoke<WindowClaim>("window_claim_project", { projectId });

export const windowSettleProject = (projectId: string | null) =>
  invoke<void>("window_settle_project", { projectId });

export const windowTakeLaunch = () => invoke<WindowLaunch | null>("window_take_launch");

export const windowLead = () => invoke<string | null>("window_lead");

export interface ForwardedFile {
  projectId: string;
  path: string;
  line: number;
}

export const windowOpenFile = (projectId: string, path: string, line: number) =>
  invoke<boolean>("window_open_file", { projectId, path, line });

export const windowOpenNew = (
  target: { projectId: string } | { request: string; session: number | null } | null = null,
) =>
  invoke<OpenedWindow>("window_open_new", {
    projectId: target && "projectId" in target ? target.projectId : null,
    request: target && "request" in target ? target.request : null,
    session: target && "request" in target ? target.session : null,
  });

export const requestAppQuit = (restart: boolean) => invoke<void>("request_app_quit", { restart });

export const confirmWindowClose = () => invoke<void>("confirm_window_close");
export const windowAnswersClose = () => invoke<void>("window_answers_close");

export const cancelWindowClose = () => invoke<void>("cancel_window_close");
