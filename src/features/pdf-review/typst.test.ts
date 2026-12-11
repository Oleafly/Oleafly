import { beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({ typstForward: vi.fn(), watchTypstSyncProject: vi.fn() }));
const text = vi.hoisted(() => vi.fn());
vi.mock("@/features/typst-sync", () => sync);

import { pageLines } from "@oleafly/preview/pdfWords";
import { useCompileStore } from "@/store/compile";
import { paragraphAt, typstMapper } from "./typst";

const runs = [
  { str: "First line of a paragraph", x: 72, top: 100, width: 200, height: 10, hasEOL: true },
  { str: "second line", x: 72, top: 112, width: 90, height: 10, hasEOL: true },
  { str: "Next paragraph", x: 72, top: 140, width: 110, height: 10, hasEOL: true },
];

beforeEach(() => {
  sync.typstForward.mockReset();
  useCompileStore.setState({ compiledSources: null });
});

describe("Typst mapping", () => {
  it("expands a jump point to the lines of its paragraph", () => {
    const boxes = paragraphAt(pageLines(1, runs), { page: 1, x: 72, y: 96, width: 96, height: 12 });
    expect(boxes.map((box) => Math.round(box.y))).toEqual([100, 112]);
    expect(paragraphAt(pageLines(1, runs), { page: 1, x: 0, y: 400, width: 10, height: 10 })).toEqual([
      { page: 1, x: 0, y: 400, width: 10, height: 10 },
    ]);
  });

  it("asks Tinymist for each line and reads each page once", async () => {
    text.mockResolvedValue(runs);
    sync.typstForward.mockResolvedValueOnce({ page: 1, x: 72, y: 96, width: 96, height: 12 }).mockResolvedValueOnce(null);
    const mapper = typstMapper("p", "main.typ", { pages: 1, text });
    const out = await mapper.lines("main.typ", [3, 9]);
    expect(out[0]).toHaveLength(2);
    expect(out[1]).toEqual([]);
    expect(sync.watchTypstSyncProject).toHaveBeenCalledWith("p");
    expect(sync.typstForward).toHaveBeenCalledWith({ projectId: "p", mainDoc: "main.typ", file: "main.typ", line: 3, column: null });
    expect(text).toHaveBeenCalledTimes(1);
  });

  it("asks for a line once for each build, and again for a line that had no answer", async () => {
    const snapshot = () => ({ fsEpoch: 1, texts: { "main.typ": "a" } });
    sync.typstForward.mockImplementation(async ({ line }: { line: number }) => (line === 9 ? null : { page: 1, x: 72, y: 96, width: 96, height: 12 }));
    const asked = () => sync.typstForward.mock.calls.map(([target]) => target.line);
    useCompileStore.setState({ compiledSources: snapshot() });
    const first = await typstMapper("p", "main.typ", null).lines("main.typ", [3, 9]);
    expect(await typstMapper("p", "main.typ", null).lines("main.typ", [3, 4, 9])).toEqual([first[0], first[0], []]);
    expect(asked()).toEqual([3, 9, 4, 9]);
    await typstMapper("p", "other.typ", null).lines("main.typ", [3]);
    useCompileStore.setState({ compiledSources: snapshot() });
    await typstMapper("p", "main.typ", null).lines("main.typ", [3]);
    expect(asked()).toEqual([3, 9, 4, 9, 3, 3]);
    useCompileStore.setState({ compiledSources: null });
    await typstMapper("p", "main.typ", null).lines("main.typ", [3]);
    await typstMapper("p", "main.typ", null).lines("main.typ", [3]);
    expect(asked()).toHaveLength(8);
  });

  it("fails when Tinymist answers no line, so the review places the changes by their text", async () => {
    const missing = new Error("the pinned Tinymist resource archive is missing");
    sync.typstForward.mockReset().mockRejectedValue(missing);
    await expect(typstMapper("p", "main.typ", null).lines("main.typ", [3, 4])).rejects.toBe(missing);
    sync.typstForward.mockReset().mockRejectedValueOnce(missing).mockResolvedValueOnce({ page: 1, x: 72, y: 96, width: 96, height: 12 });
    const partly = await typstMapper("p", "main.typ", null).lines("main.typ", [3, 4]);
    expect(partly).toEqual([[], [{ page: 1, x: 72, y: 96, width: 96, height: 12 }]]);
  });
});
