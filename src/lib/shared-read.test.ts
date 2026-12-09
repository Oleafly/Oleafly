import { describe, expect, it, vi } from "vitest";
import { sharedReads } from "./shared-read";

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("sharedReads", () => {
  it("gives every caller of a key in the same moment one read", async () => {
    const read = sharedReads<string>();
    const load = vi.fn(async () => "main");

    const a = read("paper", load);
    const b = read("paper", load);
    const other = read("thesis", load);

    expect(b).toBe(a);
    expect(other).not.toBe(a);
    expect(load).toHaveBeenCalledTimes(2);
    await expect(a).resolves.toBe("main");
  });

  it("reads again for a later caller, even while the earlier read is still under way", async () => {
    const read = sharedReads<string>();
    const pending = new Promise<string>(() => {});
    read("paper", () => pending);
    await nextTask();

    const fresh = vi.fn(async () => "draft");
    await expect(read("paper", fresh)).resolves.toBe("draft");
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it("never hands out a read that has already finished", async () => {
    const read = sharedReads<string>();
    await expect(read("paper", async () => "main")).resolves.toBe("main");
    const fresh = vi.fn(async () => "draft");
    await expect(read("paper", fresh)).resolves.toBe("draft");
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it("lets a failed read fail for everyone who shared it", async () => {
    const read = sharedReads<number>();
    const failing = () => Promise.reject(new Error("offline"));
    const a = read("paper", failing);
    const b = read("paper", async () => 2);
    await expect(a).rejects.toThrow("offline");
    await expect(b).rejects.toThrow("offline");
  });
});
