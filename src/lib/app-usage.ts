import { observeCommandRuns, railTabIds, registry } from "@oleafly/registry";
import { appUsageCatalog, appUsageEvents, appUsageRecord, type RendererUsageEvent } from "@/lib/tauri";

const FLUSH_MS = 30_000;
const IDLE_MS = 120_000;
const WHEEL_THROTTLE_MS = 1_000;
const MAX_PENDING_EVENTS = 200;
const MAX_PROPS = 24;
const KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const INPUT_EVENTS = ["pointerdown", "keydown"] as const;

const counts = new Map<string, number>();
const pendingEvents: RendererUsageEvent[] = [];
let activeMs = 0;
let lastTick = 0;
let lastInput = 0;
let focused = true;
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

export function trackEvent(
  rawName: string,
  cat: string,
  opts?: {
    ok?: boolean;
    durMs?: number;
    props?: Record<string, string | number | boolean | null | undefined>;
  },
): void {
  try {
    if (pendingEvents.length >= MAX_PENDING_EVENTS) return;
    const e = usageKey(rawName);
    const category = usageKey(cat);
    if (!e || !category) return;
    const event: RendererUsageEvent = { e, cat: category };
    if (typeof opts?.ok === "boolean") event.ok = opts.ok;
    if (typeof opts?.durMs === "number" && Number.isFinite(opts.durMs) && opts.durMs >= 0) {
      event.durMs = Math.round(opts.durMs);
    }
    if (opts?.props) {
      const cleaned: Record<string, string | number | boolean> = {};
      let added = 0;
      for (const [k, v] of Object.entries(opts.props)) {
        if (added >= MAX_PROPS || v === null || v === undefined) continue;
        const propKey = usageKey(k);
        if (!propKey) continue;
        if (typeof v === "string") {
          const trimmed = v.trim().slice(0, 128);
          if (!trimmed) continue;
          cleaned[propKey] = trimmed;
          added += 1;
        } else if (typeof v === "number" && Number.isFinite(v)) {
          cleaned[propKey] = Math.round(v);
          added += 1;
        } else if (typeof v === "boolean") {
          cleaned[propKey] = v;
          added += 1;
        }
      }
      if (added > 0) event.props = cleaned;
    }
    pendingEvents.push(event);
  } catch {}
}

function noteActive(now: number): void {
  const delta = Math.max(0, Math.min(FLUSH_MS, now - lastTick));
  if (focused && document.hasFocus() && now - lastInput < IDLE_MS) activeMs += delta;
  lastTick = now;
}

export function flushUse(now = Date.now()): void {
  try {
    noteActive(now);
    const activeS = Math.floor(activeMs / 1000);
    const hasCounts = counts.size > 0 || activeS > 0;
    const hasEvents = pendingEvents.length > 0;
    if (!hasCounts && !hasEvents) return;
    if (hasCounts) {
      activeMs -= activeS * 1000;
      const payload = Object.fromEntries(counts);
      counts.clear();
      void appUsageRecord(payload, activeS).catch(() => {});
    }
    if (hasEvents) {
      const batch = pendingEvents.splice(0, pendingEvents.length);
      void appUsageEvents(batch).catch(() => {});
    }
  } catch {}
}

function catalogKeys(extra: readonly string[] = []): string[] {
  const keys = [
    ...registry.commands.map((command) => `cmd.${command.id}`),
    ...railTabIds().map((id) => `tab.${id}`),
    ...extra,
  ];
  return [...new Set(keys.map(usageKey).filter((key): key is string => key !== null))];
}

export function installAppUsage(extraCatalog: readonly string[] = []): void {
  if (installed) return;
  installed = true;
  try {
    install(extraCatalog);
  } catch {}
}

function install(extraCatalog: readonly string[]): void {
  const now = Date.now();
  lastTick = now;
  lastInput = now;
  focused = document.hasFocus();
  const noteInput = () => {
    const t = Date.now();
    lastInput = t;
    if (!focused && document.hasFocus()) {
      focused = true;
      lastTick = t;
    }
  };
  let lastWheel = 0;
  const noteWheel = () => {
    const t = Date.now();
    if (t - lastWheel < WHEEL_THROTTLE_MS) return;
    lastWheel = t;
    lastInput = t;
    if (!focused && document.hasFocus()) {
      focused = true;
      lastTick = t;
    }
  };
  for (const type of INPUT_EVENTS) window.addEventListener(type, noteInput, { capture: true, passive: true });
  window.addEventListener("wheel", noteWheel, { capture: true, passive: true });
  window.addEventListener("focus", () => {
    lastTick = Date.now();
    lastInput = lastTick;
    focused = true;
  });
  window.addEventListener("blur", () => {
    noteActive(Date.now());
    focused = false;
  });
  observeCommandRuns((id) => {
    countUse(`cmd.${id}`);
    const clean = usageKey(id);
    if (clean) trackEvent("feature.cmd", "fpti", { props: { id: clean } });
  });
  window.setInterval(() => flushUse(), FLUSH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushUse();
      focused = false;
    } else {
      lastTick = Date.now();
      focused = document.hasFocus();
    }
  });
  window.addEventListener("pagehide", () => flushUse());
  void appUsageCatalog(catalogKeys(extraCatalog)).catch(() => {});
}
