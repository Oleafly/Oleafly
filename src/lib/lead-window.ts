import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { create } from "zustand";
import { logError } from "@/lib/log";
import { LEAD_WINDOW_EVENT, windowLead } from "@/lib/tauri-windows";
import { currentWindowLabel } from "@/lib/window-events";

const useLeadStore = create<{ lead: string | null; known: boolean }>(() => ({ lead: null, known: false }));
let following: Promise<void> | null = null;

function leads(lead: string | null, known: boolean): boolean {
  const label = currentWindowLabel();
  return label === null || (known && lead === label);
}

export function followLeadWindow(): Promise<void> {
  if (currentWindowLabel() === null) return Promise.resolve();
  following ??= listen<string | null>(LEAD_WINDOW_EVENT, ({ payload }) => {
    useLeadStore.setState({ lead: typeof payload === "string" ? payload : null, known: true });
  })
    .then(() => windowLead())
    .then((lead) => useLeadStore.setState({ lead, known: true }))
    .catch((error: unknown) => {
      following = null;
      void logError("find the window that runs app-wide work", error);
    });
  return following;
}

export function isLeadWindow(): boolean {
  const { lead, known } = useLeadStore.getState();
  return leads(lead, known);
}

export function onLeadWindowChange(listener: (lead: boolean) => void): () => void {
  void followLeadWindow();
  let last = isLeadWindow();
  listener(last);
  return useLeadStore.subscribe(({ lead, known }) => {
    const next = leads(lead, known);
    if (next === last) return;
    last = next;
    listener(next);
  });
}

export function useLeadWindow(): boolean {
  useEffect(() => void followLeadWindow(), []);
  return useLeadStore(({ lead, known }) => leads(lead, known));
}
