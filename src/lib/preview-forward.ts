import { emitTo } from "@tauri-apps/api/event";
import { childWindowLabel } from "@/lib/child-windows";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { previewEnvelope } from "@/lib/preview-protocol";
import type { SynctexForwardHit } from "@/lib/tauri";

export const PREVIEW_FORWARD_EVENT = "preview:forward";
export const FORWARD_HOLD_MS = 10_000;

export interface PreviewForwardJump {
  projectId: string;
  checkpoint: CompileSuccessCheckpoint;
  hit: SynctexForwardHit;
  spot: { word: string; before: string; after: string } | null;
  typst: boolean;
}

type Hold = (jump: PreviewForwardJump) => void;

let here: { projectId: string; hold: Hold } | null = null;

export function sendPreviewForward(jump: PreviewForwardJump): Promise<void> {
  return emitTo(childWindowLabel("preview"), PREVIEW_FORWARD_EVENT, { ...previewEnvelope(jump.projectId), ...jump });
}

export function holdForwardJumps(projectId: string, hold: Hold): () => void {
  const mine = { projectId, hold };
  here = mine;
  return () => {
    if (here === mine) here = null;
  };
}

export function showForwardHere(jump: PreviewForwardJump): boolean {
  if (here?.projectId !== jump.projectId) return false;
  here.hold(jump);
  return true;
}
