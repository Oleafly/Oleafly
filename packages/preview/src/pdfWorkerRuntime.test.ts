import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => {
  const state = {
    options: {} as { workerSrc?: string },
    workers: [] as Array<{ promise: Promise<void>; destroy: ReturnType<typeof vi.fn> }>,
    ready: () => Promise.resolve() as Promise<void>,
    install: vi.fn(async () => {}),
  };
  class PDFWorker {
    promise = state.ready();
    destroy = vi.fn();
    constructor() {
      state.workers.push(this);
    }
  }
  return { state, PDFWorker };
});

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: pdf.state.options, PDFWorker: pdf.PDFWorker }));
vi.mock("./pdf.worker?worker&url", () => ({ default: "/assets/pdf.worker.js" }));
vi.mock("./mainThreadWorker", () => ({ installMainThreadPdfWorker: pdf.state.install }));

async function runtime() {
  vi.resetModules();
  return import("./pdfWorkerRuntime");
}

beforeEach(() => {
  pdf.state.workers.length = 0;
  pdf.state.ready = () => Promise.resolve();
  pdf.state.install.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the shared pdf.js worker runtime", () => {
  it("points pdf.js at the bundled worker as soon as it loads", async () => {
    await runtime();
    expect(pdf.state.options.workerSrc).toBe("/assets/pdf.worker.js");
  });

  it("times out a promise with its label and passes its own outcome through unchanged", async () => {
    const { withTimeout } = await runtime();
    await expect(withTimeout(Promise.resolve(7), 10, "seven")).resolves.toBe(7);
    await expect(withTimeout(Promise.reject("not an error"), 10, "plain")).rejects.toBe("not an error");
    vi.useFakeTimers();
    const pending = expect(withTimeout(new Promise(() => {}), 50, "pdf load")).rejects.toThrow(
      "pdf load timed out after 50ms",
    );
    await vi.advanceTimersByTimeAsync(50);
    await pending;
  });

  it("lets a worker go quietly when it is already gone", async () => {
    const { leasePdfWorker } = await runtime();
    const lease = await leasePdfWorker(100, "pdf worker setup");
    pdf.state.workers[0].destroy.mockImplementation(() => {
      throw new Error("already destroyed");
    });
    lease.retire();
    expect(() => lease.release()).not.toThrow();
    expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce();
  });

  it("installs the main-thread worker once per session, again only after a failed install, and holds leases until it is in", async () => {
    const { forceMainThreadPdfWorker, leasePdfWorker } = await runtime();
    pdf.state.install.mockRejectedValueOnce(new Error("no main thread"));
    await expect(forceMainThreadPdfWorker()).rejects.toThrow("no main thread");

    let installed = () => {};
    pdf.state.install.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          installed = resolve;
        }),
    );
    const switching = forceMainThreadPdfWorker();
    const leasing = leasePdfWorker(100, "pdf worker setup");
    await Promise.resolve();
    expect(pdf.state.workers).toHaveLength(0);
    installed();
    await switching;
    await expect(leasing).resolves.toMatchObject({ worker: pdf.state.workers[0] });

    await forceMainThreadPdfWorker();
    expect(pdf.state.install).toHaveBeenCalledTimes(2);
  });

  it("shares one worker between leases and keeps it while anyone still uses it", async () => {
    const { leasePdfWorker, hasSharedPdfWorker } = await runtime();
    expect(hasSharedPdfWorker()).toBe(false);
    const first = await leasePdfWorker(100, "pdf worker setup");
    const second = await leasePdfWorker(100, "pdf worker setup");
    expect(second.worker).toBe(first.worker);
    expect(pdf.state.workers).toHaveLength(1);
    first.release();
    first.release();
    second.release();
    expect(hasSharedPdfWorker()).toBe(true);
    expect(pdf.state.workers[0].destroy).not.toHaveBeenCalled();
  });

  it("hands out a fresh worker after a retire and destroys the old one when its last user lets go", async () => {
    const { leasePdfWorker } = await runtime();
    const wedged = await leasePdfWorker(100, "pdf worker setup");
    const other = await leasePdfWorker(100, "pdf worker setup");
    wedged.retire();
    const fresh = await leasePdfWorker(100, "pdf worker setup");
    expect(fresh.worker).not.toBe(wedged.worker);
    wedged.release();
    expect(pdf.state.workers[0].destroy).not.toHaveBeenCalled();
    other.release();
    expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce();
    expect(pdf.state.workers[1].destroy).not.toHaveBeenCalled();
  });

  it("keeps the shared worker when a load is cancelled, and retires one that never gets ready however often loads restart", async () => {
    const { leasePdfWorker } = await runtime();
    vi.useFakeTimers();
    pdf.state.ready = () => new Promise<void>(() => {});
    const alreadyCancelled = new AbortController();
    alreadyCancelled.abort();
    await expect(leasePdfWorker(1_000, "pdf worker setup", alreadyCancelled.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const cancelled = new AbortController();
      const opening = leasePdfWorker(1_000, "pdf worker setup", cancelled.signal);
      await vi.advanceTimersByTimeAsync(200);
      cancelled.abort();
      await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    }
    expect(pdf.state.workers).toHaveLength(1);
    expect(pdf.state.workers[0].destroy).not.toHaveBeenCalled();
    const waiting = expect(leasePdfWorker(1_000, "pdf worker setup")).rejects.toThrow("timed out after 1000ms");
    await vi.advanceTimersByTimeAsync(200);
    await waiting;
    expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce();

    pdf.state.ready = () => Promise.resolve();
    const fresh = await leasePdfWorker(1_000, "pdf worker setup");
    expect(fresh.worker).toBe(pdf.state.workers[1]);
  });

  it("lets an unused worker go after a minute and right away when asked", async () => {
    const { leasePdfWorker, disposeIdlePdfWorker, hasSharedPdfWorker } = await runtime();
    vi.useFakeTimers();
    const lease = await leasePdfWorker(100, "pdf worker setup");
    lease.release();
    await vi.advanceTimersByTimeAsync(59_000);
    const again = await leasePdfWorker(100, "pdf worker setup");
    again.release();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(pdf.state.workers[0].destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce();
    expect(hasSharedPdfWorker()).toBe(false);

    const held = await leasePdfWorker(100, "pdf worker setup");
    disposeIdlePdfWorker();
    expect(pdf.state.workers[1].destroy).not.toHaveBeenCalled();
    held.release();
    disposeIdlePdfWorker();
    expect(pdf.state.workers[1].destroy).toHaveBeenCalledOnce();
  });

  it("moves later leases to a new worker once parsing switches to the main thread", async () => {
    const { leasePdfWorker, forceMainThreadPdfWorker } = await runtime();
    const lease = await leasePdfWorker(100, "pdf worker setup");
    await forceMainThreadPdfWorker();
    const next = await leasePdfWorker(100, "main-thread PDF worker setup");
    expect(next.worker).not.toBe(lease.worker);
    lease.release();
    expect(pdf.state.workers[0].destroy).toHaveBeenCalledOnce();
  });

  it("closes a document before letting its worker go, and retires the worker when closing hangs", async () => {
    const { closePdfTask } = await runtime();
    const order: string[] = [];
    const lease = (name: string) => ({
      worker: {} as never,
      retire: vi.fn(() => void order.push(`${name} retired`)),
      release: vi.fn(() => void order.push(`${name} released`)),
    });
    closePdfTask({ destroy: async () => void order.push("document closed") } as never, lease("closed"));
    await vi.waitFor(() => expect(order).toEqual(["document closed", "closed released"]));

    const failed = lease("failed");
    closePdfTask({ destroy: () => Promise.reject(new Error("worker gone")) } as never, failed);
    await vi.waitFor(() => expect(failed.release).toHaveBeenCalledOnce());
    expect(failed.retire).not.toHaveBeenCalled();

    vi.useFakeTimers();
    const hung = lease("hung");
    closePdfTask({ destroy: () => new Promise<void>(() => {}) } as never, hung);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(hung.release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(order.slice(-2)).toEqual(["hung retired", "hung released"]);

    const none = lease("none");
    closePdfTask(null, none);
    expect(none.release).toHaveBeenCalledOnce();
    expect(() => closePdfTask(null, null)).not.toThrow();
  });
});
