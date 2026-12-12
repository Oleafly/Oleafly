// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const bus = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
  emitTo: vi.fn(async (_target: string, _event: string, _payload: unknown) => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: "preview-project-2" }) }));
vi.mock("@tauri-apps/api/event", () => ({
  emitTo: bus.emitTo,
  listen: vi.fn(async (event: string, handler: (event: { payload: unknown }) => void) => {
    bus.handlers.set(event, handler);
    return () => bus.handlers.delete(event);
  }),
}));

import { PREVIEW_PROTOCOL, previewEnvelope } from "./preview-protocol";
import { envelopeGate, previewRequest, replyToPreview } from "./preview-requests";

afterEach(() => {
  vi.useRealTimers();
  bus.emitTo.mockClear();
});

describe("the preview protocol envelope", () => {
  it("numbers every payload of a main window load in order", () => {
    const first = previewEnvelope("p");
    const second = previewEnvelope("p");
    expect(first).toMatchObject({ v: PREVIEW_PROTOCOL, projectId: "p" });
    expect(second.epoch).toBe(first.epoch);
    expect(second.seq).toBe(first.seq + 1);
  });

  it("drops older payloads, starts over for a reloaded main window and flags another version", () => {
    const gate = envelopeGate();
    expect(gate({ v: PREVIEW_PROTOCOL, epoch: "a", seq: 4 })).toBe("reset");
    expect(gate({ v: PREVIEW_PROTOCOL, epoch: "a", seq: 5 })).toBe("accept");
    expect(gate({ v: PREVIEW_PROTOCOL, epoch: "a", seq: 5 })).toBe("stale");
    expect(gate({ v: PREVIEW_PROTOCOL, epoch: "a", seq: 3 })).toBe("stale");
    expect(gate({ v: PREVIEW_PROTOCOL, epoch: "b", seq: 1 })).toBe("reset");
    expect(gate({ v: PREVIEW_PROTOCOL, epoch: "b", seq: 2 })).toBe("accept");
    expect(gate({ v: PREVIEW_PROTOCOL + 1, epoch: "b", seq: 9 })).toBe("version");
    expect(gate({ v: PREVIEW_PROTOCOL, seq: 9 })).toBe("stale");
  });
});

describe("a main window of another version", () => {
  const RELOADED = "oleafly.preview.protocolReload";

  it("reloads the window once, and only a matching payload after that reload arms it again", async () => {
    sessionStorage.setItem(RELOADED, "1");
    vi.resetModules();
    const stale = await import("./preview-requests");
    const gate = stale.envelopeGate();
    expect(gate({ v: PREVIEW_PROTOCOL + 1, epoch: "a", seq: 1 })).toBe("version");
    expect(sessionStorage.getItem(RELOADED)).toBe("1");

    vi.resetModules();
    const reloaded = await import("./preview-requests");
    const fresh = reloaded.envelopeGate();
    expect(fresh({ v: PREVIEW_PROTOCOL, epoch: "a", seq: 2 })).toBe("reset");
    expect(sessionStorage.getItem(RELOADED)).toBeNull();
    expect(fresh({ v: undefined, epoch: "a", seq: 3 })).toBe("version");
    expect(sessionStorage.getItem(RELOADED)).toBe("1");
  });

  it("refuses commands from a window of another version and answers the ones that wait", async () => {
    const { refuseOtherProtocol } = await import("./preview-requests");
    expect(refuseOtherProtocol({ v: PREVIEW_PROTOCOL, projectId: "p", id: "r0" })).toBe(false);
    expect(refuseOtherProtocol({ projectId: "p" })).toBe(true);
    expect(bus.emitTo).not.toHaveBeenCalled();
    expect(refuseOtherProtocol({ v: PREVIEW_PROTOCOL - 1, projectId: "p", id: "r1" })).toBe(true);
    await vi.waitFor(() =>
      expect(bus.emitTo).toHaveBeenCalledWith("preview-project-2", "preview:reply", expect.objectContaining({ id: "r1", ok: false })),
    );
  });
});

describe("requests from the preview window", () => {
  window.history.replaceState({}, "", "/?view=preview&owner=project-2");

  it("asks the window that owns it and settles on the matching reply", async () => {
    const asked = previewRequest("p", { action: "review:undo" });
    await vi.waitFor(() => expect(bus.emitTo).toHaveBeenCalled());
    const [target, event, payload] = bus.emitTo.mock.calls[0] as [string, string, { id: string; action: string; projectId: string }];
    expect([target, event, payload.action, payload.projectId]).toEqual(["project-2", "preview:command", "review:undo", "p"]);
    bus.handlers.get("preview:reply")?.({ payload: { id: "another", ok: true, value: 1 } });
    bus.handlers.get("preview:reply")?.({ payload: { id: payload.id, ok: true, value: { done: true }, after: 7 } });
    await expect(asked).resolves.toMatchObject({ value: { done: true }, after: 7 });
  });

  it("fails on a refusal and when the main window doesn't answer in time", async () => {
    const refused = previewRequest("p", { action: "review:apply" });
    await vi.waitFor(() => expect(bus.emitTo).toHaveBeenCalledOnce());
    const { id } = bus.emitTo.mock.calls[0][2] as { id: string };
    bus.handlers.get("preview:reply")?.({ payload: { id, ok: false, error: "The review changed." } });
    await expect(refused).rejects.toThrow("The review changed.");

    vi.useFakeTimers();
    const silent = previewRequest("p", { action: "review:feedback" }, 1_000);
    const failed = expect(silent).rejects.toThrow("didn't answer");
    await vi.advanceTimersByTimeAsync(1_001);
    await failed;
  });

  it("replies to the window's own preview with an envelope", async () => {
    await replyToPreview("p", { id: "r1", ok: true, value: 2, after: 3 });
    expect(bus.emitTo).toHaveBeenCalledWith(
      "preview-project-2",
      "preview:reply",
      expect.objectContaining({ v: PREVIEW_PROTOCOL, projectId: "p", id: "r1", ok: true, value: 2, after: 3 }),
    );
  });
});
