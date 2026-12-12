import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { appliedSelection, type AppliedSelection, revertedChanges, revertedIds } from "@/features/pdf-review/verdict";
import { pdfReviewDecisions, type ReviewDecisions } from "@/lib/pdf-review";
import {
  previewResearchTaskFile,
  type ResearchTask,
  type TaskFileChange,
  type TaskFilePreview,
} from "@/lib/research-tasks";
import { defaultReviewSelection, taskRunKey, useTaskReviewSelection } from "@/lib/task-review-selection";

const NO_CHANGES: readonly TaskFileChange[] = [];
const NO_PATHS: ReadonlySet<string> = new Set();
const PREFETCH_LIMIT = 4;

export function changedSinceStart(preview: TaskFilePreview | undefined): boolean {
  return preview?.baseIsCurrent === false;
}

export function blocksApply(preview: TaskFilePreview | undefined): boolean {
  return changedSinceStart(preview) && preview?.mergesWithShared !== true;
}

function shownSelection(
  task: Pick<ResearchTask, "status" | "review">,
  chosen: readonly string[] | undefined,
  defaults: readonly string[],
): readonly string[] {
  if (task.status !== "awaiting_review" && task.review) return task.review.selectedPaths;
  return chosen ?? defaults;
}

function appliedFiles(task: Pick<ResearchTask, "status" | "review">): ReadonlySet<string> | null {
  return task.status !== "awaiting_review" && task.review ? new Set(task.review.selectedPaths) : null;
}

export interface TaskReviewState {
  readonly runKey: string;
  readonly awaiting: boolean;
  readonly changes: readonly TaskFileChange[];
  readonly selected: readonly string[];
  readonly previews: Readonly<Record<string, TaskFilePreview>>;
  readonly counted: boolean;
  readonly written: ReadonlySet<string> | null;
  readonly drifted: readonly string[];
  readonly selectable: readonly string[];
  readonly unread: boolean;
  readonly applied: AppliedSelection;
  readonly leftOut: number;
  readonly decided: boolean;
  readonly decisionsFailed: boolean;
  readonly readDecisions: () => Promise<void>;
  readonly applying: boolean;
  readonly inRecord: (path: string) => boolean;
  readonly toggle: (path: string, checked: boolean) => void;
  readonly select: (paths: readonly string[]) => void;
  readonly cached: (path: string) => TaskFilePreview | null;
  readonly load: (path: string) => Promise<TaskFilePreview>;
  readonly apply: () => Promise<void>;
}

interface PreviewState {
  readonly runKey: string;
  readonly byPath: Readonly<Record<string, TaskFilePreview>>;
  readonly failed: ReadonlySet<string>;
  readonly seen: ReadonlySet<string>;
}

function emptyPreviews(runKey: string): PreviewState {
  return { runKey, byPath: {}, failed: NO_PATHS, seen: NO_PATHS };
}

function withPath(set: ReadonlySet<string>, path: string, present: boolean): ReadonlySet<string> {
  if (set.has(path) === present) return set;
  const next = new Set(set);
  if (present) next.add(path);
  else next.delete(path);
  return next;
}

function patchRun(runKey: string, change: (state: PreviewState) => PreviewState) {
  return (current: PreviewState) => change(current.runKey === runKey ? current : emptyPreviews(runKey));
}

type Decisions = ReviewDecisions["decisions"];

const NOT_READ: Readonly<{ decisions: Decisions | null; failed: boolean }> = { decisions: null, failed: false };

function useReviewDecisions({ projectId, id: taskId, executionGeneration: generation, status }: ResearchTask, open: boolean) {
  const [state, setState] = useState(NOT_READ);
  const latest = useRef(0);
  const reading = open && status === "awaiting_review";
  const read = useCallback(async () => {
    latest.current += 1;
    const run = latest.current;
    let next: typeof NOT_READ;
    try {
      const found = await pdfReviewDecisions(projectId, { kind: "task", taskId, generation });
      next = { decisions: found?.decisions ?? {}, failed: false };
    } catch {
      next = { ...NOT_READ, failed: true };
    }
    if (run === latest.current) setState(next);
  }, [projectId, taskId, generation]);
  useEffect(() => {
    if (!reading) return;
    const again = () => void read();
    again();
    window.addEventListener("focus", again);
    return () => {
      window.removeEventListener("focus", again);
      latest.current += 1;
      setState(NOT_READ);
    };
  }, [reading, read]);
  return { ...state, read };
}

function useTaskSelection(task: ResearchTask, runKey: string) {
  const { recordDir, result } = task;
  const defaults = useMemo(() => defaultReviewSelection({ recordDir, result }), [recordDir, result]);
  const defaultsRef = useRef(defaults);
  defaultsRef.current = defaults;
  const chosen = useTaskReviewSelection((state) => state.selections[runKey]);
  const selected = shownSelection(task, chosen, defaults);
  const current = useCallback(
    () => useTaskReviewSelection.getState().selections[runKey] ?? defaultsRef.current,
    [runKey],
  );
  const select = useCallback(
    (paths: readonly string[]) => useTaskReviewSelection.getState().select(runKey, paths),
    [runKey],
  );
  const toggle = useCallback(
    (path: string, checked: boolean) => {
      const now = current();
      if (now.includes(path) === checked) return;
      select(checked ? [...now, path] : now.filter((candidate) => candidate !== path));
    },
    [current, select],
  );
  return { selected, select, toggle };
}

function usePreviews(task: ResearchTask, runKey: string, onDrift: (path: string) => void) {
  const activeRun = useRef(runKey);
  activeRun.current = runKey;
  const awaiting = useRef(false);
  awaiting.current = task.status === "awaiting_review";
  const driftRef = useRef(onDrift);
  driftRef.current = onDrift;
  const [state, setState] = useState<PreviewState>(() => emptyPreviews(runKey));
  const shown = state.runKey === runKey ? state : emptyPreviews(runKey);
  const previewsRef = useRef(shown.byPath);
  previewsRef.current = shown.byPath;
  const requests = useRef(new Map<string, Promise<TaskFilePreview>>());
  const unshown = useRef(new Map<string, Promise<TaskFilePreview>>());
  const watched = useRef(new Set<string>());
  const taskId = task.id;

  const fetchPreview = useCallback(
    (path: string): Promise<TaskFilePreview> => {
      const requestRun = activeRun.current;
      const key = `${requestRun}\n${path}`;
      const pending = requests.current.get(key);
      if (pending) return pending;
      setState(patchRun(requestRun, (current) => {
        const failed = withPath(current.failed, path, false);
        return failed === current.failed ? current : { ...current, failed };
      }));
      const request = previewResearchTaskFile(taskId, path).then(
        (preview) => {
          watched.current.delete(key);
          if (activeRun.current !== requestRun) return preview;
          setState(patchRun(requestRun, (current) => ({ ...current, byPath: { ...current.byPath, [path]: preview } })));
          if (awaiting.current && blocksApply(preview)) driftRef.current(path);
          return preview;
        },
        (error: unknown) => {
          requests.current.delete(key);
          if (!watched.current.delete(key)) unshown.current.set(key, request);
          if (activeRun.current === requestRun) {
            setState(patchRun(requestRun, (current) => ({ ...current, failed: withPath(current.failed, path, true) })));
          }
          throw error;
        },
      );
      requests.current.set(key, request);
      return request;
    },
    [taskId],
  );

  const load = useCallback(
    (path: string): Promise<TaskFilePreview> => {
      const requestRun = activeRun.current;
      const key = `${requestRun}\n${path}`;
      setState(patchRun(requestRun, (current) => {
        const seen = withPath(current.seen, path, true);
        return seen === current.seen ? current : { ...current, seen };
      }));
      const failure = unshown.current.get(key);
      if (failure) {
        unshown.current.delete(key);
        return failure;
      }
      watched.current.add(key);
      return fetchPreview(path);
    },
    [fetchPreview],
  );

  const cached = useCallback((path: string) => previewsRef.current[path] ?? null, []);
  return { state: shown, fetchPreview, load, cached };
}

function usePrefetch(
  active: boolean,
  runKey: string,
  paths: readonly string[],
  fetchPreview: (path: string) => Promise<TaskFilePreview>,
) {
  const pathsKey = paths.join("\n");
  useEffect(() => {
    void runKey;
    if (!active || !pathsKey) return;
    let stopped = false;
    const queue = pathsKey.split("\n");
    const next = (): Promise<void> => {
      const path = queue.shift();
      if (stopped || path === undefined) return Promise.resolve();
      return fetchPreview(path).then(next, next);
    };
    for (let worker = 0; worker < PREFETCH_LIMIT; worker += 1) void next();
    return () => {
      stopped = true;
    };
  }, [active, runKey, pathsKey, fetchPreview]);
}

export function useTaskReview({
  task,
  open,
  active = open,
  onApply,
}: Readonly<{
  task: ResearchTask;
  open: boolean;
  active?: boolean;
  onApply: (paths: string[], units?: Readonly<Record<string, string[]>>) => Promise<void>;
}>): TaskReviewState {
  const runKey = taskRunKey(task);
  const changes = task.result?.changedFiles ?? NO_CHANGES;
  const paths = useMemo(() => changes.map((change) => change.path), [changes]);
  const recordPrefix = task.recordDir ? `${task.recordDir}/` : null;
  const inRecord = useCallback((path: string) => recordPrefix !== null && path.startsWith(recordPrefix), [recordPrefix]);
  const { selected, select, toggle } = useTaskSelection(task, runKey);
  const { state, fetchPreview, load, cached } = usePreviews(task, runKey, (path) => toggle(path, false));
  usePrefetch(active, runKey, paths, fetchPreview);
  const previews = state.byPath;
  const [applying, setApplying] = useState(false);
  const applyRunning = useRef(false);
  const { decisions, failed: decisionsFailed, read: readDecisions } = useReviewDecisions(task, open);
  const awaiting = task.status === "awaiting_review";
  const written = useMemo(() => appliedFiles(task), [task]);

  const drifted = useMemo(
    () => (awaiting ? paths.filter((path) => blocksApply(previews[path])) : []),
    [awaiting, paths, previews],
  );
  const selectable = useMemo(() => paths.filter((path) => !drifted.includes(path)), [paths, drifted]);
  const counted = paths.every((path) => previews[path] !== undefined || state.failed.has(path));
  const reverted = decisions ? revertedIds(decisions) : null;
  const applied = appliedSelection(
    selected.map((path) => {
      const preview = previews[path];
      const change = preview?.change ?? changes.find((entry) => entry.path === path)?.kind ?? "modified";
      return { key: path, path, change, units: reverted?.size ? (preview?.units ?? []) : [] };
    }),
    reverted ?? new Set<string>(),
  );
  const leftOut = decisions ? revertedChanges(applied.leftOut, decisions) : 0;
  const unread = selected.some((path) => !inRecord(path) && !(previews[path] && state.seen.has(path)));

  const apply = async () => {
    if (applyRunning.current || !decisions) return;
    applyRunning.current = true;
    setApplying(true);
    try {
      if (Object.keys(applied.units).length > 0) await onApply(applied.paths, applied.units);
      else await onApply(applied.paths);
    } catch {
      return;
    } finally {
      applyRunning.current = false;
      setApplying(false);
    }
  };

  return {
    runKey,
    awaiting,
    changes,
    selected,
    previews,
    counted,
    written,
    drifted,
    selectable,
    unread,
    applied,
    leftOut,
    decided: decisions !== null,
    decisionsFailed,
    readDecisions,
    applying,
    inRecord,
    toggle,
    select,
    cached,
    load,
    apply,
  };
}
