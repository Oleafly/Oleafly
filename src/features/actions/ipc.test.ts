import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runActionStep, type StepRequest } from "./ipc";

const mocks = vi.hoisted(() => ({
  channel: { onmessage: (_event: unknown): void => undefined },
  invoke: vi.fn(async (): Promise<unknown> => ({ outcome: "finished", code: 1, stdout: null, tooLong: false })),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor() {
      mocks.channel = this as never;
    }
  },
  invoke: mocks.invoke,
}));

const request = { runId: "r" } as StepRequest;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("gives the result only after the last output came", async () => {
  const seen: unknown[] = [];
  const done = vi.fn();
  const run = runActionStep(request, (event) => seen.push(event)).then(done);
  await vi.advanceTimersByTimeAsync(100);
  expect(done).not.toHaveBeenCalled();
  mocks.channel.onmessage({ event: "output", stream: "stderr", text: "! Undefined" });
  mocks.channel.onmessage({ event: "ended" });
  await run;
  expect(seen).toEqual([{ event: "output", stream: "stderr", text: "! Undefined" }]);
  expect(done).toHaveBeenCalledWith(expect.objectContaining({ code: 1 }));
  expect(vi.getTimerCount()).toBe(0);
});

it("doesn't hang when the end never comes, and fails at once when the step can't start", async () => {
  const done = vi.fn();
  void runActionStep(request, () => {}).then(done);
  await vi.advanceTimersByTimeAsync(5000);
  expect(done).toHaveBeenCalled();
  mocks.invoke.mockRejectedValueOnce("actions.not_found");
  await expect(runActionStep(request, () => {})).rejects.toBe("actions.not_found");
});
