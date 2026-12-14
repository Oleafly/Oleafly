// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const backend = vi.hoisted(() => ({
  models: vi.fn(),
  download: vi.fn(),
  cancel: vi.fn(),
  remove: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/dictation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dictation")>()),
  dictationModels: backend.models,
  downloadDictationModel: backend.download,
  cancelDictationDownload: backend.cancel,
  removeDictationModel: backend.remove,
}));
vi.mock("@/lib/log", () => ({ logError: backend.logError }));

const KEY = "oleafly.dictation";

async function freshStore() {
  vi.resetModules();
  return (await import("./dictation")).useDictationStore;
}

const READY = [{ id: "base", bytes: 10, state: "ready" }];

beforeEach(() => {
  localStorage.clear();
  for (const mock of Object.values(backend)) mock.mockReset();
  backend.models.mockResolvedValue(READY);
  backend.cancel.mockResolvedValue(undefined);
});

describe("dictation preferences", () => {
  it("starts from the defaults", async () => {
    const store = await freshStore();
    expect(store.getState()).toMatchObject({ model: "base", language: "auto", device: "default", enter: "insert" });
  });

  it("reads saved choices and repairs ones it does not know", async () => {
    localStorage.setItem(KEY, JSON.stringify({ model: "small", language: "de", device: "usb", enter: "send" }));
    expect((await freshStore()).getState()).toMatchObject({
      model: "small",
      language: "de",
      device: "usb",
      enter: "send",
    });
    localStorage.setItem(KEY, JSON.stringify({ model: "tiny", language: 3, device: "", enter: "shout" }));
    expect((await freshStore()).getState()).toMatchObject({
      model: "base",
      language: "auto",
      device: "default",
      enter: "insert",
    });
    localStorage.setItem(KEY, "null");
    expect((await freshStore()).getState().model).toBe("base");
  });

  it("saves a change and follows changes made in another window", async () => {
    const store = await freshStore();
    store.getState().setPreference({ model: "large-v3-turbo", enter: "send" });
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({
      model: "large-v3-turbo",
      language: "auto",
      device: "default",
      enter: "send",
      hold: false,
    });
    const { installStorageSync } = await import("@/lib/storage-sync");
    const uninstall = installStorageSync();
    localStorage.setItem(KEY, JSON.stringify({ model: "small" }));
    window.dispatchEvent(new StorageEvent("storage", { key: KEY, storageArea: localStorage }));
    uninstall();
    expect(store.getState().model).toBe("small");
  });
});

describe("dictation models", () => {
  it("lists the models and logs a failed listing", async () => {
    const store = await freshStore();
    await store.getState().refreshModels();
    expect(store.getState().models).toEqual(READY);
    backend.models.mockRejectedValueOnce(new Error("offline"));
    await store.getState().refreshModels();
    expect(backend.logError).toHaveBeenCalledWith("list dictation models", expect.any(Error));
    expect(store.getState().models).toEqual(READY);
  });

  it("tracks download progress, refuses a second download and refreshes after", async () => {
    const store = await freshStore();
    let finish: (done: boolean) => void = () => {};
    backend.download.mockImplementation((_model, onProgress) => {
      onProgress({ phase: "downloading", receivedBytes: 0, totalBytes: 0 });
      onProgress({ phase: "downloading", receivedBytes: 25, totalBytes: 100 });
      return new Promise<boolean>((resolve) => {
        finish = resolve;
      });
    });
    const first = store.getState().download("small");
    expect(store.getState().progress.small).toBe(0.25);
    await expect(store.getState().download("small")).resolves.toBe(false);
    expect(backend.download).toHaveBeenCalledTimes(1);
    finish(true);
    await expect(first).resolves.toBe(true);
    expect(store.getState().progress.small).toBeUndefined();
    expect(backend.models).toHaveBeenCalled();
  });

  it("remembers why a download failed until the next try", async () => {
    const store = await freshStore();
    backend.download.mockRejectedValueOnce(new Error("disk full"));
    await expect(store.getState().download("base")).resolves.toBe(false);
    expect(store.getState().failures.base).toBe("disk full");
    backend.download.mockResolvedValueOnce(true);
    await store.getState().download("base");
    expect(store.getState().failures.base).toBeUndefined();
  });

  it("cancels a download and logs a failed cancel", async () => {
    const store = await freshStore();
    store.getState().cancelDownload("base");
    expect(backend.cancel).toHaveBeenCalledWith("base");
    backend.cancel.mockRejectedValueOnce("gone");
    store.getState().cancelDownload("small");
    await vi.waitFor(() =>
      expect(backend.logError).toHaveBeenCalledWith("cancel a dictation model download", "gone"),
    );
  });

  it("removes a model and reports a failed removal", async () => {
    const store = await freshStore();
    backend.remove.mockResolvedValueOnce(undefined);
    await store.getState().remove("base");
    expect(backend.remove).toHaveBeenCalledWith("base");
    expect(store.getState().failures.base).toBeUndefined();
    backend.remove.mockRejectedValueOnce("in use");
    await store.getState().remove("small");
    expect(store.getState().failures.small).toBe("in use");
    expect(backend.models).toHaveBeenCalledTimes(2);
  });
});
