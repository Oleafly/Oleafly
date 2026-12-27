import { describe, expect, it } from "vitest";
import { parseBody, serializeBody } from "./body";
import { bodyForSelection, bodyHasFields, bodyWithoutSelection, findWrapping, wrapAffixes } from "./wrap";

const nodes = (body: string) => parseBody(body).nodes;
const filled = (body: string) => {
  const result = bodyForSelection(nodes(body));
  return result && serializeBody(result);
};

describe("bodyForSelection", () => {
  it.each([
    ["\\hl{$SELECTION}", "\\hl{${SELECTION}}"],
    ["\\section{$1}", "\\section{${1:${SELECTION}}}"],
    ["\\section{${1:Title}}\\label{sec:${1/slug}}", "\\section{${1:${SELECTION:Title}}}\\label{sec:${1/slug}}"],
    ["\\textcolor{${1:red}}{$2}", "\\textcolor{${1:red}}{${2:${SELECTION}}}"],
    ["\\sqrt[${1:3}]{$2}$0", "\\sqrt[${1:3}]{${2:${SELECTION}}}$0"],
    ["\\begin{${1:center}}\n\t$0\n\\end{$1}", "\\begin{${1:center}}\n\t${0:${SELECTION}}\n\\end{$1}"],
    ["\\frac{$1}{$2}$0", "\\frac{${1:${SELECTION}}}{$2}$0"],
  ])("puts the selected text in %s", (body, expected) => {
    expect(filled(body)).toBe(expected);
  });

  it.each(["\\ldots", "\\usepackage{${1|amsmath,siunitx|}}", "width=${1:0.8}, height=${2:2cm}$0"])("has no place for it in %s", (body) => {
    expect(filled(body)).toBeNull();
  });
});

describe("bodyWithoutSelection", () => {
  it.each([
    ["\\hl{$SELECTION}", "\\hl{$1}"],
    ["\\hl{${TM_SELECTED_TEXT:text}}$0", "\\hl{${1:text}}$0"],
    ["\\textcolor{${1|red,blue|}}{$SELECTION}", "\\textcolor{${1|red,blue|}}{$2}"],
    ["$SELECTION and $SELECTION", "$1 and $1"],
    ["\\hat{${1:$SELECTION}} $SELECTION", "\\hat{${1:${SELECTION}}} $1"],
    ["${SELECTION/^/> /gm}", "${SELECTION/^/> /gm}"],
  ])("turns the empty selection in %s into a field", (body, expected) => {
    expect(serializeBody(bodyWithoutSelection(nodes(body)))).toBe(expected);
  });
});

describe("bodyHasFields", () => {
  it.each([
    ["\\hl{$SELECTION}$0", false],
    ["\\hl{${SELECTION:$1}}", true],
    ["\\textcolor{${1|red,blue|}}{$SELECTION}", true],
    ["${=selection()}", false],
    ["${=field(selection())}", true],
  ])("%s", (body, expected) => {
    expect(bodyHasFields(nodes(body))).toBe(expected);
  });
});

describe("wrapAffixes", () => {
  it.each([
    ["\\hl{$SELECTION}", [{ before: "\\hl{", after: "}" }]],
    ["**${1:$SELECTION}**$0", [{ before: "**", after: "**" }]],
    ["> $SELECTION", [{ before: "> ", after: "" }]],
    ["\\textcolor{${1|red,blue|}}{$SELECTION}", [{ before: "\\textcolor{red}{", after: "}" }, { before: "\\textcolor{blue}{", after: "}" }]],
  ])("reads what %s puts around the text", (body, expected) => {
    expect(wrapAffixes(nodes(body))).toEqual(expected);
  });

  it.each(["\\ldots", "$SELECTION", " $SELECTION ", "\\href{$1}{$SELECTION}", "$SELECTION-$SELECTION", "\\begin{center}\n$SELECTION\n\\end{center}", "${SELECTION/a/b/}", "${1|a,b,c,d,e,f,g,h,i|}${2|a,b,c,d,e,f,g,h,i|}{$SELECTION}"])(
    "leaves %s alone",
    (body) => {
      expect(wrapAffixes(nodes(body))).toBeNull();
    },
  );
});

describe("findWrapping", () => {
  const hl = [{ before: "\\hl{", after: "}" }];
  const bold = [{ before: "**", after: "**" }];
  const italic = [{ before: "*", after: "*" }];

  it("finds it around the text and in the text", () => {
    expect(findWrapping("word", "a \\hl{", "} b", hl)?.outside).toBe(true);
    expect(findWrapping("\\hl{word}", "a ", " b", hl)?.outside).toBe(false);
    expect(findWrapping("", "\\hl{", "}", hl)?.outside).toBe(true);
    expect(findWrapping("a \\frac{1}{2} b", "\\hl{", "}", hl)?.outside).toBe(true);
  });

  it("does not take two wrapped pieces for one", () => {
    expect(findWrapping("\\hl{a} and \\hl{b}", "", "", hl)).toBeNull();
    expect(findWrapping("**a** and **b**", "", "", bold)).toBeNull();
    expect(findWrapping("a} and \\hl{b", "\\hl{", "}", hl)).toBeNull();
  });

  it("skips escaped brackets and a line break in front of a word", () => {
    expect(findWrapping("a \\} b", "\\hl{", "}", hl)?.outside).toBe(true);
    expect(findWrapping("word", "\\\\hl{", "}", hl)).toBeNull();
    expect(findWrapping("word", "\\\\\\hl{", "}", hl)?.outside).toBe(true);
  });

  it("reads a long run of backslashes once", () => {
    const run = "\\".repeat(200_000);
    expect(findWrapping("word", `${run}x\\hl{`, "}", hl)?.outside).toBe(true);
    expect(findWrapping("word", `${run}\\hl{`, "}", hl)?.outside).toBe(true);
  });

  it("tells bold from italics by the length of the run", () => {
    expect(findWrapping("word", "**", "**", italic)).toBeNull();
    expect(findWrapping("**word**", "", "", italic)).toBeNull();
    expect(findWrapping("word", "*", "*", bold)).toBeNull();
    expect(findWrapping("word", "***", "***", italic)?.outside).toBe(true);
    expect(findWrapping("word", "***", "***", bold)?.outside).toBe(true);
    expect(findWrapping("x", "$$", "$$", [{ before: "$", after: "$" }])).toBeNull();
  });
});
