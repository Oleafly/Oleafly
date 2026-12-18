import { useEffect, useState } from "react";
import { getEditorView } from "@/components/editor/cm/controller";
import { subscribeEditorSelection } from "@/components/editor/cm/cursor-signal";
import { scheduleIdle } from "@/lib/idle";
import { useFilesStore } from "@/store/files";
import { countWords, selectedText, WORD_COUNT_DELAY_MS } from "./status-line-data";

export interface WordTally {
  readonly words: number;
  readonly selected: number | null;
}

interface Counted {
  readonly path: string;
  readonly tally: WordTally | null;
}

const IDLE = { fallbackMs: 0, timeout: 1_000 } as const;

function sameTally(left: WordTally | null, right: WordTally | null): boolean {
  return left?.words === right?.words && left?.selected === right?.selected;
}

function contentOf(path: string): string | undefined {
  return useFilesStore.getState().files[path]?.content;
}

export function useWordTally(path: string | null, withSelection: boolean): WordTally | null {
  const [counted, setCounted] = useState<Counted | null>(null);

  useEffect(() => {
    if (!path) return;
    let last: { text: string; words: number | null } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelIdle: (() => void) | null = null;
    const count = () => {
      cancelIdle = null;
      const text = contentOf(path);
      if (text === undefined) {
        setCounted({ path, tally: null });
        return;
      }
      if (last?.text !== text) last = { text, words: countWords(text, path) };
      const words = last.words;
      let tally: WordTally | null = null;
      if (words !== null) {
        const view = withSelection ? getEditorView() : null;
        const selection = view ? selectedText(view.state) : "";
        tally = { words, selected: selection ? countWords(selection, path) : null };
      }
      setCounted((current) => (current?.path === path && sameTally(current.tally, tally) ? current : { path, tally }));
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
    const stopSelection = withSelection ? subscribeEditorSelection(later) : null;
    cancelIdle = scheduleIdle(count, IDLE);
    return () => {
      clearTimeout(timer);
      cancelIdle?.();
      stopFiles();
      stopSelection?.();
    };
  }, [path, withSelection]);

  return counted?.path === path ? counted.tally : null;
}
