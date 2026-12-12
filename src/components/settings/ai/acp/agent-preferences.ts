import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  acpAgentPreferences,
  acpError,
  acpPreferences,
  acpSetAgentPreference,
  acpSetPreferences,
  type AcpAgentPreferences,
  type AcpPreferences,
  type AcpRememberedChoice,
} from "@/lib/acp";

export const ACP_PREFERENCES_CHANGED = "oleafly:acp-preferences-changed";

interface SharedPreferences {
  prefs: AcpPreferences | null;
  loadError: string | null;
}

const UNLOADED: SharedPreferences = { prefs: null, loadError: null };
let shared = UNLOADED;
let epoch = 0;
let saves = 0;
const listeners = new Set<() => void>();

function publish(next: SharedPreferences) {
  shared = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    const loading = epoch;
    acpPreferences().then(
      (prefs) => { if (loading === epoch) publish({ prefs, loadError: null }); },
      (error: unknown) => { if (loading === epoch) publish({ ...shared, loadError: acpError(error) }); },
    );
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    epoch += 1;
    shared = UNLOADED;
  };
}

const snapshot = () => shared;

async function saveShared(patch: Partial<AcpPreferences>): Promise<string | null> {
  const next = { ...(shared.prefs as AcpPreferences), ...patch };
  const request = ++saves;
  const saving = epoch;
  const current = () => saving === epoch && request === saves;
  const show = (stored: AcpPreferences) => {
    if (!current()) return;
    publish({ ...shared, prefs: stored });
    window.dispatchEvent(new CustomEvent<AcpPreferences>(ACP_PREFERENCES_CHANGED, { detail: stored }));
  };
  publish({ ...shared, prefs: next });
  try {
    show(await acpSetPreferences(next));
    return null;
  } catch (error) {
    const stored = current() ? await acpPreferences().catch(() => null) : null;
    if (stored) show(stored);
    return acpError(error);
  }
}

export interface GlobalPreferences extends SharedPreferences {
  error: string | null;
  change(patch: Partial<AcpPreferences>): void;
}

export function useAcpPreferences(): GlobalPreferences {
  const { prefs, loadError } = useSyncExternalStore(subscribe, snapshot);
  const [saveError, setSaveError] = useState<string | null>(null);
  const change = useCallback((patch: Partial<AcpPreferences>) => {
    if (!shared.prefs) return;
    setSaveError(null);
    void saveShared(patch).then((error) => { if (error) setSaveError(error); });
  }, []);
  return { prefs, loadError, error: saveError ?? loadError, change };
}

export type AgentPreferenceSlot = "effort" | "mode" | "provider" | "loadUserMcpServers";

export interface AgentPreferences {
  prefs: AcpAgentPreferences | null;
  loadError: string | null;
  save(slot: AgentPreferenceSlot, value: AcpRememberedChoice | string | boolean | null): Promise<string | null>;
}

export function useAgentPreferences(agentId: string): AgentPreferences {
  const [prefs, setPrefs] = useState<AcpAgentPreferences | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const live = useRef(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    live.current = true;
    setPrefs(null);
    setLoadError(null);
    acpAgentPreferences(agentId)
      .then((value) => { if (live.current) setPrefs(value); })
      .catch((error: unknown) => { if (live.current) setLoadError(acpError(error)); });
    return () => { live.current = false; };
  }, [agentId]);

  const enqueue = useCallback(
    (write: () => Promise<AcpAgentPreferences>) => {
      const run = queue.current.then(async () => {
        try {
          const stored = await write();
          if (live.current) setPrefs(stored);
          return null;
        } catch (error) {
          const stored = await acpAgentPreferences(agentId).catch(() => null);
          if (stored && live.current) setPrefs(stored);
          return acpError(error);
        }
      });
      queue.current = run;
      return run;
    },
    [agentId],
  );

  const save = useCallback<AgentPreferences["save"]>(
    (slot, value) => {
      if (typeof value === "boolean") setPrefs((current) => (current ? { ...current, [slot]: value } : current));
      return enqueue(async () => {
        const stored = await acpSetAgentPreference(agentId, slot, value);
        if (slot === "loadUserMcpServers") void import("@/components/ai/acp/acp-warm").then((warm) => warm.restartWarm(agentId));
        return stored;
      });
    },
    [agentId, enqueue],
  );

  return { prefs, loadError, save };
}
