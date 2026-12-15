// @vitest-environment jsdom

import {
  autocompletion,
  CompletionContext,
  completionStatus,
  currentCompletions,
  startCompletion,
  type Completion,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { forceLinting, forEachDiagnostic } from "@codemirror/lint";
import { EditorState, Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  latexCommandCompletions,
  setBibKeysProvider,
  setEditorDocumentPath,
} from "@oleafly/editor";
import { afterEach, describe, expect, it, vi } from "vitest";
import { analyzeProjectFile } from "@/lib/project-intelligence/analyze-file";
import { assembleProjectIntelligence } from "@/lib/project-intelligence/assemble";
import type { ProjectIntelligenceSnapshot } from "@/lib/project-intelligence/types";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import {
  projectIntelligenceCompletion,
  projectIntelligenceExtensions,
} from "./project-intelligence";
import { stubRangeGeometry } from "../../../../packages/editor/src/test-geometry";

stubRangeGeometry();

function snapshot(
  sources: Readonly<Record<string, string>>,
): ProjectIntelligenceSnapshot {
  const files = Object.fromEntries(
    Object.entries(sources).map(([path, source]) => [
      path,
      analyzeProjectFile(path, source, 1),
    ]),
  );
  return assembleProjectIntelligence({
    identity: {
      projectId: "completion-project",
      projectRevision: 1,
      requestGeneration: 1,
    },
    files,
    knownFiles: Object.keys(sources),
    mainDocument: "main.tex",
    stats: {
      fileCount: Object.keys(files).length,
      characterCount: Object.values(sources).reduce(
        (total, source) => total + source.length,
        0,
      ),
      parsedFileCount: Object.keys(files).length,
      reusedFileCount: 0,
      durationMs: 0,
    },
  });
}

function installProject(
  sources: Readonly<Record<string, string>>,
): ProjectIntelligenceSnapshot {
  const value = snapshot(sources);
  useFilesStore.setState({
    projectId: "completion-project",
    activePath: "main.tex",
    files: Object.fromEntries(
      Object.entries(sources).map(([path, content]) => [
        path,
        { content, dirty: false },
      ]),
    ),
  });
  useIndexStore.setState({
    texts: { ...sources },
    intelligenceState: {
      status: "success",
      identity: value.identity,
      data: value,
      stale: false,
    },
  });
  setEditorDocumentPath("main.tex");
  return value;
}

function synchronousProjectCompletion(
  context: CompletionContext,
): CompletionResult | null {
  const value = projectIntelligenceCompletion(context);
  if (
    value &&
    typeof (value as Promise<CompletionResult | null>).then ===
      "function"
  ) {
    throw new Error("Expected synchronous project completion");
  }
  return value as CompletionResult | null;
}

function option(
  result: CompletionResult | null,
  label: string,
): Completion {
  const found = result?.options.find(
    (candidate) => candidate.label === label,
  );
  if (!found) throw new Error(`Missing completion ${label}`);
  return found;
}

function apply(
  view: EditorView,
  result: CompletionResult,
  candidate: Completion,
  to: number,
): void {
  if (typeof candidate.apply !== "function") {
    throw new Error("Expected guarded completion apply");
  }
  candidate.apply(view, candidate, result.from, to);
}

afterEach(() => {
  setBibKeysProvider(() => []);
  setEditorDocumentPath(null);
  useIndexStore.getState().reset();
  useFilesStore.setState({
    projectId: null,
    activePath: null,
    tree: [],
    files: {},
  });
  document.body.replaceChildren();
});

describe("project LaTeX completion revisions and argument parity", () => {
  it("keeps citation completion available while the typed query is ahead of project analysis", () => {
    installProject({
      "main.tex": "CompletionAnchor",
      "refs.bib": "@article{edge-source, title={Stable source}}",
    });
    setBibKeysProvider(() => ["edge-source"]);
    const source = String.raw`CompletionAnchor \cite{edge`;
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(
      new CompletionContext(state, state.doc.length, false),
    );

    expect(option(result, "edge-source")).toBeTruthy();
    expect(result?.from).toBe(source.length - "edge".length);
  });

  it("completes the trailing key of a multi-key citation list", () => {
    const source = String.raw`CompletionAnchor \citep[see][]{first-source, edge`;
    installProject({
      "main.tex": source,
      "refs.bib":
        "@article{first-source, title={First}}\n@article{edge-source, title={Stable source}}",
    });
    setBibKeysProvider(() => ["first-source", "edge-source"]);
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(
      new CompletionContext(state, state.doc.length, false),
    );

    expect(option(result, "edge-source")).toBeTruthy();
    expect(result?.from).toBe(source.length - "edge".length);
  });

  it("completes a label inside a capitalized cleveref command", () => {
    const source = String.raw`\section{Intro}\label{sec:intro} \Cref{sec:`;
    installProject({ "main.tex": source });
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(
      new CompletionContext(state, state.doc.length, false),
    );

    expect(option(result, "sec:intro")).toBeTruthy();
    expect(result?.from).toBe(source.length - "sec:".length);
  });

  it.each([String.raw`\hyperref[sec:`, String.raw`\subref{sec:`, String.raw`\zcref{sec:other, sec:`])(
    "completes a label in %s",
    (tail) => {
      const source = String.raw`\section{Intro}\label{sec:intro} ` + tail;
      installProject({ "main.tex": source });
      const state = EditorState.create({ doc: source });
      const result = synchronousProjectCompletion(new CompletionContext(state, state.doc.length, false));
      expect(option(result, "sec:intro")).toBeTruthy();
      expect(result?.from).toBe(source.length - "sec:".length);
    },
  );

  it("completes the bibliography after the last comma", () => {
    const source = String.raw`\bibliography{other, re`;
    installProject({ "main.tex": source, "refs.bib": "@article{a, title={A}}" });
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(new CompletionContext(state, state.doc.length, true));
    expect(option(result, "refs.bib")).toBeTruthy();
    expect(result?.from).toBe(source.length - "re".length);
  });

  it("does not treat a command that merely ends in ref as a reference", () => {
    const source = String.raw`\section{Intro}\label{sec:intro} \myref{sec:`;
    installProject({ "main.tex": source });
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(
      new CompletionContext(state, state.doc.length, false),
    );

    expect(result).toBeNull();
  });

  it("completes the trailing name of a multi-package usepackage list", () => {
    const source = String.raw`\usepackage{amsmath, geo`;
    installProject({ "main.tex": source });
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(
      new CompletionContext(state, state.doc.length, false),
    );

    expect(option(result, "geometry")).toBeTruthy();
    expect(result?.from).toBe(source.length - "geo".length);
  });

  it("keeps a project macro valid through later app-order override sources", () => {
    const source = "\\clas";
    installProject({
      "main.tex": source,
      "macros.sty":
        String.raw`\newcommand{\classic}[2][wide]{#1/#2}`,
    });
    const state = EditorState.create({ doc: source });
    const context = new CompletionContext(
      state,
      state.doc.length,
      false,
    );
    const project = synchronousProjectCompletion(context);
    latexCommandCompletions(context);

    const candidate = option(project, "classic");
    const view = new EditorView({
      state,
      parent: document.body,
    });
    apply(view, project as CompletionResult, candidate, source.length);
    expect(view.state.doc.toString()).toBe(
      "\\classic[wide]{}",
    );
    view.destroy();
  });

  it("inserts cross-file xparse environment arguments after the closing name brace", () => {
    const source = "\\begin{modern}";
    installProject({
      "main.tex": source,
      "macros.sty":
        String.raw`\NewDocumentEnvironment{modernenv}{m o}{}{} `,
    });
    const state = EditorState.create({ doc: source });
    const cursor = source.length - 1;
    const result = synchronousProjectCompletion(
      new CompletionContext(state, cursor, false),
    );
    const candidate = option(result, "modernenv");
    const view = new EditorView({
      state,
      parent: document.body,
    });
    apply(view, result as CompletionResult, candidate, cursor);
    expect(view.state.doc.toString()).toBe(
      "\\begin{modernenv}{}[]",
    );
    view.destroy();
  });

  it("leaves standard environments to the editor's own list", () => {
    const source = "\\begin{item}";
    installProject({ "main.tex": source });
    const state = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(new CompletionContext(state, source.length - 1, false));
    expect(result?.options.some((candidate) => candidate.label === "itemize") ?? false).toBe(false);
  });

  it("expands a cross-file environment without arguments into a skeleton", () => {
    const source = "\\begin{exp}";
    installProject({
      "main.tex": source,
      "macros.sty":
        String.raw`\newenvironment{experiment}{\begin{quote}}{\end{quote}}`,
    });
    const state = EditorState.create({ doc: source });
    const cursor = source.length - 1;
    const result = synchronousProjectCompletion(
      new CompletionContext(state, cursor, false),
    );
    const candidate = option(result, "experiment");
    const view = new EditorView({ state, parent: document.body });
    apply(view, result as CompletionResult, candidate, cursor);
    expect(view.state.doc.toString()).toBe(
      "\\begin{experiment}\n  \n\\end{experiment}",
    );
    view.destroy();
  });

  it("inserts only the name when completing an end environment", () => {
    const source = "\\end{exp}";
    installProject({
      "main.tex": source,
      "macros.sty": String.raw`\newenvironment{experiment}{\begin{quote}}{\end{quote}}`,
    });
    const state = EditorState.create({ doc: source });
    const cursor = source.length - 1;
    const result = synchronousProjectCompletion(new CompletionContext(state, cursor, false));
    const view = new EditorView({ state, parent: document.body });
    apply(view, result as CompletionResult, option(result, "experiment"), cursor);
    expect(view.state.doc.toString()).toBe("\\end{experiment}");
    view.destroy();
  });

  it("applies a project command at the range it is handed after the text came back", () => {
    const source = "\\clas";
    installProject({
      "main.tex": source,
      "macros.sty":
        String.raw`\newcommand{\classic}[1]{#1}`,
    });
    const initial = EditorState.create({ doc: source });
    const result = synchronousProjectCompletion(
      new CompletionContext(
        initial,
        initial.doc.length,
        false,
      ),
    );
    const candidate = option(result, "classic");
    const view = new EditorView({
      state: initial,
      parent: document.body,
    });
    view.dispatch({
      changes: { from: 0, to: source.length, insert: "\\other" },
    });
    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: source,
      },
    });
    apply(
      view,
      result as CompletionResult,
      candidate,
      source.length,
    );
    expect(view.state.doc.toString()).toMatch(/^\\classic(?![a-z])/u);
    view.destroy();
  });

  it("requeries beyond the initial result cap so every project symbol is reachable", () => {
    const source = "\\needle";
    const bulkMacros = Array.from({ length: 260 }, (_, index) => {
      const suffix = String.fromCharCode(
        97 + Math.floor(index / 26),
        97 + (index % 26),
      );
      return String.raw`\newcommand{\macro${suffix}}{}`;
    });
    installProject({
      "main.tex": source,
      "macros.sty": [
        ...bulkMacros,
        String.raw`\newcommand{\needletarget}[1]{#1}`,
      ].join("\n"),
    });
    const state = EditorState.create({ doc: source });

    const initial = synchronousProjectCompletion(
      new CompletionContext(state, 1, false),
    );
    expect(initial?.options).toHaveLength(200);
    expect(
      initial?.options.some(
        (candidate) => candidate.label === "needletarget",
      ),
    ).toBe(false);

    const narrowed = synchronousProjectCompletion(
      new CompletionContext(state, state.doc.length, false),
    );
    expect(narrowed?.validFor).toBeUndefined();
    expect(option(narrowed, "needletarget")).toBeTruthy();
  });

  it("requeries item 261 through the mounted production lifecycle without a nested update", async () => {
    const initialSource = "\\";
    const narrowedSource = "\\needle";
    const bulkMacros = Array.from({ length: 260 }, (_, index) => {
      const suffix = String.fromCharCode(
        97 + Math.floor(index / 26),
        97 + (index % 26),
      );
      return String.raw`\newcommand{\macro${suffix}}{}`;
    });
    const macros = [
      ...bulkMacros,
      String.raw`\newcommand{\needletarget}[1]{#1}`,
    ].join("\n");
    installProject({
      "main.tex": initialSource,
      "macros.sty": macros,
    });

    const state = EditorState.create({
      doc: initialSource,
      selection: { anchor: initialSource.length },
      extensions: [
        autocompletion({
          activateOnTyping: false,
          override: [projectIntelligenceCompletion],
        }),
        ...projectIntelligenceExtensions(),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          installProject({
            "main.tex": update.state.doc.toString(),
            "macros.sty": macros,
          });
        }),
      ],
    });
    const view = new EditorView({
      state,
      parent: document.body,
    });

    expect(startCompletion(view)).toBe(true);
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe("active");
      expect(currentCompletions(view.state)).toHaveLength(200);
      expect(
        currentCompletions(view.state).some(
          (candidate) => candidate.label === "needletarget",
        ),
      ).toBe(false);
    });

    expect(() => {
      view.dispatch({
        changes: {
          from: view.state.doc.length,
          insert: narrowedSource.slice(initialSource.length),
        },
        selection: { anchor: narrowedSource.length },
        annotations: Transaction.userEvent.of("input.type"),
      });
    }).not.toThrow();
    await vi.waitFor(() => {
      expect(view.state.doc.toString()).toBe(narrowedSource);
      expect(completionStatus(view.state)).toBe("active");
      expect(
        currentCompletions(view.state).some(
          (candidate) => candidate.label === "needletarget",
        ),
      ).toBe(true);
    });
    const target = currentCompletions(view.state).find(
      (candidate) => candidate.label === "needletarget",
    );
    if (typeof target?.apply !== "function") {
      throw new Error("Expected guarded item 261 completion");
    }
    target.apply(
      view,
      target,
      initialSource.length,
      view.state.doc.length,
    );
    expect(view.state.doc.toString()).toBe("\\needletarget{}");
    await Promise.resolve();
    view.destroy();
  });
});

describe("project diagnostics in a BibTeX buffer", () => {
  async function bibDiagnosticMessages(source: string): Promise<string[]> {
    installProject({ "main.tex": "\\bibliography{refs}", "refs.bib": source });
    useFilesStore.setState({ activePath: "refs.bib" });
    setEditorDocumentPath("refs.bib");
    const view = new EditorView({
      state: EditorState.create({
        doc: source,
        extensions: [projectIntelligenceExtensions()],
      }),
      parent: document.body,
    });
    forceLinting(view);
    const messages: string[] = [];
    await vi.waitFor(() => {
      messages.length = 0;
      forEachDiagnostic(view.state, (found) => {
        messages.push(found.message);
      });
      expect(messages.length).toBeGreaterThan(0);
    });
    view.destroy();
    return messages;
  }

  it("leaves required-field findings to the BibTeX linter", async () => {
    const value = snapshot({ "refs.bib": "@article{a, title={T}}" });
    expect(
      value.diagnostics.some(
        (found) => found.code === "bibtex-validation",
      ),
    ).toBe(true);

    const messages = await bibDiagnosticMessages(
      "@article{a, title={T}}\n@misc{a, title={U}}",
    );
    expect(messages.some((text) => text.includes("required field"))).toBe(
      false,
    );
    expect(messages.some((text) => text.includes("Citation key"))).toBe(true);
  });
});

describe("project completion for keys with combining marks", () => {
  function complete(
    sources: Readonly<Record<string, string>>,
    active: string,
  ): CompletionResult | null {
    installProject(sources);
    useFilesStore.setState({ activePath: active });
    setEditorDocumentPath(active);
    const doc = sources[active];
    const state = EditorState.create({ doc });
    return synchronousProjectCompletion(
      new CompletionContext(state, doc.length, false),
    );
  }

  const bibliography = [
    "@book{परिचय2020, title={A}}",
    "@book{kap:úvod, title={B}}",
    "@book{รูปภาพ, title={C}}",
  ].join("\n");

  it.each([
    ["main.typ", "= Intro\nsee @परि", "परिचय2020"],
    ["main.typ", "= Intro\nsee @รู", "รูปภาพ"],
    ["main.md", "Hello @परि", "परिचय2020"],
  ])("completes %s %s", (active, doc, key) => {
    const result = complete({ [active]: doc, "refs.bib": bibliography }, active);
    expect(result?.options.map((candidate) => candidate.label)).toContain(key);
    expect(result?.from).toBe(doc.lastIndexOf("@") + 1);
    expect(result?.filter).toBe(true);
  });

  it("matches a decomposed query against a composed key", () => {
    const doc = "= Intro\nsee @kap:u\u0301";
    const result = complete({ "main.typ": doc, "refs.bib": bibliography }, "main.typ");
    expect(result?.options.map((candidate) => candidate.label)).toEqual([
      "kap:úvod",
    ]);
    expect(result?.filter).toBe(false);
  });

  it("offers a decomposed file name for a composed path prefix", () => {
    const chapter = "kapitoly/u\u0301vod.tex";
    const doc = "\\documentclass{article}\\begin{document}\\input{kapitoly/úv";
    const result = complete({ "main.tex": doc, [chapter]: "Text" }, "main.tex");
    expect(result?.options.map((candidate) => candidate.label)).toContain(chapter);
    expect(result?.filter).toBe(false);
  });
});

describe("project label completion per engine", () => {
  const latex = String.raw`\begin{equation}\label{eq:mae}x\end{equation}
See \eqref{eq:`;
  const typst = "$ x $ <eq:mae>\n= Other <eq:rmse>\nSee @eq:";

  function complete(active: "paper.tex" | "paper.typ"): CompletionResult | null {
    installProject({ "paper.tex": latex, "paper.typ": typst });
    useFilesStore.setState({ activePath: active });
    setEditorDocumentPath(active);
    const doc = active === "paper.tex" ? latex : typst;
    const state = EditorState.create({ doc });
    return synchronousProjectCompletion(
      new CompletionContext(state, doc.length, false),
    );
  }

  it("offers only LaTeX labels inside a LaTeX reference", () => {
    const result = complete("paper.tex");
    expect(result?.options.map((candidate) => candidate.label)).toEqual([
      "eq:mae",
    ]);
    expect(option(result, "eq:mae").detail).not.toContain("duplicate");
    expect(option(result, "eq:mae").detail).toContain("paper.tex");
  });

  it("offers only Typst labels after a Typst @", () => {
    const result = complete("paper.typ");
    const labels = (result?.options ?? []).filter((candidate) =>
      String(candidate.label).startsWith("eq:"),
    );
    expect(labels.map((candidate) => candidate.label)).toEqual([
      "eq:mae",
      "eq:rmse",
    ]);
    for (const candidate of labels) {
      expect(candidate.detail).toContain("paper.typ");
      expect(candidate.detail).not.toContain("duplicate");
    }
  });
});

describe("project label completion across documents", () => {
  const paper = (body: string) => `\\documentclass{article}\n\\begin{document}\n${body}`;

  function completeIn(
    active: string,
    sources: Readonly<Record<string, string>>,
  ): CompletionResult | null {
    installProject(sources);
    useFilesStore.setState({ activePath: active });
    setEditorDocumentPath(active);
    const doc = sources[active];
    return synchronousProjectCompletion(
      new CompletionContext(EditorState.create({ doc }), doc.length, false),
    );
  }

  it("leaves out another document's labels and keeps fragments", () => {
    const result = completeIn("main.tex", {
      "main.tex": paper("\\label{sec:main}\n\\ref{sec:"),
      "other.tex": paper("\\label{sec:other}"),
      "frag.tex": "\\label{sec:frag}\n",
    });
    expect(result?.options.map((candidate) => candidate.label)).toEqual(["sec:frag", "sec:main"]);
  });

  it("leaves out another document's anchor", () => {
    const result = completeIn("main.tex", {
      "main.tex": paper("\\ref{sec:"),
      "other.tex": paper("\\hypertarget{sec:anchor}{here}\\label{sec:label}"),
    });
    expect(result?.options ?? []).toEqual([]);
  });

  it("counts only the copies that really collide", () => {
    const result = completeIn("main.tex", {
      "main.tex": paper("\\input{part}\n\\label{sec:x}\n\\ref{sec:"),
      "part.tex": "\\label{sec:x}\n",
      "other.tex": paper(""),
      "frag.tex": "\\label{sec:x}\n",
    });
    const offered = result?.options.filter((candidate) => candidate.label === "sec:x") ?? [];
    expect(offered).toHaveLength(3);
    const details = offered.map((candidate) => candidate.detail ?? "");
    expect(details.filter((detail) => detail.includes("duplicate (2)"))).toHaveLength(2);
    expect(details.filter((detail) => detail.includes("(3)"))).toHaveLength(0);
  });

  it("does not call one label per document a duplicate", () => {
    const result = completeIn("shared.tex", {
      "main.tex": paper("\\input{shared}\n\\label{sec:x}"),
      "other.tex": paper("\\input{shared}\n\\label{sec:x}"),
      "shared.tex": "\\ref{sec:",
    });
    const offered = result?.options.filter((candidate) => candidate.label === "sec:x") ?? [];
    expect(offered).toHaveLength(2);
    for (const candidate of offered) expect(candidate.detail).not.toContain("duplicate");
  });
});
