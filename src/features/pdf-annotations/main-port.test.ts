import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  editAnnotation: vi.fn(async () => "applied"),
  sourceText: vi.fn((_path: string): string | null => null),
}));

vi.mock("./apply", () => ({ editAnnotation: mocks.editAnnotation }));
vi.mock("@/features/synctex", () => ({ sourceText: mocks.sourceText }));

import { editInSource, mainAnnotationPort, mainSectionHeadings } from "./main-port";

beforeEach(() => vi.clearAllMocks());

describe("the main window's annotation port", () => {
  it("edits the source in this window's editor", async () => {
    const annotation = { id: "a" } as never;
    await expect(editInSource(annotation, "apply")).resolves.toBe("applied");
    await expect(mainAnnotationPort.edit("p", annotation, "revert")).resolves.toBe("applied");
    expect(mocks.editAnnotation).toHaveBeenLastCalledWith(annotation, "revert");
  });

  it("names the section a line sits in from the open source, and nothing for a file it can't read", async () => {
    mocks.sourceText.mockImplementation((path) => (path === "main.tex" ? "\\section{Methods}\nWe measure.\n" : null));
    const headings = await mainSectionHeadings();
    expect(headings("main.tex", 2)).toBe("Methods");
    expect(headings("missing.tex", 2)).toBeNull();
    expect(await mainAnnotationPort.sectionHeadings()).toEqual(expect.any(Function));
  });
});
