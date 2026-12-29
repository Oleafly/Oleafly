import { describe, expect, it } from "vitest";
import {
  canApplyLocalCompileOutcome,
  COMPILE_CHECKPOINT_VERSION,
  createCompileSuccessCheckpoint,
  fingerprintCompileOutput,
  hasCompileCheckpointAdvanced,
  isCompileSuccessCheckpoint,
  isCompileSucceededEvent,
  isNewerCompileCheckpoint,
  nextSuccessfulCompileTimestamp,
  shownCheckpoint,
  shownPdfBytes,
  shownSources,
} from "./compile-checkpoint";

const checkpoint = (
  outputRevision: number,
  outputKind: "standard" | "tagged" = "standard",
) =>
  createCompileSuccessCheckpoint({
    projectId: "project-a",
    mainDocument: "main.tex",
    outputKind,
    producerId: "main-window",
    outputRevision,
    outputId: fingerprintCompileOutput(
      new Uint8Array([outputRevision, outputRevision + 1]),
    ),
    previousCompletedAt: 100,
    now: 200 + outputRevision,
  });

describe("compile success checkpoint contract", () => {
  it("carries an explicit version, project/source identity, and backend order", () => {
    expect(checkpoint(7, "tagged")).toEqual({
      version: COMPILE_CHECKPOINT_VERSION,
      projectId: "project-a",
      mainDocument: "main.tex",
      outputKind: "tagged",
      producerId: "main-window",
      outputRevision: 7,
      outputId: fingerprintCompileOutput(new Uint8Array([7, 8])),
      projectRevision: 0,
      requestGeneration: 0,
      completedAt: 207,
    });
  });

  it("validates the complete payload and rejects legacy or partial done events", () => {
    expect(isCompileSuccessCheckpoint(checkpoint(1))).toBe(true);
    expect(
      isCompileSuccessCheckpoint({
        projectId: "project-a",
        from: "legacy-window",
      }),
    ).toBe(false);
    expect(
      isCompileSuccessCheckpoint({ ...checkpoint(1), version: 2 }),
    ).toBe(false);
    expect(
      isCompileSuccessCheckpoint({ ...checkpoint(1), outputId: "stale" }),
    ).toBe(false);
  });

  it("accepts a partial PDF only without a revision, and never as a finished compile", () => {
    const partial = { ...checkpoint(1), outputKind: "partial", outputRevision: 0 };
    expect(isCompileSuccessCheckpoint(partial)).toBe(true);
    expect(isCompileSuccessCheckpoint({ ...partial, outputRevision: 3 })).toBe(false);
    expect(isCompileSuccessCheckpoint({ ...checkpoint(1), outputRevision: 0 })).toBe(false);
    expect(isCompileSucceededEvent({ checkpoint: checkpoint(1), projectStateRevision: 0 })).toBe(true);
    expect(isCompileSucceededEvent({ checkpoint: partial, projectStateRevision: 0 })).toBe(false);
  });

  it("shows the partial PDF first, then falls back to the last good one", () => {
    const good = {
      pdfBytes: new Uint8Array([1]),
      lastCompileCheckpoint: checkpoint(1),
      compiledSources: { fsEpoch: 0, texts: {} },
      partialOutput: null,
    } as unknown as Parameters<typeof shownPdfBytes>[0] &
      Parameters<typeof shownCheckpoint>[0] &
      Parameters<typeof shownSources>[0];
    const partial = {
      bytes: new Uint8Array([2]),
      checkpoint: { ...checkpoint(2), outputKind: "partial", outputRevision: 0 },
      sources: { fsEpoch: 1, texts: {} },
    } as never;
    expect(shownPdfBytes(good)).toBe(good.pdfBytes);
    expect(shownCheckpoint(good)).toBe(good.lastCompileCheckpoint);
    expect(shownSources(good)).toBe(good.compiledSources);
    const withPartial = { ...good, partialOutput: partial as NonNullable<typeof good.partialOutput> };
    expect(shownPdfBytes(withPartial)).toEqual(new Uint8Array([2]));
    expect(shownCheckpoint(withPartial)?.outputKind).toBe("partial");
    expect(shownSources(withPartial)).toEqual({ fsEpoch: 1, texts: {} });
  });

  it("orders outputs by the backend revision, not event arrival time", () => {
    const current = checkpoint(8);
    expect(isNewerCompileCheckpoint(checkpoint(9), current)).toBe(true);
    expect(isNewerCompileCheckpoint(checkpoint(8), current)).toBe(false);
    expect(isNewerCompileCheckpoint(checkpoint(7), current)).toBe(false);
  });

  it("prevents an older local completion from replacing a newer accepted success", () => {
    const attemptStart = checkpoint(4);
    const current = checkpoint(6);

    expect(hasCompileCheckpointAdvanced(attemptStart, current)).toBe(true);
    expect(canApplyLocalCompileOutcome(null, current, attemptStart)).toBe(false);
    expect(
      canApplyLocalCompileOutcome(checkpoint(5), current, attemptStart),
    ).toBe(false);
    expect(
      canApplyLocalCompileOutcome(checkpoint(7), current, attemptStart),
    ).toBe(true);
  });

  it("always advances the local success timestamp even within one millisecond", () => {
    expect(nextSuccessfulCompileTimestamp(500, 500)).toBe(501);
    expect(nextSuccessfulCompileTimestamp(500, 499)).toBe(501);
    expect(nextSuccessfulCompileTimestamp(500, 900)).toBe(900);
  });

  it("fingerprints every output byte deterministically", () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    expect(fingerprintCompileOutput(bytes)).toBe(
      "pdf-v1:4:6fab6075b28eda84",
    );
    expect(fingerprintCompileOutput(bytes)).not.toBe(
      fingerprintCompileOutput(new Uint8Array([0, 1, 3, 255])),
    );
  });
});
