// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.fn(async (_counts: Record<string, number>, _activeS: number) => {});
const catalog = vi.fn(async (_keys: string[]) => {});

vi.mock("@/lib/tauri", () => ({
  appUsageRecord: (counts: Record<string, number>, activeS: number) => record(counts, activeS),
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

  it("counts active time only while focused and recently used", async () => {
    const { usage } = await load();
    usage.installAppUsage();
    vi.advanceTimersByTime(30_000);
    expect(record).toHaveBeenLastCalledWith({}, 30);
    vi.advanceTimersByTime(150_000);
    const idle = record.mock.calls.slice(-1)[0];
    expect(idle?.[1]).toBeLessThanOrEqual(30);
    record.mockClear();
    window.dispatchEvent(new KeyboardEvent("keydown"));
    vi.mocked(document.hasFocus).mockReturnValue(false);
    vi.advanceTimersByTime(30_000);
    expect(record).not.toHaveBeenCalled();
  });

  it("flushes when the window is hidden or closed", async () => {
    const { usage } = await load();
    usage.installAppUsage();
    usage.countUse("tab.notes");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(record).toHaveBeenCalledWith({ "tab.notes": 1 }, 0);
    usage.countUse("tab.files");
    window.dispatchEvent(new Event("pagehide"));
    expect(record).toHaveBeenLastCalledWith({ "tab.files": 1 }, 0);
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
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
    expect(() => usage.flushUse()).not.toThrow();
  });
});

describe("installAppUsage", () => {
  it("counts command runs and sends the catalog of commands and panels once", async () => {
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
  });
});