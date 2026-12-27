import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  line: 12 as number | null,
  context: null as readonly unknown[] | null,
  mapStaleLine: vi.fn(),
}));
vi.mock("@/components/editor/cm/controller", async (original) => ({ ...(await original<object>()), getCurrentLine: () => mocks.line }));
vi.mock("./synctex", async (original) => ({
  ...(await original<typeof import("./synctex")>()),
  currentSyncTexContext: () => mocks.context,
  cursorColumn: () => 4,
  mapStaleLine: mocks.mapStaleLine,
}));

import { LATEX_ENGINE } from "@/lib/document-engine";
import { useFilesStore } from "@/store/files";
import { settledExternalPlace } from "./synctex-forward";

beforeEach(() => {
  mocks.line = 12;
  mocks.context = [{}, null];
  mocks.mapStaleLine.mockReset();
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", engine: LATEX_ENGINE, engineLoaded: true } as never);
});

describe("the place another PDF viewer opens at", () => {
  it("is the line and column of the cursor while the PDF is current", async () => {
    await expect(settledExternalPlace()).resolves.toEqual({ file: "main.tex", line: 12, column: 5 });
    mocks.context = null;
    await expect(settledExternalPlace()).resolves.toEqual({ file: "main.tex", line: 12, column: 5 });
  });

  it("is the line that was compiled once the text has changed", async () => {
    mocks.context = [{}, { texts: {} }];
    mocks.mapStaleLine.mockResolvedValueOnce(["main.tex", "main.tex", 9, ""]);
    await expect(settledExternalPlace()).resolves.toEqual({ file: "main.tex", line: 9 });
    mocks.mapStaleLine.mockRejectedValueOnce(new Error("gone"));
    await expect(settledExternalPlace()).resolves.toEqual({ file: "main.tex", line: 12, column: 5 });
  });

  it("is nowhere for a file without a place in the PDF, or without a cursor", async () => {
    mocks.line = null;
    await expect(settledExternalPlace()).resolves.toBeNull();
    mocks.line = 1;
    useFilesStore.setState({ activePath: "data.csv" } as never);
    await expect(settledExternalPlace()).resolves.toBeNull();
    useFilesStore.setState({ activePath: "main.tex", engineLoaded: false } as never);
    await expect(settledExternalPlace()).resolves.toBeNull();
  });
});
