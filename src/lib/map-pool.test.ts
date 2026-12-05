import { describe, expect, it } from "vitest";
import { mapPool } from "./map-pool";

describe("mapPool", () => {
  it("keeps results in order and never runs more than the limit at once", async () => {
    let running = 0;
    let most = 0;
    const result = await mapPool([30, 5, 20, 1, 10], 2, async (delay, index) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, delay));
      running -= 1;
      return index * 10;
    });
    expect(result).toEqual([0, 10, 20, 30, 40]);
    expect(most).toBe(2);
  });

  it("answers an empty list at once and treats a limit below one as one", async () => {
    expect(await mapPool([], 4, async () => 1)).toEqual([]);
    expect(await mapPool(["a", "b"], 0, async (item) => item.toUpperCase())).toEqual(["A", "B"]);
  });

  it("rejects when a task fails", async () => {
    await expect(mapPool([1, 2], 2, async (item) => Promise.reject(new Error(`bad ${item}`)))).rejects.toThrow("bad 1");
  });
});
