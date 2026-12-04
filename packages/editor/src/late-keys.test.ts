// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { LATE_KEYS_SETTLE_MS, LateKeys, pastedData } from "./late-keys";

afterEach(() => vi.useRealTimers());

function key(type: "keydown" | "keyup", name: string, timeStamp: number, code = name): KeyboardEvent {
  const event = new KeyboardEvent(type, { key: name, code });
  Object.defineProperty(event, "timeStamp", { value: timeStamp });
  return event;
}

function repair(rewound = true) {
  return { rewind: vi.fn(() => rewound), replay: vi.fn() };
}

describe("LateKeys", () => {
  it("does nothing when no key pressed before the paste arrives after it", () => {
    const keys = new LateKeys();
    const fix = repair();
    keys.pasted(1000, fix);
    keys.keyUp(key("keyup", "v", 990, "KeyV"));
    keys.keyDown(key("keydown", "a", 1200, "KeyA"));
    expect(fix.rewind).not.toHaveBeenCalled();
    expect(fix.replay).not.toHaveBeenCalled();
  });

  it("puts the paste back after the keys pressed before it, once the paste chord is released", () => {
    const keys = new LateKeys();
    const fix = repair();
    keys.keyDown(key("keydown", "Backspace", 940));
    keys.pasted(1000, fix);
    keys.keyUp(key("keyup", "Backspace", 941));
    expect(fix.replay).not.toHaveBeenCalled();
    for (let index = 0; index < 4; index += 1) {
      keys.keyDown(key("keydown", "Backspace", 950));
      keys.keyUp(key("keyup", "Backspace", 951));
    }
    expect(fix.rewind).toHaveBeenCalledTimes(1);
    expect(fix.replay).not.toHaveBeenCalled();
    keys.keyUp(key("keyup", "v", 990, "KeyV"));
    expect(fix.replay).toHaveBeenCalledTimes(1);
  });

  it("puts the paste back before a key pressed after it", () => {
    const keys = new LateKeys();
    const fix = repair();
    keys.pasted(1000, fix);
    keys.keyDown(key("keydown", "Backspace", 950));
    keys.keyDown(key("keydown", "ArrowLeft", 1010));
    expect(fix.replay).toHaveBeenCalledTimes(1);
  });

  it("waits for a real key before taking the paste back, and settles on its own", () => {
    vi.useFakeTimers();
    const keys = new LateKeys();
    const fix = repair();
    keys.pasted(1000, fix);
    keys.keyDown(key("keydown", "Shift", 940, "ShiftLeft"));
    expect(fix.rewind).not.toHaveBeenCalled();
    keys.keyDown(key("keydown", "ArrowLeft", 945));
    expect(fix.rewind).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LATE_KEYS_SETTLE_MS);
    expect(fix.replay).toHaveBeenCalledTimes(1);
  });

  it("leaves the paste alone when it can no longer be taken back", () => {
    const keys = new LateKeys();
    const fix = repair(false);
    keys.pasted(1000, fix);
    keys.keyDown(key("keydown", "Backspace", 950));
    keys.keyDown(key("keydown", "Backspace", 951));
    keys.keyUp(key("keyup", "v", 990, "KeyV"));
    expect(fix.rewind).toHaveBeenCalledTimes(1);
    expect(fix.replay).not.toHaveBeenCalled();
  });

  it("forgets the keys held down when the editor loses focus", () => {
    const keys = new LateKeys();
    const fix = repair();
    keys.keyDown(key("keydown", "v", 900, "KeyV"));
    keys.blur();
    keys.pasted(1000, fix);
    keys.keyDown(key("keydown", "Backspace", 950));
    keys.keyUp(key("keyup", "v", 990, "KeyV"));
    expect(fix.replay).toHaveBeenCalledTimes(1);
  });

  it("ignores keys from long before the paste", () => {
    const keys = new LateKeys();
    const fix = repair();
    keys.pasted(10_000, fix);
    keys.keyDown(key("keydown", "Backspace", 100));
    expect(fix.rewind).not.toHaveBeenCalled();
  });
});

describe("pastedData", () => {
  const transfer = (data: Record<string, string>, files = 0) =>
    ({ getData: (type: string) => data[type] ?? "", files: { length: files } }) as unknown as DataTransfer;

  it("keeps plain text and HTML, and skips files and empty pastes", () => {
    expect(pastedData(transfer({ "text/plain": "MS-AS" }))).toEqual({ text: "MS-AS", html: "" });
    expect(pastedData(transfer({ "text/html": "<b>x</b>" }))).toEqual({ text: "", html: "<b>x</b>" });
    expect(pastedData(transfer({ "text/plain": "x" }, 1))).toBeNull();
    expect(pastedData(transfer({}))).toBeNull();
    expect(pastedData(null)).toBeNull();
  });
});
