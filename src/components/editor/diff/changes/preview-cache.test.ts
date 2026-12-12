import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent-turns", () => ({ agentTurnPreview: vi.fn() }));

import { agentTurnPreview, type TurnFilePreview, type TurnUnit } from "@/lib/agent-turns";
import {
  cachedPreview,
  loadPreview,
  MAX_PREVIEW_CHARS,
  MAX_PREVIEWS,
  previewKey,
  previewsInFlight,
  resetPreviewCache,
  samePreview,
} from "./preview-cache";

const preview = vi.mocked(agentTurnPreview);

function filePreview(index: number, text = "after"): TurnFilePreview {
  return { index, path: `f${index}.tex`, change: "modified", before: "before", after: text, binary: false, tooLarge: false, state: "applied", units: [] };
}

function unit(id: string, state: TurnUnit["state"]): TurnUnit {
  return { id, kind: "text", fromA: 0, toA: 1, fromB: 0, toB: 1, line: 1, beforeLines: [1, 1], afterLines: [1, 1], currentLines: [1, 1], state };
}

function deferred() {
  const calls: { index: number; resolve: () => void }[] = [];
  preview.mockImplementation(
    (_project, _snapshot, index) =>
      new Promise((resolve) => {
        calls.push({ index, resolve: () => resolve(filePreview(index)) });
      }),
  );
  return calls;
}

afterEach(() => {
  resetPreviewCache();
  preview.mockReset();
});

describe("preview cache", () => {
  it("runs at most four previews at once and starts the next as one finishes", async () => {
    const calls = deferred();
    const loads = Array.from({ length: 6 }, (_, index) => loadPreview("paper", "s1", index, 0));
    expect(calls).toHaveLength(4);
    expect(previewsInFlight()).toBe(4);
    calls[0].resolve();
    await loads[0];
    await vi.waitFor(() => expect(calls).toHaveLength(5));
    for (const call of calls.slice(1)) call.resolve();
    await vi.waitFor(() => expect(calls).toHaveLength(6));
    calls[5].resolve();
    await Promise.all(loads);
    expect(previewsInFlight()).toBe(0);
  });

  it("asks once for the same file and serves it from the cache afterwards", async () => {
    preview.mockResolvedValue(filePreview(0));
    const [first, second] = await Promise.all([loadPreview("paper", "s1", 0, 0), loadPreview("paper", "s1", 0, 0)]);
    expect(first).toBe(second);
    expect(await loadPreview("paper", "s1", 0, 0)).toBe(first);
    expect(preview).toHaveBeenCalledOnce();
    expect(cachedPreview(previewKey("s1", 0, 0))).toBe(first);
  });

  it("asks again after a review change and drops the older copy of that file", async () => {
    preview.mockResolvedValueOnce(filePreview(0, "old")).mockResolvedValueOnce(filePreview(0, "new"));
    await loadPreview("paper", "s1", 0, 0);
    const fresh = await loadPreview("paper", "s1", 0, 1);
    expect(fresh.after).toBe("new");
    expect(cachedPreview(previewKey("s1", 0, 0))).toBeNull();
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently used preview past the limit", async () => {
    preview.mockImplementation(async (_project, _snapshot, index) => filePreview(index));
    for (let index = 0; index <= MAX_PREVIEWS; index++) await loadPreview("paper", "s1", index, 0);
    expect(cachedPreview(previewKey("s1", 0, 0))).toBeNull();
    expect(cachedPreview(previewKey("s1", MAX_PREVIEWS, 0))).not.toBeNull();
  });

  it("does not keep a failed preview", async () => {
    preview.mockRejectedValueOnce(new Error("gone")).mockResolvedValueOnce(filePreview(0));
    await expect(loadPreview("paper", "s1", 0, 0)).rejects.toThrow("gone");
    expect((await loadPreview("paper", "s1", 0, 0)).index).toBe(0);
  });

  it("tells unchanged previews apart from changed ones", () => {
    const shown = filePreview(0);
    expect(samePreview(shown, shown)).toBe(true);
    expect(samePreview(filePreview(0), filePreview(0))).toBe(true);
    expect(samePreview(filePreview(0), filePreview(0, "other"))).toBe(false);
    expect(samePreview(null, filePreview(0))).toBe(false);
  });

  it("compares the review state of every change", () => {
    const withUnits = (state: TurnUnit["state"]): TurnFilePreview => ({ ...filePreview(0), units: [unit("a", "applied"), unit("b", state)] });
    expect(samePreview(withUnits("applied"), withUnits("applied"))).toBe(true);
    expect(samePreview(withUnits("applied"), withUnits("undone"))).toBe(false);
    expect(samePreview(withUnits("applied"), { ...withUnits("applied"), units: [unit("a", "applied"), unit("c", "applied")] })).toBe(false);
  });

  it("keeps a preview of a file with no text on one side", async () => {
    preview.mockResolvedValue({ ...filePreview(0), before: null, after: null });
    const loaded = await loadPreview("paper", "s1", 0, 0);
    expect(cachedPreview(previewKey("s1", 0, 0))).toBe(loaded);
  });

  it("keeps the newest preview even when it alone is larger than the whole budget", async () => {
    preview.mockResolvedValueOnce(filePreview(0)).mockResolvedValueOnce(filePreview(1, "x".repeat(MAX_PREVIEW_CHARS + 1)));
    await loadPreview("paper", "s1", 0, 0);
    const huge = await loadPreview("paper", "s1", 1, 0);
    expect(cachedPreview(previewKey("s1", 1, 0))).toBe(huge);
    expect(cachedPreview(previewKey("s1", 0, 0))).toBeNull();
  });
});
