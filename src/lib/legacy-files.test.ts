import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), refresh: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/external-file-changes", () => ({ refreshOpenFilesFromDisk: mocks.refresh }));

import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { convertLegacyFiles, legacyGroups, previewLegacyFile, scanLegacyFiles } from "./legacy-files";

const rebuildFromDisk = vi.fn(async () => {});
const file = (path: string, encoding: string) => ({ path, encoding, sample: [] });

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.refresh.mockClear();
  rebuildFromDisk.mockClear();
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex" } as never);
  useIndexStore.setState({ rebuildFromDisk } as never);
});

describe("files in an older encoding", () => {
  it("are looked for from the main document", async () => {
    await scanLegacyFiles("p", "chapters/one.tex");
    expect(mocks.invoke).toHaveBeenLastCalledWith("legacy_files_scan", { projectId: "p", path: "chapters/one.tex", main: "main.tex" });
    useFilesStore.setState({ mainDoc: "" } as never);
    await scanLegacyFiles("p", "one.tex");
    expect(mocks.invoke).toHaveBeenLastCalledWith("legacy_files_scan", { projectId: "p", path: "one.tex", main: null });
    await previewLegacyFile("p", "one.tex", "windows-1251");
    expect(mocks.invoke).toHaveBeenLastCalledWith("legacy_file_preview", { projectId: "p", path: "one.tex", encoding: "windows-1251" });
  });

  it("are grouped by the encoding that was guessed", () => {
    const [a, b, c] = [file("a.tex", "latin1"), file("b.tex", "cp1251"), file("c.tex", "latin1")];
    expect(legacyGroups([a, b, c])).toEqual([
      { guess: "latin1", files: [a, c] },
      { guess: "cp1251", files: [b] },
    ]);
  });

  it("are read again once they are converted", async () => {
    mocks.invoke.mockResolvedValue({ converted: ["a.tex"], declared: [], failed: [], originals: null });
    await convertLegacyFiles("p", [{ path: "a.tex", encoding: "latin1" }]);
    expect(mocks.refresh).toHaveBeenCalledWith("p");
    expect(rebuildFromDisk).toHaveBeenCalledTimes(1);
  });

  it("are left as they are on screen when nothing changed or another project is open", async () => {
    mocks.invoke.mockResolvedValue({ converted: [], declared: [], failed: [{ path: "a.tex", message: "no" }], originals: null });
    await convertLegacyFiles("p", []);
    mocks.invoke.mockResolvedValue({ converted: ["a.tex"], declared: [], failed: [], originals: null });
    await convertLegacyFiles("other", []);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(rebuildFromDisk).not.toHaveBeenCalled();
  });
});
