import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ collabServerProbe: vi.fn() }));

vi.mock("@/lib/tauri-collab", () => ({ collabServerProbe: mocks.collabServerProbe }));

import { OLEAFLY_SERVER, oleaflyServerAnswers } from "./default-server";

beforeEach(() => {
  mocks.collabServerProbe.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("oleaflyServerAnswers", () => {
  it("is true when the public server answers", async () => {
    mocks.collabServerProbe.mockResolvedValue({});
    await expect(oleaflyServerAnswers()).resolves.toBe(true);
    expect(mocks.collabServerProbe).toHaveBeenCalledWith(OLEAFLY_SERVER.url);
  });

  it("is false when the check fails", async () => {
    mocks.collabServerProbe.mockRejectedValue(new Error("unreachable"));
    await expect(oleaflyServerAnswers()).resolves.toBe(false);
  });

  it("is false when the check can't start", async () => {
    mocks.collabServerProbe.mockImplementation(() => {
      throw new Error("no backend");
    });
    await expect(oleaflyServerAnswers()).resolves.toBe(false);
  });

  it("gives up after two and a half seconds and ignores an answer that comes later", async () => {
    vi.useFakeTimers();
    let answer: (value: unknown) => void = () => {};
    mocks.collabServerProbe.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const settled = vi.fn();
    const result = oleaflyServerAnswers().then((answers) => {
      settled(answers);
      return answers;
    });
    await vi.advanceTimersByTimeAsync(2499);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith(false);
    answer({});
    await expect(result).resolves.toBe(false);
    expect(settled).toHaveBeenCalledTimes(1);
  });
});
