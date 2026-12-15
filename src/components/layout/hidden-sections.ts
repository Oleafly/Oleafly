import { useCallback, useState } from "react";
import { readJson, removeKey, writeJson } from "@/lib/local-storage";
import { parseOrder } from "./persisted-order";

const NONE: readonly string[] = [];

export function useHiddenSections(
  key: string,
  initial: readonly string[] = NONE,
): readonly [readonly string[], (id: string, hidden: boolean) => void] {
  const [hidden, setHidden] = useState<readonly string[]>(() => readJson<string[] | null>(key, null, parseOrder) ?? initial);
  const toggle = useCallback(
    (id: string, hide: boolean) => {
      setHidden((current) => {
        const next = hide ? [...new Set([...current, id])] : current.filter((item) => item !== id);
        const asInitial = next.length === initial.length && next.every((item) => initial.includes(item));
        if (asInitial) removeKey(key);
        else writeJson(key, next);
        return next;
      });
    },
    [key, initial],
  );
  return [hidden, toggle] as const;
}
