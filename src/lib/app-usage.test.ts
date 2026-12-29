// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn(async (_counts: Record<string, number>, _activeS: number) => {});
const sendEvents = vi.fn(async (_events: unknown[]) => {});
const catalog = vi.fn(async (_keys: string[]) => {});

vi.mock("@/lib/tauri", () => ({
  appUsageRecord: (counts: Record<string, number>, activeS: number) => record(counts, activeS),
  appUsageEvents: (events: unknown[]) => sendEvents(events),
  appUsageCatalog: (keys: string[]) => catalog(keys),
}));

async function load() {
  vi.resetModules();
  const registry = await import("@oleafly/registry");
  registry.registry.commands.length = 0;
  registry.registry.railTabs.length = 0;
  return { usage: await import("./app-usage"), registry };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  record.mockClear();
  sendEvents.mockClear();
  catalog.mockClear();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("usageKey", () => {
  it("turns ids into short lowercase codes and refuses empty ones", async () => {
    const { usage } = await load();
    expect(usage.usageKey("cmd.titleCase")).toBe("cmd.titlecase");
    expect(usage.usageKey("tab.My Panel/2")).toBe("tab.my-panel-2");
    expect(usage.usageKey("..cmd.a")).toBe("cmd.a");
    expect(usage.usageKey("   ")).toBeNull();
    expect(usage.usageKey("x".repeat(80))).toHaveLength(64);
  });
});

describe("counting and flushing", () => {
  it("sends counts in one batch and nothing when nothing happened", async () => {
    const { usage } = await load();
    usage.countUse("cmd.export-pdf");
    usage.countUse("cmd.export-pdf");
    usage.countUse("project.typst");
    usage.countUse("");
    usage.flushUse(1_000_000);
    expect(record).toHaveBeenCalledWith({ "cmd.export-pdf": 2, "project.typst": 1 }, 0);
    record.mockClear();
    usage.flushUse(1_000_000);
    expect(record).not.toHaveBeenCalled();
  });

  it("counts active time only while focused and caps sleep jumps", async () => {
    const { usage } = await load();
    usage.installAppUsage();
    vi.advanceTimersByTime(30_000);
    expect(record).toHaveBeenLastCalledWith({}, 30);
    vi.advanceTimersByTime(150_000);
    const idle = record.mock.calls.slice(-1)[0];
    expect(idle?.[1]).toBeLessThanOrEqual(30);
    record.mockClear();
    window.dispatchEvent(new Event("blur"));
    vi.mocked(document.hasFocus).mockReturnValue(false);
    vi.advanceTimersByTime(25_000);
    vi.mocked(document.hasFocus).mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(5_000);
    expect(record).toHaveBeenLastCalledWith({}, 5);
    record.mockClear();
    vi.setSystemTime(Date.now() + 8 * 3600 * 1000);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    usage.flushUse();
    expect(record.mock.calls[0]?.[1]).toBeLessThanOrEqual(30);
  });

  it("recovers focus on first input when launched hidden without a focus event", async () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    const { usage } = await load();
    usage.installAppUsage();
    vi.advanceTimersByTime(30_000);
    expect(record).not.toHaveBeenCalled();
    vi.mocked(document.hasFocus).mockReturnValue(true);
    window.dispatchEvent(new Event("wheel"));
    window.dispatchEvent(new Event("wheel"));
    vi.advanceTimersByTime(10_000);
    usage.flushUse();
    expect(record).toHaveBeenLastCalledWith({}, 10);
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new KeyboardEvent("keydown"));
    vi.advanceTimersByTime(5_000);
    usage.flushUse();
    expect(record).toHaveBeenLastCalledWith({}, 5);
  });

  it("batches structured events and flushes them", async () => {
    const { usage } = await load();
    usage.trackEvent("   ", "perf");
    usage.trackEvent("app.boot", "   ");
    usage.trackEvent("app.boot", "perf", {
      ok: true,
      durMs: 412.6,
      props: { mount_ms: 120, empty: "  ", flag: true, label: "ok", skip: null, "   ": 1 },
    });
    usage.trackEvent("app.noop", "perf", { props: { empty: "  " } });
    for (let i = 0; i < 205; i += 1) usage.trackEvent("app.fill", "perf");
    usage.flushUse(1_000_000);
    expect(sendEvents).toHaveBeenCalledWith(
      expect.arrayContaining([
        { e: "app.boot", cat: "perf", ok: true, durMs: 413, props: { mount_ms: 120, flag: true, label: "ok" } },
        { e: "app.noop", cat: "perf" },
      ]),
    );
    expect(sendEvents.mock.calls[0]?.[0]).toHaveLength(200);
    sendEvents.mockClear();
    usage.flushUse(1_000_000);
    expect(sendEvents).not.toHaveBeenCalled();
  });

  it("flushes when the window is hidden or closed", async () => {
    const { usage } = await load();
    usage.installAppUsage();
    usage.countUse("tab.notes");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(record).toHaveBeenCalledWith({ "tab.notes": 1 }, 0);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    usage.countUse("tab.files");
    window.dispatchEvent(new Event("pagehide"));
    expect(record).toHaveBeenLastCalledWith({ "tab.files": 1 }, 0);
  });

  it("swallows a failed send", async () => {
    record.mockRejectedValueOnce(new Error("no backend"));
    const { usage } = await load();
    usage.countUse("cmd.a");
    expect(() => usage.flushUse()).not.toThrow();
    await Promise.resolve();
  });
});

describe("failures inside counting", () => {
  it("never reach the caller", async () => {
    const { usage, registry } = await load();
    vi.spyOn(document, "hasFocus").mockImplementation(() => {
      throw new Error("no document");
    });
    catalog.mockImplementationOnce(() => {
      throw new Error("bridge missing");
    });
    vi.spyOn(registry, "railTabIds").mockImplementation(() => {
      throw new Error("registry broke");
    });
    expect(() => usage.installAppUsage()).not.toThrow();
    expect(() => usage.countUse("cmd.a")).not.toThrow();
    expect(() => usage.trackEvent("app.boot", "perf")).not.toThrow();
    expect(() => usage.flushUse()).not.toThrow();
  });
});

describe("installAppUsage", () => {
  it("counts command runs, tracks fpti events, and sends the catalog once", async () => {
    const { usage, registry } = await load();
    registry.registerCommand({ id: "exportPdf", surfaces: ["palette"], label: "Export", order: 1, run: () => {} });
    registry.registerRailTab({ id: "notes", label: "Notes", icon: () => null, section: "explore", order: 1, panel: () => null });
    usage.installAppUsage();
    usage.installAppUsage();
    expect(catalog).toHaveBeenCalledTimes(1);
    expect(catalog.mock.calls[0][0]).toEqual(expect.arrayContaining(["cmd.exportpdf", "tab.notes"]));
    registry.commandsFor("palette", { projectId: null, projectKind: null, theme: "light" })[0].run({
      projectId: null,
      projectKind: null,
      theme: "light",
    });
    usage.flushUse();
    expect(record).toHaveBeenLastCalledWith({ "cmd.exportpdf": 1 }, 0);
    expect(sendEvents).toHaveBeenLastCalledWith([
      { e: "feature.cmd", cat: "fpti", props: { id: "exportpdf" } },
    ]);
  });
});
