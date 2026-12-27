import { expect, it } from "vitest";
import { matchingFiles } from "./glob";

const paths = ["main.tex", "a.tex", "ab.tex", "sections/intro.tex", "sections/deep/end.tex", "sections/deep/more/x.bib", "aab/b.tex", "[x].tex"];
const found = (pattern: string) => matchingFiles(pattern, paths);

it("matches like a shell", () => {
  expect(found("*.tex")).toEqual(["main.tex", "a.tex", "ab.tex", "[x].tex"]);
  expect(found("?.tex")).toEqual(["a.tex"]);
  expect(found("a*.tex")).toEqual(["a.tex", "ab.tex"]);
  expect(found("**/*.tex")).toEqual(paths.filter((path) => path.endsWith(".tex")));
  expect(found("sections/**/*.tex")).toEqual(["sections/intro.tex", "sections/deep/end.tex"]);
  expect(found("**/deep/**")).toEqual(["sections/deep/end.tex", "sections/deep/more/x.bib"]);
  expect(found("sections/**")).toEqual(["sections/intro.tex", "sections/deep/end.tex", "sections/deep/more/x.bib"]);
  expect(found("*a**/b.tex")).toEqual(["ab.tex", "aab/b.tex"]);
  expect(found("[x].tex")).toEqual(["[x].tex"]);
  expect(found(".\\sections\\*.tex")).toEqual(["sections/intro.tex"]);
  expect(found("sections")).toEqual([]);
  expect(found("**/**/end.tex")).toEqual(["sections/deep/end.tex"]);
});
