import { describe, expect, it } from "vitest";
import {
  analyzeProjectFile,
  latexCommandKeyTokens,
} from "./analyze-file";
import {
  assembleProjectIntelligence,
  unreadableFileIntelligence,
} from "./assemble";
import { mergeLanguageServiceIntelligence } from "./merge-language-service";
import { citationCompletions } from "./selectors";
import { fileIntelligenceFor } from "./file-view";
import {
  acceptedProjectSnapshot,
  currentProjectIntelligence,
} from "./current";
import { currentFileReferenceDiagnostics } from "@/components/editor/cm/project-intelligence";
import {
  rawInlineTokenAttributes,
  tokensFromRawInline,
} from "@/components/editor/wysiwyg/project-intelligence";
import type {
  FileAnalysis,
  ProjectIntelligenceSnapshot,
} from "./types";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";

function snapshot(
  sources: Readonly<Record<string, string>>,
  knownFiles: readonly string[] = Object.keys(sources),
  projectRevision = 1,
): ProjectIntelligenceSnapshot {
  const files = Object.fromEntries(
    Object.entries(sources).map(([file, source]) => [
      file,
      analyzeProjectFile(file, source, projectRevision),
    ]),
  );
  return assembleProjectIntelligence({
    identity: {
      projectId: "project",
      projectRevision,
      requestGeneration: projectRevision,
    },
    files,
    knownFiles,
    mainDocument: Object.keys(sources).find((file) =>
      /\.(?:tex|md|typ)$/i.test(file),
    ),
    stats: {
      fileCount: Object.keys(files).length,
      characterCount: Object.values(sources).reduce(
        (sum, source) => sum + source.length,
        0,
      ),
      parsedFileCount: Object.keys(files).length,
      reusedFileCount: 0,
      durationMs: 0,
    },
  });
}

function uses(
  value: ProjectIntelligenceSnapshot,
  kind: "reference" | "citation" | "asset" | "link",
) {
  return value.uses.filter((use) => use.kind === kind);
}

// One LaTeX and one Typst document that happen to use the same label names.
// Neither compiler can see the other's labels.
const MIXED_ENGINE_LABELS = {
  "paper.tex": String.raw`\section{Results}\label{sec:results}
\begin{equation}\label{eq:mae}x\end{equation}
See \eqref{eq:mae} and \ref{sec:results}.`,
  "paper.typ":
    "= Results <sec:results>\n$ x $ <eq:mae>\nSee @eq:mae and @sec:results.\n= Other <typst-only>\n",
};

describe("Phase 3 project intelligence acceptance", () => {
  it("keeps malformed repeated unclosed TeX groups near-linear and explicitly partial", () => {
    const malformed = (count: number) =>
      String.raw`\ref{`.repeat(count);
    latexCommandKeyTokens(malformed(32));

    const measure = (count: number) => {
      const source = malformed(count);
      let duration = Number.POSITIVE_INFINITY;
      let tokens = latexCommandKeyTokens(source);
      for (let sample = 0; sample < 5; sample += 1) {
        const started = performance.now();
        tokens = latexCommandKeyTokens(source);
        duration = Math.min(duration, performance.now() - started);
      }
      return { duration, tokens };
    };
    const oneThousand = measure(1_000);
    const fourThousand = measure(4_000);

    expect(oneThousand.tokens).toEqual([]);
    expect(fourThousand.tokens).toEqual([]);
    expect(fourThousand.duration).toBeLessThan(150);
    expect(fourThousand.duration).toBeLessThan(
      Math.max(60, oneThousand.duration * 8),
    );

    const analysisStarted = performance.now();
    const file = analyzeProjectFile(
      "malformed.tex",
      malformed(500),
      1,
    );
    expect(performance.now() - analysisStarted).toBeLessThan(150);
    expect(file.status).toBe("partial");
    expect(
      file.uses.filter(
        (use) =>
          use.kind === "reference" || use.kind === "citation",
      ),
    ).toEqual([]);
    expect(
      file.diagnostics.some(
        (diagnostic) => diagnostic.code === "malformed-source",
      ),
    ).toBe(true);
  });

  it("reads XeTeX macro names with Unicode letters whole", () => {
    const file = analyzeProjectFile(
      "main.tex",
      String.raw`\newcommand{\výsledek}{42}
\def\αβ{AB}
Dvo\v{r}\'ak \výsledek \αβ`,
      1,
    );
    const macros = (names: readonly { kind: string; name: string }[]) =>
      names.filter((item) => item.kind === "macro").map((item) => item.name);
    expect(macros(file.definitions)).toEqual(["výsledek", "αβ"]);
    expect(macros(file.uses).filter((name) => name === "v")).toHaveLength(1);
    expect(macros(file.uses)).toContain("výsledek");
  });

  it("retains cross-file LaTeX command and environment argument forms", () => {
    const file = analyzeProjectFile(
      "macros.sty",
      String.raw`
% \newcommand{\commented}[1]{}
\begin{verbatim}
\newcommand{\codeonly}[1]{}
\end{verbatim}
\newcommand{\classic}[2][wide]{#1/#2}
\NewDocumentCommand{\modern}{m O{fallback} r()}{}
\def\primitive#1#2{}
\newenvironment{classicenv}[1][default]{}{}
\NewDocumentEnvironment{modernenv}{m o}{}{}
`,
      1,
    );
    const byName = new Map(
      file.definitions.map((definition) => [
        definition.name,
        definition,
      ]),
    );

    expect(byName.has("commented")).toBe(false);
    expect(byName.has("codeonly")).toBe(false);
    expect(byName.get("classic")?.latexArguments).toEqual({
      syntax: "classic",
      requiredCount: 1,
      optionalCount: 1,
      optionalDefault: "wide",
      completionSnippet: `[\${1:wide}]{\${2}}`,
    });
    expect(byName.get("modern")?.latexArguments).toEqual({
      syntax: "xparse",
      requiredCount: 2,
      optionalCount: 1,
      xparseSpecification: "m O{fallback} r()",
      completionSnippet: `{\${1}}[\${2:fallback}](\${3})`,
    });
    expect(byName.get("primitive")?.latexArguments).toMatchObject({
      syntax: "tex-def",
      requiredCount: 2,
      completionSnippet: `{\${1}}{\${2}}`,
    });
    expect(byName.get("classicenv")?.latexArguments).toMatchObject({
      optionalDefault: "default",
      completionSnippet: `[\${1:default}]`,
    });
    expect(byName.get("modernenv")?.latexArguments).toMatchObject({
      xparseSpecification: "m o",
      completionSnippet: `{\${1}}[\${2}]`,
    });
  });

  it("resolves broad LaTeX reference, citation, file, link, and asset forms with exact ranges", () => {
    const main = String.raw`\input{sections/body}
\crefrange{sec:start}{sec:end}
\hyperref[sec:end]{end}
\href{sections/body.tex#sec:end}{body}
\includegraphics{images/plot}
\textcites[see][4]{alpha}{beta}
\volcite{2}{alpha}`;
    const value = snapshot(
      {
        "main.tex": main,
        "sections/body.tex": String.raw`\section{Body}
\label{sec:start}
\label{sec:end}`,
        "refs.bib": `@article{alpha, author={A}, title={One}, journal={J}, year={2025}}
@book{beta, editor={B}, title={Two}, publisher={P}, year={2026}}`,
      },
      [
        "main.tex",
        "sections/body.tex",
        "refs.bib",
        "images/plot.pdf",
      ],
    );

    expect(
      uses(value, "reference").map((use) => [
        use.name,
        use.resolution,
        main.slice(use.location.range.from, use.location.range.to),
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["sec:start", "resolved", "sec:start"],
        ["sec:end", "resolved", "sec:end"],
      ]),
    );
    expect(
      uses(value, "citation").map((use) => [
        use.name,
        use.resolution,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["alpha", "resolved"],
        ["beta", "resolved"],
      ]),
    );
    expect(
      value.hierarchy.edges.find(
        (edge) => edge.rawTarget === "images/plot",
      ),
    ).toMatchObject({
      kind: "asset",
      resolution: "resolved",
      targetFile: "images/plot.pdf",
    });
    expect(
      value.definitions.filter(
        (definition) => definition.kind === "file",
      ),
    ).toHaveLength(3);
    expect(value.diagnostics).toEqual([]);
  });

  it("reports duplicate definitions and every affected reference/citation range", () => {
    const value = snapshot({
      "main.tex": String.raw`\label{same}
\ref{same}
\cite{dup}`,
      "other.tex": String.raw`\label{same}
\eqref{same}`,
      "one.bib": "@misc{dup, title={One}}",
      "two.bib": "@misc{dup, title={Two}}",
    });

    expect(
      value.diagnostics.filter(
        (diagnostic) => diagnostic.code === "duplicate-definition",
      ),
    ).toHaveLength(4);
    expect(
      value.diagnostics.filter(
        (diagnostic) =>
          diagnostic.code === "duplicate-citation-key",
      ),
    ).toHaveLength(3);
    expect(
      citationCompletions(value, "dup").map((completion) => ({
        key: completion.key,
        duplicate: completion.duplicate,
        duplicateCount: completion.duplicateCount,
        file: completion.location.file,
      })),
    ).toEqual([
      {
        key: "dup",
        duplicate: true,
        duplicateCount: 2,
        file: "one.bib",
      },
      {
        key: "dup",
        duplicate: true,
        duplicateCount: 2,
        file: "two.bib",
      },
    ]);
    for (const diagnostic of value.diagnostics) {
      expect(diagnostic.location.range.to).toBeGreaterThan(
        diagnostic.location.range.from,
      );
    }

    const duplicateFileTarget = snapshot(
      { "main.tex": String.raw`\input{chapter}` },
      ["main.tex", "chapter.tex", "Chapter.tex"],
    );
    expect(
      duplicateFileTarget.hierarchy.edges[0],
    ).toMatchObject({
      resolution: "duplicate",
      candidateFiles: ["Chapter.tex", "chapter.tex"],
    });
    expect(
      duplicateFileTarget.diagnostics[0],
    ).toMatchObject({
      code: "unresolved-target",
      location: duplicateFileTarget.hierarchy.edges[0].location,
    });
  });

  it("keeps LaTeX and Typst labels in separate namespaces", () => {
    const value = snapshot(MIXED_ENGINE_LABELS);

    expect(value.diagnostics).toEqual([]);
    const byId = new Map(
      value.definitions.map((definition) => [definition.id, definition]),
    );
    const references = uses(value, "reference");
    expect(references).toHaveLength(4);
    for (const use of references) {
      expect(use.resolution).toBe("resolved");
      expect(use.definitionIds).toHaveLength(1);
      expect(byId.get(use.definitionIds[0])?.location.file).toBe(
        use.location.file,
      );
    }
  });

  it("reports a Typst label on two elements only where a reference reads it, as Typst does", () => {
    const value = snapshot({
      "a.typ": '#include "b.typ"\n= A <same>\n@same\n',
      "b.typ": "= B <same>\n",
      "c.tex": String.raw`\label{same}`,
    });

    expect(
      value.diagnostics
        .filter((diagnostic) => diagnostic.code === "duplicate-definition")
        .map((diagnostic) => [diagnostic.location.file, diagnostic.message.key]),
    ).toEqual([["a.typ", "referenceHasManyDefinitions"]]);
  });

  it("allows one Typst label on several elements and in show rules when nothing references it", () => {
    const value = snapshot({
      "main.typ": [
        '#show <safety>: set block(fill: rgb("#fbefe6"), inset: 10pt, radius: 3pt, width: 100%)',
        "#show <safety>: set par(justify: false)",
        "#block[Stay on the boardwalk.] <safety>",
        "#block[Check the tide table.] <safety>",
      ].join("\n"),
    });

    expect(value.diagnostics).toEqual([]);
    expect(value.definitions.filter((definition) => definition.kind === "label")).toHaveLength(2);
  });

  it("reads cite(<key>) in a multi-line table as a use, not a second definition of the key", () => {
    const value = snapshot({
      "main.typ": [
        "Our scans give the leaf area of each tree @murthy2024.",
        "#{",
        "  table(",
        '    [#raw("apa") \\ #text(fill: luma(90), [APA])],',
        '    cite(<murthy2024>, style: "apa"),',
        '    cite(<murthy2024>, form: "full", style: "apa"),',
        "  )",
        "}",
        '#bibliography("refs.bib")',
      ].join("\n"),
      "refs.bib":
        "@article{murthy2024, author = {Murthy, Prajwal}, title = {Leaf area of street trees}, journal = {Arboricultural Notes}, year = {2024}}",
    });

    expect(value.diagnostics).toEqual([]);
    expect(value.definitions.filter((definition) => definition.kind === "label")).toEqual([]);
  });

  it("still reports a LaTeX label defined twice", () => {
    const value = snapshot({ "main.tex": String.raw`\section{A}\label{same}\section{B}\label{same}` });

    expect(
      value.diagnostics
        .filter((diagnostic) => diagnostic.code === "duplicate-definition")
        .map((diagnostic) => diagnostic.message.key),
    ).toEqual(["duplicateTargetDefined", "duplicateTargetDefined"]);
  });

  it("keeps engine scoping when language-service results are merged", () => {
    const mixed = snapshot(MIXED_ENGINE_LABELS);
    const mergedMixed = mergeLanguageServiceIntelligence(mixed, {
      identity: mixed.identity,
      definitions: [],
      uses: [],
    });
    expect(
      uses(mergedMixed, "reference").map((use) => [
        use.location.file,
        use.name,
        use.resolution,
        use.definitionIds.length,
      ]),
    ).toEqual(
      uses(mixed, "reference").map((use) => [
        use.location.file,
        use.name,
        "resolved",
        1,
      ]),
    );
  });

  it("keeps a Markdown anchor link file-scoped after language-service results are merged", () => {
    const anchors = snapshot({
      "a.md": "# Introduction\n\nSee [x](#introduction).\n",
      "b.md": "# Introduction\n",
      "paper.tex": String.raw`\label{introduction}`,
    });
    const local = uses(anchors, "reference").find(
      (use) => use.location.file === "a.md",
    );
    expect(local).toMatchObject({ resolution: "resolved" });
    const link = uses(
      mergeLanguageServiceIntelligence(anchors, {
        identity: anchors.identity,
        definitions: [],
        uses: [],
      }),
      "reference",
    ).find((use) => use.location.file === "a.md");
    expect(link).toMatchObject({ resolution: "resolved" });
    expect(link?.definitionIds).toHaveLength(1);
  });

  it("does not count another engine's label in the active-file fallback", () => {
    const accepted = snapshot(MIXED_ENGINE_LABELS);
    try {
      useFilesStore.setState({
        projectId: "project",
        activePath: "paper.tex",
        tree: [
          { path: "paper.tex", is_dir: false },
          { path: "paper.typ", is_dir: false },
        ],
        files: {},
      });
      useIndexStore.setState({
        texts: { ...MIXED_ENGINE_LABELS },
        intelligenceState: {
          status: "running",
          identity: {
            projectId: "project",
            projectRevision: 2,
            requestGeneration: 2,
          },
          data: accepted,
          stale: true,
          currentFileFallbackAllowed: true,
        },
      });

      expect(
        currentFileReferenceDiagnostics(
          "paper.tex",
          `${MIXED_ENGINE_LABELS["paper.tex"]}\n`,
        ),
      ).toEqual([]);
      expect(
        currentFileReferenceDiagnostics(
          "paper.typ",
          `${MIXED_ENGINE_LABELS["paper.typ"]}\n`,
        ),
      ).toEqual([]);
      const onlyTypst = currentFileReferenceDiagnostics(
        "paper.tex",
        String.raw`\ref{typst-only}`,
      );
      expect(onlyTypst).toHaveLength(1);
      expect(onlyTypst[0].message).toContain("typst-only");
    } finally {
      useIndexStore.getState().reset();
      useFilesStore.setState({
        projectId: null,
        activePath: null,
        tree: [],
        files: {},
      });
    }
  });

  it("judges a reference while typing by the document it is compiled in", () => {
    const paper = (body: string) =>
      `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
    const sources = {
      "a.tex": paper(String.raw`\input{shared}\label{x}\ref{x}`),
      "b.tex": paper(String.raw`\input{shared}\label{x}\label{only-b}`),
      "shared.tex": String.raw`\ref{x}`,
    };
    const accepted = snapshot(sources);
    try {
      useFilesStore.setState({
        projectId: "project",
        activePath: "a.tex",
        tree: Object.keys(sources).map((path) => ({ path, is_dir: false })),
        files: {},
      });
      useIndexStore.setState({
        texts: { ...sources },
        intelligenceState: {
          status: "running",
          identity: { projectId: "project", projectRevision: 2, requestGeneration: 2 },
          data: accepted,
          stale: true,
          currentFileFallbackAllowed: true,
        },
      });

      expect(currentFileReferenceDiagnostics("a.tex", `${sources["a.tex"]}\n`)).toEqual([]);
      expect(currentFileReferenceDiagnostics("shared.tex", `${sources["shared.tex"]}\n`)).toEqual([]);
      const elsewhere = currentFileReferenceDiagnostics(
        "a.tex",
        paper(String.raw`\label{x}\ref{only-b}`),
      );
      expect(elsewhere).toHaveLength(1);
      expect(elsewhere[0].message).toContain("only-b");
    } finally {
      useIndexStore.getState().reset();
      useFilesStore.setState({
        projectId: null,
        activePath: null,
        tree: [],
        files: {},
      });
    }
  });

  it("lets a fragment answer a reference when the typed text just lost its own label", () => {
    const paper = (body: string) =>
      `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
    const sources = {
      "main.tex": paper(String.raw`\label{x}\ref{x}`),
      "other.tex": paper(""),
      "frag.tex": String.raw`\label{x}`,
    };
    const accepted = snapshot(sources);
    try {
      useFilesStore.setState({
        projectId: "project",
        activePath: "main.tex",
        tree: Object.keys(sources).map((path) => ({ path, is_dir: false })),
        files: {},
      });
      useIndexStore.setState({
        texts: { ...sources },
        intelligenceState: {
          status: "running",
          identity: { projectId: "project", projectRevision: 2, requestGeneration: 2 },
          data: accepted,
          stale: true,
          currentFileFallbackAllowed: true,
        },
      });

      expect(currentFileReferenceDiagnostics("main.tex", paper(String.raw`\ref{x}`))).toEqual([]);
    } finally {
      useIndexStore.getState().reset();
      useFilesStore.setState({
        projectId: null,
        activePath: null,
        tree: [],
        files: {},
      });
    }
  });

  it("counts only what the viewer can see in the live ambiguous message", () => {
    const paper = (body: string) =>
      `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
    const sources = {
      "main.tex": paper(String.raw`\label{x}\label{x}\ref{x}`),
      "other.tex": paper(""),
      "frag.tex": String.raw`\label{x}`,
    };
    const accepted = snapshot(sources);
    try {
      useFilesStore.setState({
        projectId: "project",
        activePath: "main.tex",
        tree: Object.keys(sources).map((path) => ({ path, is_dir: false })),
        files: {},
      });
      useIndexStore.setState({
        texts: { ...sources },
        intelligenceState: {
          status: "running",
          identity: { projectId: "project", projectRevision: 2, requestGeneration: 2 },
          data: accepted,
          stale: true,
          currentFileFallbackAllowed: true,
        },
      });

      const diagnostics = currentFileReferenceDiagnostics("main.tex", `${sources["main.tex"]}\n`);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0].message).toContain("2");
      expect(diagnostics[0].message).not.toContain("3");
    } finally {
      useIndexStore.getState().reset();
      useFilesStore.setState({
        projectId: null,
        activePath: null,
        tree: [],
        files: {},
      });
    }
  });

  it("resolves a bibliography the way the compiler does, from the project root", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{document-body/intro}`,
        "document-body/intro.tex": String.raw`\addbibresource{references.bib}`,
      },
      ["main.tex", "document-body/intro.tex", "references.bib"],
    );

    const bibliography = value.hierarchy.edges.find(
      (edge) => edge.kind === "bibliography",
    );
    expect(bibliography).toMatchObject({
      resolution: "resolved",
      targetFile: "references.bib",
    });
    expect(
      value.diagnostics.filter(
        (diagnostic) => diagnostic.code === "unresolved-target",
      ),
    ).toEqual([]);
  });

  it("supplies the .bib extension a natbib declaration omits", () => {
    const value = snapshot(
      { "main.tex": String.raw`\bibliography{refs,extra}` },
      ["main.tex", "refs.bib", "extra.bib"],
    );

    expect(
      value.hierarchy.edges
        .filter((edge) => edge.kind === "bibliography")
        .map((edge) => edge.targetFile),
    ).toEqual(["refs.bib", "extra.bib"]);
    expect(value.diagnostics).toEqual([]);
  });

  it("reports a declared bibliography the project does not contain", () => {
    const source = String.raw`\addbibresource{missing.bib}`;
    const value = snapshot({ "main.tex": source }, ["main.tex"]);

    const diagnostic = value.diagnostics.find(
      (candidate) => candidate.location.file === "main.tex",
    );
    expect(diagnostic).toMatchObject({
      severity: "error",
      code: "unresolved-target",
      message: { key: "bibliographyFileMissing", params: { file: "missing.bib" } },
    });
    expect(
      source.slice(
        diagnostic?.location.range.from,
        diagnostic?.location.range.to,
      ),
    ).toBe("missing.bib");
  });

  it("reports a dotted \\addbibresource target that names no project file", () => {
    const value = snapshot({ "main.tex": String.raw`\addbibresource{refs.v1}` }, [
      "main.tex",
      "refs.v1.bib",
    ]);

    expect(
      value.hierarchy.edges.find((edge) => edge.kind === "bibliography"),
    ).toMatchObject({ resolution: "unresolved", targetFile: "refs.v1" });
    expect(value.diagnostics[0]?.message).toEqual({
      key: "bibliographyFileMissing",
      params: { file: "refs.v1" },
    });
  });

  it("keeps resolving a dotted \\bibliography target against its .bib file", () => {
    const value = snapshot({ "main.tex": String.raw`\bibliography{refs.v1}` }, [
      "main.tex",
      "refs.v1.bib",
    ]);

    expect(
      value.hierarchy.edges.find((edge) => edge.kind === "bibliography"),
    ).toMatchObject({ resolution: "resolved", targetFile: "refs.v1.bib" });
    expect(value.diagnostics).toEqual([]);
  });

  it("names the .bib a bare declaration meant when it is missing", () => {
    const value = snapshot({ "main.tex": String.raw`\bibliography{refs}` }, [
      "main.tex",
    ]);

    expect(value.diagnostics[0]?.message).toEqual({
      key: "bibliographyFileMissing",
      params: { file: "refs.bib" },
    });
  });

  it("leaves a remote bibliography resource alone", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\addbibresource[location=remote]{https://example.org/refs.bib}`,
      },
      ["main.tex"],
    );

    expect(value.diagnostics).toEqual([]);
  });

  it("takes the root copy for LaTeX when a sibling copy exists as well", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{chapters/one}`,
        "chapters/one.tex": String.raw`\addbibresource{refs.bib}`,
      },
      ["main.tex", "chapters/one.tex", "refs.bib", "chapters/refs.bib"],
    );

    expect(
      value.hierarchy.edges.find((edge) => edge.kind === "bibliography"),
    ).toMatchObject({ resolution: "resolved", targetFile: "refs.bib" });
    expect(value.diagnostics).toEqual([]);
  });

  it("takes the sibling copy for Typst when a root copy exists as well", () => {
    const value = snapshot(
      {
        "main.typ": '#include "chapters/one.typ"',
        "chapters/one.typ": '#bibliography("refs.bib")',
      },
      ["main.typ", "chapters/one.typ", "refs.bib", "chapters/refs.bib"],
    );

    expect(
      value.hierarchy.edges.find((edge) => edge.kind === "bibliography"),
    ).toMatchObject({
      resolution: "resolved",
      targetFile: "chapters/refs.bib",
    });
    expect(value.diagnostics).toEqual([]);
  });

  it("takes the sibling copy for Markdown when a root copy exists as well", () => {
    const value = snapshot(
      {
        "chapters/one.md": "---\nbibliography: refs.bib\n---\n\n# Intro\n",
      },
      ["chapters/one.md", "refs.bib", "chapters/refs.bib"],
    );

    expect(
      value.hierarchy.edges.find((edge) => edge.kind === "bibliography"),
    ).toMatchObject({
      resolution: "resolved",
      targetFile: "chapters/refs.bib",
    });
    expect(value.diagnostics).toEqual([]);
  });

  it("reads a Markdown bibliography declaration that keeps a trailing carriage return", () => {
    const value = snapshot(
      {
        "paper.md": "---\nbibliography: refs.bib  \r\n---\n\n# Intro\n",
      },
      ["paper.md", "refs.bib"],
    );

    expect(
      value.hierarchy.edges.find((edge) => edge.kind === "bibliography"),
    ).toMatchObject({ resolution: "resolved", targetFile: "refs.bib" });
  });

  it("reads an inline Markdown bibliography list and skips a declaration broken by a carriage return", () => {
    const listed = snapshot(
      {
        "paper.md": "---\nbibliography: [a.bib, b.bib]\n---\n\n# Intro\n",
      },
      ["paper.md", "a.bib", "b.bib"],
    );
    expect(
      listed.hierarchy.edges
        .filter((edge) => edge.kind === "bibliography")
        .map((edge) => edge.targetFile),
    ).toEqual(["a.bib", "b.bib"]);

    const broken = snapshot(
      {
        "paper.md": "---\nbibliography: re\rfs.bib\n---\n\n# Intro\n",
      },
      ["paper.md", "refs.bib"],
    );
    expect(
      broken.hierarchy.edges.filter((edge) => edge.kind === "bibliography"),
    ).toEqual([]);
  });

  it("keeps Markdown anchors file-scoped and resolves Pandoc citation and shortcut-reference forms", () => {
    const article = String.raw`# Intro
See [local](#intro), [remote](other.md#intro), and [Guide].

[@alpha, p. 4; -@beta]
email@example.com and \@escaped

[guide]: #intro`;
    const value = snapshot({
      "article.md": article,
      "other.md": "# Intro\n",
      "references.bib": `@misc{alpha, title={Alpha}}
@misc{beta, title={Beta}}`,
    });

    expect(
      uses(value, "citation").map((use) => use.name),
    ).toEqual(["alpha", "beta"]);
    expect(
      uses(value, "reference").filter(
        (use) => use.name === "intro",
      ),
    ).toHaveLength(2);
    expect(
      uses(value, "reference").every(
        (use) => use.resolution === "resolved",
      ),
    ).toBe(true);
    expect(
      value.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "duplicate-definition",
      ),
    ).toBe(false);
    expect(value.diagnostics).toEqual([]);
  });

  it("reads Pandoc example labels as examples, not citations", () => {
    const value = snapshot({
      "readings.md": [
        "(@) A normal summer reading.",
        "(@low-flow) A low-flow reading.",
        "",
        "If a reading looks like example (@low-flow), ring before you leave.",
        "",
        "  (@weed) A reading with weed on the weir crest.",
        "",
        "Mark readings like (@weed) and @weed, and cite @alpha but not (@missing).",
      ].join("\n"),
      "references.bib": "@misc{alpha, title={Alpha}}",
    });

    expect(uses(value, "citation").map((use) => [use.name, use.resolution])).toEqual([
      ["alpha", "resolved"],
      ["missing", "unresolved"],
    ]);
    expect(value.diagnostics.map((diagnostic) => diagnostic.message.key)).toEqual(["citationUnresolved"]);
  });

  it("checks raw LaTeX references against ids and labels in the Markdown file", () => {
    const value = snapshot({
      "report.md": [
        "# Water balance",
        "",
        "| Month | Rain |",
        "|---|---|",
        "| May | 41 |",
        "",
        "Table: Monthly water balance. {#tbl-balance}",
        "",
        "$$ P = Q + E \\label{eq:balance} $$",
        "",
        String.raw`Table\ \ref{tbl-balance}, Section \ref{water-balance}, \eqref{eq:balance} and \cref{tbl-balance,eq:balance}.`,
        String.raw`Table\ \ref{tbl-balnce} and \pageref{eq:missing}.`,
        "",
        String.raw`Figure \ref{fig:trial} shows each day.`,
        "",
        "```{=latex}",
        String.raw`\begin{figure}\caption{Trial}\label{fig:trial}\end{figure}`,
        "```",
        "",
        "```",
        String.raw`\label{only-shown-as-code}`,
        "```",
      ].join("\n"),
    });

    expect(
      uses(value, "reference").map((use) => [use.name, use.resolution]),
    ).toEqual([
      ["tbl-balance", "resolved"],
      ["water-balance", "resolved"],
      ["eq:balance", "resolved"],
      ["tbl-balance", "resolved"],
      ["eq:balance", "resolved"],
      ["tbl-balnce", "unresolved"],
      ["eq:missing", "unresolved"],
      ["fig:trial", "resolved"],
    ]);
    expect(
      value.diagnostics.map((diagnostic) => [diagnostic.message.key, diagnostic.message.params?.name]),
    ).toEqual([
      ["referenceUnresolved", "tbl-balnce"],
      ["referenceUnresolved", "eq:missing"],
    ]);
  });

  it("finds a raw LaTeX reference's id in another chapter, and counts no duplicate across files", () => {
    const value = snapshot({
      "chapters/01-introduction.md": String.raw`# Introduction {#ch-intro}

Chapter \ref{ch-study} covers the catchment and Table \ref{tbl-gauges} lists the gauges.`,
      "chapters/02-study-area.md": "# Study area {#ch-study}\n\nTable: Gauges. {#tbl-gauges}\n",
      "start.md": "# Study area {#ch-study}\n",
    });

    expect(uses(value, "reference").map((use) => [use.name, use.resolution])).toEqual([
      ["ch-study", "resolved"],
      ["tbl-gauges", "resolved"],
    ]);
    expect(value.diagnostics).toEqual([]);
  });

  it("reads a Calepin chunk's label as a Typst label, and only in a Calepin document", () => {
    const body = [
      "Three gauges, as @fig-peaks-by-year shows, and @fig-missing.",
      "",
      "```r",
      "#| label: fig-peaks-by-year",
      "#| fig-cap: Peaks by year.",
      "plot(peaks)",
      "```",
      "",
      "```python",
      "x = 1",
      "#| label: not-an-option",
      "```",
    ];
    const unresolved = (source: string) =>
      snapshot({ "main.typ": source })
        .diagnostics.filter((diagnostic) => diagnostic.message.key === "referenceUnresolved")
        .map((diagnostic) => diagnostic.message.params?.name);
    const calepin = ['#import "/.calepin/calepin.typ" as calepin', "#show: calepin.document", ...body].join("\n");
    expect(unresolved(calepin)).toEqual(["fig-missing"]);
    expect(unresolved(body.join("\n"))).toEqual(["fig-peaks-by-year", "fig-missing"]);
  });

  it("reads footnote definitions as footnotes and reports a footnote with no definition", () => {
    const value = snapshot({
      "notes.md": [
        "The chart[^chart] shows the wrack line[^wrack] and the tide[^tide].",
        "",
        "[^chart]: The chart was drawn from the 2024 survey.",
        "   [^tide]: Read from the harbour gauge.",
        "[^unused]: Nothing points here.",
      ].join("\n"),
    });

    expect(uses(value, "link")).toEqual([]);
    expect(
      value.diagnostics.map((diagnostic) => [
        diagnostic.message.key,
        diagnostic.message.params?.name,
        diagnostic.location.range.startLine,
      ]),
    ).toEqual([["referenceUnresolved", "^wrack", 1]]);
  });

  it("resolves a citation against the bibliography its document names, not every .bib in the project", () => {
    const entry = (title: string) => `@book{knuth1984,\n  author = {Knuth},\n  title = {${title}},\n  year = {1984}\n}\n`;
    const value = snapshot({
      "latex/main.tex": "\\documentclass{article}\n\\begin{document}\n\\input{chapter}\n\\bibliography{refs}\n\\end{document}\n",
      "latex/chapter.tex": "As \\cite{knuth1984} shows, and \\cite{only-typst}.\n",
      "latex/refs.bib": `${entry("LaTeX copy")}${entry("Twice in one file")}`,
      "typst/main.typ": '= Paper\nSee @knuth1984.\n#bibliography("refs.bib")\n',
      "typst/refs.bib": `${entry("Typst copy")}@book{only-typst,\n  title = {T},\n  year = {2020}\n}\n`,
      "markdown/main.md": "---\nbibliography: refs.bib\n---\n\nSee [@knuth1984].\n",
      "markdown/refs.bib": entry("Markdown copy"),
      "notes.md": "Loose notes about [@knuth1984].\n",
    });
    const problems = value.diagnostics
      .filter((diagnostic) => ["knuth1984", "only-typst"].includes(String(diagnostic.message.params?.name)))
      .map((diagnostic) => `${diagnostic.location.file}:${diagnostic.message.key}:${diagnostic.message.params?.name}`);
    expect(problems).toEqual([
      "latex/chapter.tex:citationHasManyDefinitions:knuth1984",
      "latex/chapter.tex:citationUnresolved:only-typst",
      "latex/refs.bib:citationKeyDuplicated:knuth1984",
      "latex/refs.bib:citationKeyDuplicated:knuth1984",
      "notes.md:citationHasManyDefinitions:knuth1984",
    ]);
  });

  it("resolves a citation to an entry in the front matter references list", () => {
    const value = snapshot({
      "paper.md": [
        "---",
        "title: Weirs",
        "references:",
        "- id: murthy2025",
        "  type: article-journal",
        "  author:",
        "    - family: Murthy",
        "- type: book",
        '  id: "minder2010"',
        "bibliography: refs.bib",
        "---",
        "",
        "See [@murthy2025; @minder2010], @smith2020 and @nowhere.",
      ].join("\n"),
      "refs.bib": "@misc{smith2020, title={Smith}}",
    });

    expect(uses(value, "citation").map((use) => [use.name, use.resolution])).toEqual([
      ["murthy2025", "resolved"],
      ["minder2010", "resolved"],
      ["smith2020", "resolved"],
      ["nowhere", "unresolved"],
    ]);
    expect(
      value.definitions
        .filter((definition) => definition.location.file === "paper.md" && definition.kind === "bibentry")
        .map((definition) => [definition.name, definition.location.range.startLine]),
    ).toEqual([
      ["murthy2025", 4],
      ["minder2010", 9],
    ]);
  });

  it("reads a references block at the end of the file, and leaves a rule before text alone", () => {
    const value = snapshot({
      "report.md": [
        "We chose the sites [@murthy2025].",
        "",
        "---",
        "The summit station was moved, see @moved2026.",
        "",
        "# References {-}",
        "",
        "---",
        "references:",
        "  - id: murthy2025",
        "    type: report",
        "...",
      ].join("\n"),
    });

    expect(uses(value, "citation").map((use) => [use.name, use.resolution])).toEqual([
      ["murthy2025", "resolved"],
      ["moved2026", "unresolved"],
    ]);
    expect(value.diagnostics.map((diagnostic) => diagnostic.message.key)).toEqual(["citationUnresolved"]);
  });

  it("strips malformed nested-looking HTML tags before creating Markdown anchors", () => {
    const file = analyzeProjectFile(
      "article.md",
      "# <<script>alert</script> Safe\n",
      1,
    );
    const anchors = file.definitions
      .filter((definition) => definition.kind === "anchor")
      .map((definition) => definition.name);
    expect(anchors).toContain("alert-safe");
    expect(anchors.every((anchor) => !anchor.includes("<"))).toBe(
      true,
    );
  });

  it("resolves Typst markup and explicit multi-key citations without turning cite labels into definitions", () => {
    const value = snapshot({
      "main.typ": `#bibliography("refs.bib")
= Start <start>
See @start, @alpha, #ref(<start>), and #cite((<alpha>, label("beta")), form: "full").
#link("chapters/next.typ")`,
      "chapters/next.typ": "= Next\n",
      "refs.bib": `@misc{alpha, title={Alpha}}
@misc{beta, title={Beta}}`,
    });

    const citations = uses(value, "citation");
    expect(citations.map((use) => use.name)).toEqual([
      "alpha",
      "alpha",
      "beta",
    ]);
    expect(
      citations.every((use) => use.resolution === "resolved"),
    ).toBe(true);
    expect(
      value.definitions.filter(
        (definition) =>
          definition.engine === "typst" &&
          (definition.name === "alpha" ||
            definition.name === "beta"),
      ),
    ).toEqual([]);
    expect(
      value.hierarchy.edges.find(
        (edge) => edge.rawTarget === "chapters/next.typ",
      ),
    ).toMatchObject({ resolution: "resolved" });
    expect(value.diagnostics).toEqual([]);
  });

  it("recovers later BibTeX entries, catalogs metadata, and validates cross-entry fields", () => {
    const source = `@article{broken,
  title = "never closed
@book{parent,
  editor = {Editor},
  title = {Parent},
  publisher = {Press},
  year = {2025}
}
@inproceedings{child,
  author = {Author},
  title = {Child},
  booktitle = {Proceedings},
  year = {2026},
  crossref = {parent}
}`;
    const value = snapshot({ "refs.bib": source });
    const file = fileIntelligenceFor(value, "refs.bib");

    expect(file?.status).toBe("partial");
    expect(value.fileStates["refs.bib"]?.status).toBe("partial");
    expect(value.status).toBe("partial");
    expect(value.bibliography.entries.map((entry) => entry.key)).toEqual([
      "broken",
      "child",
      "parent",
    ]);
    expect(
      value.uses.find(
        (use) =>
          use.location.file === "refs.bib" &&
          use.name === "parent",
      ),
    ).toMatchObject({
      kind: "citation",
      resolution: "resolved",
    });
    expect(
      value.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "malformed-bibtex",
      ),
    ).toBe(true);

    const parent = citationCompletions(value, "parent")[0];
    expect(parent).toMatchObject({
      key: "parent",
      author: "Editor",
      title: "Parent",
      year: "2025",
    });
  });

  it("keeps exact source ranges for normalized multiline BibTeX cross-entry fields", () => {
    const source = `@misc{parent, title={Parent}}
@misc{second, title={Second}}
@misc{child,
  title = {Child},
  related = { parent,
              second }
}`;
    const value = snapshot({ "refs.bib": source });
    const crossEntryUses = uses(value, "citation").filter(
      (use) => use.location.file === "refs.bib",
    );

    expect(crossEntryUses.map((use) => use.name)).toEqual([
      "parent",
      "second",
    ]);
    for (const use of crossEntryUses) {
      expect(
        source.slice(
          use.location.range.from,
          use.location.range.to,
        ),
      ).toBe(use.name);
      expect(use.resolution).toBe("resolved");
    }
  });

  it("parses TeX arguments across comments/newlines and every Typst citation array key", () => {
    const latex = String.raw`\cite% optional note follows
 [see]
 {alpha}
\crefrange% split arguments
 {start}
 {end}`;
    const typst = `#cite(["alpha", "beta"])`;
    const value = snapshot({
      "main.tex": latex,
      "main.typ": typst,
      "labels.tex": String.raw`\label{start}\label{end}`,
      "refs.bib": `@misc{alpha, title={Alpha}}
@misc{beta, title={Beta}}`,
    });

    expect(
      uses(value, "citation").map((use) => [
        use.location.file,
        use.name,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ["main.tex", "alpha"],
        ["main.typ", "alpha"],
        ["main.typ", "beta"],
      ]),
    );
    expect(
      uses(value, "reference").map((use) => use.name),
    ).toEqual(expect.arrayContaining(["start", "end"]));
    expect(value.diagnostics).toEqual([]);
  });

  it("rejects cite-like command names, URL syntax, and plain bracket prose", () => {
    const value = snapshot({
      "main.tex": String.raw`\excited{not-a-citation}
\cite{alpha}`,
      "article.md": `Plain [important] prose.
[real]
[real]: https://example.com/@definition-user#definition-fragment
[external](https://example.com/@link-user#link-fragment)
Bare https://example.com/@bare-user#bare-fragment`,
      "refs.bib": "@misc{alpha, title={Alpha}}",
    });

    expect(
      uses(value, "citation").map((use) => use.name),
    ).toEqual(["alpha"]);
    expect(
      uses(value, "reference")
        .filter((use) => use.location.file === "article.md")
        .map((use) => use.name),
    ).toEqual(["real"]);
    expect(
      value.uses.some((use) =>
        /(?:not-a-citation|definition-user|definition-fragment|link-user|link-fragment|bare-user|bare-fragment|important)/u.test(
          use.name,
        ),
      ),
    ).toBe(false);
  });

  it("balances Typst cite arguments without treating parentheses in escaped strings as structure", () => {
    const typst = String.raw`#cite(("alpha", note: "literal ) and \" (", "beta"))`;
    const value = snapshot({
      "main.typ": typst,
      "refs.bib": `@misc{alpha, title={Alpha}}
@misc{beta, title={Beta}}`,
    });

    expect(
      uses(value, "citation")
        .filter((use) => use.location.file === "main.typ")
        .map((use) => [
          use.name,
          typst.slice(use.location.range.from, use.location.range.to),
        ]),
    ).toEqual([
      ["alpha", "alpha"],
      ["beta", "beta"],
    ]);
    expect(value.diagnostics).toEqual([]);
  });

  it("normalizes TeX comment-spliced definition/reference/citation keys with source-mappable ranges", () => {
    const latex = String.raw`\label{al% remove this line
pha}
\ref{al% remove this too
pha}
\cite{be% and this
ta}`;
    const value = snapshot({
      "main.tex": latex,
      "refs.bib": "@misc{beta, title={Beta}}",
    });
    const label = value.definitions.find(
      (definition) =>
        definition.location.file === "main.tex" &&
        definition.kind === "label",
    );
    const keyUses = value.uses.filter(
      (use) =>
        use.location.file === "main.tex" &&
        (use.kind === "reference" || use.kind === "citation"),
    );

    expect(label?.name).toBe("alpha");
    expect(keyUses.map((use) => use.name)).toEqual(["alpha", "beta"]);
    expect(
      keyUses.every((use) => use.resolution === "resolved"),
    ).toBe(true);
    for (const item of [label, ...keyUses]) {
      expect(item).toBeDefined();
      if (!item) throw new Error("Expected a source-mapped key.");
      const range = item.location.range;
      const mapped = latex
        .slice(range.from, range.to)
        .replace(/%[^\r\n]*(?:\r\n|\r|\n)/gu, "");
      expect(mapped).toBe(item.name);
    }
  });

  it("analyzes every Visual raw-LaTeX key and elevates an unresolved key over valid siblings", () => {
    const source = String.raw`\cite{alpha, missing}`;
    const value = snapshot({
      "main.tex": source,
      "refs.bib": "@misc{alpha, title={Alpha}}",
    });
    const tokens = tokensFromRawInline(source);

    expect(
      tokens.map((token) => [
        token.key,
        source.slice(token.sourceFrom, token.sourceTo),
      ]),
    ).toEqual([
      ["alpha", "alpha"],
      ["missing", "missing"],
    ]);
    const attributes = rawInlineTokenAttributes(
      value,
      "main.tex",
      source,
    );
    expect(attributes).toMatchObject({
      class: expect.stringContaining("is-unresolved"),
      "data-project-intelligence-key": "missing",
      "data-project-intelligence-source-from": String(
        source.indexOf("missing"),
      ),
      "data-project-intelligence-source-to": String(
        source.indexOf("missing") + "missing".length,
      ),
    });
    expect(
      JSON.parse(
        attributes?.["data-project-intelligence-token-states"] ?? "[]",
      ),
    ).toEqual([
      expect.objectContaining({
        key: "alpha",
        resolution: "resolved",
      }),
      expect.objectContaining({
        key: "missing",
        resolution: "unresolved",
      }),
    ]);
  });

  it("withholds retained snapshots from navigation surfaces while analysis is running or failed", () => {
    const accepted = snapshot({
      "main.tex": String.raw`\section{Old range}`,
    });
    const pendingIdentity = {
      projectId: "project",
      projectRevision: 2,
      requestGeneration: 2,
    };
    expect(
      acceptedProjectSnapshot(
        {
          status: "running",
          identity: pendingIdentity,
          data: accepted,
          stale: true,
        },
        "project",
      ),
    ).toBeNull();
    expect(
      acceptedProjectSnapshot(
        {
          status: "error",
          identity: pendingIdentity,
          data: accepted,
          stale: true,
          failure: {
            name: "ProjectIntelligenceError",
            message: "failed",
            retryable: true,
          },
        },
        "project",
      ),
    ).toBeNull();
    expect(
      acceptedProjectSnapshot(
        {
          status: "success",
          identity: accepted.identity,
          data: accepted,
          stale: false,
        },
        "project",
      ),
    ).toBe(accepted);
  });

  it("uses a bounded masked active-file fallback without scanning background raw buffers", () => {
    const accepted = snapshot({
      "main.tex": String.raw`\ref{stable}`,
      "other.tex": String.raw`\label{stable}`,
    });
    const pendingIdentity = {
      projectId: "project",
      projectRevision: 2,
      requestGeneration: 2,
    };
    try {
      useFilesStore.setState({
        projectId: "project",
        activePath: "main.tex",
        tree: [
          { path: "main.tex", is_dir: false },
          { path: "other.tex", is_dir: false },
        ],
        files: {
          "main.tex": {
            content: String.raw`\ref{stable}`,
            dirty: true,
          },
          "other.tex": {
            content: String.raw`\label{buffer-only}`,
            dirty: true,
          },
        },
      });
      useIndexStore.setState({
        texts: {
          "main.tex": String.raw`\ref{stable}`,
          "other.tex": String.raw`\label{stable}`,
        },
        intelligenceState: {
          status: "running",
          identity: pendingIdentity,
          data: accepted,
          stale: true,
          currentFileFallbackAllowed: true,
        },
      });

      const current = String.raw`% \ref{comment-only}
\ref{stable}
\ref{buffer-only}`;
      const diagnostics = currentFileReferenceDiagnostics(
        "main.tex",
        current,
      );
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0].message).toContain("buffer-only");
      expect(
        current.slice(diagnostics[0].from, diagnostics[0].to),
      ).toBe("buffer-only");

      const denseSource = String.raw`\ref{stable}`.repeat(8_000);
      const denseStarted = performance.now();
      expect(
        currentFileReferenceDiagnostics("main.tex", denseSource),
      ).toEqual([]);
      expect(performance.now() - denseStarted).toBeLessThan(50);

      const before =
        useIndexStore.getState().intelligenceState;
      const started = performance.now();
      expect(
        currentFileReferenceDiagnostics(
          "main.tex",
          "x".repeat(100_001),
        ),
      ).toEqual([]);
      expect(performance.now() - started).toBeLessThan(50);
      expect(useIndexStore.getState().intelligenceState).toBe(before);
      expect(before).toMatchObject({
        status: "running",
        stale: true,
      });

      useIndexStore.setState({
        intelligenceState: {
          ...before,
          currentFileFallbackAllowed: false,
        },
      });
      expect(
        currentFileReferenceDiagnostics(
          "main.tex",
          String.raw`\ref{buffer-only}`,
        ),
      ).toEqual([]);
    } finally {
      useIndexStore.getState().reset();
      useFilesStore.setState({
        projectId: null,
        activePath: null,
        tree: [],
        files: {},
      });
    }
  });

  it("retains useful partial structure and truthful unreadable-file state", () => {
    const malformed = analyzeProjectFile(
      "main.typ",
      "= Recovered <ok>\n#let broken = (\n/* open",
      1,
    );
    const unreadable = unreadableFileIntelligence(
      "missing.tex",
      1,
      { key: "fileUnreadable" },
    ) as FileAnalysis;
    const value = assembleProjectIntelligence({
      identity: {
        projectId: "project",
        projectRevision: 1,
        requestGeneration: 1,
      },
      files: {
        "main.typ": malformed,
        "missing.tex": unreadable,
      },
      knownFiles: ["main.typ", "missing.tex"],
      mainDocument: "main.typ",
      stats: {
        fileCount: 2,
        characterCount: 40,
        parsedFileCount: 1,
        reusedFileCount: 0,
        durationMs: 0,
      },
    });

    expect(value.status).toBe("partial");
    expect(value.outlines["main.typ"]).not.toEqual([]);
    expect(value.hierarchy.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          file: "main.typ",
          status: "partial",
        }),
        expect.objectContaining({
          file: "missing.tex",
          status: "unreadable",
        }),
      ]),
    );
    expect(
      value.diagnostics.map((diagnostic) => diagnostic.code),
    ).toEqual(
      expect.arrayContaining([
        "malformed-source",
        "unreadable-file",
      ]),
    );
  });

  it("recomputes create, edit, rename, move, and delete outcomes from the new project identity", () => {
    const main = String.raw`\input{chapter}
\addbibresource{refs.bib}
\ref{chapter}
\cite{paper}`;
    const created = snapshot(
      {
        "main.tex": main,
        "chapter.tex": String.raw`\label{chapter}`,
        "refs.bib": "@misc{paper, title={Initial}}",
      },
      ["main.tex", "chapter.tex", "refs.bib"],
      1,
    );
    expect(created.diagnostics).toEqual([]);

    const edited = snapshot(
      {
        "main.tex": main,
        "chapter.tex": String.raw`\label{renamed}`,
        "refs.bib": "@misc{replacement, title={Edited}}",
      },
      ["main.tex", "chapter.tex", "refs.bib"],
      2,
    );
    expect(
      edited.diagnostics.map((diagnostic) => diagnostic.code),
    ).toEqual(
      expect.arrayContaining([
        "unresolved-reference",
        "unresolved-citation",
      ]),
    );

    const moved = snapshot(
      {
        "main.tex": main,
        "chapters/chapter.tex": String.raw`\label{chapter}`,
        "bibliography/refs.bib": "@misc{paper, title={Moved}}",
      },
      [
        "main.tex",
        "chapters/chapter.tex",
        "bibliography/refs.bib",
      ],
      3,
    );
    expect(
      moved.diagnostics.filter(
        (diagnostic) =>
          diagnostic.code === "unresolved-target",
      ),
    ).toHaveLength(2);

    const renamedSource = String.raw`\input{chapters/chapter}
\addbibresource{bibliography/refs.bib}
\ref{chapter}
\cite{paper}`;
    const renamed = snapshot(
      {
        "main.tex": renamedSource,
        "chapters/chapter.tex": String.raw`\label{chapter}`,
        "bibliography/refs.bib": "@misc{paper, title={Moved}}",
      },
      [
        "main.tex",
        "chapters/chapter.tex",
        "bibliography/refs.bib",
      ],
      4,
    );
    expect(renamed.diagnostics).toEqual([]);
    expect(renamed.identity.projectRevision).toBe(4);

    const deleted = snapshot(
      { "main.tex": renamedSource },
      ["main.tex"],
      5,
    );
    expect(
      deleted.diagnostics.map((diagnostic) => diagnostic.code),
    ).toEqual(
      expect.arrayContaining([
        "unresolved-target",
        "unresolved-reference",
        "unresolved-citation",
      ]),
    );
  });

  it("rejects stale project identity/text and invalidates the graph synchronously on file-tree mutation", () => {
    const source = String.raw`\section{Current}`;
    const accepted = snapshot({ "main.tex": source });
    try {
      useFilesStore.setState({
        projectId: "project",
        activePath: "main.tex",
        files: {
          "main.tex": { content: source, dirty: false },
        },
      });
      useIndexStore.setState({
        texts: { "main.tex": source },
        intelligenceState: {
          status: "success",
          identity: accepted.identity,
          data: accepted,
          stale: false,
        },
      });
      expect(currentProjectIntelligence(source)?.snapshot).toBe(
        accepted,
      );

      useFilesStore.setState({ projectId: "different-project" });
      expect(currentProjectIntelligence(source)).toBeNull();

      useFilesStore.setState({ projectId: "project" });
      useIndexStore.setState((state) => ({
        intelligenceState: {
          ...state.intelligenceState,
          stale: true,
        },
      }));
      expect(currentProjectIntelligence(source)).toBeNull();

      useIndexStore.setState({
        texts: { "main.tex": source },
        intelligenceState: {
          status: "success",
          identity: accepted.identity,
          data: accepted,
          stale: false,
        },
      });
      useFilesStore.setState({ tree: [] });
      useIndexStore.getState().invalidateFilesystem();
      expect(useIndexStore.getState().intelligenceState).toMatchObject({
        status: "running",
        data: accepted,
        stale: true,
        currentFileFallbackAllowed: false,
      });
      expect(currentProjectIntelligence(source)).toBeNull();

      useIndexStore.getState().reset();
      useFilesStore.setState({ projectId: "project" });
      useIndexStore.getState().invalidateFilesystem();
      const first =
        useIndexStore.getState().intelligenceState.identity;
      expect(useIndexStore.getState().intelligenceState).toMatchObject({
        status: "running",
        stale: false,
      });
      useIndexStore.getState().invalidateFilesystem();
      const second =
        useIndexStore.getState().intelligenceState.identity;
      expect(second?.projectRevision).toBeGreaterThan(
        first?.projectRevision ?? 0,
      );
      expect(second?.requestGeneration).toBeGreaterThan(
        first?.requestGeneration ?? 0,
      );
    } finally {
      useIndexStore.getState().reset();
      useFilesStore.setState({
        projectId: null,
        activePath: null,
        files: {},
      });
    }
  });
});

describe("project-wide package and class rollup", () => {
  it("orders classes and packages by code point across every file", () => {
    const value = snapshot({
      "main.tex": "\\documentclass{scrartcl}\n\\usepackage{xcolor}\n\\usepackage{amsmath}\n",
      "poster.tex": "\\documentclass{beamer}\n\\usepackage{tikz}\n",
      "notes.tex": "\\documentclass{article}\n\\usepackage{amsmath}\n",
    });

    expect(value.documentClasses).toEqual(["article", "beamer", "scrartcl"]);
    expect(value.detectedPackages).toEqual(["amsmath", "tikz", "xcolor"]);
  });

  it("de-duplicates a class or package used by several files", () => {
    const value = snapshot({
      "a.tex": "\\documentclass{article}\n\\usepackage{amsmath}\n",
      "b.tex": "\\documentclass{article}\n\\usepackage{amsmath}\n",
    });

    expect(value.documentClasses).toEqual(["article"]);
    expect(value.detectedPackages).toEqual(["amsmath"]);
  });
});


describe("project paths in different Unicode normal forms", () => {
  it("resolves composed source paths to decomposed file names", () => {
    const chapter = "kapitoly/u\u0301vod.tex";
    const image = "obra\u0301zky/graf.png";
    const bibliography = "zdroje/c\u030Cesky\u0301.bib";
    const value = snapshot(
      {
        "main.tex": [
          "\\documentclass{article}",
          "\\usepackage{graphicx}",
          "\\begin{document}",
          "\\input{kapitoly/\u00FAvod}",
          "\\includegraphics{obr\u00E1zky/graf.png}",
          "\\bibliography{zdroje/\u010Desk\u00FD}",
          "\\end{document}",
        ].join("\n"),
        [chapter]: "Text",
        [bibliography]: "@book{a, title={A}}",
      },
      ["main.tex", chapter, image, bibliography],
    );
    expect(
      value.diagnostics.filter((found) => found.code === "unresolved-target"),
    ).toEqual([]);
    expect(
      value.hierarchy.edges.map((edge) => [edge.kind, edge.targetFile]),
    ).toEqual(
      expect.arrayContaining([
        ["include", chapter],
        ["asset", image],
        ["bibliography", bibliography],
      ]),
    );
  });

  it("leaves the example images every TeX distribution ships to the distribution", () => {
    const value = snapshot(
      {
        "main.tex": [
          "\\documentclass{article}",
          "\\usepackage{graphicx}",
          "\\begin{document}",
          "\\includegraphics{example-image-a}",
          "\\includegraphics[width=3cm]{example-image-golden.pdf}",
          "\\includegraphics{example-image-z}",
          "\\end{document}",
        ].join("\n"),
      },
      ["main.tex"],
    );
    expect(
      value.diagnostics
        .filter((found) => found.code === "unresolved-target")
        .map((found) => found.message.params),
    ).toEqual([{ kind: "asset", target: "example-image-z" }]);
  });

  it("resolves a composed Typst image path to a decomposed file name", () => {
    const image = "obra\u0301zky/graf.png";
    const value = snapshot(
      { "main.typ": '#image("obr\u00E1zky/graf.png")\n' },
      ["main.typ", image],
    );
    expect(
      value.diagnostics.filter((found) => found.code === "unresolved-target"),
    ).toEqual([]);
  });
});

describe("assets in folders the file list leaves out", () => {
  function assetEdge(value: ProjectIntelligenceSnapshot, raw: string) {
    return value.hierarchy.edges.find((edge) => edge.kind === "asset" && edge.rawTarget === raw);
  }

  const typst = {
    "main.typ": [
      '#image(".typ-img/example.png", width: 20mm)',
      '#image("images/example.png", width: 20mm)',
    ].join("\n"),
  };

  it("names where a hidden-folder image may be, and resolves it once it is known", () => {
    const before = snapshot(typst, ["main.typ", "images/example.png"]);
    expect(assetEdge(before, ".typ-img/example.png")).toMatchObject({
      resolution: "unresolved",
      unlistedPaths: [".typ-img/example.png"],
    });
    expect(assetEdge(before, "images/example.png")).not.toHaveProperty("unlistedPaths");

    const after = snapshot(typst, ["main.typ", "images/example.png", ".typ-img/example.png"]);
    expect(assetEdge(after, ".typ-img/example.png")).toMatchObject({
      resolution: "resolved",
      targetFile: ".typ-img/example.png",
    });
    expect(assetEdge(after, ".typ-img/example.png")).not.toHaveProperty("unlistedPaths");
    expect(after.diagnostics.filter((found) => found.code === "unresolved-target")).toEqual([]);
  });

  it("gives no paths to check for a missing image in a listed folder", () => {
    const value = snapshot({ "main.md": "![plot](figures/missing.png)\n" });
    expect(assetEdge(value, "figures/missing.png")).toMatchObject({ resolution: "unresolved" });
    expect(assetEdge(value, "figures/missing.png")).not.toHaveProperty("unlistedPaths");
  });

  it("checks every folder and extension LaTeX would try", () => {
    const value = snapshot({
      "main.tex": String.raw`\input{chapters/intro}`,
      "chapters/intro.tex": String.raw`\includegraphics{.figs/plot}`,
    });
    const paths = assetEdge(value, ".figs/plot")?.unlistedPaths ?? [];
    expect(paths).toEqual(expect.arrayContaining([".figs/plot", ".figs/plot.pdf", ".figs/plot.png"]));
    expect(paths).toEqual(expect.arrayContaining(["chapters/.figs/plot.png"]));
  });
});

describe("LaTeX graphics search paths", () => {
  function assetEdge(value: ProjectIntelligenceSnapshot, raw: string) {
    return value.hierarchy.edges.find((edge) => edge.kind === "asset" && edge.rawTarget === raw);
  }

  function unresolved(value: ProjectIntelligenceSnapshot) {
    return value.diagnostics.filter((diagnostic) => diagnostic.code === "unresolved-target");
  }

  it("finds a figure through \\graphicspath", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\graphicspath{{files/}}
\includegraphics[width=0.6\linewidth]{filename.pdf}`,
      },
      ["main.tex", "files/filename.pdf"],
    );
    expect(assetEdge(value, "filename.pdf")).toMatchObject({
      resolution: "resolved",
      targetFile: "files/filename.pdf",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("applies a search path set in another file and guesses the extension", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{preamble}
\input{chapters/intro}`,
        "preamble.tex": String.raw`\graphicspath{{figures/}{shared/}}`,
        "chapters/intro.tex": String.raw`\includegraphics{plot}`,
      },
      ["main.tex", "preamble.tex", "chapters/intro.tex", "shared/plot.png"],
    );
    expect(assetEdge(value, "plot")).toMatchObject({
      resolution: "resolved",
      targetFile: "shared/plot.png",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("resolves a figure from the main document's folder, where LaTeX runs", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{chapters/intro}`,
        "chapters/intro.tex": String.raw`\includegraphics{figures/a.png}`,
      },
      ["main.tex", "chapters/intro.tex", "figures/a.png"],
    );
    expect(assetEdge(value, "figures/a.png")).toMatchObject({
      resolution: "resolved",
      targetFile: "figures/a.png",
    });
  });

  it("uses \\svgpath for \\includesvg", () => {
    const value = snapshot(
      { "main.tex": String.raw`\svgpath{{svg/}}
\includesvg{diagram}` },
      ["main.tex", "svg/diagram.svg"],
    );
    expect(assetEdge(value, "diagram")).toMatchObject({
      resolution: "resolved",
      targetFile: "svg/diagram.svg",
    });
  });

  it("still reports a figure that is in none of the searched folders", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\graphicspath{{files/}}
\includegraphics{missing.pdf}`,
      },
      ["main.tex", "files/filename.pdf"],
    );
    expect(assetEdge(value, "missing.pdf")).toMatchObject({ resolution: "unresolved" });
    expect(unresolved(value)).toHaveLength(1);
  });

  it("ignores a commented-out \\graphicspath", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`% \graphicspath{{files/}}
\includegraphics{filename.pdf}`,
      },
      ["main.tex", "files/filename.pdf"],
    );
    expect(assetEdge(value, "filename.pdf")).toMatchObject({ resolution: "unresolved" });
  });

  it("accepts quoted, parent and unslashed \\graphicspath entries", () => {
    const value = snapshot(
      {
        "paper/main.tex": String.raw`\graphicspath{{"../shared figures/"}{plots}{./local/}}
\includegraphics{logo}
\includegraphics{curve.pdf}
\includegraphics{photo.jpg}`,
      },
      ["paper/main.tex", "shared figures/logo.png", "paper/plots/curve.pdf", "paper/local/photo.jpg"],
    );
    expect(assetEdge(value, "logo")).toMatchObject({ resolution: "resolved", targetFile: "shared figures/logo.png" });
    expect(assetEdge(value, "curve.pdf")).toMatchObject({ resolution: "resolved", targetFile: "paper/plots/curve.pdf" });
    expect(assetEdge(value, "photo.jpg")).toMatchObject({ resolution: "resolved", targetFile: "paper/local/photo.jpg" });
  });

  it("keeps a second document beside the main one to its own folder and search paths", () => {
    const value = snapshot(
      {
        "paper/main.tex": String.raw`\graphicspath{{figs/}}
\includegraphics{logo.png}`,
        "poster/poster.tex": String.raw`\includegraphics{logo.png}
\includegraphics{chart.pdf}`,
      },
      ["paper/main.tex", "poster/poster.tex", "paper/figs/logo.png", "paper/logo.png", "poster/logo.png", "paper/figs/chart.pdf"],
    );
    const posterLogo = value.hierarchy.edges.find(
      (edge) => edge.fromFile === "poster/poster.tex" && edge.rawTarget === "logo.png",
    );
    expect(posterLogo).toMatchObject({ resolution: "resolved", targetFile: "poster/logo.png" });
    expect(assetEdge(value, "chart.pdf")).toMatchObject({ resolution: "unresolved" });
    const paperLogo = value.hierarchy.edges.find(
      (edge) => edge.fromFile === "paper/main.tex" && edge.rawTarget === "logo.png",
    );
    expect(paperLogo).toMatchObject({ resolution: "resolved", targetFile: "paper/logo.png" });
  });
});

describe("LaTeX includes searched from the main document's folder", () => {
  function includeEdge(value: ProjectIntelligenceSnapshot, fromFile: string, raw: string) {
    return value.hierarchy.edges.find(
      (edge) => edge.kind === "include" && edge.fromFile === fromFile && edge.rawTarget === raw,
    );
  }

  function unresolved(value: ProjectIntelligenceSnapshot) {
    return value.diagnostics.filter((diagnostic) => diagnostic.code === "unresolved-target");
  }

  it("resolves a nested \\input from the main document's folder, where LaTeX runs", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{sections/method}`,
        "sections/method.tex": String.raw`\input{figures/arch.tex}`,
        "figures/arch.tex": String.raw`\input{figures/parts/legend}`,
      },
      ["main.tex", "sections/method.tex", "figures/arch.tex", "figures/parts/legend.tex"],
    );
    expect(includeEdge(value, "sections/method.tex", "figures/arch.tex")).toMatchObject({
      resolution: "resolved",
      targetFile: "figures/arch.tex",
    });
    expect(includeEdge(value, "figures/arch.tex", "figures/parts/legend")).toMatchObject({
      resolution: "resolved",
      targetFile: "figures/parts/legend.tex",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("resolves an \\include in an included file from the main document's folder", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{sections/body}`,
        "sections/body.tex": String.raw`\include{chapters/results}`,
      },
      ["main.tex", "sections/body.tex", "chapters/results.tex"],
    );
    expect(includeEdge(value, "sections/body.tex", "chapters/results")).toMatchObject({
      resolution: "resolved",
      targetFile: "chapters/results.tex",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("still finds a file that exists only beside the including file", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{sections/method}`,
        "sections/method.tex": String.raw`\input{parts/detail}`,
      },
      ["main.tex", "sections/method.tex", "sections/parts/detail.tex"],
    );
    expect(includeEdge(value, "sections/method.tex", "parts/detail")).toMatchObject({
      resolution: "resolved",
      targetFile: "sections/parts/detail.tex",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("prefers the main document's folder when both folders have the file", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{sections/method}`,
        "sections/method.tex": String.raw`\input{figures/arch}`,
      },
      ["main.tex", "sections/method.tex", "figures/arch.tex", "sections/figures/arch.tex"],
    );
    expect(includeEdge(value, "sections/method.tex", "figures/arch")).toMatchObject({
      resolution: "resolved",
      targetFile: "figures/arch.tex",
    });
  });

  it("searches a main document's own folder when it sits in a subfolder", () => {
    const value = snapshot(
      {
        "paper/main.tex": String.raw`\input{sections/method}`,
        "paper/sections/method.tex": String.raw`\input{figures/arch}`,
      },
      ["paper/main.tex", "paper/sections/method.tex", "paper/figures/arch.tex"],
    );
    expect(includeEdge(value, "paper/sections/method.tex", "figures/arch")).toMatchObject({
      resolution: "resolved",
      targetFile: "paper/figures/arch.tex",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("resolves an \\input inside a \\subfile from the main document's folder", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\subfile{chapters/one}`,
        "chapters/one.tex": String.raw`\input{figures/arch}`,
      },
      ["main.tex", "chapters/one.tex", "figures/arch.tex"],
    );
    expect(includeEdge(value, "chapters/one.tex", "figures/arch")).toMatchObject({
      resolution: "resolved",
      targetFile: "figures/arch.tex",
    });
    expect(unresolved(value)).toEqual([]);
  });

  it("keeps a document that is its own root to its own folder", () => {
    const value = snapshot(
      {
        "main.tex": String.raw`\input{sections/method}`,
        "sections/method.tex": "Method.",
        "poster/poster.tex": String.raw`\input{parts/a}
\input{figures/arch}`,
      },
      ["main.tex", "sections/method.tex", "poster/poster.tex", "poster/parts/a.tex", "parts/a.tex", "figures/arch.tex"],
    );
    expect(includeEdge(value, "poster/poster.tex", "parts/a")).toMatchObject({
      resolution: "resolved",
      targetFile: "poster/parts/a.tex",
    });
    expect(includeEdge(value, "poster/poster.tex", "figures/arch")).toMatchObject({ resolution: "unresolved" });
  });

  it("leaves Typst includes relative to the including file", () => {
    const value = snapshot(
      {
        "main.typ": '#include "chapters/a.typ"\n',
        "chapters/a.typ": '#include "parts/b.typ"\n',
      },
      ["main.typ", "chapters/a.typ", "chapters/parts/b.typ", "parts/b.typ"],
    );
    expect(includeEdge(value, "chapters/a.typ", "parts/b.typ")).toMatchObject({
      resolution: "resolved",
      targetFile: "chapters/parts/b.typ",
    });
  });
});

describe("LaTeX compilation units", () => {
  function rootsOf(value: ProjectIntelligenceSnapshot, file: string) {
    const units = value.latexUnits;
    const group = units?.fileGroups[file];
    return group === undefined ? undefined : units?.groups[group].map((unit) => units.roots[unit]);
  }

  function duplicates(value: ProjectIntelligenceSnapshot) {
    return value.diagnostics
      .filter((diagnostic) => diagnostic.code === "duplicate-definition")
      .map((diagnostic) => diagnostic.location.file);
  }

  function referenceTargets(value: ProjectIntelligenceSnapshot) {
    const byId = new Map(value.definitions.map((definition) => [definition.id, definition]));
    return uses(value, "reference").map((use) => [
      use.location.file,
      use.resolution,
      use.definitionIds.map((id) => byId.get(id)?.location.file),
    ]);
  }

  const REVISION = String.raw`\documentclass{article}
\begin{document}
\section{Introduction}\label{sec:intro}
See \ref{sec:intro}.
\end{document}`;

  it("keeps the labels of separate documents in one folder apart", () => {
    const value = snapshot({
      "manuscript.tex": REVISION,
      "manuscript_v1.tex": REVISION,
      "manuscript_v2.tex": REVISION,
    });

    expect(value.latexUnits?.roots).toEqual([
      "manuscript.tex",
      "manuscript_v1.tex",
      "manuscript_v2.tex",
    ]);
    expect(value.diagnostics).toEqual([]);
    const expected = [
      ["manuscript_v1.tex", "resolved", ["manuscript_v1.tex"]],
      ["manuscript_v2.tex", "resolved", ["manuscript_v2.tex"]],
      ["manuscript.tex", "resolved", ["manuscript.tex"]],
    ];
    expect(referenceTargets(value)).toEqual(expected);
    expect(
      referenceTargets(
        mergeLanguageServiceIntelligence(value, {
          identity: value.identity,
          definitions: [],
          uses: [],
        }),
      ),
    ).toEqual(expected);
  });

  it("counts a file that several documents include once in each", () => {
    const value = snapshot({
      "a.tex": String.raw`\documentclass{article}
\input{shared}
\label{dup}
\ref{fig:shared}`,
      "b.tex": String.raw`\documentclass{article}
\input{shared}
\ref{fig:shared}`,
      "shared.tex": String.raw`\label{fig:shared}\label{dup}`,
    });

    expect(rootsOf(value, "shared.tex")).toEqual(["a.tex", "b.tex"]);
    expect(duplicates(value)).toEqual(["a.tex", "shared.tex"]);
    expect(referenceTargets(value)).toEqual([
      ["a.tex", "resolved", ["shared.tex"]],
      ["b.tex", "resolved", ["shared.tex"]],
    ]);
  });

  it("resolves a subfile's references to the document that includes it", () => {
    const value = snapshot({
      "main.tex": String.raw`\documentclass{article}
\label{sec:main}
\subfile{chapter}`,
      "chapter.tex": String.raw`\documentclass[main]{subfiles}
\ref{sec:main}`,
    });

    expect(referenceTargets(value)).toEqual([["chapter.tex", "resolved", ["main.tex"]]]);
  });

  it("treats the main document as a root without \\documentclass", () => {
    const value = snapshot({
      "main.tex": String.raw`\input{body}`,
      "body.tex": String.raw`\label{sec:intro}`,
      "draft.tex": String.raw`\documentclass{article}
\label{sec:intro}`,
    });

    expect(rootsOf(value, "body.tex")).toEqual(["main.tex"]);
    expect(duplicates(value)).toEqual([]);
  });

  it("lets a fragment no document includes see every label", () => {
    const value = snapshot({
      "main.tex": String.raw`\documentclass{article}
\label{sec:main}`,
      "notes.tex": String.raw`\ref{sec:main}`,
    });

    expect(rootsOf(value, "notes.tex")).toBeUndefined();
    expect(referenceTargets(value)).toEqual([["notes.tex", "resolved", ["main.tex"]]]);
  });

  it("counts a Typst label only in the document that includes it", () => {
    const value = snapshot({
      "main.typ": '#include "chapter.typ"\n= Method <sec:method>\nSee @sec:method and @sec:intro.',
      "chapter.typ": "= Introduction <sec:intro>",
      "converted.typ": "= Introduction <sec:intro>\n= Method <sec:method>\nSee @sec:method and @sec:intro.",
    });

    expect(rootsOf(value, "chapter.typ")).toEqual(["main.typ"]);
    expect(value.diagnostics).toEqual([]);
    expect(referenceTargets(value)).toEqual([
      ["converted.typ", "resolved", ["converted.typ"]],
      ["converted.typ", "resolved", ["converted.typ"]],
      ["main.typ", "resolved", ["main.typ"]],
      ["main.typ", "resolved", ["chapter.typ"]],
    ]);
  });

  it("still finds a Typst label in a file no include reaches", () => {
    const value = snapshot({
      "main.typ": "See @sec:extra.",
      "notes.typ": "= Extra <sec:extra>",
    });

    expect(value.diagnostics).toEqual([]);
    expect(referenceTargets(value)).toEqual([["main.typ", "resolved", ["notes.typ"]]]);
  });

  it("keeps LaTeX documents and Typst documents apart in one project", () => {
    const value = snapshot({
      "a.tex": REVISION,
      "b.tex": REVISION,
      "main.typ": "= Introduction <sec:intro>\nSee @sec:intro.",
      "other.typ": "= Introduction <sec:intro>\nSee @sec:intro.",
    });

    expect(value.latexUnits?.roots).toEqual(["a.tex", "b.tex", "main.typ", "other.typ"]);
    expect(value.diagnostics).toEqual([]);
    expect(referenceTargets(value)).toEqual([
      ["a.tex", "resolved", ["a.tex"]],
      ["b.tex", "resolved", ["b.tex"]],
      ["main.typ", "resolved", ["main.typ"]],
      ["other.typ", "resolved", ["other.typ"]],
    ]);
  });
});
