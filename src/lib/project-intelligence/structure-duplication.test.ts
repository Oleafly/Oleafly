import { describe, expect, it } from "vitest";
import { outlineFromIndex } from "@/lib/index/outline";
import { analyzeProjectFile } from "@/lib/project-intelligence/analyze-file";
import { assembleProjectIntelligence } from "@/lib/project-intelligence/assemble";
import { languageServiceContribution } from "@/lib/project-intelligence/language-service-contribution";
import { legacyIndexFromProjectIntelligence } from "@/lib/project-intelligence/legacy-index";
import { mergeLanguageServiceIntelligence } from "@/lib/project-intelligence/merge-language-service";
import type { ProjectIntelligenceSnapshot } from "@/lib/project-intelligence/types";

const identity = {
  projectId: "project",
  projectRevision: 1,
  requestGeneration: 1,
};

function snapshot(
  sources: Readonly<Record<string, string>>,
): ProjectIntelligenceSnapshot {
  const files = Object.fromEntries(
    Object.entries(sources).map(([file, source]) => [
      file,
      analyzeProjectFile(file, source, 1),
    ]),
  );
  return assembleProjectIntelligence({
    identity,
    files,
    knownFiles: Object.keys(sources),
    mainDocument: "main.tex",
    stats: {
      fileCount: Object.keys(files).length,
      characterCount: 0,
      parsedFileCount: Object.keys(files).length,
      reusedFileCount: 0,
      durationMs: 0,
    },
  });
}

describe("structure panel duplication", () => {
  it("lists a bibliography target once, not also as a root", () => {
    const value = snapshot({
      "main.tex": String.raw`\documentclass{article}
\begin{document}
\section{Background}
\bibliography{references}
\end{document}`,
      "references.bib": "@book{hastie2009, title={Elements}}",
    });
    expect(value.hierarchy.roots).toEqual(["main.tex"]);
    expect(value.hierarchy.roots).not.toContain("references.bib");
  });

  it.each([
    ["the compiled number in front", "texlab", "main.tex", "\\section{Background}\nText.", String.raw`2.\enspace Background`, 0],
    ["its comment dropped", "texlab", "main.tex", "\\section{Prior % note\nwork}\nText.", "Prior \nwork", 0],
    ["only its title as the range", "tinymist", "main.typ", "== Background\nText.", "Background", 3],
  ] as const)("lists a heading once when the language server reports it with %s", (_how, provider, file, source, name, character) => {
    const base = snapshot({ [file]: source });
    const local = base.definitions.filter((definition) => definition.kind === "section");
    expect(local).toHaveLength(1);
    const external = languageServiceContribution({
      identity,
      provider,
      workspaceRoot: "/project",
      texts: new Map([[file, source]]),
      symbols: [
        {
          name,
          kind: 2,
          location: {
            uri: `file:///project/${file}`,
            range: { start: { line: 0, character }, end: { line: source.split("\n").length - 1, character: 5 } },
          },
        },
      ],
    });
    expect(external.definitions).toHaveLength(1);

    const merged = mergeLanguageServiceIntelligence(base, external);
    expect(merged.definitions.filter((definition) => definition.kind === "section")).toEqual(local);
    expect(merged.outlines[file]).toEqual(base.outlines[file]);
    expect(outlineFromIndex(legacyIndexFromProjectIntelligence(merged), file)).toHaveLength(1);
  });
});
