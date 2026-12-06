import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlignLine } from "./align";

const lines = (text: string): AlignLine[] => [{ keys: text.split(" "), joins: text.split(" ").map(() => false) }];

class FakeWorker {
  static instances: FakeWorker[] = [];
  listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};
  posted: unknown[] = [];
  terminated = false;
  constructor() {
    FakeWorker.instances.push(this);
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void) {
    this.listeners[type] = [...(this.listeners[type] ?? []), listener];
  }
  postMessage(message: { id: number }) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  emit(type: string, data: unknown) {
    for (const listener of this.listeners[type] ?? []) listener({ data });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  FakeWorker.instances = [];
});

describe("alignInBackground", () => {
  it("aligns on the page when workers aren't available", async () => {
    vi.stubGlobal("Worker", undefined);
    const { alignInBackground } = await import("./align-client");
    const result = await alignInBackground(lines("a b"), lines("a c"));
    expect([...result.afterChanged]).toEqual([0, 1]);
  });

  it("hands the work to a worker and returns its answer", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { alignInBackground } = await import("./align-client");
    const pending = alignInBackground(lines("a"), lines("a"));
    const worker = FakeWorker.instances[0];
    const { id } = worker.posted[0] as { id: number };
    const answer = { beforeChanged: new Uint8Array(1), afterChanged: new Uint8Array(1), afterToBefore: new Int32Array([0]) };
    worker.emit("message", { id: 999 });
    worker.emit("message", { id, result: answer });
    expect(await pending).toBe(answer);
  });

  it("falls back to the page when the worker reports an error or dies", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { alignInBackground } = await import("./align-client");
    const failed = alignInBackground(lines("x"), lines("y"));
    const worker = FakeWorker.instances[0];
    worker.emit("message", { id: (worker.posted[0] as { id: number }).id, error: "boom" });
    expect([...(await failed).afterChanged]).toEqual([1]);
    const dying = alignInBackground(lines("x"), lines("y"));
    worker.emit("error", {});
    expect(worker.terminated).toBe(true);
    expect([...(await dying).beforeChanged]).toEqual([1]);
  });

  it("stops without aligning when the review closes", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { alignInBackground, stopAlignWorker, AlignClosed } = await import("./align-client");
    const pending = alignInBackground(lines("x"), lines("y"));
    stopAlignWorker();
    await expect(pending).rejects.toBeInstanceOf(AlignClosed);
  });
});
