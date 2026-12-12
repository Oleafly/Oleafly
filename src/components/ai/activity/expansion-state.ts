import { useCallback, useState, useSyncExternalStore } from "react";

type Listener = () => void;
type ExpansionUpdate = boolean | ((current: boolean) => boolean);

const states = new Map<string, boolean>();
const listeners = new Map<string, Set<Listener>>();
const LIMIT = 2_000;
const NOOP = () => {};

function remember(key: string, value: boolean) {
  states.delete(key);
  states.set(key, value);
  if (states.size > LIMIT) {
    const oldest = states.keys().next().value;
    if (oldest !== undefined) states.delete(oldest);
  }
  for (const listener of [...(listeners.get(key) ?? [])]) listener();
}

function watch(key: string, listener: Listener): () => void {
  const own = listeners.get(key) ?? new Set<Listener>();
  own.add(listener);
  listeners.set(key, own);
  return () => {
    own.delete(listener);
    if (own.size === 0 && listeners.get(key) === own) listeners.delete(key);
  };
}

export function usePersistentExpansion(key: string | undefined, initial = false) {
  const [local, setLocal] = useState<boolean>();
  const subscribe = useCallback((listener: Listener) => (key ? watch(key, listener) : NOOP), [key]);
  const read = () => (key ? states.get(key) : undefined);
  const stored = useSyncExternalStore(subscribe, read, read);
  const setExpanded = useCallback(
    (value: ExpansionUpdate) => {
      const next = (current: boolean) => (typeof value === "function" ? value(current) : value);
      if (key) remember(key, next(states.get(key) ?? initial));
      else setLocal((current) => next(current ?? initial));
    },
    [key, initial],
  );
  const chosen = key ? stored : local;
  return [chosen ?? initial, setExpanded, chosen !== undefined] as const;
}

export function clearExpansionState() {
  states.clear();
}
