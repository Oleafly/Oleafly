import { describe, expect, it, vi } from "vitest";
import { createPdfLoadAttempts } from "./pdfLoadStrategy";

describe("PDF load strategy", () => {
  it("falls back to the main-thread worker after one failed text-capable worker attempt", async () => {
    const open = vi.fn(async () => "open");
    const openAndProbe = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("worker unavailable"))
      .mockResolvedValueOnce("fallback");
    const enableMainThread = vi.fn(async () => {});
    const attempts = createPdfLoadAttempts(true, open, openAndProbe, enableMainThread);

    await expect(attempts[0]()).rejects.toThrow("worker unavailable");
    await expect(attempts[1]()).resolves.toBe("fallback");
    expect(open).not.toHaveBeenCalled();
    expect(enableMainThread).toHaveBeenCalledOnce();
    expect(openAndProbe).toHaveBeenCalledTimes(2);
  });

  it("uses the same fallback for PDFs that legitimately contain no text", async () => {
    const open = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("worker unavailable"))
      .mockResolvedValueOnce("fallback");
    const openAndProbe = vi.fn(async () => "probed");
    const enableMainThread = vi.fn(async () => {});
    const attempts = createPdfLoadAttempts(false, open, openAndProbe, enableMainThread);

    await expect(attempts[0]()).rejects.toThrow("worker unavailable");
    await expect(attempts[1]()).resolves.toBe("fallback");
    expect(openAndProbe).not.toHaveBeenCalled();
    expect(enableMainThread).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("tries a fresh worker before the main thread when the load started on a reused one", async () => {
    const open = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("reused worker wedged"))
      .mockRejectedValueOnce(new Error("fresh worker failed too"))
      .mockResolvedValueOnce("main thread");
    const enableMainThread = vi.fn(async () => {});
    const attempts = createPdfLoadAttempts(false, open, vi.fn(), enableMainThread, true);

    expect(attempts).toHaveLength(3);
    await expect(attempts[0]()).rejects.toThrow("reused worker wedged");
    await expect(attempts[1]()).rejects.toThrow("fresh worker failed too");
    expect(enableMainThread).not.toHaveBeenCalled();
    await expect(attempts[2]()).resolves.toBe("main thread");
    expect(enableMainThread).toHaveBeenCalledOnce();
  });
});
