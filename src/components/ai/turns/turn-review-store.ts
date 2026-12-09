import { create } from "zustand";
import {
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
  agentTurnStatus,
  type TurnFileState,
  type TurnRevertSkipReason,
  type TurnStatus,
} from "@/lib/agent-turns";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";

export type TurnAction = "undo" | "redo";

export type TurnOrigin = "card" | "diff";

export type ChangeKey = `${number}:${string}`;

export interface TurnOutcome {
  action: TurnAction;
  scope: "files" | "changes";
  origin: TurnOrigin;
  done: number;
  edited: boolean;
  failedWrites: boolean;
  failed: boolean;
}

export interface TurnReview {
  listOpen: boolean | null;
  buildExpanded: boolean;
  states: Record<number, TurnFileState>;
  accepted: Record<number, boolean>;
  expired: boolean;
  pending: "all" | number | ChangeKey | null;
  outcome: TurnOutcome | null;
  revision: number;
}

export const EMPTY_TURN_REVIEW: TurnReview = {
  listOpen: null,
  buildExpanded: false,
  states: {},
  accepted: {},
  expired: false,
  pending: null,
  outcome: null,
  revision: 0,
};

export interface TurnRun {
  projectId: string;
  snapshotId: string;
  action: TurnAction;
  origin: TurnOrigin;
}

interface TurnReviewState {
  reviews: Record<string, TurnReview>;
  setListOpen: (snapshotId: string, open: boolean) => void;
  toggleBuild: (snapshotId: string) => void;
  loadStatus: (projectId: string, snapshotId: string, force?: boolean) => Promise<void>;
  run: (request: TurnRun, indices: number[] | null, pending: "all" | number) => Promise<void>;
  runChange: (request: TurnRun, index: number, id: string) => Promise<void>;
  refresh: (projectId: string, snapshotId: string) => Promise<void>;
  reset: () => void;
}

const statusRequests = new Map<string, Promise<void>>();
const latestStatusRequest = new Map<string, number>();
const loadedStatus = new Set<string>();
let statusRequestCount = 0;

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
  request: TurnRun,
  scope: TurnOutcome["scope"],
  done: number,
  skipped: readonly { reason: TurnRevertSkipReason }[],
): TurnOutcome {
  return {
    action: request.action,
    scope,
    origin: request.origin,
    done,
    edited: skipped.some((entry) => entry.reason === "edited"),
    failedWrites: skipped.some((entry) => entry.reason === "write_failed"),
    failed: false,
  };
}

function failedOutcome(request: TurnRun, scope: TurnOutcome["scope"]): TurnOutcome {
  return { ...outcomeOf(request, scope, 0, []), failed: true };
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

function acceptedOf(files: TurnStatus["files"]): Record<number, boolean> {
  return Object.fromEntries(files.map((entry) => [entry.index, entry.accepted === true]));
}

export const useTurnReviewStore = create<TurnReviewState>((set, get) => {
  const bump = (snapshotId: string) =>
    set((state) => ({ reviews: patch(state.reviews, snapshotId, (review) => ({ revision: review.revision + 1 })) }));

  const mutate = async <T extends { projectState: ProjectStateChanged }>(
    request: TurnRun,
    pending: TurnReview["pending"],
    scope: TurnOutcome["scope"],
    command: (generation: number) => Promise<T>,
    settle: (review: TurnReview, result: T) => Partial<TurnReview>,
  ) => {
    const { projectId, snapshotId } = request;
    if ((get().reviews[snapshotId] ?? EMPTY_TURN_REVIEW).pending !== null) return;
    set((state) => ({ reviews: patch(state.reviews, snapshotId, () => ({ pending, outcome: null })) }));
    try {
      const result = await useFilesStore.getState().runExternalProjectMutation(projectId, command);
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, (review) => ({ pending: null, ...settle(review, result) })),
      }));
    } catch {
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, () => ({ pending: null, outcome: failedOutcome(request, scope) })),
      }));
    }
    await get().loadStatus(projectId, snapshotId, true);
    bump(snapshotId);
  };

  return {
    reviews: {},
    setListOpen: (snapshotId, open) =>
      set((state) => ({ reviews: patch(state.reviews, snapshotId, () => ({ listOpen: open })) })),
    toggleBuild: (snapshotId) =>
      set((state) => ({
        reviews: patch(state.reviews, snapshotId, (review) => ({ buildExpanded: !review.buildExpanded })),
      })),
    loadStatus: (projectId, snapshotId, force = false) => {
      const inFlight = statusRequests.get(snapshotId);
      if (inFlight && !force) return inFlight;
      if (!force && loadedStatus.has(snapshotId)) return Promise.resolve();
      const number = ++statusRequestCount;
      latestStatusRequest.set(snapshotId, number);
      const request = agentTurnStatus(projectId, snapshotId)
        .then((status) => {
          if (latestStatusRequest.get(snapshotId) !== number) return;
          loadedStatus.add(snapshotId);
          set((state) => ({
            reviews: patch(state.reviews, snapshotId, (review) => ({
              expired: status.expired,
              states: { ...review.states, ...statesOf(status.files) },
              accepted: { ...review.accepted, ...acceptedOf(status.files) },
            })),
          }));
        })
        .catch(() => undefined)
        .finally(() => {
          if (statusRequests.get(snapshotId) === request) statusRequests.delete(snapshotId);
        });
      statusRequests.set(snapshotId, request);
      return request;
    },
    run: (request, indices, pending) =>
      mutate(
        request,
        pending,
        "files",
        (generation) =>
          (request.action === "undo" ? agentTurnRevert : agentTurnRedo)(
            request.projectId,
            request.snapshotId,
            indices,
            generation,
          ),
        (review, result) => ({
          outcome: outcomeOf(request, "files", result.reverted.length, result.skipped),
          states: statesAfter(review.states, request.action, result.reverted, result.skipped),
          expired: review.expired || result.skipped.some((entry) => entry.reason === "expired"),
        }),
      ),
    runChange: (request, index, id) =>
      mutate(
        request,
        changeKey(index, id),
        "changes",
        (generation) =>
          (request.action === "undo" ? agentTurnRevertUnits : agentTurnRedoUnits)(
            request.projectId,
            request.snapshotId,
            index,
            [id],
            generation,
          ),
        (_review, result) => ({ outcome: outcomeOf(request, "changes", result.done.length, result.skipped) }),
      ),
    refresh: async (projectId, snapshotId) => {
      await get().loadStatus(projectId, snapshotId, true);
      bump(snapshotId);
    },
    reset: () => {
      statusRequests.clear();
      latestStatusRequest.clear();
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
