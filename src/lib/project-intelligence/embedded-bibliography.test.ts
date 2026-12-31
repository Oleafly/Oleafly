import { describe, expect, it } from "vitest";
import { buildSymbolNodes } from "@/components/layout/project-intelligence-view";
import { legacyIndexFromProjectIntelligence } from "./legacy-index";
import { codes, definitionFiles, editedFiles, paper, project, symbol } from "./project-fixture";
import type { ProjectIntelligenceSnapshot } from "./types";

const entry = (key: string, fields = `title = {${key}}`) => `@misc{${key}, ${fields}}`;

const block = (name: string, ...entries: string[]) =>
  [String.raw`\begin{filecontents}{${name}}`, ...entries, String.raw`\end{filecontents}`, ""].join("\n");

function citations(snapshot: ProjectIntelligenceSnapshot): string[] {
  return snapshot.uses
    .filter(({ kind }) => kind === "citation")
    .map((use) => [use.location.file, use.name, use.resolution, ...definitionFiles(snapshot, use)].join(" "));
}

function entries(snapshot: ProjectIntelligenceSnapshot): string[] {
  return snapshot.bibliography.entries.map(({ file, key }) => `${file} ${key}`);
}

function structure(snapshot: ProjectIntelligenceSnapshot): string[] {
  return snapshot.definitions
    .filter(({ kind }) => kind === "section" || kind === "label")
    .map(({ kind, name }) => `${kind} ${name}`);
}

describe("entries a document keeps in filecontents", () => {
  const own = block("refs.bib", entry("a"), entry("b")) + paper(String.raw`\cite{a,b}\bibliography{refs}`);

  it("answer the citations of a document that has no .bib file yet", () => {
    const snapshot = project({ "main.tex": own });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex a resolved main.tex", "main.tex b resolved main.tex"]);
    expect(entries(snapshot)).toEqual(["main.tex a", "main.tex b"]);
  });

  it("count once when LaTeX has written the file", () => {
    const snapshot = project({ "main.tex": own, "refs.bib": `${entry("a")}\n${entry("b")}\n` });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex a resolved refs.bib", "main.tex b resolved refs.bib"]);
    expect(entries(snapshot)).toEqual(["refs.bib a", "refs.bib b"]);
  });

  it("still count when the file on disk does not have them yet", () => {
    const snapshot = project({ "main.tex": own, "refs.bib": `${entry("a")}\n` });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex a resolved refs.bib", "main.tex b resolved main.tex"]);
  });

  it("stay with their own document when two documents write the same file", () => {
    const snapshot = project({ "one.tex": own, "two.tex": own });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual([
      "one.tex a resolved one.tex",
      "one.tex b resolved one.tex",
      "two.tex a resolved two.tex",
      "two.tex b resolved two.tex",
    ]);
    const badges = buildSymbolNodes(snapshot).flatMap(({ children = [] }) => children.map(({ badge }) => badge));
    expect(badges.filter(Boolean)).toEqual([]);
  });

  it("are found when a chapter writes the file", () => {
    const snapshot = project({
      "main.tex": paper(String.raw`\input{chapters/one}\cite{k}\bibliography{local}`),
      "chapters/one.tex": block("local.bib", entry("k")),
    });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex k resolved chapters/one.tex"]);
  });

  it("count once when a chapter writes a file that LaTeX emitted at the compile root", () => {
    const snapshot = project({
      "main.tex": paper(String.raw`\input{chapters/one}\cite{k}\bibliography{local}`),
      "chapters/one.tex": block("local.bib", entry("k")),
      "local.bib": `${entry("k")}\n`,
    });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex k resolved local.bib"]);
    expect(entries(snapshot)).toEqual(["local.bib k"]);
  });

  it("are found when a file outside the document writes it", () => {
    const snapshot = project({
      "main.tex": paper(String.raw`\cite{k}\bibliography{local}`),
      "make-bib.tex": block("local.bib", entry("k")) + paper(""),
    });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex k resolved make-bib.tex"]);
  });

  it("win over a .bib file the document never names", () => {
    const snapshot = project({ "main.tex": own, "archive.bib": `${entry("a")}\n` });
    expect(codes(snapshot)).toEqual(["duplicate-citation-key archive.bib"]);
    expect(citations(snapshot)[0]).toBe("main.tex a resolved main.tex");
  });

  it.each([
    ["refs.bib", String.raw`\bibliography{refs}`],
    ["refs.bib", String.raw`\bibliography{refs.bib}`],
    ["refs.bib", String.raw`\bibliography{./refs}`],
    ["refs.bib", String.raw`\bibliography{others,Refs}`],
    ["./refs.bib", String.raw`\bibliography{refs}`],
    ["bib/refs.bib", String.raw`\bibliography{bib/refs}`],
    ["refs.bib", String.raw`\addbibresource{refs.bib}`],
    [String.raw`\jobname.bib`, String.raw`\bibliography{\jobname}`],
    [String.raw`\jobname.bib`, String.raw`\addbibresource{\jobname.bib}`],
  ])("written to %s answer a document that says %s", (name, declaration) => {
    const snapshot = project({
      "main.tex": block(name, entry("k")) + paper(String.raw`\cite{k}${declaration}`),
      "others.bib": "",
    });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex k resolved main.tex"]);
  });

  it("do not stand in for another file that is missing", () => {
    const snapshot = project({ "main.tex": block("refs.bib", entry("k")) + paper(String.raw`\bibliography{refs,gone}`) });
    expect(snapshot.diagnostics.map(({ message }) => message)).toEqual([
      { key: "bibliographyFileMissing", params: { file: "gone.bib" } },
    ]);
  });

  it("are reported when one key is written twice", () => {
    const twice = block("refs.bib", entry("k"), entry("k")) + paper(String.raw`\cite{k}\bibliography{refs}`);
    const snapshot = project({ "main.tex": twice });
    expect(codes(snapshot)).toEqual(Array.from({ length: 3 }, () => "duplicate-citation-key main.tex"));
    expect(citations(snapshot)).toEqual(["main.tex k duplicate main.tex main.tex"]);
  });

  it("follow a crossref to an entry of the same block", () => {
    const crossed = block("refs.bib", entry("child", "crossref = {parent}"), entry("parent"), entry("lost", "crossref = {none}"));
    const snapshot = project({ "main.tex": crossed + paper(String.raw`\cite{child}\bibliography{refs}`) });
    expect(citations(snapshot)).toEqual([
      "main.tex parent resolved main.tex",
      "main.tex none unresolved",
      "main.tex child resolved main.tex",
    ]);
  });

  it.each([
    ["a comment", (text: string) => text.replaceAll(/^/gm, "% ")],
    ["a listing", (text: string) => `\\begin{verbatim}\n${text}\\end{verbatim}\n`],
  ])("are only text inside %s", (_place, wrap) => {
    const snapshot = project({ "main.tex": wrap(block("refs.bib", entry("k"))) + paper(String.raw`\cite{k}`) });
    expect(citations(snapshot)).toEqual(["main.tex k unresolved"]);
    expect(entries(snapshot)).toEqual([]);
  });

  it("keep what they comment out away from the document", () => {
    const old = String.raw`% \section{Old} \input{gone} \label{gone} @misc{z, note = {\cite{gone} and \ref{lost}}}`;
    const snapshot = project({
      "main.tex": block("refs.bib", entry("k"), old) + paper(String.raw`\section{New}\cite{k}\bibliography{refs}`),
    });
    expect(codes(snapshot)).toEqual([]);
    expect(citations(snapshot)).toEqual(["main.tex k resolved main.tex"]);
    expect(structure(snapshot)).toEqual(["section New"]);
  });

  it("change nothing for the document below while their last line is missing", () => {
    const body = [
      String.raw`\section{New}\label{new}`,
      String.raw`% \section{Old} \input{gone} \cite{gone}`,
      String.raw`\begin{verbatim}`,
      String.raw`\label{shown} \ref{gone}`,
      String.raw`\end{verbatim}`,
      String.raw`\input{chapter}`,
    ].join("\n");
    const sources = (main: string) => ({ "main.tex": main, "chapter.tex": String.raw`\ref{new}` });
    const before = project(sources(paper(body)));
    const during = project(sources(`\\begin{filecontents}{refs.bib}\n${paper(body)}`));
    expect(codes(before)).toEqual([]);
    expect(during.diagnostics.map(({ message }) => message)).toEqual([
      { key: "beginWithoutEnd", params: { command: String.raw`\begin{filecontents}` } },
    ]);
    expect(structure(before)).toEqual(["section New", "label new"]);
    expect(structure(during)).toEqual(structure(before));
  });

  it("leave a label that is defined twice as it was", () => {
    const labelled = block("refs.bib", entry("a")) + paper(String.raw`\label{x}\input{chapter}\bibliography{refs}`);
    expect(codes(project({ "main.tex": labelled, "chapter.tex": String.raw`\label{x}` }))).toEqual([
      "duplicate-definition chapter.tex",
      "duplicate-definition main.tex",
    ]);
  });

  describe("rename and go to definition", () => {
    const index = (sources: Readonly<Record<string, string>>) => legacyIndexFromProjectIntelligence(project(sources));

    it("reach the entry in the document", () => {
      const value = index({ "main.tex": own });
      const cited = symbol(value, "main.tex", "cite", "a");
      expect(value.definitionFor(cited)).toMatchObject({ file: "main.tex", from: own.indexOf("a,") });
      expect(editedFiles(value, cited)).toEqual(["main.tex", "main.tex"]);
      expect(editedFiles(value, symbol(value, "main.tex", "bibentry", "a"))).toEqual(["main.tex", "main.tex"]);
    });

    it("keep the document and the file LaTeX wrote in step", () => {
      const value = index({ "main.tex": own, "refs.bib": `${entry("a")}\n${entry("b")}\n` });
      const everywhere = ["main.tex", "main.tex", "refs.bib"];
      const copy = symbol(value, "main.tex", "bibcopy", "a");
      expect(editedFiles(value, symbol(value, "main.tex", "cite", "a"))).toEqual(everywhere);
      expect(editedFiles(value, symbol(value, "refs.bib", "bibentry", "a"))).toEqual(everywhere);
      expect(editedFiles(value, copy)).toEqual(everywhere);
      expect(value.definitionFor(copy)?.file).toBe("refs.bib");
      expect(value.renamePlan(copy, "b").collision).toBe(true);
    });

    it("leave the other document's entry of the same name alone", () => {
      const value = index({ "one.tex": own, "two.tex": own });
      expect(editedFiles(value, symbol(value, "one.tex", "cite", "a"))).toEqual(["one.tex", "one.tex"]);
      expect(editedFiles(value, symbol(value, "two.tex", "bibentry", "a"))).toEqual(["two.tex", "two.tex"]);
    });
  });
});
