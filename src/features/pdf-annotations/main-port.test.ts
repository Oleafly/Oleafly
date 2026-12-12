import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  editAnnotation: vi.fn(async () => "applied"),
  sourceText: vi.fn((_path: string): string | null => null),
  load: vi.fn(async (_projectId: string) => {}),
}));

vi.mock("./apply", () => ({ editAnnotation: mocks.editAnnotation }));
vi.mock("@/features/synctex", () => ({ sourceText: mocks.sourceText }));

vi.mock("@/store/pdf-annotations", () => ({ usePdfAnnotationsStore: { getState: () => ({ load: mocks.load }) } }));

import { useFilesStore } from "@/store/files";
import { editInSource, mainAnnotationPort, mainSectionHeadings } from "./main-port";

beforeEach(() => vi.clearAllMocks());

describe("the main window's annotation port", () => {
  it("edits the source in this window's editor once the project's annotations are loaded", async () => {
    const annotation = { id: "a" } as never;
    useFilesStore.setState({ projectId: "p" });
    await expect(editInSource("p", annotation, "apply")).resolves.toBe("applied");
    expect(mocks.load).toHaveBeenCalledWith("p");
    expect(mocks.load.mock.invocationCallOrder[0]).toBeLessThan(mocks.editAnnotation.mock.invocationCallOrder[0]);
    await expect(mainAnnotationPort.edit("p", annotation, "revert")).resolves.toBe("applied");
    expect(mocks.editAnnotation).toHaveBeenLastCalledWith(annotation, "revert");
  });

  it("edits nothing for a project this window has left", async () => {
    const annotation = { id: "a" } as never;
    useFilesStore.setState({ projectId: "other" });
    await expect(editInSource("p", annotation, "apply")).resolves.toBe("noSource");
    expect(mocks.load).not.toHaveBeenCalled();
    useFilesStore.setState({ projectId: "p" });
    mocks.load.mockImplementationOnce(async () => useFilesStore.setState({ projectId: "other" }));
    await expect(editInSource("p", annotation, "apply")).resolves.toBe("noSource");
    expect(mocks.editAnnotation).not.toHaveBeenCalled();
  });

  it("names the section a line sits in from the open source, and nothing for a file it can't read", async () => {
    mocks.sourceText.mockImplementation((path) => (path === "main.tex" ? "\\section{Methods}\nWe measure.\n" : null));
    const headings = await mainSectionHeadings();
    expect(headings("main.tex", 2)).toBe("Methods");
    expect(headings("missing.tex", 2)).toBeNull();
    expect(await mainAnnotationPort.sectionHeadings()).toEqual(expect.any(Function));
  });
});
