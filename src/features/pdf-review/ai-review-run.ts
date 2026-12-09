import { create } from "zustand";
import { describeError } from "@/lib/app-error";
import { logError } from "@/lib/log";

export interface AiReviewStatus {
  running: boolean;
  model: string | null;
  failure: string | null;
}

export interface AiReviewDone {
  seq: number;
  added: number;
  dropped: number;
}

export type AiReviewStart = "started" | "busy" | "noProvider";

interface AiReviewRunState {
  projectId: string | null;
  status: AiReviewStatus | null;
  done: AiReviewDone | null;
}

export const useAiReviewRun = create<AiReviewRunState>(() => ({ projectId: null, status: null, done: null }));

let current: AbortController | null = null;
let finished = 0;

async function review(projectId: string, run: AbortController) {
  const live = () => current === run && !run.signal.aborted;
  let explain: (error: unknown) => string = describeError;
  try {
    const ai = await import("./ai-review");
    explain = ai.reviewFailure;
    void ai.reviewModelName().then((model) => {
      if (live() && model) useAiReviewRun.setState({ status: { running: true, model, failure: null } });
    });
    const { added, dropped } = await ai.reviewWithAi(projectId, run.signal);
    if (!live()) return;
    finished += 1;
    useAiReviewRun.setState({ status: null, done: { seq: finished, added, dropped } });
  } catch (error) {
    if (!live()) return;
    void logError("review the document with AI", error);
    useAiReviewRun.setState({ status: { running: false, model: null, failure: explain(error) } });
  } finally {
    if (current === run) current = null;
  }
}

export async function startAiReview(projectId: string): Promise<AiReviewStart> {
  if (current) return "busy";
  const run = new AbortController();
  current = run;
  let configured = false;
  try {
    const { ensureAiProviderOrOpenSettings } = await import("@/features/assistant-handoff");
    configured = await ensureAiProviderOrOpenSettings();
  } catch (error) {
    void logError("check the AI provider for a review", error);
  }
  if (!configured || current !== run || run.signal.aborted) {
    if (current === run) current = null;
    return configured ? "started" : "noProvider";
  }
  useAiReviewRun.setState({ projectId, status: { running: true, model: null, failure: null } });
  void review(projectId, run);
  return "started";
}

export function stopAiReview(): void {
  current?.abort();
  current = null;
  useAiReviewRun.setState({ status: null });
}
