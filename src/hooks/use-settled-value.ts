import { useEffect, useRef, useState } from "react";

const SETTLE_MS = 150;

export function useSettledValue(commit: (value: string) => void): readonly [string | null, (value: string) => void] {
  const [draft, setDraft] = useState<string | null>(null);
  const latest = useRef({ draft, commit });
  latest.current = { draft, commit };
  useEffect(() => {
    if (draft === null) return;
    const timer = window.setTimeout(() => {
      latest.current.commit(draft);
      setDraft(null);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);
  useEffect(
    () => () => {
      const pending = latest.current.draft;
      if (pending !== null) latest.current.commit(pending);
    },
    [],
  );
  return [draft, setDraft];
}
