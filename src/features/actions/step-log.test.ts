import { describe, expect, it, vi } from "vitest";
import { StepLog } from "./step-log";

const lines = (log: StepLog) => log.getSnapshot().blocks.flat().map((line) => line.text);

describe("StepLog", () => {
  it("joins pieces into lines and keeps blank ones", () => {
    const log = new StepLog();
    log.append("one\r\ntw", "out");
    log.append("o\n\nthree", "out");
    expect(lines(log)).toEqual(["one", "two", "", "three"]);
    log.append("\n", "out");
    expect(lines(log)).toEqual(["one", "two", "", "three"]);
  });

  it("drops colours, also when a code is cut in two", () => {
    const log = new StepLog();
    log.append("\u001b[1;31mred\u001b[0m plain \u001b[3", "out");
    expect(lines(log)).toEqual(["red plain "]);
    log.append("2mgreen\u001b]8;;https://x\u0007link\u001b]8;;\u0007", "out");
    expect(lines(log)).toEqual(["red plain greenlink"]);
  });

  it("shows only the last state of a progress bar", () => {
    const log = new StepLog();
    log.append("10%\r20%\r", "out");
    expect(lines(log)).toEqual(["20%"]);
    log.append("30%\rdone\n", "out");
    expect(lines(log)).toEqual(["done"]);
  });

  it("starts a new line when the other stream speaks", () => {
    const log = new StepLog();
    log.append("half", "out");
    log.append("oops\n", "err");
    expect(log.getSnapshot().blocks.flat()).toEqual([{ text: "half", stream: "out" }, { text: "oops", stream: "err" }]);
  });

  it("keeps memory bounded and says what it left out", () => {
    const log = new StepLog();
    log.append(Array.from({ length: 12_000 }, (_, index) => `line ${index}`).join("\n"), "out");
    log.append("x".repeat(10_000), "err");
    const { blocks, droppedLines } = log.getSnapshot();
    expect(blocks.flat().length).toBeLessThanOrEqual(5400);
    expect(droppedLines + blocks.flat().length).toBe(12_003);
    expect(lines(log).at(-4)).toBe("line 11999");
  });

  it("says where it left output out and never joins the two sides", () => {
    const log = new StepLog();
    log.append("start\nhalf a li", "out");
    log.skip(9000);
    log.append("ne\nend", "out");
    expect(log.getSnapshot()).toMatchObject({ skippedBytes: 9000, skippedAt: 1 });
    expect(log.getSnapshot().blocks.map((block) => block.map((line) => line.text))).toEqual([["start", "half a li"], ["ne", "end"]]);
    log.append("\nmore".repeat(12_000), "out");
    expect(log.getSnapshot().skippedAt).toBe(0);
  });

  it("changes only the last block and tells its listeners", () => {
    const log = new StepLog();
    log.append("a\n".repeat(400), "out");
    const before = log.getSnapshot();
    const listener = vi.fn();
    const stop = log.subscribe(listener);
    log.append("b\n", "out");
    expect(log.getSnapshot().blocks[0]).toBe(before.blocks[0]);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    log.append("c\n", "out");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
