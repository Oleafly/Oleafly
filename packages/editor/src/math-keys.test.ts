// @vitest-environment jsdom
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import {
  type MathKeysLanguage,
  type MathKeysOptions,
  leaveMathCells,
  mathKeys,
  nextMathCell,
  nextMathRow,
  previousMathCell,
  tabOutOfMath,
} from "./math-keys";
import { markdownLanguage } from "./markdown";

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function editor(text: string, language: MathKeysLanguage = "latex", options: Partial<MathKeysOptions> = {}): EditorView {
  const at = text.indexOf("|");
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: text.slice(0, at) + text.slice(at + 1),
      selection: { anchor: at },
      extensions: [
        history(),
        language === "markdown" ? markdownLanguage() : [],
        mathKeys({ language, tabOut: true, cells: true, growBrackets: true, ...options }),
      ],
    }),
  });
  views.push(view);
  return view;
}

function shown(view: EditorView): string {
  const { head } = view.state.selection.main;
  const text = view.state.doc.toString();
  return `${text.slice(0, head)}|${text.slice(head)}`;
}

function run(command: (view: EditorView) => boolean, text: string, language: MathKeysLanguage = "latex"): string | false {
  const view = editor(text, language);
  return command(view) && shown(view);
}

async function type(view: EditorView, text: string): Promise<string> {
  for (const character of text) {
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: character },
      selection: { anchor: from + character.length },
      userEvent: "input.type",
    });
    await Promise.resolve();
  }
  return shown(view);
}

describe("Tab out of math", () => {
  it.each([
    ["past the closing brace", "$x^{2|}+1$", "$x^{2}|+1$"],
    ["past a nested group that is still open", "$\\frac{a|}{b}$", "$\\frac{a}|{b}$"],
    ["over balanced groups ahead", "$(a| + f(x))$", "$(a + f(x))|$"],
    ["past a sized delimiter", "$\\left( a| \\right) b$", "$\\left( a \\right)| b$"],
    ["past a named delimiter", "$\\left\\langle a| \\right\\rangle b$", "$\\left\\langle a \\right\\rangle| b$"],
    ["past a delimiter with a name of its own", "$\\langle a| \\rangle b$", "$\\langle a \\rangle| b$"],
    ["over a pair with a name ahead", "$(a| + \\lfloor x \\rfloor)$", "$(a + \\lfloor x \\rfloor)|$"],
    ["over an escaped pair and spacing ahead", "$(a| \\, \\{b\\})$", "$(a \\, \\{b\\})|$"],
    ["over an environment ahead", "$(a| + \\begin{matrix} (x) \\end{matrix})$", "$(a + \\begin{matrix} (x) \\end{matrix})|$"],
    ["past an escaped brace", "$\\{a|\\} b$", "$\\{a\\}| b$"],
    ["out of inline math", "$a + b|$ end", "$a + b$| end"],
    ["out of \\( \\)", "\\(a|\\) end", "\\(a\\)| end"],
    ["out of display math", "$$a|$$ end", "$$a$$| end"],
    ["out of an environment at its end", "\\begin{equation}\n  a|\n\\end{equation}\nend", "\\begin{equation}\n  a\n\\end{equation}|\nend"],
    ["out of a half-open interval", "$[0, 1|) x$", "$[0, 1)| x$"],
    ["past a brace in text", "\\emph{word|} next", "\\emph{word}| next"],
  ])("%s", (_name, before, after) => {
    expect(run(tabOutOfMath, before)).toBe(after);
  });

  it.each([
    ["in the indentation", "\\begin{equation}\n|  a\n\\end{equation}"],
    ["in the middle of plain text", "some| text"],
    ["before more math in an environment", "\\begin{equation}\n  a| + b\n\\end{equation}"],
    ["at a blank line", "$a|\n\nb$"],
  ])("leaves Tab alone %s", (_name, before) => {
    expect(run(tabOutOfMath, before)).toBe(false);
  });

  it("works in Typst and Markdown math", () => {
    expect(run(tabOutOfMath, "$ frac(a|, b) $", "typst")).toBe("$ frac(a, b)| $");
    expect(run(tabOutOfMath, "word $a^{2|}$ end", "markdown")).toBe("word $a^{2}|$ end");
    expect(run(tabOutOfMath, "a [link|](url)", "markdown")).toBe(false);
  });
});

describe("cells in matrices and aligned equations", () => {
  const matrix = (body: string) => `\\begin{pmatrix}${body}\\end{pmatrix}`;

  it("adds a cell, then moves through the cells that are there", () => {
    expect(run(nextMathCell, matrix(" a| "))).toBe(matrix(" a & | "));
    expect(run(nextMathCell, matrix(" a| & b "))).toBe(matrix(" a & |b "));
    expect(run(previousMathCell, matrix(" a & b| "))).toBe(matrix(" a| & b "));
    expect(run(previousMathCell, matrix(" a| "))).toBe(false);
  });

  it("starts a row on the same line or the next one", () => {
    expect(run(nextMathRow, matrix(" a & b| "))).toBe(matrix(" a & b \\\\ | "));
    expect(run(nextMathRow, "\\begin{align}\n  a &= b|\n\\end{align}")).toBe(
      "\\begin{align}\n  a &= b \\\\\n  |\n\\end{align}",
    );
  });

  it("leaves from an empty cell or an empty row, and takes the leftovers away", () => {
    expect(run(nextMathCell, matrix(" a & b & | "))).toBe(`${matrix(" a & b ")}|`);
    expect(run(nextMathRow, "\\begin{align}\n  a &= b \\\\\n  |\n\\end{align}")).toBe("\\begin{align}\n  a &= b\n\\end{align}|");
    expect(run(leaveMathCells, "\\begin{align}\n  a &= b \\\\\n  |\n\\end{align} x")).toBe("\\begin{align}\n  a &= b\n\\end{align}| x");
    expect(run(leaveMathCells, matrix(" a| & b "))).toBe(`${matrix(" a & b ")}|`);
  });

  it("knows a break with a length, nested groups and nested matrices", () => {
    expect(run(nextMathCell, matrix(" a \\\\[2pt] b| "))).toBe(matrix(" a \\\\[2pt] b & | "));
    expect(run(nextMathCell, matrix(" \\frac{a|}{b} "))).toBe(false);
    expect(run(nextMathCell, matrix(" \\begin{matrix} x & y \\end{matrix}| "))).toBe(
      matrix(" \\begin{matrix} x & y \\end{matrix} & | "),
    );
    expect(run(nextMathCell, "\\begin{array}{c|c} a \\end{array}".replace("c|c", "cc").replace(" a ", " a| "))).toBe(
      "\\begin{array}{cc} a & | \\end{array}",
    );
  });

  it.each([
    ["text", "a| b"],
    ["an equation without cells", "\\begin{equation}\n  a|\n\\end{equation}"],
    ["a finished environment", `${matrix(" a ")} b|`],
    ["a comment", "\\begin{align}\n  a % b|\n\\end{align}"],
    ["the middle of a cell", matrix(" a| + b ")],
  ])("does nothing in %s", (_name, before) => {
    expect(run(nextMathCell, before)).toBe(false);
  });

  it("leaves Enter alone where a new row makes no sense", () => {
    expect(run(nextMathRow, "\\begin{align}|\n  a\n\\end{align}")).toBe(false);
    expect(run(nextMathRow, "\\begin{align}\n  a| &= b\n\\end{align}")).toBe(false);
    expect(run(nextMathRow, "\\begin{align}\n  a &= b| \\\\\n  c\n\\end{align}")).toBe(false);
    expect(run(nextMathCell, "\\begin{gather}\n  a|\n\\end{gather}")).toBe(false);
    expect(run(nextMathRow, "\\begin{gather}\n  a|\n\\end{gather}")).toBe("\\begin{gather}\n  a \\\\\n  |\n\\end{gather}");
  });

  it("binds Enter and Shift+Enter only when it is on", () => {
    const text = matrix(" a| ");
    const press = (view: EditorView, shiftKey: boolean) =>
      runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Enter", shiftKey }), "editor");
    const on = editor(text);
    expect(press(on, false)).toBe(true);
    expect(press(on, true)).toBe(true);
    expect(shown(on)).toBe(`${matrix(" a ")}|`);
    expect(press(editor(text, "latex", { cells: false }), false)).toBe(false);
  });
});

describe("brackets that grow", () => {
  it("grows a pair around a fraction, and one undo takes only that back", async () => {
    const view = editor("$(\\frac|)$");
    view.dispatch({ changes: { from: 7, insert: "{}" }, selection: { anchor: 8 }, userEvent: "input.type" });
    await Promise.resolve();
    expect(shown(view)).toBe("$\\left(\\frac{|}\\right)$");
    undo(view);
    expect(shown(view)).toBe("$(\\frac{|})$");
    expect(await type(view, "a")).toBe("$(\\frac{a|})$");
  });

  it("grows when the closing bracket is typed", async () => {
    expect(await type(editor("$[\\sum_i x_i|$"), "]")).toBe("$\\left[\\sum_i x_i\\right]|$");
    expect(await type(editor("$\\{\\int f|$"), "\\}")).toBe("$\\left\\{\\int f\\right\\}|$");
  });

  it.each([
    ["short content", "$(a|$", ")", "$(a)|$"],
    ["a bracket that is already sized", "$\\bigl(\\frac{a}{b}|$", "\\bigr)", "$\\bigl(\\frac{a}{b}\\bigr)|$"],
    ["an optional argument", "$\\sqrt[\\frac{1}{2}|$", "]", "$\\sqrt[\\frac{1}{2}]|$"],
    ["a pair split over cells", "$\\begin{aligned} (\\frac{a}{b} & c|\\end{aligned}$", ")", "$\\begin{aligned} (\\frac{a}{b} & c)|\\end{aligned}$"],
    ["plain text", "(\\frac|", ")", "(\\frac)|"],
  ])("leaves %s as typed", async (_name, before, typed, after) => {
    expect(await type(editor(before), typed)).toBe(after);
  });

  it("grows in Markdown too, from the dollar that opened the math", async () => {
    expect(await type(editor("costs \\$5, $(|)$", "markdown"), "\\sum_")).toBe("costs \\$5, $\\left(\\sum_|\\right)$");
    expect(await type(editor("no math (|)", "markdown"), "\\sum_")).toBe("no math (\\sum_|)");
  });

  it("skips a spacing with a length, a closed group and an unmatched bracket", async () => {
    expect(await type(editor("$x \\\\[2pt] {(a} (|)$"), "\\sum_")).toBe("$x \\\\[2pt] {(a} \\left(\\sum_|\\right)$");
    expect(await type(editor("$a) + (|)$"), "\\sum_")).toBe("$a) + \\left(\\sum_|\\right)$");
  });

  it("leaves text that is pasted alone", () => {
    const view = editor("$(|)$");
    view.dispatch({ changes: { from: 2, insert: "\\frac{a}{b}" }, userEvent: "input.paste" });
    expect(view.state.doc.toString()).toBe("$(\\frac{a}{b})$");
  });

  it("can be off", async () => {
    expect(await type(editor("$(|)$", "latex", { growBrackets: false }), "\\frac{")).toBe("$(\\frac{|)$");
  });
});
