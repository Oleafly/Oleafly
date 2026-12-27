// @vitest-environment jsdom

import { redo, undo } from "@codemirror/commands";
import { type EditorView, keymap } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { latexLanguage } from "../latex";
import { latexPairInputHandler, latexPairKeymap } from "../latex-pairs";
import { latexScriptGroups } from "../latex-scripts";
import { stubRangeGeometry } from "../test-geometry";
import { installEnglishEditorMessages } from "../test-messages";
import { lastAutoExpansion, restoreAutoTrigger, snippetAutoExpand } from "./auto";
import { mathKeys } from "../math-keys";
import { insertSnippet } from "./insert";
import type { SnippetPort } from "./port";
import { snippetSessions } from "./session";
import { destroyViews, portWith, press, snippetEditor, snippetRecord, type, withCursor } from "./tests/editor";
import { FAST_MATH_ENTRIES, PAPER_ENTRIES } from "./tests/fixtures";

stubRangeGeometry();

beforeAll(() => installEnglishEditorMessages());

afterEach(() => {
  destroyViews();
  vi.restoreAllMocks();
});

const ENTRIES = {
  ...FAST_MATH_ENTRIES,
  ...PAPER_ENTRIES,
  "math.alpha": { languages: ["latex"], prefix: "@a", body: "\\alpha", expand: "auto", where: "math", inWord: true },
  "math.pair": { languages: ["latex"], prefix: "qq", body: "$1=${1/upper}$0", expand: "auto", where: "text" },
  "math.wide": { languages: ["latex"], prefix: "xx", body: "YYYY", expand: "auto", where: "text", inWord: true },
  "visual.under": { languages: ["latex"], prefix: "U", body: "\\underbrace{${VISUAL}}_{$1}$0", visual: true, where: "math" },
};

const theorem = snippetRecord("thm", "\\begin{theorem}[${1:Name}]\\label{thm:${1/slug}}\n\t$0\n\\end{theorem}");

function mathEditor(marked: string, overrides: Partial<SnippetPort> = {}, scripts = true): EditorView {
  return snippetEditor(marked, {
    port: portWith(ENTRIES, overrides),
    extensions: [
      latexLanguage(),
      snippetAutoExpand(),
      scripts ? latexScriptGroups() : [],
      latexPairInputHandler({ math: true, brackets: true }),
      keymap.of(latexPairKeymap),
    ],
  });
}

describe("snippetAutoExpand", () => {
  it("turns // in math into a fraction with the caret in the numerator", () => {
    const onAutoExpanded = vi.fn();
    const view = type(mathEditor("$x |$", { onAutoExpanded }), "//");
    expect(withCursor(view)).toBe("$x \\frac{|}{}$");
    expect(onAutoExpanded).toHaveBeenCalledWith(expect.objectContaining({ id: "math.frac" }));
  });

  it("expands at the start of a line in display math", () => {
    for (const [open, close] of [["\\[", "\\]"], ["$$", "$$"], ["\\begin{align}", "\\end{align}"]]) {
      expect(withCursor(type(mathEditor(`${open}\n|\n${close}`), "//"))).toBe(`${open}\n\\frac{|}{}\n${close}`);
      expect(withCursor(type(mathEditor(`${open}\n  |\n${close}`), "//"))).toBe(`${open}\n  \\frac{|}{}\n${close}`);
    }
  });

  it("puts the last stop before the bracket that grew around the snippet", async () => {
    const view = snippetEditor("$(|)$", {
      port: portWith(ENTRIES),
      extensions: [
        latexLanguage(),
        snippetAutoExpand(),
        mathKeys({ language: "latex", tabOut: true, cells: true, growBrackets: true }),
      ],
    });
    type(view, "//");
    await Promise.resolve();
    expect(withCursor(view)).toBe("$\\left(\\frac{|}{}\\right)$");
    type(view, "a");
    press(view, "Tab");
    type(view, "b");
    press(view, "Tab");
    type(view, "c");
    expect(withCursor(view)).toBe("$\\left(\\frac{a}{b}c|\\right)$");
  });

  it("gives back the typed trigger on one undo, and redo expands it again", () => {
    const view = type(mathEditor("$x |$"), "//");
    undo(view);
    expect(withCursor(view)).toBe("$x //|$");
    redo(view);
    expect(view.state.doc.toString()).toBe("$x \\frac{}{}$");
  });

  it("gives back the typed trigger on Backspace right after the expansion", () => {
    const view = type(mathEditor("$x |$"), "//");
    expect(press(view, "Backspace")).toBe(true);
    expect(withCursor(view)).toBe("$x //|$");
    expect(snippetSessions(view.state)).toHaveLength(0);
    expect(view.state.field(lastAutoExpansion)).toBeNull();
  });

  it("deletes normally once anything else happened after the expansion", () => {
    const view = type(mathEditor("$x |$"), "//");
    type(view, "a");
    expect(view.state.field(lastAutoExpansion)).toBeNull();
    expect(restoreAutoTrigger(view)).toBe(false);
  });

  it("keeps an outer field session when Backspace undoes an inner expansion", () => {
    const view = type(mathEditor("$|$"), "//");
    type(view, "//");
    expect(snippetSessions(view.state)).toHaveLength(2);
    press(view, "Backspace");
    expect(withCursor(view)).toBe("$\\frac{//|}{}$");
    expect(snippetSessions(view.state)).toHaveLength(1);
  });

  it("deletes a placeholder that is still selected after an expansion instead of giving the trigger back", () => {
    const view = type(mathEditor("$|$"), "sum");
    expect(withCursor(view)).toBe("$\\sum_{[i=1]}^{n} $");
    press(view, "Backspace");
    expect(withCursor(view)).toBe("$\\sum_{|}^{n} $");
    expect(snippetSessions(view.state)).toHaveLength(1);
  });

  it.each([
    ["Bound $x ooo", "[Bound $x ooo|$]\\label{thm:bound-x-ooo}"],
    ["Energy mk", "[Energy mk|]\\label{thm:energy-mk}"],
    ["Pair qq", "[Pair qq|]\\label{thm:pair-qq}"],
  ])("gives back %s inside a field with a mirror and lets the mirror follow", (typed, expected) => {
    const view = mathEditor("|");
    insertSnippet(view, theorem, 0, 0, "tab");
    type(view, typed);
    press(view, "Backspace");
    expect(withCursor(view).split("\n")[0]).toBe(`\\begin{theorem}${expected}`);
    expect(snippetSessions(view.state)).toHaveLength(1);
  });

  it("keeps the text before the trigger when a mirror before the field grows, and gives the trigger back", () => {
    const view = mathEditor("|");
    insertSnippet(view, snippetRecord("wrap", "A${1/upper}B${1:p}C"), 0, 0, "tab");
    type(view, "xx");
    expect(view.state.doc.toString()).toBe("AYYYYBYYYYC");
    press(view, "Backspace");
    expect(withCursor(view)).toBe("AXXBxx|C");
  });

  it("expands mk after a space into inline math", () => {
    expect(withCursor(type(mathEditor("Text |"), "mk"))).toBe("Text $|$");
  });

  it.each([
    ["Text |", "remark", "Text remark|"],
    ["Text |", "England", "Text England|"],
    ["$|$", "\\label{eq:sum", "$\\label{eq:sum|}$"],
    ["$|$", "\\mathrm{ooo", "$\\mathrm{ooo|}$"],
    ["% $x |$", "//", "% $x //|$"],
    ["Text |", "//", "Text //|"],
  ])("leaves %s + %s alone", (marked, typed, expected) => {
    expect(withCursor(type(mathEditor(marked), typed))).toBe(expected);
  });

  it("writes a subscript, and the script groups take the next digit", () => {
    const view = type(mathEditor("$|$"), "x1");
    expect(withCursor(view)).toBe("$x_1|$");
    expect(withCursor(type(view, "0"))).toBe("$x_{10|}$");
  });

  it("leaves typing inside a script group to the script groups", () => {
    expect(withCursor(type(mathEditor("$x_i|$"), "1"))).toBe("$x_{i1|}$");
    expect(withCursor(type(mathEditor("$x^a|$"), "sr"))).toBe("$x^{asr|}$");
  });

  it("wraps Fast math auto-expansions that need braces after a script mark", () => {
    const frac = type(mathEditor("$x^|$"), "//");
    expect(withCursor(frac)).toBe("$x^{\\frac{|}{}}$");
    type(frac, "1");
    press(frac, "Tab");
    type(frac, "2");
    press(frac, "Tab");
    expect(withCursor(frac)).toBe("$x^{\\frac{1}{2}}|$");

    const negFrac = type(mathEditor("$e^-|$"), "//");
    expect(withCursor(negFrac)).toBe("$e^{-\\frac{|}{}}$");
    undo(negFrac);
    expect(withCursor(negFrac)).toBe("$e^-//|$");

    expect(withCursor(type(mathEditor("$e^-|$"), "@a"))).toBe("$e^{-\\alpha|}$");
    expect(withCursor(type(mathEditor("$x^|$"), "@a"))).toBe("$x^\\alpha|$");
  });

  it("fires an in-word trigger outside a script group", () => {
    expect(withCursor(type(mathEditor("$x|$"), "sr"))).toBe("$x^2|$");
  });

  it("fires a trigger that ends in a committed brace", () => {
    expect(withCursor(type(mathEditor("$|$"), "lr{"))).toBe("$\\left\\{ | \\right.$");
  });

  it("never fires while composing, in vim normal mode, with the switch off or with several cursors", () => {
    const composing = mathEditor("$x |$");
    Object.defineProperty(composing, "composing", { get: () => true });
    expect(type(composing, "//").state.doc.toString()).toBe("$x //$");

    const vim = mathEditor("$x |$");
    Object.assign(vim, { cm: { state: { vim: { insertMode: false } } } });
    expect(type(vim, "//").state.doc.toString()).toBe("$x //$");
    expect(restoreAutoTrigger(vim)).toBe(false);

    const off = mathEditor("$x |$", { enabled: () => ({ list: true, tab: true, auto: false, hint: true }) });
    expect(type(off, "//").state.doc.toString()).toBe("$x //$");

    const cursors = mathEditor("$x |$ $y |$");
    expect(type(cursors, "//").state.doc.toString()).toBe("$x //$ $y //$");
  });

  it("wraps a selection in a visual snippet when its character is typed over it, and only there", () => {
    const view = mathEditor("$a+b|$");
    view.dispatch({ selection: { anchor: 1, head: 4 } });
    type(view, "U");
    expect(withCursor(view)).toBe("$\\underbrace{a+b}_{|}$");
    expect(type(mathEditor("$x |$"), "U").state.doc.toString()).toBe("$x U$");
    const text = mathEditor("a+b|");
    text.dispatch({ selection: { anchor: 0, head: 3 } });
    expect(type(text, "U").state.doc.toString()).toBe("U");
    const off = mathEditor("$a|$", { enabled: () => ({ list: true, tab: true, auto: false, hint: true }) });
    off.dispatch({ selection: { anchor: 1, head: 2 } });
    expect(type(off, "U").state.doc.toString()).toBe("$U$");
  });

  it("never fires without a language", () => {
    expect(type(mathEditor("$x |$", { language: () => null }), "//").state.doc.toString()).toBe("$x //$");
  });

  it("waits for the clipboard before remembering the expansion", async () => {
    const port = portWith(
      { paste: { prefix: "pp", body: "[${CLIPBOARD}]$0", expand: "auto", where: "text", languages: ["latex"] } },
      { readClipboard: () => Promise.resolve("copied") },
    );
    const view = snippetEditor("Text |", { port, extensions: [latexLanguage(), snippetAutoExpand()] });
    type(view, "pp");
    expect(view.state.doc.toString()).toBe("Text pp");
    expect(view.state.field(lastAutoExpansion)).toBeNull();
    await vi.waitFor(() => expect(withCursor(view)).toBe("Text [copied]|"));
  });

  it("never fires without a port or in a read-only editor", () => {
    const loose = snippetEditor("$x |$", { port: null, extensions: [latexLanguage(), snippetAutoExpand()] });
    expect(type(loose, "//").state.doc.toString()).toBe("$x //$");
    const view = type(mathEditor("$x |$"), "//");
    Object.defineProperty(view.state, "readOnly", { get: () => true });
    expect(restoreAutoTrigger(view)).toBe(false);
    expect(view.state.doc.toString()).toBe("$x \\frac{}{}$");
  });

  it("counts a fraction typed by hand when no snippet fired", () => {
    const onHandTypedFraction = vi.fn();
    const view = type(mathEditor("$|$", { onHandTypedFraction }), "\\frac");
    expect(onHandTypedFraction).not.toHaveBeenCalled();
    type(view, "{");
    expect(onHandTypedFraction).toHaveBeenCalledTimes(1);
  });

  it("reports a regular expression that ran slowly", () => {
    const reportSlowRegex = vi.fn();
    const view = mathEditor("$|$", { reportSlowRegex });
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 5));
    type(view, "y2");
    expect(reportSlowRegex).toHaveBeenCalledWith(expect.objectContaining({ id: "math.subscript" }));
  });
});
