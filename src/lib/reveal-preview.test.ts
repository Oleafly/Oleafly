// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const windows = vi.hoisted(() => ({
  emitTo: vi.fn(async (_target: string, _event: string, _payload: unknown) => {}),
  setFocus: vi.fn(async () => {}),
  reattach: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/event", () => ({ emitTo: windows.emitTo }));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: { getByLabel: async (label: string) => (label === "preview" ? { setFocus: windows.setFocus } : null) },
}));
vi.mock("@/lib/preview-window", () => ({ reattachPreviewWindow: windows.reattach }));
vi.mock("@/store/files", async () => {
  const { create } = await import("zustand");
  return { useFilesStore: create(() => ({ projectId: "p1" as string | null })) };
});
vi.mock("@/store/compile", async () => {
  const { create } = await import("zustand");
  return { useCompileStore: create(() => ({})) };
});

import { usePreviewDetachedStore } from "@/store/preview-detached";
import { useSettingsStore } from "@/store/settings";
import { revealedInWindow, revealPageInWindow, revealPreview } from "./reveal-preview";
import { PREVIEW_PROTOCOL } from "@/lib/preview-protocol";

beforeEach(() => {
  for (const mock of Object.values(windows)) mock.mockClear();
  usePreviewDetachedStore.setState({ projectId: null });
  useSettingsStore.setState({ viewMode: "editor", workspaceHidden: false });
});

describe("revealPreview", () => {
  it("opens the preview beside an editor-only view", async () => {
    await revealPreview();
    expect(useSettingsStore.getState().viewMode).toBe("split");
    expect(windows.emitTo).not.toHaveBeenCalled();
  });

  it("shows the PDF in the detached window and raises it, and never pulls the PDF back", async () => {
    usePreviewDetachedStore.setState({ projectId: "p1" });
    await revealPreview();
    expect(windows.emitTo).toHaveBeenCalledWith("preview", "preview:show", expect.objectContaining({ v: PREVIEW_PROTOCOL, projectId: "p1", tab: "pdf" }));
    expect(windows.setFocus).toHaveBeenCalledOnce();
    expect(windows.reattach).not.toHaveBeenCalled();
    expect(useSettingsStore.getState().viewMode).toBe("editor");
  });
});

describe("revealPageInWindow", () => {
  it("asks the detached window for the page and answers with what the window says", async () => {
    const asked = revealPageInWindow("p1", 4, 1500);
    await vi.waitFor(() =>
      expect(windows.emitTo).toHaveBeenCalledWith(
        "preview",
        "preview:reveal",
        expect.objectContaining({ v: PREVIEW_PROTOCOL, projectId: "p1", page: 4, waitMs: 1500, reveal: expect.any(String) }),
      ),
    );
    const { reveal } = windows.emitTo.mock.calls[0][2] as { reveal: string };
    revealedInWindow("someone-else", true);
    revealedInWindow(reveal, true);
    await expect(asked).resolves.toBe(true);

    const missing = revealPageInWindow("p1", 9, 0);
    const second = (windows.emitTo.mock.calls[1][2] as { reveal: string }).reveal;
    revealedInWindow(second, false);
    await expect(missing).resolves.toBe(false);
  });

  it("gives up when the window never answers", async () => {
    vi.useFakeTimers();
    try {
      const asked = revealPageInWindow("p1", 2, 100);
      await vi.advanceTimersByTimeAsync(3_200);
      await expect(asked).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
