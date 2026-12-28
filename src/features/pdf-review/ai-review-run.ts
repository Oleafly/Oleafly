import { create } from "zustand";
import { describeError } from "@/lib/app-error";
import { countUse, trackEvent } from "@/lib/app-usage";
import { logError } from "@/lib/log";
import { useFilesStore } from "@/store/files";

export interface AiReviewStatus {
  running: boolean;
  model: string | null;
  failure: string | null;
  files: number;
  findings: number;
}

export interface AiReviewDone {
  seq: number;
  added: number;
  dropped: number;
  files: number;
  total: number;
  model: string | null;
}

export type AiReviewStart = "started" | "busy" | "noProvider";

interface AiReviewRunState {
  projectId: string | null;
  status: AiReviewStatus | null;
  done: AiReviewDone | null;
}

const STARTING: AiReviewStatus = { running: true, model: null, failure: null, files: 0, findings: 0 };

export const useAiReviewRun = create<AiReviewRunState>(() => ({ projectId: null, status: null, done: null }));

let current: AbortController | null = null;
let finished = 0;

async function review(projectId: string, run: AbortController) {
  const live = () => current === run && !run.signal.aborted;
  let status = STARTING;
  const show = (next: Partial<AiReviewStatus>) => {
    status = { ...status, ...next };
    if (live()) useAiReviewRun.setState({ status });
  };
  let explain: (error: unknown) => string = describeError;
  try {
    const ai = await import("./ai-review");
    explain = ai.reviewFailure;
    void ai.reviewModelName().then((model) => {
      if (model) show({ model });
    });
    const { added, dropped, files, total } = await ai.reviewWithAi(projectId, run.signal, show);
    if (!live()) return;
    countUse("ai.pdf_review");
    trackEvent("ai.pdf_review", "ai", { ok: true, props: { added, files } });
    finished += 1;
    useAiReviewRun.setState({ status: null, done: { seq: finished, added, dropped, files, total, model: status.model } });
  } catch (error) {
    if (!live()) return;
    void logError("review the document with AI", error);
    show({ running: false, failure: explain(error) });
  } finally {
    if (current === run) current = null;
  }
}

export async function startAiReview(projectId: string): Promise<AiReviewStart> {
  if (current) return "busy";
  const run = new AbortController();
  current = run;
  const leave = useFilesStore.subscribe((files, before) => {
    if (current === run && files.projectId !== before.projectId) stopAiReview();
  });
  let configured = false;
  try {
    const { ensureAiProviderOrOpenSettings } = await import("@/features/assistant-handoff");
    configured = await ensureAiProviderOrOpenSettings();
  } catch (error) {
    void logError("check the AI provider for a review", error);
  }
  if (!configured || current !== run || run.signal.aborted) {
    leave();
    if (current === run) current = null;
    return configured ? "started" : "noProvider";
  }
  useAiReviewRun.setState({ projectId, status: STARTING });
  void review(projectId, run).finally(leave);
  return "started";
}

export function stopAiReview(): void {
  current?.abort();
  current = null;
  useAiReviewRun.setState({ status: null });
}
