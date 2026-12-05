import { useSyncExternalStore } from "react";

export type Politeness = "polite" | "assertive";

const ANNOUNCE_DELAY_MS = 100;

const messages: Record<Politeness, string> = { polite: "", assertive: "" };
const timers: Partial<Record<Politeness, ReturnType<typeof setTimeout>>> = {};
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announce(message: string, politeness: Politeness = "polite"): void {
  const text = message.trim();
  if (!text) return;
  clearTimeout(timers[politeness]);
  messages[politeness] = "";
  emit();
  timers[politeness] = setTimeout(() => {
    messages[politeness] = text;
    emit();
  }, ANNOUNCE_DELAY_MS);
}

export function Announcer() {
  const polite = useSyncExternalStore(subscribe, () => messages.polite, () => "");
  const assertive = useSyncExternalStore(subscribe, () => messages.assertive, () => "");
  return (
    <div className="sr-only" data-testid="announcer">
      <div role="status" aria-live="polite" aria-atomic="true">
        {polite}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true">
        {assertive}
      </div>
    </div>
  );
}
