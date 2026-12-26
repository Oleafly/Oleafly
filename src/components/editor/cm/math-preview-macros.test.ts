// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setMathPreviewMacros } from "@oleafly/editor/visual/math-preview-macros";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { mathPreviewMacrosFromProject } from "./math-preview-macros";

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
  vi.useRealTimers();
});

function mount(path: string, doc: string) {
  useFilesStore.setState({ activePath: path, mainDoc: "main.tex" });
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: [mathPreviewMacrosFromProject()] }) });
  const sent: Readonly<Record<string, string>>[] = [];
  const dispatch = view.dispatch.bind(view);
  vi.spyOn(view, "dispatch").mockImplementation((...specs: Parameters<EditorView["dispatch"]>) => {
    for (const spec of specs) {
      const effects = "effects" in spec ? [spec.effects].flat() : [];
      for (const effect of effects) if (effect?.is(setMathPreviewMacros)) sent.push(effect.value);
    }
    dispatch(...specs);
  });
  return sent;
}

describe("mathPreviewMacrosFromProject", () => {
  it("gives an \\input file the macros its project's preamble defines", async () => {
    vi.useFakeTimers();
    useIndexStore.setState({
      texts: { "main.tex": String.raw`\newcommand{\etasq}{\ensuremath{\eta_p^2}}\input{sections/results}`, "sections/results.tex": "" },
    });
    const sent = mount("sections/results.tex", String.raw`$\etasq = .45$ and \renewcommand{\etasq}{\eta^2}`);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.at(-1)).toEqual({ "\\etasq": String.raw`\eta^2` });

    useIndexStore.setState({ texts: { "main.tex": String.raw`\newcommand{\cohensd}{\ensuremath{d}}`, "sections/results.tex": "" } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.at(-1)).toEqual({ "\\cohensd": String.raw`\ensuremath{d}`, "\\etasq": String.raw`\eta^2` });
  });

  it("reads LaTeX macros from a Markdown document's header-includes", async () => {
    vi.useFakeTimers();
    useIndexStore.setState({ texts: {} });
    const sent = mount("notes.md", "---\ntitle: Notes\nheader-includes:\n  - \\newcommand{\\R}{\\mathbb{R}}\n---\n\n$x \\in \\R$\n");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent.at(-1)).toEqual({ "\\R": String.raw`\mathbb{R}` });
  });
});
