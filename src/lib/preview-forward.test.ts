import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PreviewForwardJump } from "./preview-forward";

const state = vi.hoisted(() => ({
  label: "main",
  emitTo: vi.fn(async (_target: string, _event: string, _payload: unknown) => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ label: state.label }) }));
vi.mock("@tauri-apps/api/event", () => ({ emitTo: state.emitTo }));

import { PREVIEW_FORWARD_EVENT, sendPreviewForward } from "./preview-forward";
import { PREVIEW_PROTOCOL } from "@/lib/preview-protocol";

const jump = {
  projectId: "thesis",
  checkpoint: { projectId: "thesis", outputRevision: 3 } as unknown as PreviewForwardJump["checkpoint"],
  hit: { page: 2, x: 72, y: 144, width: 200, height: 12 } as unknown as PreviewForwardJump["hit"],
  spot: { word: "lemma", before: "the ", after: " holds" },
  typst: false,
} satisfies PreviewForwardJump;

beforeEach(() => {
  state.label = "main";
  state.emitTo.mockClear();
});

describe("forward search to the preview window", () => {
  it("sends the jump to the preview of the first project window", async () => {
    await sendPreviewForward(jump);
    expect(state.emitTo).toHaveBeenCalledWith("preview", PREVIEW_FORWARD_EVENT, {
      ...jump,
      v: PREVIEW_PROTOCOL,
      epoch: expect.any(String),
      seq: expect.any(Number),
    });
  });

  it("sends the jump only to the preview this project window owns", async () => {
    state.label = "project-3";
    await sendPreviewForward(jump);
    expect(state.emitTo).toHaveBeenCalledWith("preview-project-3", PREVIEW_FORWARD_EVENT, expect.objectContaining(jump));
  });

  it("passes a failed send back to the caller", async () => {
    state.emitTo.mockRejectedValueOnce(new Error("no preview window"));
    await expect(sendPreviewForward(jump)).rejects.toThrow("no preview window");
  });
});
