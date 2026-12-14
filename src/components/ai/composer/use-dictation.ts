import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelDictation,
  type DictationFailure,
  type DictationStatus,
  dictationFailure,
  dictationStatus,
  markDictationTarget,
  registerDictationTarget,
  startDictation,
  stopDictation,
} from "@/lib/dictation";
import { logError } from "@/lib/log";
import { useDictationStore } from "@/store/dictation";
import { isImeEnter } from "./ime";

export type DictationPhase = "idle" | "starting" | "recording" | "transcribing";

export type DictationProblem =
  | Exclude<DictationFailure, { code: "busy" | "notRecording" | "cancelled" }>
  | { code: "noSpeech" };

export const METER_BARS = 160;

export interface DictationMeterSnapshot {
  readonly levels: readonly number[];
  readonly elapsedMs: number;
  readonly chunk: number;
  readonly chunks: number;
  readonly text: string;
}

const QUIET: DictationMeterSnapshot = {
  levels: Array.from({ length: METER_BARS }, () => 0),
  elapsedMs: 0,
  chunk: 0,
  chunks: 0,
  text: "",
};

export interface DictationMeter {
  subscribe(listener: () => void): () => void;
  snapshot(): DictationMeterSnapshot;
  reset(): void;
  level(level: number, elapsedMs: number): void;
  progress(chunk: number, chunks: number): void;
  partial(text: string): void;
}

export function createDictationMeter(): DictationMeter {
  let current = QUIET;
  const listeners = new Set<() => void>();
  const emit = (next: DictationMeterSnapshot) => {
    current = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => current,
    reset: () => emit(QUIET),
    level: (level, elapsedMs) => emit({ ...current, levels: [...current.levels.slice(1), level], elapsedMs }),
    progress: (chunk, chunks) => emit({ ...current, chunk, chunks }),
    partial: (text) => emit({ ...current, text }),
  };
}

let knownStatus: DictationStatus | null = null;

function useDictationStatus(): DictationStatus | null {
  const [status, setStatus] = useState(knownStatus);
  useEffect(() => {
    if (status || !(globalThis as { isTauri?: unknown }).isTauri) return;
    let live = true;
    void dictationStatus().then((next) => {
      knownStatus = next;
      if (live) setStatus(next);
    });
    return () => {
      live = false;
    };
  }, [status]);
  return status;
}

export function forgetDictationStatus(): void {
  knownStatus = null;
}

interface DictationOptions {
  readonly composerId: string;
  readonly shell: () => HTMLElement | null;
  readonly insert: (text: string, send: boolean) => void;
}

export interface DictationController {
  readonly available: boolean;
  readonly privacySettings: boolean;
  readonly phase: DictationPhase;
  readonly problem: DictationProblem | null;
  readonly meter: DictationMeter;
  start(): void;
  finish(send: boolean): void;
  release(): void;
  cancel(): void;
  dismiss(): void;
  handleKey(event: KeyboardEvent<HTMLElement>): boolean;
}

function quietFailure(failure: DictationFailure): failure is Extract<DictationFailure, { code: "busy" | "notRecording" | "cancelled" }> {
  return failure.code === "busy" || failure.code === "notRecording" || failure.code === "cancelled";
}

function stopRecording(): void {
  cancelDictation().catch((error: unknown) => void logError("cancel dictation", error));
}

export function useDictation({ composerId, shell, insert }: DictationOptions): DictationController {
  const status = useDictationStatus();
  const available = status?.supported === true;
  const [phase, setPhaseState] = useState<DictationPhase>("idle");
  const [problem, setProblem] = useState<DictationProblem | null>(null);
  const [meter] = useState(createDictationMeter);
  const phaseRef = useRef<DictationPhase>("idle");
  const cancelled = useRef(false);
  const releaseWhenReady = useRef(false);
  const detach = useRef<(() => void) | null>(null);
  const insertRef = useRef(insert);
  insertRef.current = insert;

  const setPhase = useCallback((next: DictationPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);
  const release = useCallback(() => {
    detach.current?.();
    detach.current = null;
  }, []);
  const report = useCallback((error: unknown) => {
    const failure = dictationFailure(error);
    if (!quietFailure(failure)) setProblem(failure);
  }, []);

  const finish = useCallback(
    async (send: boolean) => {
      if (phaseRef.current !== "recording") return;
      setPhase("transcribing");
      try {
        const text = (await stopDictation()).trim();
        if (text) insertRef.current(text, send);
        else setProblem({ code: "noSpeech" });
      } catch (error) {
        report(error);
      } finally {
        release();
        setPhase("idle");
      }
    },
    [release, report, setPhase],
  );
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const start = useCallback(async () => {
    if (phaseRef.current !== "idle") return;
    cancelled.current = false;
    releaseWhenReady.current = false;
    setProblem(null);
    meter.reset();
    setPhase("starting");
    const { model, device, language } = useDictationStore.getState();
    try {
      detach.current = await startDictation({ model, device, language }, (event) => {
        if (event.kind === "level") meter.level(event.level, event.elapsedMs);
        else if (event.kind === "transcribing") meter.progress(event.chunk, event.chunks);
        else if (event.kind === "partial") meter.partial(event.text);
        else void finishRef.current(false);
      });
      if (cancelled.current) {
        stopRecording();
        release();
        setPhase("idle");
        return;
      }
      setPhase("recording");
      if (releaseWhenReady.current) void finishRef.current(false);
    } catch (error) {
      setPhase("idle");
      report(error);
    }
  }, [meter, release, report, setPhase]);
  const startRef = useRef(start);
  startRef.current = start;

  const cancel = useCallback(() => {
    const current = phaseRef.current;
    if (current === "idle") return;
    cancelled.current = true;
    stopRecording();
    if (current === "recording") {
      release();
      setPhase("idle");
    }
  }, [release, setPhase]);

  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const current = phaseRef.current;
      if (current === "idle") return false;
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
        return true;
      }
      if (event.key !== "Enter" || event.shiftKey || isImeEnter(event)) return false;
      event.preventDefault();
      if (current === "recording") void finish(useDictationStore.getState().enter === "send");
      return true;
    },
    [cancel, finish],
  );

  const finishHeld = useCallback(() => {
    if (phaseRef.current === "starting") releaseWhenReady.current = true;
    else void finishRef.current(false);
  }, []);

  useEffect(() => {
    if (!available) return;
    const element = shell();
    const mark = () => markDictationTarget(composerId);
    element?.addEventListener("focusin", mark);
    const unregister = registerDictationTarget(composerId, {
      start: () => void startRef.current(),
      finish: finishHeld,
      shell,
    });
    return () => {
      element?.removeEventListener("focusin", mark);
      unregister();
    };
  }, [available, composerId, finishHeld, shell]);

  useEffect(
    () => () => {
      cancelled.current = true;
      if (phaseRef.current !== "idle") cancelDictation().catch(() => undefined);
      detach.current?.();
    },
    [],
  );

  const startNow = useCallback(() => void startRef.current(), []);
  const finishNow = useCallback((send: boolean) => void finishRef.current(send), []);
  const dismiss = useCallback(() => setProblem(null), []);
  const privacySettings = status?.privacySettings === true;
  return useMemo(
    () => ({
      available,
      privacySettings,
      phase,
      problem,
      meter,
      start: startNow,
      finish: finishNow,
      release: finishHeld,
      cancel,
      dismiss,
      handleKey,
    }),
    [available, cancel, dismiss, finishNow, handleKey, meter, phase, privacySettings, problem, finishHeld, startNow],
  );
}
