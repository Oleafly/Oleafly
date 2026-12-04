// @vitest-environment jsdom

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionStatus,
  pickedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, undo } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import {
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { latexLanguage } from "./latex";
import {
  latexDelimiterCompletionApply,
  latexPairInputHandler,
  latexPairKeymap,
} from "./latex-pairs";
import { latexScriptGroups } from "./latex-scripts";
import { templateApply } from "./snippets/template";
import { stubRangeGeometry } from "./test-geometry";
import { loadTypstParser, typstLanguage } from "./typst";
import { typstEditing } from "./typst-editing";
import { typstScriptGroups } from "./typst-scripts";

stubRangeGeometry();

beforeAll(async () => {
  await loadTypstParser();
});

const views: EditorView[] = [];

afterEach(() => {
  while (views.length > 0) views.pop()?.destroy();
  document.body.replaceChildren();
});

type Engine = "latex" | "typst";

function engineExtensions(engine: Engine, scripts: boolean): Extension[] {
  if (engine === "typst") {
    return [
      typstLanguage(),
      scripts ? typstScriptGroups() : [],
      typstEditing({ math: true, wrap: true }),
    ];
  }
  return [
    latexLanguage(),
    scripts ? latexScriptGroups() : [],
    latexPairInputHandler({ math: true, brackets: true }),
    keymap.of(latexPairKeymap),
  ];
}

const readOnly = new Compartment();

function editor(
  markedDoc: string,
  engine: Engine = "latex",
  scripts = true,
  extra: Extension[] = [],
): EditorView {
  const cursors: number[] = [];
  let doc = "";
  for (const character of markedDoc) {
    if (character === "|") cursors.push(doc.length);
    else doc += character;
  }
  const parent = document.createElement("div");
  document.body.append(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(
        cursors.map((at) => EditorSelection.cursor(at)),
      ),
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        history(),
        indentUnit.of("  "),
        readOnly.of(EditorState.readOnly.of(false)),
        closeBrackets(),
        ...engineExtensions(engine, scripts),
        ...extra,
        keymap.of([...closeBracketsKeymap, ...defaultKeymap]),
      ],
    }),
  });
  views.push(view);
  return view;
}

function marked(view: EditorView): string {
  const heads = view.state.selection.ranges
    .map((range) => range.head)
    .sort((a, b) => a - b);
  let out = "";
  let last = 0;
  for (const head of heads) {
    out += `${view.state.sliceDoc(last, head)}|`;
    last = head;
  }
  return out + view.state.sliceDoc(last);
}

function input(view: EditorView, text: string): void {
  const { from, to } = view.state.selection.main;
  const insert = () =>
    view.state.update(view.state.replaceSelection(text), {
      userEvent: "input.type",
    });
  const handled = view.state
    .facet(EditorView.inputHandler)
    .some((handler) => handler(view, from, to, text, insert));
  if (!handled) view.dispatch(insert());
}

function type(view: EditorView, text: string): EditorView {
  for (const character of text) input(view, character);
  return view;
}

function typed(markedDoc: string, text: string, engine: Engine = "latex"): string {
  return marked(type(editor(markedDoc, engine), text));
}

function withOperators(markedDoc: string, engine: Engine = "latex"): EditorView {
  const groups = engine === "typst" ? typstScriptGroups(true) : latexScriptGroups(true);
  return editor(markedDoc, engine, false, [groups]);
}

function typedWithOperators(markedDoc: string, text: string, engine: Engine = "latex"): string {
  return marked(type(withOperators(markedDoc, engine), text));
}

function press(view: EditorView, key: string): EditorView {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  return view;
}

describe("LaTeX script groups", () => {
  it.each([
    ["x^", "10", "$x^{10|}$"],
    ["x_", "ij", "$x_{ij|}$"],
    ["x_", "ijk", "$x_{ijk|}$"],
    ["x^", "-1", "$x^{-1|}$"],
    ["x^", "-10", "$x^{-10|}$"],
    ["e^", "-x", "$e^{-x|}$"],
    ["x_", "i1", "$x_{i1|}$"],
    ["\\alpha_", "ij", "$\\alpha_{ij|}$"],
    ["{}^", "14", "${}^{14|}$"],
  ])("groups %s%s as it is typed", (before, text, expected) => {
    expect(typed(`$${before}|$`, text)).toBe(expected);
  });

  it.each([
    ["x^", "2y", "$x^2y|$"],
    ["x^", "12y", "$x^{12}y|$"],
    ["x^", "ab + c", "$x^{ab} + c|$"],
    ["x^", "2+1", "$x^2+1|$"],
    ["x_", "1,x_2", "$x_1,x_2|$"],
    ["x^", "a\\cdot", "$x^a\\cdot|$"],
    ["x^", "ab\\cdot", "$x^{ab}\\cdot|$"],
    ["x^", "1.5", "$x^1.5|$"],
    ["X^", "TX", "$X^TX|$"],
    ["A^", "HA", "$A^HA|$"],
    ["x_", "T1", "$x_{T1|}$"],
  ])("ends the group where %s%s stops being one script", (before, text, expected) => {
    expect(typed(`$${before}|$`, text)).toBe(expected);
  });

  it("splits a letter group when the same script follows it", () => {
    expect(typed("$|$", "x_iy_i")).toBe("$x_iy_i|$");
    expect(typed("$|$", "a^nb^n")).toBe("$a^nb^n|$");
    expect(typed("$|$", "x_ijk_l")).toBe("$x_{ij}k_l|$");
  });

  it("splits when the base already has the other script", () => {
    expect(typed("$|$", "\\sum_{i=1}^nx_i")).toBe("$\\sum_{i=1}^nx_i|$");
    expect(typed("$|$", "x_i^ab_")).toBe("$x_i^ab_|$");
    expect(typed("$|$", "\\alpha_i^ab_")).toBe("$\\alpha_i^ab_|$");
  });

  it("keeps the group when the other script is new to the base", () => {
    expect(typed("$|$", "x_ij^2")).toBe("$x_{ij}^2|$");
    expect(typed("$|$", "\\alpha^ab_")).toBe("$\\alpha^{ab}_|$");
  });

  it("finds the base behind a braced, escaped or numeric script", () => {
    expect(typed("$x_{i{j}}^|$", "ab_")).toBe("$x_{i{j}}^ab_|$");
    expect(typed("$x_{\\}}^|$", "ab_")).toBe("$x_{\\}}^ab_|$");
    expect(typed("$x_1^|$", "ab_")).toBe("$x_1^ab_|$");
    expect(typed("$}^|$", "ab_")).toBe("$}^{ab}_|$");
    expect(typed("$\\_^|$", "ab_")).toBe("$\\_^{ab}_|$");
  });

  it("keeps a number group when another script follows", () => {
    expect(typed("$|$", "x_12_")).toBe("$x_{12}_|$");
    expect(typed("$|$", "x_i1_")).toBe("$x_{i1}_|$");
  });

  it("steps over the closing brace", () => {
    const view = type(editor("$x^|$"), "ab}");
    expect(marked(view)).toBe("$x^{ab}|$");
    expect(marked(type(view, "c"))).toBe("$x^{ab}c|$");
  });

  it.each([
    ["\\frac{a^(0)}{2}", "$\\frac{a^{(0)}}{2}|$"],
    ["\\frac{x^10}{2}", "$\\frac{x^{10}}{2}|$"],
    ["\\sqrt{e^-x}", "$\\sqrt{e^{-x}}|$"],
    ["\\frac{x_\\mathrm{max}}{2}", "$\\frac{x_{\\mathrm{max}}}{2}|$"],
  ])("lets } close the argument around a group in %s", (text, expected) => {
    expect(typed("$|$", text)).toBe(expected);
  });

  it("types the closing brace an unclosed argument still needs", () => {
    expect(typed("$\\frac{|$", "x^10}{2}")).toBe("$\\frac{x^{10}}{2}|$");
  });

  it("only leaves the group when the argument closes further on", () => {
    expect(typed("$\\frac{x^1| + 1}{2}$", "0}")).toBe("$\\frac{x^{10}| + 1}{2}$");
  });

  it("hands the next character to the other typing rules after leaving", () => {
    expect(typed("$|$", "x^ab(")).toBe("$x^{ab}(|)$");
    expect(typed("$|$", "x^ab$")).toBe("$x^{ab}$|");
    expect(typed("$|$", "\\left(x^ab)")).toBe("$\\left(x^{ab}\\right)|$");
  });

  it("removes the braces when Backspace leaves one character", () => {
    const view = type(editor("$x^|$"), "ab");
    press(view, "Backspace");
    expect(marked(view)).toBe("$x^a|$");
    expect(marked(type(view, "c"))).toBe("$x^{ac|}$");
    expect(marked(press(editor("$x^-|$"), "Backspace"))).toBe("$x^|$");
  });

  it("keeps the braces while Backspace leaves two or more characters", () => {
    const view = type(editor("$x^|$"), "abc");
    press(view, "Backspace");
    expect(marked(view)).toBe("$x^{ab|}$");
    expect(marked(type(view, " "))).toBe("$x^{ab} |$");
  });

  it("undoes the braces on their own", () => {
    const view = type(editor("$x^|$"), "ab");
    undo(view);
    expect(marked(view)).toBe("$x^ab|$");
  });

  it("leaves the group before a new line", () => {
    const view = type(editor("\\[\n  x^|\n\\]"), "ab");
    press(view, "Enter");
    expect(view.state.doc.toString()).toBe("\\[\n  x^{ab}\n  \n\\]");
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(3);
  });

  it("lets Enter through untouched outside a group", () => {
    const view = editor("\\[\n  x|\n\\]");
    press(view, "Enter");
    expect(view.state.doc.lines).toBe(4);
  });

  it("forgets the group once the caret moves away", () => {
    const view = type(editor("$x^|$"), "ab");
    view.dispatch({ selection: { anchor: 1 } });
    view.dispatch({ selection: { anchor: 6 } });
    expect(marked(type(view, " "))).toBe("$x^{ab |}$");
  });

  it.each([
    ["a bad first character", { from: 4, to: 5, insert: "*" }, "$x^{*b |}$"],
    ["a bad later character", { from: 5, insert: "*" }, "$x^{a*b |}$"],
    ["one character left", { from: 5, to: 6 }, "$x^{a |}$"],
    ["a changed opening brace", { from: 3, to: 4, insert: "[" }, "$x^[ab |}$"],
  ])("stops tracking a group edited to %s", (_name, changes, expected) => {
    const view = type(editor("$x^|$"), "ab");
    view.dispatch({ changes });
    expect(marked(type(view, " "))).toBe(expected);
  });

  it("types plainly while a second caret sits inside the group", () => {
    const view = type(editor("$x^|$"), "ab");
    view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.cursor(5),
        EditorSelection.cursor(6),
      ]),
    });
    expect(marked(type(view, " "))).toBe("$x^{a |b |}$");
  });

  it("types plainly while another range is selected", () => {
    const view = type(editor("$x^|$ yy"), "ab");
    view.dispatch({
      selection: EditorSelection.create([
        EditorSelection.cursor(6),
        EditorSelection.range(9, 11),
      ]),
    });
    expect(marked(type(view, " "))).toBe("$x^{ab |}$  |");
  });

  it("groups at every caret and leaves every group", () => {
    const view = type(editor("$x^|$ and $y_|$"), "ab");
    expect(marked(view)).toBe("$x^{ab|}$ and $y_{ab|}$");
    expect(marked(type(view, "="))).toBe("$x^{ab}=|$ and $y_{ab}=|$");
  });

  it("declines when one caret cannot start a group", () => {
    expect(typed("$x^|$ and $y|$", "ab")).toBe("$x^ab|$ and $yab|$");
  });

  it.each([
    ["outside math", "x^|", "ab", "x^ab|"],
    ["in a comment", "% $x^|$", "ab", "% $x^ab|$"],
    ["after an escaped underscore", "$a\\_|$", "bc", "$a\\_bc|$"],
    ["after a doubled caret", "$x^^|$", "ab", "$x^^ab|$"],
    ["against a following word", "$x^a|b$", "c", "$x^ac|b$"],
    ["after a non-script character", "$x^*|$", "ab", "$x^*ab|$"],
    ["at the very start", "|", "ab", "ab|"],
  ])("does nothing %s", (_name, doc, text, expected) => {
    expect(typed(doc, text)).toBe(expected);
  });

  it.each([
    ["\\label", "\\begin{equation}\n  \\label{eq_|}\n\\end{equation}", "ab", "\\begin{equation}\n  \\label{eq_ab|}\n\\end{equation}"],
    ["\\text", "$\\text{a_|}$", "bc", "$\\text{a_bc|}$"],
    ["\\tag*", "\\[ x \\tag*{a_|} \\]", "bc", "\\[ x \\tag*{a_bc|} \\]"],
    ["\\eqref", "$\\eqref{eq_|}$", "ab", "$\\eqref{eq_ab|}$"],
  ])("leaves the argument of %s alone", (_name, doc, text, expected) => {
    expect(typed(doc, text)).toBe(expected);
  });

  it.each([
    ["\\mathrm", "$\\mathrm{x_|}$", "ab", "$\\mathrm{x_{ab|}}$"],
    ["a bare group", "${x_|}$", "ab", "${x_{ab|}}$"],
    ["a closed text argument", "$\\text{a} x_|$", "ab", "$\\text{a} x_{ab|}$"],
    ["\\textcolor's second argument", "$\\textcolor{red}{x_|}$", "ab", "$\\textcolor{red}{x_{ab|}}$"],
    ["inline math inside \\text", "\\[ \\text{if $x_|$} \\]", "ab", "\\[ \\text{if $x_{ab|}$} \\]"],
    ["a text argument holding an escaped brace", "$\\text{\\{} x_|$", "ab", "$\\text{\\{} x_{ab|}$"],
  ])("groups inside %s", (_name, doc, text, expected) => {
    expect(typed(doc, text)).toBe(expected);
  });

  it("leaves keys alone in a read-only editor and in Vim normal mode", () => {
    const view = type(editor("$x^|$"), "ab");
    view.dispatch({
      effects: readOnly.reconfigure(EditorState.readOnly.of(true)),
    });
    press(view, "Backspace");
    press(view, "Enter");
    expect(marked(view)).toBe("$x^{ab|}$");
    view.dispatch({
      effects: readOnly.reconfigure(EditorState.readOnly.of(false)),
    });
    (view as unknown as { cm: unknown }).cm = {
      state: { vim: { insertMode: false } },
    };
    press(view, "Backspace");
    expect(view.state.doc.toString()).toBe("$x^{a}$");
  });

  it("ignores input that lands away from the caret", () => {
    const view = type(editor("$x^|$"), "a");
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((handler) =>
        handler(view, 0, 0, "b", () => view.state.update({})),
      );
    expect(handled).toBe(false);
  });

  it("lets Enter accept an open completion", async () => {
    const view = editor("$x^|$", "latex", true, [
      autocompletion({
        interactionDelay: 0,
        override: [
          (context) => ({ from: context.pos, options: [{ label: "zz" }] }),
        ],
      }),
    ]);
    type(view, "ab");
    startCompletion(view);
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe("active");
    });
    press(view, "Enter");
    expect(marked(view)).toBe("$x^{abzz|}$");
  });

  it("ignores pasted text and the switch being off", () => {
    const view = editor("$x^|$");
    input(view, "ab");
    expect(marked(view)).toBe("$x^ab|$");
    expect(marked(type(editor("$x^|$", "latex", false), "ab"))).toBe("$x^ab|$");
  });

  it.each([
    ["a^", "(0)", "$a^{(0)|}$"],
    ["a^", "(0) ", "$a^{(0)} |$"],
    ["a^", "(0)$", "$a^{(0)}$|"],
    ["a^", "(0)}", "$a^{(0)}|$"],
    ["a^", "(n)", "$a^{(n)|}$"],
    ["a^", "(k+1)", "$a^{(k+1)|}$"],
    ["a^", "(0,1)", "$a^{(0,1)|}$"],
    ["x_", "(i)", "$x_{(i)|}$"],
    ["f^", "[n]", "$f^{[n]|}$"],
    ["W^", "[l] ", "$W^{[l]} |$"],
    ["x_", "[k-1]", "$x_{[k-1]|}$"],
    ["e^", "-(x+y)", "$e^{-(x+y)|}$"],
    ["e^", "+(a+b)", "$e^{+(a+b)|}$"],
    ["e^", "((x+y)/2)", "$e^{((x+y)/2)|}$"],
    ["a^", "([0])", "$a^{([0])|}$"],
    ["a^", "\\left(0)", "$a^{\\left(0\\right)|}$"],
    ["a^", "\\left(\\alpha) ", "$a^{\\left(\\alpha\\right)} |$"],
    ["a^", "\\left(\\left(0)) ", "$a^{\\left(\\left(0\\right)\\right)} |$"],
    ["a^", "\\bigl[k]", "$a^{\\bigl[k\\bigr]|}$"],
    ["a^", "\\left\\{0}", "$a^{\\left\\{0\\right\\}|}$"],
    ["a_i^", "(0) + b", "$a_i^{(0)} + b|$"],
    ["f^", "(n)(x)", "$f^{(n)}(x)|$"],
    ["W^", "(l)x", "$W^{(l)}x|$"],
    ["a^", "(0)+a^(1)", "$a^{(0)}+a^{(1)|}$"],
    ["a^", "(0)/2", "$a^{(0)}/2|$"],
    ["e^", "-(x-\\mu)^2", "$e^{-(x-\\mu)^2|}$"],
  ])("groups parenthesized and bracketed script %s%s", (before, text, expected) => {
    expect(typed(`$${before}|$`, text)).toBe(expected);
  });

  it.each([
    ["e^", "x+y", "$e^x+y|$"],
    ["x^", "n+1", "$x^n+1|$"],
    ["x^", "n+1=0", "$x^n+1=0|$"],
    ["2^", "n-1", "$2^n-1|$"],
    ["x_", "i+1", "$x_i+1|$"],
    ["x^", "1/2", "$x^1/2|$"],
    ["a_", "n/2", "$a_n/2|$"],
    ["x_", "i,j", "$x_i,j|$"],
    ["x_", "1:n", "$x_1:n|$"],
    ["x^", "\\alpha+1", "$x^\\alpha+1|$"],
    ["e^", "xy+z", "$e^{xy}+z|$"],
    ["e^", "-x+1", "$e^{-x}+1|$"],
    ["e^", "-t/2", "$e^{-t}/2|$"],
    ["e^", "-x^2/2", "$e^{-x^2}/2|$"],
    ["e^", "-\\alpha+1", "$e^{-\\alpha}+1|$"],
    ["e^", "(x+y)/2", "$e^{(x+y)}/2|$"],
    ["x^", "(k+1)_i+1", "$x^{(k+1)}_i+1|$"],
  ])("leaves an operator after %s%s outside the script", (before, text, expected) => {
    expect(typed(`$${before}|$`, text)).toBe(expected);
  });

  it.each([
    ["e^", "-x^2", "$e^{-x^2|}$"],
    ["e^", "-x^{2n} ", "$e^{-x^{2n}} |$"],
    ["x^", "**", "$x^{**|}$"],
  ])("keeps a nested script in %s%s", (before, text, expected) => {
    expect(typed(`$${before}|$`, text)).toBe(expected);
  });

  it.each([
    ["e^", "-\\infty", "$e^{-\\infty|}$"],
    ["e^", "-\\alpha ", "$e^{-\\alpha} |$"],
    ["e^", "-\\frac{1}{2} ", "$e^{-\\frac{1}{2}} |$"],
    ["x_", "\\mathrm{max} ", "$x_{\\mathrm{max}} |$"],
    ["x_", "\\text{in} ", "$x_{\\text{in}} |$"],
    ["x^", "\\frac{1}{2} ", "$x^{\\frac{1}{2}} |$"],
    ["x^", "\\sqrt[3]{2} ", "$x^{\\sqrt[3]{2}} |$"],
    ["x^", "\\hat{a} ", "$x^{\\hat{a}} |$"],
    ["\\sum_", "i=1^n", "$\\sum_{i=1}^n|$"],
    ["\\sum_", "i=1^nx_i", "$\\sum_{i=1}^nx_i|$"],
    ["\\sum^n_", "i=1 ", "$\\sum^n_{i=1} |$"],
    ["\\sum\\limits_", "i=1 ", "$\\sum\\limits_{i=1} |$"],
    ["\\prod_", "k=0^n", "$\\prod_{k=0}^n|$"],
    ["f\\rvert_", "x=0 ", "$f\\rvert_{x=0} |$"],
    ["\\lim_", "n\\to\\infty ", "$\\lim_{n\\to\\infty} |$"],
    ["\\lim_", "x\\to 0 ", "$\\lim_{x\\to 0} |$"],
    ["\\lim_", "n\\to-\\infty ", "$\\lim_{n\\to-\\infty} |$"],
    ["\\sum_", "i\\in S ", "$\\sum_{i\\in S} |$"],
    ["\\sum_", "i\\le n ", "$\\sum_{i\\le n} |$"],
    ["\\sum_", "i,j ", "$\\sum_{i,j} |$"],
    ["\\sum_", "\\alpha,\\beta ", "$\\sum_{\\alpha,\\beta} |$"],
    ["\\sum_", "k=-n^n", "$\\sum_{k=-n}^n|$"],
    ["\\sum_", "i=1, ", "$\\sum_{i=1}, |$"],
    ["\\max_", "x\\in X ", "$\\max_{x\\in X} |$"],
  ])("groups command and big-operator script %s%s", (before, text, expected) => {
    expect(typed(`$${before}|$`, text)).toBe(expected);
  });

  it.each([
    ["$|$", "e^x + y", "$e^x + y|$"],
    ["$|$", "x^2-1", "$x^2-1|$"],
    ["$|$", "x^2+y^2", "$x^2+y^2|$"],
    ["$|$", "x_1+x_2", "$x_1+x_2|$"],
    ["$|$", "X^T+Y", "$X^T+Y|$"],
    ["$|$", "A^H+B", "$A^H+B|$"],
    ["$|$", "X^\\top+Y", "$X^\\top+Y|$"],
    ["$|$", "x^\\prime+1", "$x^\\prime+1|$"],
    ["$|$", "f_n(x)", "$f_n(x)|$"],
    ["$|$", "f^n(x)", "$f^n(x)|$"],
    ["$|$", "x^2(x+1)", "$x^2(x+1)|$"],
    ["$|$", "x_i=0", "$x_i=0|$"],
    ["$|$", "(x^2,y)", "$(x^2,y)|$"],
    ["$|$", "f^2: X", "$f^2: X|$"],
    ["$|$", "x^10+1", "$x^{10}+1|$"],
    ["$|$", "x^-10+1", "$x^{-10}+1|$"],
    ["$|$", "x_1,x_2,x_3", "$x_1,x_2,x_3|$"],
    ["$|$", "x_i,x_j", "$x_i,x_j|$"],
    ["$|$", "a^n+b^n", "$a^n+b^n|$"],
    ["$|$", "x_i+y_i", "$x_i+y_i|$"],
    ["$|$", "x_i-x_j", "$x_i-x_j|$"],
    ["$|$", "e^x+e^-x", "$e^x+e^{-x|}$"],
    ["$|$", "e^x+y+e^z", "$e^x+y+e^z|$"],
    ["$|$", "(x_i,y)", "$(x_i,y)|$"],
    ["$|$", "a^n/b^n", "$a^n/b^n|$"],
    ["$|$", "x_i+1+y_i", "$x_i+1+y_i|$"],
    ["$|$", "e^xy+ z", "$e^{xy}+ z|$"],
    ["$|$", "\\sum_i\\infty", "$\\sum_i\\infty|$"],
    ["$a^|, b$", "(", "$a^(|, b$"],
    ["$x^|$", "{a+b}", "$x^{a+b}|$"],
  ])("avoids false positives and splits cleanly for %s + %s", (doc, text, expected) => {
    expect(typed(doc, text)).toBe(expected);
  });

  it("handles Backspace and Undo cleanly for parenthesized, limit, and command groups", () => {
    const paren = type(editor("$a^|$"), "(");
    expect(marked(paren)).toBe("$a^{(|)}$");
    undo(paren);
    expect(marked(paren)).toBe("$a^(|)$");

    const parenBs = type(editor("$a^|$"), "(0");
    press(parenBs, "Backspace");
    expect(marked(parenBs)).toBe("$a^{(|)}$");
    press(parenBs, "Backspace");
    expect(marked(parenBs)).toBe("$a^|$");

    const negParen = type(editor("$e^|$"), "-(");
    expect(marked(negParen)).toBe("$e^{-(|)}$");
    press(negParen, "Backspace");
    expect(marked(negParen)).toBe("$e^-|$");

    const cmdBs = type(editor("$x_|$"), "\\mathrm{");
    expect(marked(cmdBs)).toBe("$x_{\\mathrm{|}}$");
    press(cmdBs, "Backspace");
    expect(marked(cmdBs)).toBe("$x_\\mathrm|$");

    const limBs = type(editor("$\\lim_|$"), "n\\to 0");
    press(limBs, "Backspace");
    expect(marked(limBs)).toBe("$\\lim_{n\\to |}$");
    expect(marked(type(limBs, "\\infty "))).toBe("$\\lim_{n\\to \\infty} |$");

    const starBs = type(editor("$x^|$"), "**");
    press(starBs, "Backspace");
    expect(marked(starBs)).toBe("$x^*|$");
  });

  it("wraps command and delimiter completions inserted right after ^ or _", () => {
    const mathrmView = editor("$x_\\m|$");
    templateApply("\\mathrm{${1}}")(
      mathrmView,
      { label: "\\mathrm" },
      3,
      5,
    );
    expect(marked(mathrmView)).toBe("$x_{\\mathrm{|}}$");
    expect(marked(type(mathrmView, "max} "))).toBe("$x_{\\mathrm{max}} |$");

    const fracView = editor("$x^\\f|$");
    templateApply("\\frac{${1}}{${2}}")(
      fracView,
      { label: "\\frac" },
      3,
      5,
    );
    expect(marked(fracView)).toBe("$x^{\\frac{|}{}}$");
    undo(fracView);
    expect(marked(fracView)).toBe("$x^\\f|$");

    const leftView = editor("$a^\\l|$");
    latexDelimiterCompletionApply({
      kind: "pair",
      label: "\\left(",
      detail: "\\left( ... \\right)",
      closer: { command: "right", glyph: ")" },
    })(leftView, { label: "\\left(" }, 3, 5);
    expect(marked(leftView)).toBe("$a^{\\left(|\\right)}$");
    expect(marked(type(leftView, "0) "))).toBe("$a^{\\left(0\\right)} |$");

    const negInfView = editor("$e^-\\in|$");
    negInfView.dispatch({
      changes: { from: 4, to: 7, insert: "\\infty" },
      selection: EditorSelection.cursor(10),
      annotations: pickedCompletion.of({ label: "\\infty" }),
      userEvent: "input.complete",
    });
    expect(marked(negInfView)).toBe("$e^{-\\infty|}$");
    expect(marked(type(negInfView, " "))).toBe("$e^{-\\infty} |$");

    const alphaView = editor("$x^\\al|$");
    alphaView.dispatch({
      changes: { from: 3, to: 6, insert: "\\alpha" },
      selection: EditorSelection.cursor(9),
      annotations: pickedCompletion.of({ label: "\\alpha" }),
      userEvent: "input.complete",
    });
    expect(marked(alphaView)).toBe("$x^\\alpha|$");
  });

  it("groups parenthesized scripts across multiple carets", () => {
    const view = type(editor("$a^|$ and $b^|$"), "(0) ");
    expect(marked(view)).toBe("$a^{(0)} |$ and $b^{(0)} |$");
  });

  it("keeps grouping inside long paragraphs past 2 KB", () => {
    const prose = "Consider $a + b$ in a long paragraph without breaks. ".repeat(55);
    expect(prose.length).toBeGreaterThan(2.5 * 1024);
    expect(typed(`${prose}$a^|$`, "(0)")).toBe(`${prose}$a^{(0)|}$`);
    expect(typed(`${prose}$x^|$`, "10")).toBe(`${prose}$x^{10|}$`);
  });
});

describe("Typst script groups", () => {
  it("groups a leading sign with what follows", () => {
    expect(typed("$x^|$", "-1", "typst")).toBe("$x^(-1|)$");
    expect(typed("$x^|$", "-12 ", "typst")).toBe("$x^(-12) |$");
    expect(typed("$e^|$", "-pi)", "typst")).toBe("$e^(-pi)|$");
  });

  it.each([
    ["sum_", "i=1", "$sum_(i=1|)$"],
    ["sum_", "i=1^n", "$sum_(i=1)^n|$"],
    ["sum_", "i,j ", "$sum_(i,j) |$"],
    ["sum_", "i=1,j", "$sum_(i=1,j|)$"],
    ["e^", "-x^2", "$e^(-x^2|)$"],
  ])("groups Typst script %s%s", (before, text, expected) => {
    expect(typed(`$${before}|$`, text, "typst")).toBe(expected);
  });

  it("groups inside display math and lets ) close the call around it", () => {
    expect(typed("$ e^| $", "-x ", "typst")).toBe("$ e^(-x) | $");
    expect(typed("$ sum_| $", "i=(1) ", "typst")).toBe("$ sum_(i=(1)) | $");
    expect(typed("$|$", "f(x^-1)", "typst")).toBe("$f(x^(-1))|$");
  });

  it("groups evaluation-bar subscripts in LaTeX", () => {
    const doc = "$f|_x=$";
    const barView = new EditorView({
      parent: document.body.appendChild(document.createElement("div")),
      state: EditorState.create({
        doc,
        selection: EditorSelection.cursor(6),
        extensions: [
          history(),
          closeBrackets(),
          ...engineExtensions("latex", true),
          keymap.of([...closeBracketsKeymap, ...defaultKeymap]),
        ],
      }),
    });
    views.push(barView);
    expect(marked(type(barView, "0 "))).toBe("$f|_{x=0} |$");
  });

  it("splits and avoids false positives in Typst", () => {
    expect(typed("$|$", "x^2+1", "typst")).toBe("$x^2+1|$");
    expect(typed("$|$", "a^n+b^n", "typst")).toBe("$a^n+b^n|$");
    expect(typed("$|$", "x_i+y_i", "typst")).toBe("$x_i+y_i|$");
    expect(typed("$|$", "x_1,x_2", "typst")).toBe("$x_1,x_2|$");
    expect(typed("$|$", "a^(0)", "typst")).toBe("$a^(0)|$");
    expect(typed("$|$", "e^x+y", "typst")).toBe("$e^x+y|$");
    expect(typed("$|$", "x^n-1", "typst")).toBe("$x^n-1|$");
    expect(typed("$|$", "x^1/2", "typst")).toBe("$x^1/2|$");
    expect(typed("$|$", "x_i,j", "typst")).toBe("$x_i,j|$");
    expect(typed("$|$", "e^-x+y", "typst")).toBe("$e^(-x)+y|$");
    expect(typed("$|$", "e^-x^2/2", "typst")).toBe("$e^(-x^2)/2|$");
  });

  it("leaves numbers and names to Typst", () => {
    expect(typed("$x^|$", "10", "typst")).toBe("$x^10|$");
    expect(typed("$x_|$", "ij", "typst")).toBe("$x_ij|$");
    expect(typed("$e^|$", "pi", "typst")).toBe("$e^pi|$");
  });

  it("does nothing in markup", () => {
    expect(typed("x^|", "-1", "typst")).toBe("x^-1|");
    expect(typed("e^|", "x+y", "typst")).toBe("e^x+y|");
  });

  it("drops the parentheses with Backspace", () => {
    const view = type(editor("$x^|$", "typst"), "-1");
    press(view, "Backspace");
    expect(marked(view)).toBe("$x^-|$");

    const limit = type(editor("$sum_|$", "typst"), "i=1");
    press(limit, "Backspace");
    expect(marked(limit)).toBe("$sum_i=|$");
  });
});

describe("operators in scripts", () => {
  it.each([
    ["e^x+y", "$e^{x+y|}$"],
    ["2^n+1", "$2^{n+1|}$"],
    ["x_i-1", "$x_{i-1|}$"],
    ["x^10+1", "$x^{10+1|}$"],
    ["e^-x/2", "$e^{-x/2|}$"],
    ["e^\\alpha+1", "$e^{\\alpha+1|}$"],
    ["a^(0)+1", "$a^{(0)+1|}$"],
    ["e^x+-1", "$e^{x+-1|}$"],
    ["e^-x^2/2", "$e^{-x^2/2|}$"],
    ["x_i+1^2", "$x_{i+1}^2|$"],
    ["e^x+y ", "$e^{x+y} |$"],
    ["x^10+ ", "$x^{10}+ |$"],
    ["\\sum_i=1+n", "$\\sum_{i=1+n|}$"],
  ])("keeps the operators in %s", (text, expected) => {
    expect(typedWithOperators("$|$", text)).toBe(expected);
  });

  it.each([
    ["e^x +y", "$e^x +y|$"],
    ["e^x+ y", "$e^x+ y|$"],
    ["x^2=4", "$x^2=4|$"],
    ["(x_i,y)", "$(x_i,y)|$"],
    ["e^{x}+y", "$e^{x}+y|$"],
  ])("ends the script at a space or another sign in %s", (text, expected) => {
    expect(typedWithOperators("$|$", text)).toBe(expected);
  });

  it.each([
    ["x_1+x_2", "$x_1+x_2|$"],
    ["a^2+b^2", "$a^2+b^2|$"],
    ["x^10+y^2", "$x^{10}+y^2|$"],
    ["e^x+y_1", "$e^x+y_1|$"],
    ["e^-x+\\alpha^2", "$e^{-x}+\\alpha^2|$"],
    ["a_ij+b_ij", "$a_{ij}+b_{ij|}$"],
  ])("starts a new base after the operator in %s", (text, expected) => {
    expect(typedWithOperators("$|$", text)).toBe(expected);
  });

  it("only groups in math", () => {
    expect(typedWithOperators("|", "e^x+y")).toBe("e^x+y|");
  });

  it("drops the braces with Backspace and groups again at the next operand", () => {
    const view = type(withOperators("$|$"), "e^x+y");
    press(view, "Backspace");
    expect(marked(view)).toBe("$e^x+|$");
    type(view, "z");
    expect(marked(view)).toBe("$e^{x+z|}$");
  });

  it.each([
    ["e^x+y", "$e^(x+y|)$"],
    ["2^n+1", "$2^(n+1|)$"],
    ["x^10+1", "$x^(10+1|)$"],
    ["e^pi-1", "$e^(pi-1|)$"],
    ["x^1/2 ", "$x^(1/2) |$"],
    ["e^x +y", "$e^x +y|$"],
    ["x_i,j", "$x_i,j|$"],
    ["sum_i=1", "$sum_(i=1|)$"],
    ["e^-x^2/2", "$e^(-x^2/2|)$"],
    ["x_1+x_2", "$x_1+x_2|$"],
    ["a^2+b^2", "$a^2+b^2|$"],
  ])("keeps the operators in Typst %s", (text, expected) => {
    expect(typedWithOperators("$|$", text, "typst")).toBe(expected);
  });

  it("drops the Typst parentheses with Backspace", () => {
    const view = type(withOperators("$|$", "typst"), "e^x+y");
    press(view, "Backspace");
    expect(marked(view)).toBe("$e^x+|$");
  });
});
