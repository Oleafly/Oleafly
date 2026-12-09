import { create } from "zustand";
import type { ResearchTask } from "@/lib/research-tasks";

type ReviewedTask = Pick<ResearchTask, "id" | "executionGeneration" | "recordDir" | "result">;

export function taskRunKey(task: Pick<ResearchTask, "id" | "executionGeneration">): string {
  return `${task.id}:${task.executionGeneration}`;
}

export function downloadedPaper(task: Pick<ResearchTask, "recordDir">, path: string): boolean {
  return task.recordDir !== "" && path.startsWith(`${task.recordDir}/papers/`);
}

export function defaultReviewSelection(task: Pick<ResearchTask, "recordDir" | "result">): string[] {
  return (task.result?.changedFiles ?? []).map((change) => change.path).filter((path) => !downloadedPaper(task, path));
}

type Selections = Readonly<Record<string, readonly string[]>>;

export const useTaskReviewSelection = create<{ selections: Selections; select: (runKey: string, paths: readonly string[]) => void }>(
  (set) => ({
    selections: {},
    select: (runKey, paths) => set((state) => ({ selections: { ...state.selections, [runKey]: [...new Set(paths)] } })),
  }),
);

export function reviewSelectionOf(selections: Selections, task: ReviewedTask): readonly string[] {
  return selections[taskRunKey(task)] ?? defaultReviewSelection(task);
}
