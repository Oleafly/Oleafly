import { create } from "zustand";
import {
  agentTurnPreview,
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
  agentTurnStatus,
  type TurnFilePreview,
  type TurnFileState,
  type TurnRevertSkipReason,
  type TurnStatus,
} from "@/lib/agent-turns";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

export type TurnAction = "undo" | "redo";

export type ChangeKey = `${number}:${string}`;

export interface TurnOutcome {
  action: TurnAction;
  scope: "files" | "changes";
  done: number;
  edited: boolean;
  failedWrites: boolean;
  failed: boolean;
}

export interface TurnReview {
  expanded: boolean;
  buildExpanded: boolean;
  open: number | null;
  states: Record<number, TurnFileState>;
  expired: boolean;
  previews: Record<number, TurnFilePreview>;
  loadingPreview: number | null;
  previewFailed: number | null;
  pending: "all" | number | ChangeKey | null;
  outcome: TurnOutcome | null;
}

export const EMPTY_TURN_REVIEW: TurnReview = {
  expanded: false,
  buildExpanded: false,
  open: null,
  states: {},
  expired: false,
  previews: {},
  loadingPreview: null,
  previewFailed: null,
  pending: null,
  outcome: null,
};

interface TurnReviewState {
  reviews: Record<string, TurnReview>;
  toggleExpanded: (snapshotId: string) => void;
  toggleBuild: (snapshotId: string) => void;
  loadStatus: (projectId: string, snapshotId: string, force?: boolean) => Promise<void>;
  togglePreview: (projectId: string, snapshotId: string, index: number) => Promise<void>;
  run: (
    projectId: string,
    snapshotId: string,
    action: TurnAction,
    indices: number[] | null,
    pending: "all" | number,
  ) => Promise<void>;
  runChange: (projectId: string, snapshotId: string, action: TurnAction, index: number, id: string) => Promise<void>;
  refresh: (projectId: string, snapshotId: string) => Promise<void>;
  reset: () => void;
}

const statusRequests = new Map<string, Promise<void>>();
const loadedStatus = new Set<string>();

export function changeKey(index: number, id: string): ChangeKey {
  return `${index}:${id}`;
}

function patch(
  reviews: Record<string, TurnReview>,
  snapshotId: string,
  change: (review: TurnReview) => Partial<TurnReview>,
): Record<string, TurnReview> {
  const current = reviews[snapshotId] ?? EMPTY_TURN_REVIEW;
  return { ...reviews, [snapshotId]: { ...current, ...change(current) } };
}

function outcomeOf(
  action: TurnAction,
  scope: TurnOutcome["scope"],
  done: number,
  skipped: readonly { reason: TurnRevertSkipReason }[],
): TurnOutcome {
  return {
    action,
    scope,
    done,
    edited: skipped.some((entry) => entry.reason === "edited"),
    failedWrites: skipped.some((entry) => entry.reason === "write_failed"),
    failed: false,
  };
}

function statesAfter(
  states: Record<number, TurnFileState>,
  action: TurnAction,
  reverted: readonly number[],
  skipped: readonly { index: number; reason: TurnRevertSkipReason }[],
): Record<number, TurnFileState> {
  const next = { ...states };
  for (const index of reverted) next[index] = action === "undo" ? "undone" : "applied";
  for (const entry of skipped) if (entry.reason === "edited") next[entry.index] = "edited";
  return next;
}

function statesOf(files: TurnStatus["files"]): Record<number, TurnFileState> {
  return Object.fromEntries(files.map((entry) => [entry.index, entry.state]));
}

export const useTurnReviewStore = create<TurnReviewState>((set, get) => {
  const failedOutcome = (action: TurnAction, scope: TurnOutcome["scope"]): TurnOutcome => ({
    action,
    scope,
    done: 0,
    edited: false,
    failedWrites: false,
    failed: true,
  });

  const refreshPreviews = async (projectId: string, snapshotId: string) => {
    const { open, previews } = get().reviews[snapshotId] ?? EMPTY_TURN_REVIEW;
    const kept = open !== null && previews[open] ? { [open]: previews[open] } : {};
    set((state) => ({ reviews: patch(state.reviews, snapshotId, () => ({ previews: kept })) }));
    if (open === null) return;
    const preview = await agentTurnPreview(projectId, snapshotId, open).catch(() => null);
    if (!preview) return;
    set((state) => ({
      reviews: patch(state.reviews, snapshotId, (review) => ({ previews: { ...review.previews, [open]: preview } })),
    }));
  };

  const mutate = async <T extends { projectState: ProjectStateChanged }>(
    projectId: string,
    snapshotId: string,
    pending: TurnReview["pending"],
    action: TurnAction,
    scope: TurnOutcome["scope"],
    command: (generation: number) => Promise<T>,
    settle: (review: TurnReview, result: T) => Partial<TurnReview>,
  ) => {
    if ((get().reviews[snapshotId] ?? EMPTY_TURN_REVIEW).pending !== null) return;
    set((state) => ({ reviews: patch(state.reviews, snapshotId, () => ({ pending, outcome: null })) }));
    try {
      const result = await useFilesStore.getState().runExternalProjectMutation(projectId, command);
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, (review) => ({ pending: null, ...settle(review, result) })),
      }));
    } catch {
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, () => ({ pending: null, outcome: failedOutcome(action, scope) })),
      }));
    }
    await Promise.all([get().loadStatus(projectId, snapshotId, true), refreshPreviews(projectId, snapshotId)]);
  };

  return {
    reviews: {},
    toggleExpanded: (snapshotId) =>
      set((state) => ({ reviews: patch(state.reviews, snapshotId, (review) => ({ expanded: !review.expanded })) })),
    toggleBuild: (snapshotId) =>
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, (review) => ({ buildExpanded: !review.buildExpanded })),
      })),
    loadStatus: (projectId, snapshotId, force = false) => {
      const inFlight = statusRequests.get(snapshotId);
      if (inFlight && !force) return inFlight;
      if (!force && loadedStatus.has(snapshotId)) return Promise.resolve();
      const request = agentTurnStatus(projectId, snapshotId)
        .then((status) => {
          loadedStatus.add(snapshotId);
          set((state) => ({
            reviews: patch(state.reviews, snapshotId, (review) => ({
              expired: status.expired,
              states: {
                ...review.states,
                ...statesOf(status.files),
              },
            })),
          }));
        })
        .catch(() => {
          // Row states stay "applied"; Undo and Redo re-check the disk anyway.
        })
        .finally(() => {
          if (statusRequests.get(snapshotId) === request) statusRequests.delete(snapshotId);
        });
      statusRequests.set(snapshotId, request);
      return request;
    },
    togglePreview: async (projectId, snapshotId, index) => {
      const current = get().reviews[snapshotId] ?? EMPTY_TURN_REVIEW;
      const closing = current.open === index;
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, () => ({ open: closing ? null : index, previewFailed: null })),
      }));
      if (closing || current.previews[index] || current.loadingPreview === index) return;
      set((state) => ({ reviews: patch(state.reviews, snapshotId, () => ({ loadingPreview: index })) }));
      try {
        const preview = await agentTurnPreview(projectId, snapshotId, index);
        set((state) => ({
          reviews: patch(state.reviews, snapshotId, (review) => ({
            previews: { ...review.previews, [index]: preview },
            loadingPreview: review.loadingPreview === index ? null : review.loadingPreview,
          })),
        }));
      } catch {
        set((state) => ({
          reviews: patch(state.reviews, snapshotId, (review) => ({
            previewFailed: review.open === index ? index : review.previewFailed,
            loadingPreview: review.loadingPreview === index ? null : review.loadingPreview,
          })),
        }));
      }
    },
    run: (projectId, snapshotId, action, indices, pending) =>
      mutate(
        projectId,
        snapshotId,
        pending,
        action,
        "files",
        (generation) => (action === "undo" ? agentTurnRevert : agentTurnRedo)(projectId, snapshotId, indices, generation),
        (review, result) => ({
          outcome: outcomeOf(action, "files", result.reverted.length, result.skipped),
          states: statesAfter(review.states, action, result.reverted, result.skipped),
          expired: review.expired || result.skipped.some((entry) => entry.reason === "expired"),
        }),
      ),
    runChange: (projectId, snapshotId, action, index, id) =>
      mutate(
        projectId,
        snapshotId,
        changeKey(index, id),
        action,
        "changes",
        (generation) =>
          (action === "undo" ? agentTurnRevertUnits : agentTurnRedoUnits)(projectId, snapshotId, index, [id], generation),
        (_review, result) => ({ outcome: outcomeOf(action, "changes", result.done.length, result.skipped) }),
      ),
    refresh: async (projectId, snapshotId) => {
      await Promise.all([get().loadStatus(projectId, snapshotId, true), refreshPreviews(projectId, snapshotId)]);
    },
    reset: () => {
      statusRequests.clear();
      loadedStatus.clear();
      set({ reviews: {} });
    },
  };
});

export function turnReviewFor(
  reviews: Record<string, TurnReview>,
  snapshotId: string | null,
): TurnReview {
  return (snapshotId && reviews[snapshotId]) || EMPTY_TURN_REVIEW;
}
