import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  openPdfElsewhere: vi.fn(async () => {}),
}));
vi.mock("@/lib/pdf-viewer", () => ({ openPdfElsewhere: mocks.openPdfElsewhere, goToPdfUsesExternalViewer: () => true }));
vi.mock("@/features/synctex-forward", () => ({ settledExternalPlace: vi.fn(async () => ({ file: "main.tex", line: 12 })) }));

import { useFilesStore } from "@/store/files";
import { goToSyncTex, openPdfAtCursor } from "./synctex";

beforeEach(() => {
  mocks.openPdfElsewhere.mockClear();
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", files: {} } as never);
});

describe("Go to PDF with another viewer", () => {
  it("opens the main document's PDF at the cursor", async () => {
    await openPdfAtCursor();
    expect(mocks.openPdfElsewhere).toHaveBeenCalledWith("main.tex", { file: "main.tex", line: 12 });
  });

  it("is what the command does when that viewer takes over", async () => {
    goToSyncTex();
    await vi.waitFor(() => expect(mocks.openPdfElsewhere).toHaveBeenCalledTimes(1));
  });
});
