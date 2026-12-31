import { describe, expect, it } from "vitest";
import { importTexmaker, importTexstudio, importTexstudioMacro, importWorkshop, type ImportedItem } from "./import";
import { readQtSettings } from "./ini";

const brief = (item: ImportedItem) =>
  item.kind === "action"
    ? [item.name, ...item.steps.map((step) => (step.kind === "program" ? step.command : step.kind === "app" ? `@${step.command}` : step.kind)), item.keys].filter(Boolean)
    : item.kind === "snippet"
      ? [item.name, item.body, item.trigger, item.keys].filter(Boolean)
      : [item.name, item.kind === "compiler" ? item.options : "skipped"];

describe("Qt settings files", () => {
  it("reads quotes, lists, escapes and encoded keys", () => {
    const settings = readQtSettings(
      ['[version]', 'User\\Tool1=no', '[texmaker]', 'User\\Tool1="a \\"b\\" %.idx"', "Tools\\User%20Order=user0, user1", 'List="x, y", z', "Uni=\\x2022 \\x41", "None=@Invalid()", "At=@@x", "; comment", "broken"].join("\r\n"),
      "texmaker",
    );
    expect(Object.fromEntries(settings)).toEqual({ "User/Tool1": ['a "b" %.idx'], "Tools/User Order": ["user0", "user1"], List: ["x, y", "z"], Uni: ["\u2022 A"], None: [""], At: ["@x"] });
  });
});

describe("Texmaker", () => {
  it("brings over commands with their keys, tags and completions", () => {
    const ini = [
      "[texmaker]",
      "User\\Tool1=bibtex8 --wolfgang %",
      "User\\ToolName1=BibTeX8",
      'User\\Tool3="makeglossaries %"',
      "User\\ToolName3=makeglossaries",
      "User\\Tool4=",
      "User\\Menu1=LTR",
      "User\\Tag1=%LTR",
      "User\\Menu2=price",
      'User\\Tag2="\\\\price{@}{@}$"',
      'User\\TagList="Frac#\\\\frac{@}{@}#ff", Bad',
      'Editor\\UserCompletion="\\\\ovrline{\\x2022}\\x2022", "\\\\parencite[\\x2022]{#bib#}", \\\\centering',
    ].join("\n");
    expect(importTexmaker(ini).map(brief)).toEqual([
      ["BibTeX8", "bibtex8 --wolfgang ${BUILD_NAME}", "Alt-Shift-F1"],
      ["makeglossaries", "makeglossaries ${BUILD_NAME}", "Alt-Shift-F3"],
      ["LTR", "\\\\begin{LTR\\}\n${0:${TM_SELECTED_TEXT}}\n\\\\end{LTR\\}", "Shift-F1"],
      ["price", "\\\\price{${1:${TM_SELECTED_TEXT}}\\}{$2\\}\\$", "Shift-F2"],
      ["Frac", "\\\\frac{${1:${TM_SELECTED_TEXT}}\\}{$2\\}", "ff"],
      ["\\ovrline{}", "\\\\ovrline{${1:${TM_SELECTED_TEXT}}\\}$2"],
      ["\\parencite[]{#bib#}", "\\\\parencite[${1:${TM_SELECTED_TEXT}}]{${2@cite}\\}"],
      ["\\centering", "\\\\centering"],
    ]);
  });
});

describe("the compile commands of an editor", () => {
  const TEXSTUDIO = {
    pdflatex: 'pdflatex="pdflatex -synctex=1 -interaction=nonstopmode %.tex"',
    xelatex: 'xelatex="\\"C:\\\\Program Files\\\\TeX\\\\XeLaTeX.exe\\" --shell-escape -8bit %.tex | bibtex %"',
    lualatex: "lualatex=lualatex",
    latexmk: 'latexmk="latexmk -pdf -silent -synctex=1 %"',
  };
  const texstudio = (lines: typeof TEXSTUDIO) => importTexstudio(["[texmaker]", ...Object.values(lines).map((line) => `Tools\\Commands\\${line}`)].join("\n"), []).map(brief);

  it("come from TeXstudio without the program, the next command and an untouched latexmk", () => {
    expect(texstudio(TEXSTUDIO)).toEqual([
      ["pdflatex", "-synctex=1 -interaction=nonstopmode %.tex"],
      ["xelatex", "--shell-escape -8bit %.tex"],
    ]);
    const changed = { ...TEXSTUDIO, latexmk: 'latexmk="latexmk -pdf -time %"', xelatex: 'xelatex="my-xelatex -8bit %"' };
    expect(texstudio(changed).slice(1)).toEqual([["latexmk", "-pdf -time %"]]);
  });

  it("come from Texmaker, where latexmk has its own command inside", () => {
    const latexmk = (options: string) => `Tools\\Latexmk="\\"latexmk\\" ${options} %.tex"`;
    const untouched = '-e \\"$pdflatex=q/pdflatex -synctex=1 -interaction=nonstopmode/\\" -pdf';
    const read = (options: string) => importTexmaker(["[texmaker]", 'Tools\\Pdflatex="\\"pdflatex\\" -file-line-error %.tex"', latexmk(options)].join("\n")).map(brief);
    expect(read(untouched)).toEqual([["pdflatex", "-file-line-error %.tex"]]);
    expect(read(`${untouched} -time`)[1]).toEqual(["latexmk", '-e "$pdflatex=q/pdflatex -synctex=1 -interaction=nonstopmode/" -pdf -time %.tex']);
  });
});

describe("TeXstudio", () => {
  it("reads the commands a person added", () => {
    const ini = ["[texmaker]", 'Tools\\Commands\\user0="txs:///compile | makeglossaries ?m)"', "Tools\\Commands\\crop=pdfcrop ?am.pdf", "Tools\\User%20Order=user0, crop", 'Tools\\Display%20Names="Glossary build", "Crop, please"'].join("\n");
    expect(importTexstudio(ini, []).map(brief)).toEqual([
      ["Glossary build", "@recompile", "makeglossaries ${BUILD_NAME}"],
      ["Crop, please", "pdfcrop ${PDF_FILE}"],
    ]);
  });

  it("reads macro files of every type", () => {
    const macro = (rest: object) => JSON.stringify({ formatVersion: 2, name: "M", abbrev: "", trigger: "", shortcut: "", ...rest });
    const one = (rest: object) => brief(importTexstudioMacro(macro(rest))[0]);
    expect(one({ type: "Snippet", tag: ["\\frac{%<num%>}{%<den%>}%|"], trigger: "(?language:latex)ff" })).toEqual(["M", "\\\\frac{${1:${TM_SELECTED_TEXT:num}}\\}{${2:den}\\}$0", "ff"]);
    expect(one({ type: "Snippet", tag: ["\\hl{%<%>}"], shortcut: "Shift+F1" })).toEqual(["M", "\\\\hl{${1:${TM_SELECTED_TEXT}}\\}", "Shift-F1"]);
    expect(one({ type: "Snippet", tag: ["\\href{%<url%>}{%<text%:cutInsert%>}"] })).toEqual(["M", "\\\\href{${1:url}\\}{${2:${TM_SELECTED_TEXT:text}}\\}"]);
    expect(one({ type: "Snippet", tag: ["\\emph{%|}"], shortcut: "Ctrl+K, E" })).toEqual(["M", "\\\\emph{${0:${TM_SELECTED_TEXT}}\\}"]);
    expect(one({ type: "Snippet", tag: ["%<a%:id:1%> %<a%:id:1,mirror%> 5%% %(Images (*.png)%)"], trigger: "[a-z]+" })).toEqual(["M", "${1:${TM_SELECTED_TEXT:a}} $1 5% ${2@file}"]);
    expect(one({ type: "Environment", tag: ["theorem"] })).toEqual(["M", "\\\\begin{theorem\\}\n${0:${TM_SELECTED_TEXT}}\n\\\\end{theorem\\}"]);
    expect(one({ type: "Script", tag: ["app.fileSave()"] })).toEqual(["M", "skipped"]);
    expect(one({ type: "AIQuery", tag: ["Shorten this"], shortcut: "Ctrl+Alt+S" })).toEqual(["M", "assistant", "Mod-Alt-s"]);
    expect(importTexstudioMacro("not json")).toEqual([]);
  });
});

describe("LaTeX Workshop", () => {
  it("turns recipes into actions", () => {
    const settings = {
      "latex-workshop.latex.tools": [
        { name: "pdf", command: "pdflatex", args: ["-synctex=1", "%DOC%"] },
        { name: "clean up", command: "node", args: ["my script.js", "%DIR%"] },
      ],
      "latex-workshop.latex.recipes": [{ name: "Full", tools: ["pdf", "bibtex", "pdf", "pdf", "clean up"] }, { name: "Empty", tools: [] }],
    };
    expect(importWorkshop(settings).map(brief)).toEqual([["Full", "@recompile", "bibtex ${BUILD_NAME}", "@recompile", 'node "my script.js" ${PROJECT_FOLDER}'], ["Empty", "skipped"]]);
    expect(importWorkshop(null)).toEqual([]);
  });
});
