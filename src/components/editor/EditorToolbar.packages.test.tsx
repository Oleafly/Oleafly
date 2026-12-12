// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useFilesStore } from "@/store/files";

vi.mock("@/components/packages/LatexPackagesDialog", () => ({ LatexPackagesPanel: () => null }));
vi.mock("@/components/typst-packages/TypstPackagesDialog", () => ({ TypstPackagesPanel: () => null }));
vi.mock("@oleafly/preview", () => ({
  registerPdfView: vi.fn(),
  clearPdfView: vi.fn(),
  gotoRect: vi.fn(),
  pageClickToBp: vi.fn(),
  setPdfLogger: vi.fn(),
}));
vi.mock("@/components/editor/project-info-data", () => ({ collectProjectInfo: vi.fn() }));
vi.mock("@/features/image-to-latex", () => ({
  imageToLatexAvailable: vi.fn(async () => false),
  imageToLatex: vi.fn(async () => {}),
}));

import { imageToLatex, imageToLatexAvailable } from "@/features/image-to-latex";
import { EditorToolbar } from "./EditorToolbar";

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const initial = useFilesStore.getState();

afterEach(() => {
  useFilesStore.setState({ engine: initial.engine, engineLoaded: initial.engineLoaded });
});

describe("EditorToolbar packages button", () => {
  it("opens the LaTeX package browser for a LaTeX project", () => {
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "latexmk" }, engineLoaded: true });
    render(<EditorToolbar wysiwyg={false} onToggleWysiwyg={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: en.toolbar.latexPackages }));
    expect(screen.getByRole("dialog", { name: en.toolbar.latexPackages })).toBeInTheDocument();
  });

  it("is hidden until a LaTeX engine is loaded", () => {
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, source_format: "typst", id: "typst" }, engineLoaded: true });
    const { unmount } = render(<EditorToolbar wysiwyg={false} onToggleWysiwyg={vi.fn()} />);
    expect(screen.queryByRole("button", { name: en.toolbar.latexPackages })).not.toBeInTheDocument();
    unmount();
    useFilesStore.setState({ engine: LATEX_ENGINE, engineLoaded: false });
    render(<EditorToolbar wysiwyg={false} onToggleWysiwyg={vi.fn()} />);
    expect(screen.queryByRole("button", { name: en.toolbar.latexPackages })).not.toBeInTheDocument();
  });
});

describe("EditorToolbar image to LaTeX", () => {
  it("takes any image, as before 0.4.8, and transcribes the chosen one", async () => {
    vi.mocked(imageToLatexAvailable).mockResolvedValueOnce(true);
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "latexmk" }, engineLoaded: true });
    render(<EditorToolbar wysiwyg={false} onToggleWysiwyg={vi.fn()} />);
    const input = (await screen.findByTestId("image-to-latex-input")) as HTMLInputElement;
    expect(input).toHaveAttribute("accept", "image/*");
    const file = new File([new Uint8Array([1])], "board.gif", { type: "image/gif" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(imageToLatex).toHaveBeenCalledWith(file);
  });
});
