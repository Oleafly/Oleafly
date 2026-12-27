import { describe, expect, it } from "vitest";
import { fromRecipe, toRecipe } from "./recipe";
import { programStep, type Step } from "./types";

const names = { snippet: (id: string) => ({ "latex.figure": "Figure" })[id] ?? null, action: (id: string) => ({ count: "Word count" })[id] ?? null };
const lookup = { snippet: (name: string) => (name === "Figure" ? "latex.figure" : null), action: (name: string) => (name === "Word count" ? "count" : null) };

const all: Step[] = [
  { kind: "app", command: "recompile" },
  programStep("makeglossaries ${BUILD_NAME}", { folder: "build", onlyIf: "${BUILD_FOLDER}/${BUILD_NAME}.glo", keepGoing: true }),
  programStep('latexdiff "old one.tex" main.tex', { output: "file", outputFile: "diff.tex" }),
  programStep("latexindent -", { input: "selection", output: "replace" }),
  programStep("gs -dBATCH", { other: { windows: "gswin64c -dBATCH", macos: "gs -x" }, detached: true, output: "none" }),
  { kind: "script", language: "python", code: "import sys\n\nprint('```')\n# not a comment", args: "${1|a,b|} ${MAIN_FILE}", folder: "project", input: "selection", output: "popup", keepGoing: false },
  { kind: "snippet", snippet: "latex.figure" },
  { kind: "action", action: "count", onlyIf: "a.txt" },
  { kind: "assistant", prompt: "Shorten ${SELECTION}" },
];

describe("steps as text", () => {
  it("comes back the same", () => {
    const text = toRecipe(all, names);
    expect(fromRecipe(text, lookup)).toEqual({ steps: all, problems: [] });
    expect(text).toMatchInlineSnapshot(`
      "@recompile
      if \${BUILD_FOLDER}/\${BUILD_NAME}.glo: in build: -makeglossaries \${BUILD_NAME}
      latexdiff "old one.tex" main.tex > diff.tex
      latexindent - < selection > selection
      gs -dBATCH > nothing &
        windows: gswin64c -dBATCH
        macos: gs -x
      \`\`\`\`python \${1|a,b|} \${MAIN_FILE} < selection > popup
      import sys

      print('\`\`\`')
      # not a comment
      \`\`\`\`
      @snippet Figure
      if a.txt: @run Word count
      @assistant Shorten \${SELECTION}"
    `);
  });

  it("skips comments and empty lines, and keeps options that start with a dash", () => {
    expect(fromRecipe("# build\n\n  biber main\n-latexmk -c\n", lookup).steps).toEqual([programStep("biber main"), programStep("latexmk -c", { keepGoing: true })]);
  });

  it("names the line of each problem", () => {
    expect(fromRecipe("@nothing\n@snippet Nope\n@run Gone\n  linux: x\n```perl\nx", lookup).problems).toEqual([
      { line: 1, code: "unknown-command", detail: "nothing" },
      { line: 2, code: "unknown-snippet", detail: "Nope" },
      { line: 3, code: "unknown-action", detail: "Gone" },
      { line: 4, code: "loose-system", detail: "linux" },
      { line: 5, code: "open-script", detail: "" },
      { line: 5, code: "script-language", detail: "perl" },
    ]);
  });
});
