import { emitTo } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { childWindowLabel } from "@/lib/child-windows";
import { showPreviewPane } from "@/lib/compile-preview";
import { previewEnvelope } from "@/lib/preview-protocol";
import { PREVIEW_REVEAL_EVENT, PREVIEW_SHOW_EVENT, type PreviewReveal, type PreviewShow } from "@/lib/preview-requests";
import { useFilesStore } from "@/store/files";
import { isPreviewDetached } from "@/store/preview-detached";

const REVEAL_SLACK_MS = 3_000;

export async function showInPreviewWindow(projectId: string, tab: PreviewShow["tab"], focus: boolean): Promise<void> {
  const label = childWindowLabel("preview");
  await emitTo(label, PREVIEW_SHOW_EVENT, { ...previewEnvelope(projectId), tab } satisfies PreviewShow);
  if (focus) await (await WebviewWindow.getByLabel(label))?.setFocus();
}

export async function revealPreview(): Promise<void> {
  const projectId = useFilesStore.getState().projectId;
  if (projectId === null || !isPreviewDetached(projectId)) {
    showPreviewPane();
    return;
  }
  await showInPreviewWindow(projectId, "pdf", true);
}

const answers = new Map<string, (ok: boolean) => void>();

export function revealedInWindow(reveal: unknown, ok: unknown): void {
  if (typeof reveal !== "string") return;
  answers.get(reveal)?.(ok === true);
}

export function revealPageInWindow(projectId: string, page: number, waitMs: number): Promise<boolean> {
  const reveal = globalThis.crypto.randomUUID();
  return new Promise<boolean>((resolve) => {
    const settle = (ok: boolean) => {
      clearTimeout(timer);
      answers.delete(reveal);
      resolve(ok);
    };
    const timer = setTimeout(() => settle(false), waitMs + REVEAL_SLACK_MS);
    answers.set(reveal, settle);
    const request = { ...previewEnvelope(projectId), reveal, page, waitMs } satisfies PreviewReveal;
    emitTo(childWindowLabel("preview"), PREVIEW_REVEAL_EVENT, request).catch(() => settle(false));
  });
}
