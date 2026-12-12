// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PdfLoadState } from "@/components/pdf/PdfViewer";
import type { CompileSuccessCheckpoint } from "@/lib/compile-checkpoint";
import { FORWARD_HOLD_MS, type PreviewForwardJump } from "@/lib/preview-forward";
import type { SurfaceDocument } from "./PdfDocumentSurface";
import { useForwardJumps } from "./use-forward-jump";

const showForwardTarget = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/features/synctex-forward", () => ({ showForwardTarget }));

function checkpoint(revision: number): CompileSuccessCheckpoint {
  return {
    version: 1,
    projectId: "p",
    mainDocument: "main.tex",
    projectRevision: revision,
    requestGeneration: revision,
    outputKind: "standard",
    producerId: "test",
    outputRevision: revision,
    outputId: `pdf-v1:${revision}:000000000000000${revision}`,
    completedAt: revision,
  };
}

function shown(revision: number): SurfaceDocument {
  return { bytes: new Uint8Array([revision]), checkpoint: checkpoint(revision), identity: `doc-${revision}` };
}

const ready = (document: SurfaceDocument): PdfLoadState => ({ status: "ready", documentIdentity: document.identity });
const loading = (document: SurfaceDocument): PdfLoadState => ({ status: "loading", documentIdentity: document.identity });
const hit = { page: 2, x: 72, y: 100, width: 300, height: 12 };
const jumpOn = (revision: number): PreviewForwardJump => ({ projectId: "p", checkpoint: checkpoint(revision), hit, spot: null, typst: false });

beforeEach(() => showForwardTarget.mockClear());
afterEach(() => vi.useRealTimers());

describe("useForwardJumps", () => {
  it("draws a jump at once when its PDF is already shown", async () => {
    const first = shown(1);
    const { result } = renderHook(() => useForwardJumps(first, ready(first)));
    act(() => result.current(jumpOn(1)));
    await vi.waitFor(() => expect(showForwardTarget).toHaveBeenCalledWith({ hit, spot: null, typst: false }));
  });

  it("holds a jump for a newer PDF until that PDF has loaded, then draws it once", async () => {
    const first = shown(1);
    const second = shown(2);
    const { result, rerender } = renderHook(({ document, state }) => useForwardJumps(document, state), {
      initialProps: { document: first, state: ready(first) },
    });
    act(() => result.current(jumpOn(2)));
    rerender({ document: second, state: loading(second) });
    await Promise.resolve();
    expect(showForwardTarget).not.toHaveBeenCalled();
    rerender({ document: second, state: ready(second) });
    await vi.waitFor(() => expect(showForwardTarget).toHaveBeenCalledTimes(1));
    rerender({ document: second, state: { ...ready(second) } });
    await Promise.resolve();
    expect(showForwardTarget).toHaveBeenCalledTimes(1);
  });

  it("drops a jump whose PDF does not show within the hold", async () => {
    vi.useFakeTimers();
    const first = shown(1);
    const second = shown(2);
    const { result, rerender } = renderHook(({ document, state }) => useForwardJumps(document, state), {
      initialProps: { document: first, state: ready(first) },
    });
    act(() => result.current(jumpOn(2)));
    await vi.advanceTimersByTimeAsync(FORWARD_HOLD_MS + 1);
    rerender({ document: second, state: ready(second) });
    await vi.advanceTimersByTimeAsync(10);
    expect(showForwardTarget).not.toHaveBeenCalled();
  });
});
