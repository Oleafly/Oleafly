// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => {
  class FakeChannel<T> {
    static last: FakeChannel<unknown> | null = null;
    onmessage: (message: T) => void = () => {};
    constructor() {
      FakeChannel.last = this as FakeChannel<unknown>;
    }
  }
  return { invoke: vi.fn(), Channel: FakeChannel };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: core.invoke, Channel: core.Channel }));

import {
  AUTO_LANGUAGE,
  cancelDictation,
  cancelDictationDownload,
  DEFAULT_MICROPHONE,
  dictationDevices,
  dictationFailure,
  dictationModels,
  downloadDictationModel,
  formatDictationTime,
  markDictationTarget,
  modelMegabytes,
  openMicrophonePrivacySettings,
  registerDictationTarget,
  releaseDictation,
  removeDictationModel,
  requestDictation,
  startDictation,
  stopDictation,
  WHISPER_LANGUAGES,
  whisperLanguageName,
} from "./dictation";

function lastChannel() {
  const channel = core.Channel.last;
  if (!channel) throw new Error("no channel");
  return channel;
}

function composer(): HTMLElement {
  const element = document.createElement("div");
  element.append(document.createElement("textarea"));
  document.body.append(element);
  return element;
}

beforeEach(() => {
  core.invoke.mockReset();
  core.Channel.last = null;
});

afterEach(() => {
  document.body.replaceChildren();
});

describe("dictation commands", () => {
  it("names each command and its arguments", async () => {
    core.invoke.mockResolvedValue(undefined);
    await dictationModels();
    await cancelDictationDownload("small");
    await removeDictationModel("base");
    await dictationDevices();
    await stopDictation();
    await cancelDictation();
    await openMicrophonePrivacySettings();
    expect(core.invoke.mock.calls).toEqual([
      ["dictation_models"],
      ["dictation_cancel_download", { model: "small" }],
      ["dictation_remove_model", { model: "base" }],
      ["dictation_devices"],
      ["dictation_stop"],
      ["dictation_cancel"],
      ["dictation_open_privacy_settings"],
    ]);
  });

  it("asks for the status once and treats a failed answer as unsupported", async () => {
    vi.resetModules();
    core.invoke.mockRejectedValueOnce(new Error("no backend"));
    const fresh = await import("./dictation");
    await expect(fresh.dictationStatus()).resolves.toEqual({ supported: false, privacySettings: false });
    await fresh.dictationStatus();
    expect(core.invoke).toHaveBeenCalledTimes(1);
    expect(core.invoke).toHaveBeenCalledWith("dictation_status");
  });

  it("streams download progress and stops listening when the download ends", async () => {
    const progress = vi.fn();
    core.invoke.mockImplementation(async () => {
      lastChannel().onmessage({ phase: "downloading", receivedBytes: 5, totalBytes: 10 });
      return true;
    });
    await expect(downloadDictationModel("base", progress)).resolves.toBe(true);
    expect(progress).toHaveBeenCalledWith({ phase: "downloading", receivedBytes: 5, totalBytes: 10 });
    expect(core.invoke).toHaveBeenCalledWith("dictation_download_model", { model: "base", onProgress: lastChannel() });
    lastChannel().onmessage({ phase: "done", receivedBytes: 10, totalBytes: 10 });
    expect(progress).toHaveBeenCalledTimes(1);
  });

  it("starts with the chosen options and maps the defaults to none", async () => {
    core.invoke.mockResolvedValue(undefined);
    const events = vi.fn();
    const detach = await startDictation({ model: "small", device: DEFAULT_MICROPHONE, language: AUTO_LANGUAGE }, events);
    expect(core.invoke).toHaveBeenCalledWith("dictation_start", {
      model: "small",
      device: null,
      language: null,
      fallbackLanguage: "en",
      onEvent: lastChannel(),
    });
    lastChannel().onmessage({ kind: "limit" });
    expect(events).toHaveBeenCalledWith({ kind: "limit" });
    detach();
    lastChannel().onmessage({ kind: "limit" });
    expect(events).toHaveBeenCalledTimes(1);
    await startDictation({ model: "base", device: "usb-mic", language: "de" }, events);
    expect(core.invoke).toHaveBeenLastCalledWith("dictation_start", {
      model: "base",
      device: "usb-mic",
      language: "de",
      fallbackLanguage: "en",
      onEvent: lastChannel(),
    });
  });

  it("stops listening when the start is refused", async () => {
    const events = vi.fn();
    core.invoke.mockRejectedValue({ code: "noMicrophone" });
    await expect(startDictation({ model: "base", device: "", language: "" }, events)).rejects.toEqual({
      code: "noMicrophone",
    });
    lastChannel().onmessage({ kind: "limit" });
    expect(events).not.toHaveBeenCalled();
  });
});

describe("dictation failures", () => {
  it("keeps the codes the backend sends and wraps anything else", () => {
    expect(dictationFailure({ code: "microphoneDenied" })).toEqual({ code: "microphoneDenied" });
    expect(dictationFailure({ code: "modelMissing", model: "base", bytes: 3 })).toEqual({
      code: "modelMissing",
      model: "base",
      bytes: 3,
    });
    expect(dictationFailure(new Error("boom"))).toEqual({ code: "failed", message: "boom" });
    expect(dictationFailure("plain")).toEqual({ code: "failed", message: "plain" });
    expect(dictationFailure({ code: "other" })).toEqual({ code: "failed", message: "[object Object]" });
    expect(dictationFailure(null)).toEqual({ code: "failed", message: "null" });
  });
});

describe("dictation formatting", () => {
  it("shows minutes and zero-padded seconds", () => {
    expect(formatDictationTime(0)).toBe("0:00");
    expect(formatDictationTime(12_400)).toBe("0:12");
    expect(formatDictationTime(600_000)).toBe("10:00");
    expect(formatDictationTime(-5)).toBe("0:00");
  });

  it("sizes models in whole mebibytes", () => {
    expect(modelMegabytes(59_707_625)).toBe(57);
    expect(modelMegabytes(574_041_195)).toBe(547);
  });

  it("names every Whisper language in the interface language", () => {
    expect(WHISPER_LANGUAGES).toHaveLength(100);
    expect(new Set(WHISPER_LANGUAGES).size).toBe(100);
    expect(whisperLanguageName("de", "en")).toBe("German");
    expect(whisperLanguageName("de", "fr")).toBe("allemand");
    expect(whisperLanguageName("jw", "en")).toBe("Javanese");
    expect(whisperLanguageName("de", "not a locale!")).toBe("de");
  });
});

describe("dictation targets", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.advanceTimersByTime(10_000);
    vi.useRealTimers();
  });

  it("starts the composer that holds focus", () => {
    const first = composer();
    const second = composer();
    const startFirst = vi.fn();
    const startSecond = vi.fn();
    const stopFirst = registerDictationTarget("one", { start: startFirst, finish: vi.fn(), shell: () => first });
    const stopSecond = registerDictationTarget("two", { start: startSecond, finish: vi.fn(), shell: () => second });
    second.querySelector("textarea")?.focus();
    expect(requestDictation()).toBe(true);
    expect(startSecond).toHaveBeenCalledTimes(1);
    expect(startFirst).not.toHaveBeenCalled();
    stopFirst();
    stopSecond();
  });

  it("falls back to the composer used last, then to any shown composer", () => {
    const first = composer();
    const second = composer();
    const startFirst = vi.fn();
    const startSecond = vi.fn();
    const stopFirst = registerDictationTarget("one", { start: startFirst, finish: vi.fn(), shell: () => first });
    const stopSecond = registerDictationTarget("two", { start: startSecond, finish: vi.fn(), shell: () => second });
    markDictationTarget("two");
    expect(requestDictation()).toBe(true);
    expect(startSecond).toHaveBeenCalledTimes(1);
    stopSecond();
    expect(requestDictation()).toBe(true);
    expect(startFirst).toHaveBeenCalledTimes(1);
    stopFirst();
  });

  it("skips composers that are not on screen", () => {
    const detached = document.createElement("div");
    const start = vi.fn();
    const stop = registerDictationTarget("gone", { start, finish: vi.fn(), shell: () => detached });
    expect(requestDictation()).toBe(false);
    expect(start).not.toHaveBeenCalled();
    stop();
    stop();
  });

  it("keeps a request for a composer that appears soon after, then gives up", () => {
    expect(requestDictation()).toBe(false);
    expect(requestDictation()).toBe(false);
    vi.advanceTimersByTime(250);
    const start = vi.fn();
    const element = composer();
    const stop = registerDictationTarget("late", { start, finish: vi.fn(), shell: () => element });
    expect(start).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(start).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1_000);
    expect(start).toHaveBeenCalledTimes(1);
    stop();
    expect(requestDictation()).toBe(false);
    vi.advanceTimersByTime(6_000);
    const later = vi.fn();
    const stopLater = registerDictationTarget("later", { start: later, finish: vi.fn(), shell: () => element });
    vi.advanceTimersByTime(500);
    expect(later).not.toHaveBeenCalled();
    stopLater();
  });

  it("forgets the last composer once it unregisters", () => {
    const element = composer();
    const replaced = vi.fn();
    const stop = registerDictationTarget("same", { start: replaced, finish: vi.fn(), shell: () => element });
    const current = vi.fn();
    const stopCurrent = registerDictationTarget("same", { start: current, finish: vi.fn(), shell: () => element });
    markDictationTarget("same");
    stop();
    expect(requestDictation()).toBe(true);
    expect(current).toHaveBeenCalledTimes(1);
    stopCurrent();
    expect(requestDictation()).toBe(false);
  });

  it("finishes the composer it started when the held keys are let go", () => {
    const element = composer();
    const start = vi.fn();
    const finish = vi.fn();
    const stop = registerDictationTarget("held", { start, finish, shell: () => element });
    expect(requestDictation()).toBe(true);
    releaseDictation();
    expect(finish).toHaveBeenCalledTimes(1);
    releaseDictation();
    expect(finish).toHaveBeenCalledTimes(1);
    stop();
  });

  it("drops a waiting request when the keys are let go before a composer appears", () => {
    expect(requestDictation()).toBe(false);
    releaseDictation();
    const start = vi.fn();
    const element = composer();
    const stop = registerDictationTarget("late", { start, finish: vi.fn(), shell: () => element });
    vi.advanceTimersByTime(1_000);
    expect(start).not.toHaveBeenCalled();
    stop();
  });
});
