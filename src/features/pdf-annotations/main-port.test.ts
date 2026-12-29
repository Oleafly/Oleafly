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
import { editInSource, mainAnnotationPort } from "./main-port";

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

  it("lists the headings of LaTeX, Typst and Markdown sources, and none for a file it can't read", async () => {
    const texts: Record<string, string> = {
      "main.tex": "\\section{The \\emph{good} part}\n% \\section{Draft}\n\\subsection*[Short]{Setup}\nWe measure.\n",
      "notes.typ": "= Results\n\n== Speed\n",
      "notes.md": "# Method\n\n## Data ##\n",
    };
    mocks.sourceText.mockImplementation((path) => texts[path] ?? null);
    await expect(mainAnnotationPort.outlines("p", [...Object.keys(texts), "missing.tex"])).resolves.toEqual({
      "main.tex": [
        { line: 1, level: 2, title: "The good part" },
        { line: 3, level: 3, title: "Setup" },
      ],
      "notes.typ": [
        { line: 1, level: 0, title: "Results" },
        { line: 3, level: 1, title: "Speed" },
      ],
      "notes.md": [
        { line: 1, level: 0, title: "Method" },
        { line: 3, level: 1, title: "Data" },
      ],
      "missing.tex": [],
    });
  });
});
