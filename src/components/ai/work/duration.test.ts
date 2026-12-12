import { describe, expect, it } from "vitest";
import { formatElapsed, formatWorkDuration } from "./duration";

describe("formatWorkDuration", () => {
  it.each([
    [0, "0s"],
    [40, "0.1s"],
    [999, "1.0s"],
    [1_000, "1.0s"],
    [9_600, "9.6s"],
    [9_940, "9.9s"],
    [9_960, "10s"],
    [15_000, "15s"],
    [59_400, "59s"],
    [59_500, "1m 0s"],
    [60_000, "1m 0s"],
    [65_000, "1m 5s"],
    [3_599_500, "1h"],
    [3_600_000, "1h"],
    [3_605_000, "1h 5s"],
    [3_720_000, "1h 2m 0s"],
    [3_725_000, "1h 2m 5s"],
  ])("formats %d ms as %s", (ms, expected) => {
    expect(formatWorkDuration(ms)).toBe(expected);
  });

  it("never shows a negative or broken span", () => {
    expect(formatWorkDuration(-5)).toBe("0s");
    expect(formatWorkDuration(Number.NaN)).toBe("0s");
    expect(formatWorkDuration(Number.POSITIVE_INFINITY)).toBe("0s");
  });
});

describe("formatElapsed", () => {
  it.each([
    [0, "0s"],
    [999, "0s"],
    [9_600, "9s"],
    [59_999, "59s"],
    [60_000, "1m 0s"],
    [65_400, "1m 5s"],
    [3_723_900, "1h 2m 3s"],
  ])("counts %d ms as %s without decimals", (ms, expected) => {
    expect(formatElapsed(ms)).toBe(expected);
  });

  it("stays at zero for a clock that runs behind the start", () => {
    expect(formatElapsed(-1_200)).toBe("0s");
  });
});
