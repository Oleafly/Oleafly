import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/app-error";

const mocks = vi.hoisted(() => ({
  render: vi.fn<(document: string) => Promise<string>>(),
  mainDoc: vi.fn<() => string | null>(() => "main.tex"),
  readMain: vi.fn<(projectId: string, path: string) => Promise<string>>(),
}));

vi.mock("@/lib/tauri", () => ({ notesRenderTikz: mocks.render }));
vi.mock("@/components/packages/latex-document", () => ({
  latexMainDocument: mocks.mainDoc,
  readMainText: mocks.readMain,
}));

import { useFilesStore } from "@/store/files";
import { pictureDocument, pictureStatements, renderVisualPicture } from "./visual-picture";

const SVG = "<svg xmlns='http://www.w3.org/2000/svg'/>";
let unique = 0;

function picture(body = String.raw`\draw (0,0) -- (1,1);`): string {
  unique += 1;
  return `${String.raw`\begin{tikzpicture}`}\n${body} % ${unique}\n${String.raw`\end{tikzpicture}`}`;
}

beforeEach(() => {
  mocks.render.mockReset();
  mocks.readMain.mockReset();
  mocks.mainDoc.mockReturnValue("main.tex");
  useFilesStore.setState({ projectId: "p1" });
});

describe("pictureStatements", () => {
  it("keeps the preamble commands a picture can use and skips comments", () => {
    const preamble = String.raw`\documentclass{article}
\usepackage[T1]{fontenc} % fonts
% \usepackage{ignored}
\usepackage{amsmath,amssymb}
\usetikzlibrary{arrows.meta,
  positioning}
\pgfplotsset{compat=1.18, every axis/.style={width=5cm}}
\newcommand\vect[1]{\boldsymbol{#1}}
\newcommand{\R}{\mathbb{R}}
\tikzstyle{box}=[draw, rounded corners]
\definecolor{ember}{RGB}{200,80,20}
\title{Not kept}
\newcommand`;
    expect(pictureStatements(preamble)).toEqual([
      String.raw`\usepackage[T1]{fontenc}`,
      String.raw`\usepackage{amsmath,amssymb}`,
      String.raw`\usetikzlibrary{arrows.meta,
  positioning}`,
      String.raw`\pgfplotsset{compat=1.18, every axis/.style={width=5cm}}`,
      String.raw`\newcommand\vect[1]{\boldsymbol{#1}}`,
      String.raw`\newcommand{\R}{\mathbb{R}}`,
      String.raw`\tikzstyle{box}=[draw, rounded corners]`,
      String.raw`\definecolor{ember}{RGB}{200,80,20}`,
    ]);
  });

  it("drops a command whose group never closes and reads on", () => {
    expect(pictureStatements(`${String.raw`\usepackage{tikz`}\n${String.raw`\usepackage{xcolor}`}`)).toEqual([
      String.raw`\usepackage{xcolor}`,
    ]);
  });
});

describe("pictureDocument", () => {
  it("wraps the picture in a standalone document and loads what it needs", () => {
    const plot = String.raw`\begin{tikzpicture}\begin{axis}\addplot coordinates {(0,1)};\end{axis}\end{tikzpicture}`;
    const built = pictureDocument(plot, [String.raw`\usepackage{amsmath}`]);
    expect(built.text).toBe(
      [
        String.raw`\documentclass[border=4pt]{standalone}`,
        String.raw`\usepackage{amsmath}`,
        String.raw`\usepackage{tikz}`,
        String.raw`\usepackage{pgfplots}`,
        String.raw`\begin{document}`,
        plot,
        String.raw`\end{document}`,
        "",
      ].join("\n"),
    );
    expect(built.bodyLine).toBe(6);
    expect(built.bodyLines).toBe(1);
  });

  it("adds the circuit and diagram packages only when the picture uses them", () => {
    const loaded = [String.raw`\usepackage{pgfplots}`];
    expect(pictureDocument(String.raw`\begin{circuitikz}\end{circuitikz}`, loaded).text).toContain(String.raw`\usepackage{circuitikz}`);
    expect(pictureDocument(String.raw`\begin{tikzcd}A \arrow[r] & B\end{tikzcd}`, loaded).text).toContain(String.raw`\usepackage{tikz-cd}`);
    const plain = pictureDocument(String.raw`\begin{tikzpicture}\end{tikzpicture}`, loaded).text;
    expect(plain).not.toContain(String.raw`\usepackage{tikz}`);
    expect(plain).not.toContain(String.raw`\usepackage{circuitikz}`);
  });
});

describe("renderVisualPicture", () => {
  it("draws the picture as an SVG with the document's preamble and remembers it", async () => {
    mocks.render.mockResolvedValue(SVG);
    const source = picture();
    const preamble = String.raw`\usepackage{xcolor}`;
    const first = await renderVisualPicture(source, preamble);
    expect(first).toEqual({ url: expect.stringMatching(/^data:image\/svg\+xml/) });
    expect(mocks.render).toHaveBeenCalledOnce();
    expect(mocks.render.mock.calls[0][0]).toContain(String.raw`\usepackage{xcolor}`);
    await expect(renderVisualPicture(source, preamble)).resolves.toEqual(first);
    expect(mocks.render).toHaveBeenCalledOnce();
  });

  it("tries again with only the drawing packages when the full preamble fails", async () => {
    mocks.render.mockRejectedValueOnce(new Error("File `lab.sty' not found.")).mockResolvedValueOnce(SVG);
    const result = await renderVisualPicture(picture(), `${String.raw`\usepackage{lab}`}\n${String.raw`\usepackage{xcolor}`}`);
    expect(result).toEqual({ url: expect.stringMatching(/^data:image\/svg\+xml/) });
    expect(mocks.render).toHaveBeenCalledTimes(2);
    expect(mocks.render.mock.calls[1][0]).not.toContain(String.raw`\usepackage{lab}`);
    expect(mocks.render.mock.calls[1][0]).toContain(String.raw`\usepackage{xcolor}`);
  });

  it("names the picture's own line when TeX stops inside it", async () => {
    const preamble = String.raw`\usepackage{xcolor}`;
    mocks.render.mockRejectedValue(new AppError("notes.tikz_line", { line: "6", message: "Undefined control sequence." }, null));
    const inside = await renderVisualPicture(picture(), preamble);
    expect(inside).toEqual({ error: expect.stringContaining("Undefined control sequence.") });
    expect("error" in inside && inside.error).toMatch(/2/);
    mocks.render.mockRejectedValue(new AppError("notes.tikz_line", { line: "1", message: "Bad class." }, null));
    await expect(renderVisualPicture(picture(), preamble)).resolves.toEqual({ error: "Bad class." });
    mocks.render.mockRejectedValue(new AppError("notes.tikz_timeout", {}, null));
    await expect(renderVisualPicture(picture(), preamble)).resolves.toEqual({ error: expect.any(String) });
  });

  it("reads the main document's preamble when the open file has none", async () => {
    mocks.render.mockResolvedValue(SVG);
    mocks.readMain.mockResolvedValue(`${String.raw`\documentclass{article}`}\n${String.raw`\usepackage{siunitx}`}\n${String.raw`\begin{document}`}\n${String.raw`\usepackage{late}`}`);
    await renderVisualPicture(picture(), "");
    expect(mocks.readMain).toHaveBeenCalledWith("p1", "main.tex");
    const document = mocks.render.mock.calls[0][0];
    expect(document).toContain(String.raw`\usepackage{siunitx}`);
    expect(document).not.toContain(String.raw`\usepackage{late}`);
  });

  it("draws with no preamble when there is no project or main document", async () => {
    mocks.render.mockResolvedValue(SVG);
    mocks.mainDoc.mockReturnValue(null);
    await renderVisualPicture(picture(), "");
    useFilesStore.setState({ projectId: null });
    mocks.mainDoc.mockReturnValue("main.tex");
    mocks.readMain.mockRejectedValue(new Error("gone"));
    await renderVisualPicture(picture(), "");
    expect(mocks.readMain).not.toHaveBeenCalled();
    expect(mocks.render).toHaveBeenCalledTimes(2);
    for (const [document] of mocks.render.mock.calls) expect(document).toContain(String.raw`\usepackage{tikz}`);
  });

  it("runs at most two drawings at a time", async () => {
    const pending: (() => void)[] = [];
    mocks.render.mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push(() => resolve(SVG));
        }),
    );
    const drawings = [picture(), picture(), picture()].map((source) => renderVisualPicture(source, String.raw`\usepackage{xcolor}`));
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    pending.shift()?.();
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    for (const finish of pending.splice(0)) finish();
    await expect(Promise.all(drawings)).resolves.toHaveLength(3);
  });
});
