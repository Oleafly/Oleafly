import { describe, it, expect, beforeEach, vi } from "vitest";

const state = vi.hoisted(() => ({ tauri: true }));
const { check } = vi.hoisted(() => ({ check: vi.fn() }));
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => state.tauri,
  invoke,
  Channel: class { onmessage = (_event: unknown) => {}; },
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), message: vi.fn() }));
vi.mock("@/lib/log", () => ({ logError, logWarning }));

const { logError, logWarning } = vi.hoisted(() => ({ logError: vi.fn(), logWarning: vi.fn() }));
const { WebviewWindow, getByLabel, once, setFocus } = vi.hoisted(() => {
  const once = vi.fn();
  const setFocus = vi.fn();
  const getByLabel = vi.fn();
  const WebviewWindow = vi.fn(
    class {
      once = once;
    },
  );
  (WebviewWindow as unknown as { getByLabel: unknown }).getByLabel = getByLabel;
  return { WebviewWindow, getByLabel, once, setFocus };
});
vi.mock("@tauri-apps/api/webviewWindow", () => ({ WebviewWindow }));

const { flushForQuit } = vi.hoisted(() => ({ flushForQuit: vi.fn(async () => {}) }));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ flushForQuit }) },
}));

import type { Update } from "@tauri-apps/plugin-updater";
import { useUpdatesStore } from "@/store/updates";
import {
  checkForUpdatesOnStartup,
  findUpdate,
  installUpdate,
  openSoftwareCenter,
  openUpdateWindow,
  runUpdateCheck,
  updateRoute,
} from "./updater";

beforeEach(() => {
  flushForQuit.mockReset().mockResolvedValue(undefined);
  state.tauri = true;
  check.mockReset();
  invoke.mockReset();
  logError.mockReset().mockResolvedValue(undefined);
  logWarning.mockReset().mockResolvedValue(undefined);
  WebviewWindow.mockClear();
  getByLabel.mockReset();
  once.mockReset();
  setFocus.mockReset();
  useUpdatesStore.setState({ route: "inPlace" });
});

describe("updateRoute", () => {
  beforeEach(() => useUpdatesStore.setState({ route: null }));

  it("asks the backend once and remembers the answer", async () => {
    invoke.mockResolvedValue("flatpak");
    expect(await updateRoute()).toBe("flatpak");
    expect(await updateRoute()).toBe("flatpak");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("update_route");
    expect(useUpdatesStore.getState().route).toBe("flatpak");
  });

  it("shares one request between callers that ask at the same time", async () => {
    let answer!: (route: string) => void;
    invoke.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const first = updateRoute();
    const second = updateRoute();
    answer("releasePage");
    expect(await Promise.all([first, second])).toEqual(["releasePage", "releasePage"]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("treats a failed answer as an in-place install and asks again next time", async () => {
    invoke.mockRejectedValueOnce(new Error("command not found")).mockResolvedValueOnce("releasePage");
    expect(await updateRoute()).toBe("inPlace");
    expect(useUpdatesStore.getState().route).toBeNull();
    expect(await updateRoute()).toBe("releasePage");
  });

  it("reads an unknown answer as an in-place install", async () => {
    invoke.mockResolvedValue("sideways");
    expect(await updateRoute()).toBe("inPlace");
  });

  it("never asks in the browser dev server", async () => {
    state.tauri = false;
    expect(await updateRoute()).toBe("inPlace");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("opens the software center through the backend", async () => {
    invoke.mockResolvedValue(undefined);
    await openSoftwareCenter();
    expect(invoke).toHaveBeenCalledWith("open_software_center");
  });
});

describe("a Flatpak", () => {
  it("never checks GitHub for an update", async () => {
    useUpdatesStore.setState({ route: "flatpak" });
    expect(await findUpdate()).toBeNull();
    expect(await runUpdateCheck({ rethrow: true })).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it("asks for the route before the first check and then skips it", async () => {
    useUpdatesStore.setState({ route: null });
    invoke.mockResolvedValue("flatpak");
    expect(await findUpdate()).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it("does nothing at startup", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_E2E_HOOKS", "0");
    try {
      useUpdatesStore.setState({ route: null, lastCheckAt: null });
      invoke.mockResolvedValue("flatpak");
      checkForUpdatesOnStartup();
      await vi.waitFor(() => expect(useUpdatesStore.getState().route).toBe("flatpak"));
      await Promise.resolve();
      expect(check).not.toHaveBeenCalled();
      expect(WebviewWindow).not.toHaveBeenCalled();
      expect(useUpdatesStore.getState().lastCheckAt).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("findUpdate", () => {
  it("returns null in the browser dev server without calling the plugin", async () => {
    state.tauri = false;
    expect(await findUpdate()).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it("returns null when the plugin reports no update (up to date)", async () => {
    check.mockResolvedValue(null);
    expect(await findUpdate()).toBeNull();
  });

  it("returns the Update object when one is available", async () => {
    const update = { version: "0.2.0", currentVersion: "0.1.1", body: "notes" };
    check.mockResolvedValue(update);
    expect(await findUpdate()).toBe(update);
  });

  it("passes a timeout so a hung check can't latch inFlight forever", async () => {
    check.mockResolvedValue(null);
    await findUpdate();
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ timeout: 15000 }));
  });
});

describe("installUpdate", () => {
  const update = { rid: 5 } as Update;

  it("downloads and verifies before requesting a guarded native install", async () => {
    const percents: number[] = [];
    invoke.mockImplementation(async (command, options) => {
      if (command === "download_update") {
        expect(options.rid).toBe(5);
        options.onEvent.onmessage({ event: "Started", data: { contentLength: 100 } });
        options.onEvent.onmessage({ event: "Progress", data: { chunkLength: 40 } });
        options.onEvent.onmessage({ event: "Progress", data: { chunkLength: 60 } });
        options.onEvent.onmessage({ event: "Finished" });
        return 8;
      }
    });
    await installUpdate(update, (p) => percents.push(p));
    expect(percents).toEqual([0, 40, 100, 100]);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["download_update", "install_update"]);
    expect(invoke).toHaveBeenLastCalledWith("install_update", { rid: 8 });
    expect(flushForQuit).not.toHaveBeenCalled();
  });

  it("starts the bar again when the download moves to the release's second address", async () => {
    const percents: number[] = [];
    invoke.mockImplementation(async (command, options) => {
      if (command === "download_update") {
        options.onEvent.onmessage({ event: "Started", data: { contentLength: 100 } });
        options.onEvent.onmessage({ event: "Progress", data: { chunkLength: 70 } });
        options.onEvent.onmessage({ event: "Started", data: { contentLength: 100 } });
        options.onEvent.onmessage({ event: "Progress", data: { chunkLength: 30 } });
        options.onEvent.onmessage({ event: "Progress", data: { chunkLength: 70 } });
        options.onEvent.onmessage({ event: "Finished" });
        return 8;
      }
    });
    await installUpdate(update, (p) => percents.push(p));
    expect(percents).toEqual([0, 70, 0, 30, 100, 100]);
  });

  it("does not install if the download stalls or fails verification", async () => {
    invoke.mockRejectedValue(new Error("download stopped making progress"));
    await expect(installUpdate(update)).rejects.toThrow("stopped making progress");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(flushForQuit).not.toHaveBeenCalled();
  });

  it("waits for the entire verified download even after progress reaches 100", async () => {
    let downloaded!: (rid: number) => void;
    invoke.mockImplementation((command, options) => {
      if (command === "download_update") {
        options.onEvent.onmessage({ event: "Finished" });
        return new Promise<number>((resolve) => { downloaded = resolve; });
      }
      return Promise.resolve();
    });
    const installing = installUpdate(update);
    expect(invoke).toHaveBeenCalledTimes(1);
    downloaded(8);
    await installing;
    expect(invoke).toHaveBeenLastCalledWith("install_update", { rid: 8 });
  });

  it("surfaces a main-window save failure without falling back to an unguarded install", async () => {
    invoke.mockResolvedValueOnce(8).mockRejectedValueOnce(new Error("disk full"));
    await expect(installUpdate(update)).rejects.toThrow("disk full");
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});

type FakeChannel = { onmessage: (event: unknown) => void };

describe("download events that land after the command result", () => {
  const update = { rid: 5 } as Update;
  const started = { event: "Started", data: { contentLength: 100 } };
  const progress = (chunkLength: number) => ({ event: "Progress", data: { chunkLength } });

  it("fills the bar from the result and ignores progress that lands after it", async () => {
    const percents: number[] = [];
    const atInstall: number[] = [];
    const captured: { channel?: FakeChannel } = {};
    invoke.mockImplementation(async (command: string, options: { onEvent: FakeChannel }) => {
      if (command === "download_update") {
        captured.channel = options.onEvent;
        captured.channel.onmessage(started);
        captured.channel.onmessage(progress(40));
        return 8;
      }
      atInstall.push(...percents);
      captured.channel?.onmessage(progress(30));
      captured.channel?.onmessage(progress(30));
      captured.channel?.onmessage({ event: "Finished" });
    });

    await installUpdate(update, (percent) => percents.push(percent));

    expect(atInstall).toEqual([0, 40, 100]);
    expect(percents).toEqual([0, 40, 100]);
  });

  it("keeps a failed install from being overwritten by download events that land after it", async () => {
    const percents: number[] = [];
    const captured: { channel?: FakeChannel } = {};
    invoke.mockImplementation(async (command: string, options: { onEvent: FakeChannel }) => {
      if (command === "download_update") {
        captured.channel = options.onEvent;
        captured.channel.onmessage(started);
        return 8;
      }
      throw new Error("Wait for the TeX installation to finish before updating Oleafly.");
    });

    await expect(installUpdate(update, (percent) => percents.push(percent))).rejects.toThrow(
      "TeX installation",
    );
    const reported = [...percents];
    captured.channel?.onmessage(progress(100));
    captured.channel?.onmessage({ event: "Finished" });

    expect(percents).toEqual(reported);
  });

  it("stops reporting progress once the download itself fails", async () => {
    const percents: number[] = [];
    const captured: { channel?: FakeChannel } = {};
    invoke.mockImplementation(async (_command: string, options: { onEvent: FakeChannel }) => {
      captured.channel = options.onEvent;
      captured.channel.onmessage(started);
      throw new Error("connection reset");
    });

    await expect(installUpdate(update, (percent) => percents.push(percent))).rejects.toThrow(
      "connection reset",
    );
    captured.channel?.onmessage(progress(50));

    expect(percents).toEqual([0]);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe("concurrent checks", () => {
  it("shares the actual result with every caller", async () => {
    let finish!: (update: Update) => void;
    check.mockImplementation(() => new Promise<Update>((resolve) => { finish = resolve; }));
    const automatic = runUpdateCheck();
    const manual = runUpdateCheck({ rethrow: true });
    const direct = findUpdate();
    const update = { version: "0.4.0" } as Update;
    finish(update);
    expect(await Promise.all([automatic, manual, direct])).toEqual([update, update, update]);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("preserves each caller's error policy and allows another check after failure", async () => {
    check.mockRejectedValue(new Error("offline"));
    const automatic = runUpdateCheck();
    const manual = runUpdateCheck({ rethrow: true });
    await expect(manual).rejects.toThrow("offline");
    expect(await automatic).toBeNull();
    check.mockResolvedValue(null);
    expect(await runUpdateCheck({ rethrow: true })).toBeNull();
    expect(check).toHaveBeenCalledTimes(2);
  });
});

describe("a failed update check in the log", () => {
  it.each([
    ["error sending request for url (https://oleafly.com/latest.json)", logWarning, logError],
    ["error decoding response body for url (https://oleafly.com/latest.json)", logWarning, logError],
    ["the platform `windows-x86_64` was not found", logError, logWarning],
  ])("%s", async (failure, expected, other) => {
    check.mockRejectedValue(failure);
    expect(await runUpdateCheck()).toBeNull();
    expect(expected).toHaveBeenCalledWith("updater", failure);
    expect(other).not.toHaveBeenCalled();
  });
});

describe("openUpdateWindow", () => {
  it("does nothing in the browser dev server", async () => {
    state.tauri = false;
    await openUpdateWindow();
    expect(getByLabel).not.toHaveBeenCalled();
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("focuses the window that is already open instead of making a second one", async () => {
    getByLabel.mockResolvedValue({ setFocus });
    await openUpdateWindow();
    expect(setFocus).toHaveBeenCalledTimes(1);
    expect(WebviewWindow).not.toHaveBeenCalled();
  });

  it("creates the window and carries the manual flag into its url", async () => {
    getByLabel.mockResolvedValue(null);
    await openUpdateWindow({ manual: true });
    expect(WebviewWindow).toHaveBeenCalledTimes(1);
    const [label, options] = WebviewWindow.mock.calls[0] as unknown as [
      string,
      { url: string },
    ];
    expect(label).toBe("update");
    expect(options.url).toContain("manual=1");
  });

  it("omits the manual flag on the automatic path", async () => {
    getByLabel.mockResolvedValue(null);
    await openUpdateWindow();
    const [, options] = WebviewWindow.mock.calls[0] as unknown as [string, { url: string }];
    expect(options.url).not.toContain("manual=1");
  });

  it("reports a window that fails to open instead of failing silently", async () => {
    getByLabel.mockResolvedValue(null);
    await openUpdateWindow();
    const [event, handler] = once.mock.calls[0] as unknown as [
      string,
      (e: { payload: unknown }) => void,
    ];
    expect(event).toBe("tauri://error");
    handler({ payload: "no display" });
    expect(logError).toHaveBeenCalledWith("updater", "no display");
  });
});

describe("download progress without a known size", () => {
  it("reports only the start and the finish when the release has no content length", async () => {
    const percents: number[] = [];
    invoke.mockImplementation(async (command: string, options: { onEvent: FakeChannel }) => {
      if (command === "download_update") {
        options.onEvent.onmessage({ event: "Started", data: {} });
        options.onEvent.onmessage({ event: "Progress", data: { chunkLength: 50 } });
        return 3;
      }
    });
    await installUpdate({ rid: 1 } as Update, (percent) => percents.push(percent));
    expect(percents).toEqual([0, 100]);
  });
});

describe("checkForUpdatesOnStartup", () => {
  it("opens the update window when a release build finds an update", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_E2E_HOOKS", "0");
    try {
      check.mockResolvedValue({ version: "9.9.9" });
      getByLabel.mockResolvedValue(null);
      checkForUpdatesOnStartup();
      await vi.waitFor(() => expect(WebviewWindow).toHaveBeenCalledOnce());
      check.mockResolvedValue(null);
      WebviewWindow.mockClear();
      checkForUpdatesOnStartup();
      await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
      await Promise.resolve();
      expect(WebviewWindow).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not check in development or end-to-end builds", () => {
    checkForUpdatesOnStartup();
    expect(check).not.toHaveBeenCalled();
  });
});
