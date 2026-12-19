import { useEffect, useState } from "react";
import { scheduleIdle } from "@/lib/idle";
import { useFilesStore } from "@/store/files";
import { countWords, WORD_COUNT_DELAY_MS } from "./status-line-data";

interface Counted {
  readonly path: string;
  readonly words: number | null;
}

const IDLE = { fallbackMs: 0, timeout: 1_000 } as const;

function contentOf(path: string): string | undefined {
  return useFilesStore.getState().files[path]?.content;
}

export function useWordTally(path: string | null): number | null {
  const [counted, setCounted] = useState<Counted | null>(null);

  useEffect(() => {
    if (!path) return;
    let last: { text: string; words: number | null } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelIdle: (() => void) | null = null;
    const count = () => {
      cancelIdle = null;
      const text = contentOf(path);
      if (last?.text !== text) last = text === undefined ? null : { text, words: countWords(text, path) };
      const words = last?.words ?? null;
      setCounted((current) => (current?.path === path && current.words === words ? current : { path, words }));
    };
    const later = () => {
      clearTimeout(timer);
      cancelIdle?.();
      cancelIdle = null;
      timer = setTimeout(() => {
        cancelIdle = scheduleIdle(count, IDLE);
      }, WORD_COUNT_DELAY_MS);
    };
    let content = contentOf(path);
    const stopFiles = useFilesStore.subscribe((state) => {
      const next = state.files[path]?.content;
      if (next === content) return;
      content = next;
      later();
    });
    cancelIdle = scheduleIdle(count, IDLE);
    return () => {
      clearTimeout(timer);
      cancelIdle?.();
      stopFiles();
    };
  }, [path]);

  return counted?.path === path ? counted.words : null;
}
