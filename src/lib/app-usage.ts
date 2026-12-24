import { observeCommandRuns, railTabIds, registry } from "@oleafly/registry";
import { appUsageCatalog, appUsageRecord } from "@/lib/tauri";

const FLUSH_MS = 30_000;
const IDLE_MS = 120_000;
const KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const INPUT_EVENTS = ["pointerdown", "keydown", "wheel"] as const;

const counts = new Map<string, number>();
let activeMs = 0;
let lastTick = 0;
let lastInput = 0;
let installed = false;

export function usageKey(raw: string): string | null {
  const key = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 64);
  return KEY.test(key) ? key : null;
}

export function countUse(raw: string): void {
  try {
    const key = usageKey(raw);
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  } catch {}
}

function noteActive(now: number): void {
  if (document.hasFocus() && now - lastInput < IDLE_MS) activeMs += Math.max(0, now - lastTick);
  lastTick = now;
}

export function flushUse(now = Date.now()): void {
  try {
    noteActive(now);
    const activeS = Math.floor(activeMs / 1000);
    if (counts.size === 0 && activeS === 0) return;
    activeMs -= activeS * 1000;
    const payload = Object.fromEntries(counts);
    counts.clear();
    void appUsageRecord(payload, activeS).catch(() => {});
  } catch {}
}

function catalogKeys(): string[] {
  const keys = [
    ...registry.commands.map((command) => `cmd.${command.id}`),
    ...railTabIds().map((id) => `tab.${id}`),
  ];
  return [...new Set(keys.map(usageKey).filter((key): key is string => key !== null))];
}

export function installAppUsage(): void {
  if (installed) return;
  installed = true;
  try {
    install();
  } catch {}
}

function install(): void {
  const now = Date.now();
  lastTick = now;
  lastInput = now;
  const noteInput = () => {
    lastInput = Date.now();
  };
  for (const type of INPUT_EVENTS) window.addEventListener(type, noteInput, { capture: true, passive: true });
  observeCommandRuns((id) => countUse(`cmd.${id}`));
  window.setInterval(() => flushUse(), FLUSH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushUse();
  });
  window.addEventListener("pagehide", () => flushUse());
  void appUsageCatalog(catalogKeys()).catch(() => {});
}
