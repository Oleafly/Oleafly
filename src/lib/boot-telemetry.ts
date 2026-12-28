import { appendAppLog } from "@/lib/tauri";
import { trackEvent } from "@/lib/app-usage";

export type BootStage =
  | "entry-evaluated"
  | "contributions-registered"
  | "react-mounted"
  | "stores-ready"
  | "projects-loaded";

const PREFIX = "boot:";
const SPLASH_HOLD_LIMIT_MS = 20_000;
const reported = new Set<BootStage>();
export type SplashHold = "open" | "reload";

const splashHolds = new Set<SplashHold>();
let splashHoldTimer: ReturnType<typeof setTimeout> | undefined;

const SPLASH_STAGE_INDEX: Partial<Record<BootStage, number>> = {
  "entry-evaluated": 1,
  "contributions-registered": 2,
  "react-mounted": 3,
};

declare global {
  interface Window {
    __oleaflySplashStage?: (index: number) => void;
    __oleaflySplashTimer?: ReturnType<typeof setInterval>;
  }
}

export function markBootStage(stage: BootStage): void {
  if (reported.has(stage)) return;
  reported.add(stage);
  try {
    performance.mark(`${PREFIX}${stage}`);
  } catch {
    /* performance API unavailable: telemetry is best-effort */
  }
  const splashIndex = SPLASH_STAGE_INDEX[stage];
  if (splashIndex !== undefined && splashHolds.size === 0) {
    window.__oleaflySplashStage?.(splashIndex);
  }
  if (stage === "projects-loaded") {
    reportBootMeasures();
  }
}

function measureBetween(
  from: BootStage,
  to: BootStage,
): number | null {
  try {
    const measure = performance.measure(
      `${PREFIX}${from}->${to}`,
      `${PREFIX}${from}`,
      `${PREFIX}${to}`,
    );
    return Math.round(measure.duration);
  } catch {
    return null;
  }
}

function reportBootMeasures(): void {
  const evaluateToMount = measureBetween("entry-evaluated", "react-mounted");
  const mountToProjects = measureBetween("react-mounted", "projects-loaded");
  const payload = {
    boot: {
      // navigationStart → entry evaluation covers HTML + chunk fetch/parse.
      htmlToEntryMs: Math.round(performance.now()) - totalAfterEntryMs(),
      entryToMountMs: evaluateToMount,
      mountToProjectsMs: mountToProjects,
      totalMs: Math.round(performance.now()),
    },
  };
  trackEvent("app.boot", "perf", {
    ok: true,
    durMs: payload.boot.totalMs,
    props: {
      html_ms: payload.boot.htmlToEntryMs,
      mount_ms: payload.boot.entryToMountMs,
      projects_ms: payload.boot.mountToProjectsMs,
    },
  });
  if (import.meta.env.DEV) {
    void appendAppLog(`boot-telemetry ${JSON.stringify(payload.boot)}`).catch(
      () => {},
    );
  }
}

function totalAfterEntryMs(): number {
  try {
    const entries = performance.getEntriesByName(`${PREFIX}entry-evaluated`);
    const first = entries[0];
    return first ? Math.round(performance.now() - first.startTime) : 0;
  } catch {
    return 0;
  }
}

export function dismissBootSplash(): void {
  if (window.__oleaflySplashTimer !== undefined) {
    clearInterval(window.__oleaflySplashTimer);
    window.__oleaflySplashTimer = undefined;
  }
  document.getElementById("oleafly-splash")?.remove();
}

function releaseAllSplashHolds(): void {
  splashHolds.clear();
  clearTimeout(splashHoldTimer);
  splashHoldTimer = undefined;
  dismissBootSplash();
}

export function holdBootSplash(message: string | null, owner: SplashHold = "open"): void {
  const splash = document.getElementById("oleafly-splash");
  if (!splash) return;
  if (window.__oleaflySplashTimer !== undefined) {
    clearInterval(window.__oleaflySplashTimer);
    window.__oleaflySplashTimer = undefined;
  }
  const stage = document.getElementById("oleafly-splash-stage");
  if (message !== null) {
    if (stage) stage.textContent = message;
    splash.setAttribute("aria-label", message);
  }
  splashHolds.add(owner);
  clearTimeout(splashHoldTimer);
  splashHoldTimer = setTimeout(releaseAllSplashHolds, SPLASH_HOLD_LIMIT_MS);
}

export function bootSplashHeld(): boolean {
  return splashHolds.size > 0;
}

export function releaseBootSplash(owner: SplashHold = "open"): void {
  if (!splashHolds.delete(owner) || splashHolds.size > 0) return;
  releaseAllSplashHolds();
}
