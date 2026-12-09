import { emitTo } from "@tauri-apps/api/event";
import { ownerWindowLabel } from "@/lib/child-windows";

export const PREVIEW_PROTOCOL = 3;
export const PREVIEW_COMMAND_EVENT = "preview:command";

export interface PreviewEnvelope {
  v: number;
  projectId: string;
  epoch: string;
  seq: number;
}

const epoch = globalThis.crypto.randomUUID();
let sequence = 0;

export function previewEnvelope(projectId: string): PreviewEnvelope {
  sequence += 1;
  return { v: PREVIEW_PROTOCOL, projectId, epoch, seq: sequence };
}

export function sendToMain<Command extends { action: string }>(projectId: string, command: Command): Promise<void> {
  return emitTo(ownerWindowLabel(), PREVIEW_COMMAND_EVENT, { v: PREVIEW_PROTOCOL, projectId, ...command });
}
