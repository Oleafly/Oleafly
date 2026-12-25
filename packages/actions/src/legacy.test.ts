import { describe, expect, it } from "vitest";
import { convertLegacy, looksLegacy } from "./legacy";
import type { Step } from "./types";

const brief = (step: Step) => (step.kind === "program" ? `${step.folder === "project" ? "" : `${step.folder}: `}${step.command}${step.output === "none" ? " (quiet)" : ""}${step.detached ? " (goes on)" : ""}` : step.kind === "app" ? `@${step.command}` : step.kind);
const convert = (command: string) => convertLegacy(command).map(brief);

describe("Texmaker commands", () => {
  it.each([
    ["bibtex8 --wolfgang %", ["build: bibtex8 --wolfgang ${BUILD_NAME}"]],
    ["makeglossaries %", ["build: makeglossaries ${BUILD_NAME}"]],
    ["texindy -L english %.idx", ["build: texindy -L english ${BUILD_NAME}.idx"]],
    ['"C:/Program Files/MiKTeX/makeindex.exe" %.idx', ['build: "C:/Program Files/MiKTeX/makeindex.exe" ${BUILD_NAME}.idx']],
    ["tex -interaction=nonstopmode %.tex", ["tex -interaction=nonstopmode ${MAIN_FILE}"]],
    ["pdflatex -synctex=1 %.tex", ["@recompile"]],
    ["pdflatex -shell-escape %.tex", ["pdflatex -shell-escape ${MAIN_FILE}"]],
    ['yap.exe -1 -s @%.tex "%.dvi"', ['yap.exe -1 -s @${MAIN_FILE} "${MAIN_NAME}.dvi"']],
    ["viewer --line @ %.pdf", ["viewer --line ${LINE} ${PDF_FILE}"]],
    ["zip !/out.zip #.tex", ["zip ${PROJECT_FOLDER}/out.zip ${MAIN_NAME}.tex"]],
    ["date +%%Y", ["date +%Y"]],
  ])("%s", (command, steps) => expect(convert(command)).toEqual(steps));
});

describe("TeXstudio commands", () => {
  it.each([
    ["txs:///compile | makeglossaries ?m) | txs:///compile | txs:///view", ["@recompile", "build: makeglossaries ${BUILD_NAME}", "@recompile", "@show-pdf"]],
    ['pdfcrop "?am.pdf" > txs:///messages', ['pdfcrop "${PDF_FILE}"']],
    ['SumatraPDF.exe -reuse-instance -forward-search "?c:am.tex" @ "?am.pdf" &', ['SumatraPDF.exe -reuse-instance -forward-search "${OPEN_FILE}" ${LINE} "${PDF_FILE}" (goes on)']],
    ["latexmk -c % > /dev/null", ["latexmk -c ${MAIN_NAME} (quiet)"]],
    ["txs:///pdflatex/[--shell-escape] | txs:///makeindex", ["@recompile", "build: makeindex ${BUILD_NAME}.idx"]],
    ["tool ?me) ?c:me) ?p{pdf}:ame) ?*.aux", ["tool ${MAIN_FILE} ${OPEN_FILE} ${PDF_FILE} ${FILES:*.aux}"]],
    ["biber ?m)", ["build: biber ${BUILD_NAME}"]],
  ])("%s", (command, steps) => expect(convert(command)).toEqual(steps));
});

describe("looksLegacy", () => {
  it("notices the old placeholders", () => {
    for (const command of ["biber %", "makeindex %.idx", "x ?me)", 'x "?am.pdf"', "txs:///quick", "viewer @ %.pdf", "x ?*.aux"]) expect(looksLegacy(command), command).toBe(true);
  });

  it("leaves other commands alone", () => {
    for (const command of ['chktex -f "%f:%l:%c: %m"', "date +%Y", "npx @scope/tool", "gh pr view 3", "echo 100%x", "tool ${1:50%}", "pandoc a.md -o b.pdf", "find . -name x?.tex"]) expect(looksLegacy(command), command).toBe(false);
  });
});
