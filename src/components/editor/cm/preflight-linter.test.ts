import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WRITING_SETTINGS } from "@oleafly/preflight/writing/settings";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";

const mocks = vi.hoisted(() => ({
  ignoreFinding: vi.fn().mockResolvedValue(null),
  notifyError: vi.fn(),
}));

vi.mock("@/features/writing-fixes", () => ({ ignoreFinding: mocks.ignoreFinding }));
vi.mock("@/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/toast")>()),
  notifyError: mocks.notifyError,
}));

import { proofreadingCardFor } from "../../../../packages/editor/src/diagnostic-card";
import { preflightDiagnostics } from "./preflight-linter";

const TYPST_ENGINE = {
  ...LATEX_ENGINE,
  id: "typst" as const,
  label: "Typst",
  source_format: "typst" as const,
  main_document: "main.typ",
  source_extensions: ["typ"],
  capabilities: {
    ...LATEX_ENGINE.capabilities,
    formatting_profile: "typst" as const,
    source_preflight_profile: "typst" as const,
  },
};

const COLOR = "\\textcolor{red}{Stable} runs.";

beforeEach(() => {
  useFilesStore.setState({ engine: LATEX_ENGINE, mainDoc: "main.tex", files: {}, projectWritingSettings: DEFAULT_WRITING_SETTINGS });
  useIndexStore.setState({ texts: {} });
  useSettingsStore.setState({ showPreflightHints: true });
  mocks.ignoreFinding.mockClear();
  mocks.notifyError.mockClear();
});

describe("preflightDiagnostics", () => {
  it("marks Typst findings that have a source range", async () => {
    useFilesStore.setState({ engine: TYPST_ENGINE });
    const text = 'Intro\n#image("plot.png")\n==\n';
    const diagnostics = await preflightDiagnostics(text, "typst");
    expect(diagnostics.map((diagnostic) => text.slice(diagnostic.from, diagnostic.to))).toEqual([
      'image("plot.png")',
      "==",
    ]);
    expect(diagnostics.every((diagnostic) => diagnostic.source === "preflight")).toBe(true);
    expect(diagnostics[0].message).toContain("alt text");
  });

  it("follows the project's Typst version for figure alt text", async () => {
    const text = '#figure(image("plot.png"), alt: "A chart")';
    useFilesStore.setState({ engine: { ...TYPST_ENGINE, typst_resolved: { version: "0.13.1", source: "system" } } });
    expect(await preflightDiagnostics(text, "typst")).toHaveLength(1);
    useFilesStore.setState({ engine: TYPST_ENGINE });
    expect(await preflightDiagnostics(text, "typst")).toHaveLength(0);
  });

  it("runs only the rules of the project's source language", async () => {
    expect(await preflightDiagnostics('#image("plot.png")', "typst")).toEqual([]);
    useFilesStore.setState({ engine: TYPST_ENGINE });
    expect(await preflightDiagnostics("\\includegraphics{plot.png}", "latex")).toEqual([]);
  });

  it("keeps the LaTeX markers", async () => {
    const text = "See \\href{https://example.com}{click here}.";
    const diagnostics = await preflightDiagnostics(text, "latex");
    expect(diagnostics.map((diagnostic) => diagnostic.from)).toEqual([text.indexOf("\\href")]);
  });

  it("marks missing LaTeX alt text whenever the Preflight panel lists it", async () => {
    const text = "\\documentclass{article}\n\\includegraphics[width=0.75\\linewidth]{figures/x.png}\n\\textcolor{red}{Stable} runs.";
    const diagnostics = await preflightDiagnostics(text, "latex");
    expect(diagnostics.map((diagnostic) => text.slice(diagnostic.from, diagnostic.to))).toEqual([
      "\\includegraphics[width=0.75\\linewidth]{figures/x.png}",
      "\\textcolor{",
    ]);
    expect(diagnostics[0].message).toContain("alt text");
    expect(
      await preflightDiagnostics("% \\includegraphics{plot.png}\n\\includegraphics[alt={A chart}]{plot.png}", "latex"),
    ).toEqual([]);
  });
});

describe("resume checks", () => {
  const TABLE = "\\begin{tabular}{ll}\nGarden & Count \\\\\n\\end{tabular}";
  const resumeHint = (diagnostics: readonly { message: string }[]) => diagnostics.some((diagnostic) => diagnostic.message.includes("resume fields"));

  it("leaves them out of a report", async () => {
    const report = `\\documentclass[a4paper,notitlepage]{report}\n\\begin{document}\n${TABLE}\n\\end{document}`;
    expect(resumeHint(await preflightDiagnostics(report, "latex"))).toBe(false);
  });

  it("keeps them in a resume, and in a file of a resume project", async () => {
    const resume = `\\documentclass{resume}\n\\begin{document}\n${TABLE}\n\\end{document}`;
    expect(resumeHint(await preflightDiagnostics(resume, "latex"))).toBe(true);
    useFilesStore.setState({ files: { "main.tex": { content: resume, dirty: false } } } as never);
    expect(resumeHint(await preflightDiagnostics(TABLE, "latex"))).toBe(true);
  });
});

describe("writing diagnostics", () => {
  it("reads the prose around R code, not the code", async () => {
    const quotes = (diagnostics: readonly { from: number; to: number }[], text: string) =>
      diagnostics.map((diagnostic) => text.slice(diagnostic.from, diagnostic.to)).filter((marked) => marked.includes('"'));
    const text = 'Before.\n\n<<a, fig.cap="A plot">>=\nx <- "code"\n@\n\nSome "prose" here, and \\Sexpr{paste("a")}.';
    expect(quotes(await preflightDiagnostics(text, "latex"), text)).toEqual(['"prose"']);
  });

  it("offers a one-click fix and an Ignore action for writing findings", async () => {
    const { EditorState } = await import("@codemirror/state");
    const text = "Convolutional neural network(CNN) works.";
    const diagnostics = await preflightDiagnostics(text, "latex");
    const writing = diagnostics.find((diagnostic) => text.slice(diagnostic.from, diagnostic.to) === "network(CNN)");
    expect(writing?.actions?.map((action) => action.name)).toEqual(["Add a space", "Ignore"]);
    let state = EditorState.create({ doc: `Moved. ${text}` });
    const view = {
      get state() {
        return state;
      },
      dispatch: (spec: Parameters<typeof state.update>[0]) => {
        state = state.update(spec).state;
      },
    } as unknown as import("@codemirror/view").EditorView;
    const shift = "Moved. ".length;
    writing?.actions?.[0].apply(view, (writing?.from ?? 0) + shift, (writing?.to ?? 0) + shift);
    expect(state.doc.toString()).toBe("Moved. Convolutional neural network (CNN) works.");
  });

  it("shows the fix as a suggestion and Ignore in the card footer with the project icon", async () => {
    const text = "Convolutional neural network(CNN) works.";
    const diagnostics = await preflightDiagnostics(text, "latex");
    const writing = diagnostics.find((diagnostic) => text.slice(diagnostic.from, diagnostic.to) === "network(CNN)");
    const card = writing ? proofreadingCardFor(writing) : null;
    expect(card?.suggestions.map((suggestion) => suggestion.label)).toEqual(["Add a space"]);
    expect(card?.ignores.map((ignore) => [ignore.label, ignore.icon])).toEqual([["Ignore", "project"]]);
  });

  it("offers Ignore on a Preflight hint and remembers it for the project", async () => {
    const [hint] = await preflightDiagnostics(COLOR, "latex");
    expect(hint.message).toContain("color is not the only cue");
    expect(hint.actions?.map((action) => action.name)).toEqual(["Ignore"]);
    hint.actions?.[0].apply({} as never, hint.from, hint.to);
    expect(mocks.ignoreFinding).toHaveBeenCalledWith(
      expect.objectContaining({ id: "color-only", fingerprint: "color-only:\\textcolor{" }),
    );
  });

  it("reports an Ignore that could not be saved", async () => {
    const failure = new Error("read-only project");
    mocks.ignoreFinding.mockRejectedValueOnce(failure);
    const [hint] = await preflightDiagnostics(COLOR, "latex");
    hint.actions?.[0].apply({} as never, hint.from, hint.to);
    await vi.waitFor(() => expect(mocks.notifyError).toHaveBeenCalledWith("ignore Preflight finding", failure));
  });

  it("leaves ignored Preflight hints out of the editor", async () => {
    useFilesStore.setState({ projectWritingSettings: { ...DEFAULT_WRITING_SETTINGS, ignored: ["color-only:\\textcolor{"] } });
    expect(await preflightDiagnostics(COLOR, "latex")).toEqual([]);
    const text = 'Intro\n#image("plot.png")\n==\n';
    useFilesStore.setState({
      engine: TYPST_ENGINE,
      projectWritingSettings: { ...DEFAULT_WRITING_SETTINGS, ignored: ['figure-alt:image("plot.png")'] },
    });
    const diagnostics = await preflightDiagnostics(text, "typst");
    expect(diagnostics.map((diagnostic) => text.slice(diagnostic.from, diagnostic.to))).toEqual(["=="]);
  });

  it("leaves Preflight hints out of the editor when the setting is off and keeps writing underlines", async () => {
    useSettingsStore.setState({ showPreflightHints: false });
    const text = `${COLOR} Convolutional neural network(CNN) works.`;
    const diagnostics = await preflightDiagnostics(text, "latex");
    expect(diagnostics.map((diagnostic) => text.slice(diagnostic.from, diagnostic.to))).toEqual(["network(CNN)"]);
    useFilesStore.setState({ engine: TYPST_ENGINE });
    expect(await preflightDiagnostics('#image("plot.png")', "typst")).toEqual([]);
  });

  it("leaves writing findings out of the editor when the project turns underlines off", async () => {
    const text = "Convolutional neural network(CNN) works.";
    useFilesStore.setState({ projectWritingSettings: { ...useFilesStore.getState().projectWritingSettings, underlines: false } });
    expect(await preflightDiagnostics(text, "latex")).toEqual([]);
  });
});
