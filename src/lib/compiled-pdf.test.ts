import { beforeEach, describe, expect, it, vi } from "vitest";

const readCompiledPdf = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tauri", () => ({ readCompiledPdf }));

type CompiledPdf = typeof import("./compiled-pdf");

const SIZE = 16;

function pdf(fill: number): Uint8Array {
  return new Uint8Array(new ArrayBuffer(SIZE)).fill(fill);
}

function sizes(...all: Uint8Array[]): number[] {
  return all.map((bytes) => bytes.byteLength);
}

describe("compiled PDF bytes", () => {
  let compiled: CompiledPdf;

  beforeEach(async () => {
    vi.resetModules();
    readCompiledPdf.mockReset();
    compiled = await import("./compiled-pdf");
  });

  it("reads the PDF of the build that was asked for", async () => {
    readCompiledPdf.mockResolvedValue(pdf(7).buffer);
    await expect(compiled.readCompiledOutput("project", "pdf-v1:16:aa")).resolves.toEqual(pdf(7));
    expect(readCompiledPdf).toHaveBeenCalledWith("project", "pdf-v1:16:aa");
  });

  it("answers with nothing when a newer build replaced the PDF, and passes other failures on", async () => {
    readCompiledPdf.mockRejectedValueOnce(`${compiled.CHANGED_COMPILED_PDF}: a newer build replaced it`);
    await expect(compiled.readCompiledOutput("project", "pdf-v1:16:aa")).resolves.toBeNull();
    readCompiledPdf.mockRejectedValueOnce("no compiled PDF: this project has not been compiled");
    await expect(compiled.readCompiledOutput("project", "pdf-v1:16:aa")).rejects.toBe(
      "no compiled PDF: this project has not been compiled",
    );
  });

  it("frees a replaced PDF once two newer ones have been replaced after it", () => {
    const [first, second, third, fourth] = [1, 2, 3, 4].map(pdf);
    compiled.compiledBytesReplaced(null, first);
    compiled.compiledBytesReplaced(first, second);
    compiled.compiledBytesReplaced(second, third);
    expect(sizes(first, second, third)).toEqual([SIZE, SIZE, SIZE]);
    compiled.compiledBytesReplaced(third, fourth);
    expect(sizes(first, second, third, fourth)).toEqual([0, SIZE, SIZE, SIZE]);
    compiled.compiledBytesReplaced(fourth, null);
    expect(sizes(second, third, fourth)).toEqual([0, SIZE, SIZE]);
  });

  it("frees every replaced PDF that nothing holds once builds have been quiet for a minute", () => {
    vi.useFakeTimers();
    try {
      const [first, second, shown] = [1, 2, 3].map(pdf);
      const release = compiled.holdCompiledBytes(first);
      compiled.compiledBytesReplaced(first, second);
      compiled.compiledBytesReplaced(second, shown);
      vi.advanceTimersByTime(59_999);
      expect(sizes(first, second, shown)).toEqual([SIZE, SIZE, SIZE]);
      vi.advanceTimersByTime(1);
      expect(sizes(first, second, shown)).toEqual([SIZE, 0, SIZE]);
      release();
      expect(sizes(first, shown)).toEqual([0, SIZE]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a PDF that is still held, and frees it when the last hold ends", () => {
    const [shown, second, third, fourth] = [1, 2, 3, 4].map(pdf);
    const release = compiled.holdCompiledBytes(shown);
    const releaseAgain = compiled.holdCompiledBytes(shown);
    compiled.compiledBytesReplaced(shown, second);
    compiled.compiledBytesReplaced(second, third);
    compiled.compiledBytesReplaced(third, fourth);
    expect(shown.byteLength).toBe(SIZE);
    release();
    release();
    expect(shown.byteLength).toBe(SIZE);
    releaseAgain();
    expect(shown.byteLength).toBe(0);
    expect(sizes(second, third, fourth)).toEqual([SIZE, SIZE, SIZE]);
  });

  it("leaves alone bytes that cannot be handed over", () => {
    const shared = new Uint8Array(new SharedArrayBuffer(SIZE));
    const wasm = new Uint8Array(new WebAssembly.Memory({ initial: 1 }).buffer);
    const later = [1, 2, 3, 4].map(pdf);
    compiled.compiledBytesReplaced(shared, wasm);
    compiled.compiledBytesReplaced(wasm, later[0]);
    compiled.compiledBytesReplaced(later[0], later[1]);
    compiled.compiledBytesReplaced(later[1], later[2]);
    compiled.compiledBytesReplaced(later[2], later[3]);
    expect(shared.byteLength).toBe(SIZE);
    expect(wasm.byteLength).toBeGreaterThan(0);
    expect(later[0].byteLength).toBe(0);
  });

  it("does not free a PDF that is shown again", () => {
    const [first, second, ...later] = [1, 2, 3, 4, 5].map(pdf);
    compiled.compiledBytesReplaced(first, second);
    compiled.compiledBytesReplaced(second, first);
    compiled.compiledBytesReplaced(later[0], later[1]);
    compiled.compiledBytesReplaced(later[1], later[2]);
    expect(first.byteLength).toBe(SIZE);
    expect(second.byteLength).toBe(0);
  });

  it("treats two views of one buffer as the same PDF", () => {
    const first = pdf(1);
    const sameBytes = new Uint8Array(first.buffer);
    compiled.compiledBytesReplaced(first, sameBytes);
    compiled.compiledBytesReplaced(pdf(2), pdf(3));
    compiled.compiledBytesReplaced(pdf(4), pdf(5));
    expect(sameBytes.byteLength).toBe(SIZE);
  });
});
