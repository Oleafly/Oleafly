// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import type { KeyboardEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DictationEvent } from "@/lib/dictation";

const backend = vi.hoisted(() => ({
  status: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
  register: vi.fn(),
  mark: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/dictation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dictation")>()),
  dictationStatus: backend.status,
  startDictation: backend.start,
  stopDictation: backend.stop,
  cancelDictation: backend.cancel,
  registerDictationTarget: backend.register,
  markDictationTarget: backend.mark,
}));
vi.mock("@/lib/log", () => ({ logError: backend.logError }));

import { useDictationStore } from "@/store/dictation";
import { createDictationMeter, forgetDictationStatus, METER_BARS, useDictation } from "./use-dictation";

let events: (event: DictationEvent) => void = () => {};
const detach = vi.fn();
const shellElement = document.createElement("div");

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function key(name: string, extra: Partial<KeyboardEvent<HTMLElement>> = {}) {
  return { key: name, shiftKey: false, preventDefault: vi.fn(), ...extra } as unknown as KeyboardEvent<HTMLElement>;
}

function mount(insert = vi.fn()) {
  const view = renderHook(() => useDictation({ composerId: "p1:builtin", shell: () => shellElement, insert }));
  return { ...view, insert };
}

beforeEach(() => {
  for (const mock of Object.values(backend)) mock.mockReset();
  detach.mockReset();
  forgetDictationStatus();
  Object.assign(globalThis, { isTauri: true });
  backend.status.mockResolvedValue({ supported: true, privacySettings: true });
  backend.start.mockImplementation(async (_options, onEvent) => {
    events = onEvent;
    return detach;
  });
  backend.stop.mockResolvedValue(" Hello there. ");
  backend.cancel.mockResolvedValue(undefined);
  backend.register.mockReturnValue(() => {});
  useDictationStore.setState({ model: "small", device: "default", language: "de", enter: "insert" });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "isTauri");
});

describe("createDictationMeter", () => {
  it("keeps the latest levels, the time and the progress", () => {
    const meter = createDictationMeter();
    const listener = vi.fn();
    const stop = meter.subscribe(listener);
    expect(meter.snapshot().levels).toHaveLength(METER_BARS);
    meter.level(0.5, 1200);
    meter.level(0.25, 1250);
    expect(meter.snapshot().levels.slice(-2)).toEqual([0.5, 0.25]);
    expect(meter.snapshot().levels).toHaveLength(METER_BARS);
    expect(meter.snapshot().elapsedMs).toBe(1250);
    meter.progress(1, 3);
    expect(meter.snapshot()).toMatchObject({ chunk: 1, chunks: 3 });
    meter.reset();
    expect(meter.snapshot()).toMatchObject({ elapsedMs: 0, chunks: 0 });
    stop();
    meter.level(1, 1);
    expect(listener).toHaveBeenCalledTimes(4);
  });
});

describe("useDictation", () => {
  it("stays hidden outside the desktop app and where the engine cannot run", async () => {
    Reflect.deleteProperty(globalThis, "isTauri");
    const web = mount();
    expect(web.result.current.available).toBe(false);
    expect(backend.status).not.toHaveBeenCalled();
    web.unmount();
    Object.assign(globalThis, { isTauri: true });
    backend.status.mockResolvedValue({ supported: false, privacySettings: false });
    const old = mount();
    await waitFor(() => expect(backend.status).toHaveBeenCalled());
    expect(old.result.current.available).toBe(false);
    expect(backend.register).not.toHaveBeenCalled();
  });

  it("records, then puts the transcript in and goes back to idle", async () => {
    const { result, insert } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.privacySettings).toBe(true);
    await act(async () => result.current.start());
    expect(backend.start).toHaveBeenCalledWith({ model: "small", device: "default", language: "de" }, expect.any(Function));
    expect(result.current.phase).toBe("recording");
    act(() => events({ kind: "level", level: 0.4, elapsedMs: 900 }));
    expect(result.current.meter.snapshot().elapsedMs).toBe(900);
    act(() => events({ kind: "partial", text: "Hello the" }));
    expect(result.current.meter.snapshot().text).toBe("Hello the");
    expect(result.current.phase).toBe("recording");
    await act(async () => result.current.finish(false));
    expect(insert).toHaveBeenCalledWith("Hello there.", false);
    expect(detach).toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
  });

  it("shows transcription progress, inserts nothing for silence and says no speech was heard", async () => {
    const stop = deferred<string>();
    backend.stop.mockReturnValue(stop.promise);
    const { result, insert } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => result.current.start());
    act(() => result.current.finish(true));
    expect(result.current.phase).toBe("transcribing");
    act(() => events({ kind: "transcribing", chunk: 1, chunks: 3 }));
    expect(result.current.meter.snapshot()).toMatchObject({ chunk: 1, chunks: 3 });
    await act(async () => stop.resolve("   "));
    expect(insert).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
    expect(result.current.problem).toEqual({ code: "noSpeech" });
  });

  it("finishes on its own at the time limit or when the microphone goes away", async () => {
    const { result, insert } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => result.current.start());
    await act(async () => events({ kind: "limit" }));
    expect(insert).toHaveBeenCalledWith("Hello there.", false);
    await act(async () => result.current.start());
    await act(async () => events({ kind: "interrupted", message: "unplugged" }));
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it("ignores a second start and a finish when not recording", async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.finish(false));
    expect(backend.stop).not.toHaveBeenCalled();
    await act(async () => result.current.start());
    await act(async () => result.current.start());
    expect(backend.start).toHaveBeenCalledTimes(1);
  });

  it("reports why dictation could not start", async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    backend.start.mockRejectedValueOnce({ code: "modelMissing", model: "small", bytes: 190_085_487 });
    await act(async () => result.current.start());
    expect(result.current.phase).toBe("idle");
    expect(result.current.problem).toEqual({ code: "modelMissing", model: "small", bytes: 190_085_487 });
    act(() => result.current.dismiss());
    expect(result.current.problem).toBeNull();
    backend.start.mockRejectedValueOnce({ code: "busy" });
    await act(async () => result.current.start());
    expect(result.current.problem).toBeNull();
  });

  it("reports a failed transcription", async () => {
    const { result } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => result.current.start());
    backend.stop.mockRejectedValueOnce("decoder failed");
    await act(async () => result.current.finish(false));
    expect(result.current.problem).toEqual({ code: "failed", message: "decoder failed" });
  });

  it("cancels a recording at once and logs a failed cancel", async () => {
    const { result, insert } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.cancel());
    expect(backend.cancel).not.toHaveBeenCalled();
    await act(async () => result.current.start());
    backend.cancel.mockRejectedValueOnce("gone");
    act(() => result.current.cancel());
    expect(result.current.phase).toBe("idle");
    expect(detach).toHaveBeenCalled();
    await waitFor(() => expect(backend.logError).toHaveBeenCalledWith("cancel dictation", "gone"));
    expect(insert).not.toHaveBeenCalled();
  });

  it("cancels while the microphone is still opening", async () => {
    const opening = deferred<() => void>();
    backend.start.mockReturnValueOnce(opening.promise);
    const { result } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.start());
    expect(result.current.phase).toBe("starting");
    act(() => result.current.cancel());
    expect(result.current.phase).toBe("starting");
    backend.cancel.mockClear();
    await act(async () => opening.resolve(detach));
    expect(result.current.phase).toBe("idle");
    expect(detach).toHaveBeenCalled();
    expect(backend.cancel).toHaveBeenCalledOnce();
  });

  it("closes a microphone that opens after the message box is gone", async () => {
    const opening = deferred<() => void>();
    backend.start.mockReturnValueOnce(opening.promise);
    const { result, unmount } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.start());
    unmount();
    backend.cancel.mockReset().mockRejectedValue("gone");
    await act(async () => opening.resolve(detach));
    expect(detach).toHaveBeenCalled();
    expect(backend.cancel).toHaveBeenCalledOnce();
    await waitFor(() => expect(backend.logError).toHaveBeenCalledWith("cancel dictation", "gone"));
  });

  it("cancels while transcribing and drops the text", async () => {
    const stop = deferred<string>();
    backend.stop.mockReturnValue(stop.promise);
    const { result, insert } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => result.current.start());
    act(() => result.current.finish(false));
    act(() => result.current.cancel());
    expect(backend.cancel).toHaveBeenCalled();
    await act(async () => stop.reject({ code: "cancelled" }));
    expect(insert).not.toHaveBeenCalled();
    expect(result.current.problem).toBeNull();
    expect(result.current.phase).toBe("idle");
  });

  it("answers Enter and Escape only while dictating", async () => {
    const { result, insert } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.handleKey(key("Enter"))).toBe(false);
    await act(async () => result.current.start());
    expect(result.current.handleKey(key("Enter", { shiftKey: true }))).toBe(false);
    const confirming = new window.KeyboardEvent("keydown", { key: "Enter", keyCode: 229 });
    expect(result.current.handleKey(confirming as never)).toBe(false);
    expect(result.current.handleKey(key("a"))).toBe(false);
    useDictationStore.setState({ enter: "send" });
    const enter = key("Enter");
    await act(async () => {
      expect(result.current.handleKey(enter)).toBe(true);
    });
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(insert).toHaveBeenCalledWith("Hello there.", true);
    await act(async () => result.current.start());
    const esc = key("Escape");
    act(() => {
      expect(result.current.handleKey(esc)).toBe(true);
    });
    expect(esc.preventDefault).toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
  });

  it("swallows Enter while transcribing", async () => {
    backend.stop.mockReturnValue(new Promise(() => {}));
    const { result } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => result.current.start());
    act(() => result.current.finish(false));
    const enter = key("Enter");
    expect(result.current.handleKey(enter)).toBe(true);
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(backend.stop).toHaveBeenCalledTimes(1);
  });

  it("offers itself to the palette and notes when its composer has focus", async () => {
    const unregister = vi.fn();
    backend.register.mockReturnValue(unregister);
    const { result, unmount } = mount();
    await waitFor(() => expect(backend.register).toHaveBeenCalled());
    const [id, target] = backend.register.mock.calls[0];
    expect(id).toBe("p1:builtin");
    expect(target.shell()).toBe(shellElement);
    shellElement.dispatchEvent(new FocusEvent("focusin"));
    expect(backend.mark).toHaveBeenCalledWith("p1:builtin");
    await act(async () => target.start());
    expect(result.current.phase).toBe("recording");
    unmount();
    expect(unregister).toHaveBeenCalled();
    expect(backend.cancel).toHaveBeenCalled();
    shellElement.dispatchEvent(new FocusEvent("focusin"));
    expect(backend.mark).toHaveBeenCalledTimes(1);
  });

  it("ignores a status that arrives after it unmounted", async () => {
    let answer: (status: { supported: boolean; privacySettings: boolean }) => void = () => {};
    backend.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = mount();
    unmount();
    await act(async () => answer({ supported: true, privacySettings: false }));
    expect(backend.register).not.toHaveBeenCalled();
  });

  it("swallows a failed cancel when it unmounts mid-recording", async () => {
    const { result, unmount } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => result.current.start());
    backend.cancel.mockRejectedValueOnce("gone");
    unmount();
    await act(async () => {});
    expect(backend.cancel).toHaveBeenCalledTimes(1);
    expect(backend.logError).not.toHaveBeenCalled();
  });

  it("leaves the backend alone when it unmounts idle", async () => {
    const { result, unmount } = mount();
    await waitFor(() => expect(result.current.available).toBe(true));
    unmount();
    expect(backend.cancel).not.toHaveBeenCalled();
  });

  it("reuses the status it already knows", async () => {
    const first = mount();
    await waitFor(() => expect(first.result.current.available).toBe(true));
    first.unmount();
    const second = mount();
    expect(second.result.current.available).toBe(true);
    expect(backend.status).toHaveBeenCalledTimes(1);
  });
});
