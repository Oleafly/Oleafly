// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  events: new Map<string, (event: { payload: unknown }) => void>(),
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    mocks.events.set(name, handler);
    return () => mocks.events.delete(name);
  }),
  isTauri: vi.fn(() => true),
  invoke: vi.fn(async () => undefined),
  confirmQuitFlush: vi.fn(async () => {}),
  cancelQuitFlush: vi.fn(async () => {}),
  reloadViews: vi.fn(async () => {}),
  flushForQuit: vi.fn(async () => {}),
  notifyError: vi.fn(),
  logError: vi.fn(async () => {}),
  confirmStopTerminals: vi.fn(async (_request: { reason: string; mountPrompts?: () => void }) => true),
}));

vi.mock("@/lib/terminal-lifecycle", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/terminal-lifecycle")>()),
  confirmStopTerminals: mocks.confirmStopTerminals,
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: mocks.isTauri, invoke: mocks.invoke }));
vi.mock("@/lib/tauri", () => ({
  confirmQuitFlush: mocks.confirmQuitFlush,
  cancelQuitFlush: mocks.cancelQuitFlush,
  reloadViews: mocks.reloadViews,
}));
vi.mock("@/lib/toast", () => ({ notifyError: mocks.notifyError }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));
vi.mock("@/store/files", () => ({
  useFilesStore: { getState: () => ({ flushForQuit: mocks.flushForQuit, projectId: null }) },
}));

import { projectLeaveAllowed } from "@/lib/project-leave-guards";
import { requestTerminalPrompt, waitForTerminalPromptHost } from "@/lib/terminal-lifecycle";
import { QuitGuard } from "./QuitGuard";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function fireQuitRequest(restart = false) {
  await waitFor(() => expect(mocks.events.has("quit-flush-requested")).toBe(true));
  mocks.events.get("quit-flush-requested")?.({ payload: restart });
}

async function fireCloseRequest() {
  await waitFor(() => expect(mocks.events.has("window-close-requested")).toBe(true));
  mocks.events.get("window-close-requested")?.({ payload: null });
}

beforeEach(() => {
  mocks.events.clear();
  mocks.listen.mockClear();
  mocks.listen.mockImplementation(async (name, handler) => {
    mocks.events.set(name, handler);
    return () => mocks.events.delete(name);
  });
  mocks.invoke.mockClear();
  mocks.isTauri.mockReset().mockReturnValue(true);
  mocks.confirmQuitFlush.mockClear().mockResolvedValue(undefined);
  mocks.cancelQuitFlush.mockClear().mockResolvedValue(undefined);
  mocks.reloadViews.mockClear().mockResolvedValue(undefined);
  mocks.flushForQuit.mockReset().mockResolvedValue(undefined);
  mocks.notifyError.mockClear();
  mocks.logError.mockClear();
  mocks.confirmStopTerminals.mockReset().mockResolvedValue(true);
});

const asked = (reason: string) => ({ reason, projectId: undefined, mountPrompts: expect.any(Function) });

describe("QuitGuard", () => {
  it("flushes dirty buffers and confirms the quit when every save succeeds", async () => {
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledWith(false));
    expect(mocks.flushForQuit).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/could not be saved/i)).toBeNull();
  });

  it("passes the restart intent through after a successful flush", async () => {
    render(<QuitGuard />);
    await fireQuitRequest(true);

    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledWith(true));
  });

  it("asks about running terminals after saving and stays when the user cancels", async () => {
    mocks.confirmStopTerminals.mockResolvedValue(false);
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await waitFor(() => expect(mocks.cancelQuitFlush).toHaveBeenCalledTimes(1));
    expect(mocks.confirmStopTerminals).toHaveBeenCalledWith(asked("quit"));
    expect(mocks.flushForQuit.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.confirmStopTerminals.mock.invocationCallOrder[0],
    );
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
    expect(screen.queryByText(/could not be saved/i)).toBeNull();
  });

  it("asks before a project closes with the terminal panel closed, and not on a switch", async () => {
    mocks.confirmStopTerminals.mockImplementation(async ({ mountPrompts }) => {
      mountPrompts?.();
      await waitForTerminalPromptHost(5_000);
      return requestTerminalPrompt({ kind: "stop", reason: "close-project", jobs: [{ title: null, process: "make" }] });
    });
    render(<QuitGuard />);
    expect(await projectLeaveAllowed({ projectId: "p", reason: "switch", targetProjectId: "q" })).toBe(true);
    expect(mocks.confirmStopTerminals).not.toHaveBeenCalled();

    for (const [button, allowed] of [["Cancel", false], ["Close project", true]] as const) {
      const leaving = projectLeaveAllowed({ projectId: "p", reason: "close", targetProjectId: null });
      const dialog = await screen.findByRole("alertdialog", {}, { timeout: 5_000 });
      expect(dialog).toHaveTextContent("A program is still running in 1 terminal.");
      fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(`^${button}`) }));
      expect(await leaving).toBe(allowed);
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    }
    expect(mocks.confirmStopTerminals).toHaveBeenCalledWith({ ...asked("close-project"), projectId: "p" });
  });

  it("passes restart as the reason", async () => {
    render(<QuitGuard />);
    await fireQuitRequest(true);

    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledWith(true));
    expect(mocks.confirmStopTerminals).toHaveBeenCalledWith(asked("restart"));
  });

  it("quits when the terminal check itself fails", async () => {
    mocks.confirmStopTerminals.mockRejectedValue(new Error("module failed"));
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledWith(false));
    expect(mocks.logError).toHaveBeenCalledWith("ask about running terminals", expect.any(Error));
  });

  it("blocks the quit and lets the user stay when the flush fails", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await screen.findByText(/could not be saved/i);
    expect(screen.getByRole("alertdialog").parentElement).toHaveClass("pointer-events-auto");
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.cancelQuitFlush).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: /stay/i }));
    await waitFor(() => expect(mocks.cancelQuitFlush).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/could not be saved/i)).toBeNull();
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
  });

  it("answers the quit gate as soon as the flush fails so a later close asks again", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await screen.findByText(/could not be saved/i);

    await waitFor(() => expect(mocks.cancelQuitFlush).toHaveBeenCalledTimes(1));
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
    expect(screen.getByText(/could not be saved/i)).toBeInTheDocument();
  });

  it("logs a failed answer to the quit gate without a toast", async () => {
    const failure = new Error("ipc closed");
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    mocks.cancelQuitFlush.mockRejectedValue(failure);
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await screen.findByText(/could not be saved/i);

    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith(expect.any(String), failure));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("logs a failed cancel after the user stays instead of showing an error", async () => {
    const failure = new Error("ipc closed");
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    mocks.cancelQuitFlush.mockRejectedValue(failure);
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await screen.findByText(/could not be saved/i);
    fireEvent.click(screen.getByRole("button", { name: /stay/i }));

    await waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("stay after failed save", failure),
    );
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("logs a failed update guard registration on every mount without a toast", async () => {
    const failure = new Error("event bridge unavailable");
    mocks.listen.mockImplementation(async (name, handler) => {
      if (name === "update-install-finished") throw failure;
      mocks.events.set(name, handler);
      return () => mocks.events.delete(name);
    });
    const first = render(<QuitGuard />);
    await waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("prepare updates", failure),
    );
    first.unmount();
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.logError).toHaveBeenCalledTimes(2));
    expect(mocks.notifyError).not.toHaveBeenCalled();
  });

  it("reports a quit anyway that failed", async () => {
    const failure = new Error("permission denied");
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    mocks.confirmQuitFlush.mockRejectedValue(failure);
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await screen.findByText(/could not be saved/i);
    fireEvent.click(screen.getByRole("button", { name: /quit anyway/i }));

    await waitFor(() =>
      expect(mocks.notifyError).toHaveBeenCalledWith("quit anyway", failure),
    );
  });

  it("quits anyway on explicit confirmation despite the failed flush", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    render(<QuitGuard />);
    await fireQuitRequest(false);

    await screen.findByText(/could not be saved/i);
    fireEvent.click(screen.getByRole("button", { name: /quit anyway/i }));

    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledWith(false));
    expect(mocks.confirmStopTerminals).toHaveBeenCalledWith(asked("quit"));
  });

  it("still asks about running terminals after quit anyway, and stays on no", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    mocks.confirmStopTerminals.mockResolvedValue(false);
    render(<QuitGuard />);
    await fireQuitRequest(true);

    await screen.findByText(/could not be saved/i);
    await waitFor(() => expect(mocks.cancelQuitFlush).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /restart anyway/i }));

    await waitFor(() => expect(mocks.confirmStopTerminals).toHaveBeenCalledWith(asked("restart")));
    await waitFor(() => expect(mocks.cancelQuitFlush).toHaveBeenCalledTimes(2));
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
  });

  it("saves and reloads the views without asking about terminals, which keep running", async () => {
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.events.has("menu://reload-views")).toBe(true));
    mocks.events.get("menu://reload-views")?.({ payload: null });

    await waitFor(() => expect(mocks.reloadViews).toHaveBeenCalledTimes(1));
    expect(mocks.flushForQuit).toHaveBeenCalled();
    expect(mocks.confirmStopTerminals).not.toHaveBeenCalled();
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
    expect(mocks.cancelQuitFlush).not.toHaveBeenCalled();
  });

  it("offers to reload anyway after a failed save", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.events.has("menu://reload-views")).toBe(true));
    mocks.events.get("menu://reload-views")?.({ payload: null });

    expect(await screen.findByText(/reload anyway and lose them/)).toHaveTextContent("disk full");
    fireEvent.click(screen.getByRole("button", { name: /Reload anyway/ }));

    await waitFor(() => expect(mocks.reloadViews).toHaveBeenCalledTimes(1));
    expect(mocks.cancelQuitFlush).not.toHaveBeenCalled();
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
  });

  it("stays after a failed reload without holding a quit or a close", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.events.has("menu://reload-views")).toBe(true));
    mocks.events.get("menu://reload-views")?.({ payload: null });

    await screen.findByText(/reload anyway and lose them/);
    fireEvent.click(screen.getByRole("button", { name: /stay/i }));

    await waitFor(() => expect(screen.queryByText(/reload anyway and lose them/)).toBeNull());
    expect(mocks.cancelQuitFlush).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("cancel_window_close");
    expect(mocks.reloadViews).not.toHaveBeenCalled();
  });

  it("listens for nothing outside the desktop app", async () => {
    mocks.isTauri.mockReturnValue(false);
    render(<QuitGuard />);
    await act(async () => {});
    expect(mocks.listen).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ignores a repeated quit request while a flush is already running", async () => {
    const flush = deferred<void>();
    mocks.flushForQuit.mockImplementation(() => flush.promise);
    render(<QuitGuard />);
    await fireQuitRequest(false);
    await fireQuitRequest(false);

    flush.resolve();
    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledTimes(1));
    expect(mocks.flushForQuit).toHaveBeenCalledTimes(1);
  });

  it("offers a safe escape when the save flush never settles", async () => {
    vi.useFakeTimers();
    const flush = deferred<void>();
    mocks.flushForQuit.mockImplementation(() => flush.promise);
    try {
      render(<QuitGuard />);
      await act(async () => {});
      expect(mocks.events.has("quit-flush-requested")).toBe(true);

      await act(async () => {
        mocks.events.get("quit-flush-requested")?.({ payload: false });
        await vi.advanceTimersByTimeAsync(5_000);
      });

      expect(screen.getByText(/could not be saved/i)).toBeInTheDocument();
      expect(screen.getByText(/saving did not finish/i)).toBeInTheDocument();
      expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
    } finally {
      flush.resolve();
      vi.useRealTimers();
    }
  });
});

describe("QuitGuard window close", () => {
  it("saves and asks about running terminals before the window closes", async () => {
    render(<QuitGuard />);
    await fireCloseRequest();

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("confirm_window_close"));
    expect(mocks.confirmStopTerminals).toHaveBeenCalledWith(asked("close-project"));
    expect(mocks.flushForQuit.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.confirmStopTerminals.mock.invocationCallOrder[0],
    );
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
    expect(mocks.cancelQuitFlush).not.toHaveBeenCalled();
  });

  it("keeps the window open when the user keeps the running programs", async () => {
    mocks.confirmStopTerminals.mockResolvedValue(false);
    render(<QuitGuard />);
    await fireCloseRequest();

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("cancel_window_close"));
    expect(mocks.invoke).not.toHaveBeenCalledWith("confirm_window_close");
    expect(mocks.cancelQuitFlush).not.toHaveBeenCalled();
  });

  it("offers to close anyway after a failed save", async () => {
    mocks.flushForQuit.mockRejectedValue(new Error("disk full"));
    render(<QuitGuard />);
    await fireCloseRequest();

    expect(await screen.findByText(/close the window anyway and lose them/)).toHaveTextContent("disk full");
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("cancel_window_close"));
    fireEvent.click(screen.getByRole("button", { name: /Close anyway/ }));

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("confirm_window_close"));
    expect(mocks.confirmQuitFlush).not.toHaveBeenCalled();
  });
});

describe("QuitGuard restarts and update installs", () => {
  it("offers to restart anyway after a failed save during a restart", async () => {
    mocks.flushForQuit.mockRejectedValue("disk full");
    render(<QuitGuard />);
    await fireQuitRequest(true);

    expect(await screen.findByText(/restart anyway and lose them/)).toHaveTextContent("disk full");
    fireEvent.click(screen.getByRole("button", { name: /Restart anyway/ }));

    await waitFor(() => expect(mocks.confirmQuitFlush).toHaveBeenCalledWith(true));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows the install progress and ignores quit requests until the install finishes", async () => {
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.events.has("update-install-prepare")).toBe(true));

    act(() => mocks.events.get("update-install-prepare")?.({ payload: "token-1" }));
    expect(await screen.findByText("Preparing to restart")).toBeInTheDocument();
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("confirm_update_install", { token: "token-1", error: null }),
    );

    mocks.flushForQuit.mockClear();
    mocks.events.get("quit-flush-requested")?.({ payload: false });
    expect(mocks.flushForQuit).not.toHaveBeenCalled();

    act(() => mocks.events.get("update-install-finished")?.({ payload: "token-1" }));
    await waitFor(() => expect(screen.queryByText("Preparing to restart")).toBeNull());
  });

  it("ignores a window close and a reload of the views while the install runs", async () => {
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.events.has("update-install-prepare")).toBe(true));
    act(() => mocks.events.get("update-install-prepare")?.({ payload: "token-1" }));
    expect(await screen.findByText("Preparing to restart")).toBeInTheDocument();

    mocks.flushForQuit.mockClear();
    mocks.events.get("window-close-requested")?.({ payload: null });
    mocks.events.get("menu://reload-views")?.({ payload: null });

    expect(mocks.flushForQuit).not.toHaveBeenCalled();
    expect(mocks.reloadViews).not.toHaveBeenCalled();
  });

  it("keeps the install notice up against Escape and a click outside it", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<QuitGuard />);
    await waitFor(() => expect(mocks.events.has("update-install-prepare")).toBe(true));
    act(() => mocks.events.get("update-install-prepare")?.({ payload: "token-1" }));
    await screen.findByText("Preparing to restart");

    await user.keyboard("{Escape}");
    await user.click(document.body);

    expect(screen.getByRole("dialog")).toHaveTextContent("Preparing to restart");
  });
});
