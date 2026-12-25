import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import {
  gateCompletionSource,
  isCompletionLexicallyTriggered,
} from "./completion-trigger";

function triggered(source: string, syntax: "latex" | "markdown" | "typst" | "bibtex"): boolean {
  const state = EditorState.create({ doc: source });
  return isCompletionLexicallyTriggered(state, state.doc.length, syntax);
}

describe("completion lexical triggers", () => {
  it.each([
    ["latex", "\\alp"],
    ["latex", "\\begin{ite"],
    ["latex", "متن \\مت"],
    ["latex", "/sec"],
    ["markdown", "[Jump](#intro"],
    ["markdown", "See @knuth"],
    ["markdown", "Intro /tab"],
    ["typst", "See @knuth"],
    ["typst", "#cite(<knuth"],
    ["typst", '#cite(label("knu'],
    ["typst", '#cite(form: "prose", <knu'],
    ["typst", "#ref(<intro"],
    ["bibtex", "crossref = {knuth"],
    ["bibtex", "@art"],
    ["bibtex", "@misc{m, title = {T}}\n\n  @bo"],
    ["bibtex", "@article{k,\n  au"],
    ["bibtex", "@article{k,\n  "],
    ["typst", "\u0926\u0947\u0916\u0947\u0902 @\u092A\u0930\u093F"],
    ["typst", "\u0E14\u0E39 @\u0E23\u0E39\u0E1B"],
    ["typst", "Viz @kap:u\u0301v"],
    ["typst", "#ref(<u\u0301vod"],
    ["typst", "#{ ref(<intro"],
    ["typst", "/fig"],
    ["typst", "Text /"],
    ["typst", "#myfu"],
    ["typst", '#image("figures/a'],
    ["typst", '#include "chap'],
    ["typst", '#bibliography(("a.bib", "re'],
    ["typst", '#bibliography( ( "a(", "b.bib" , "c'],
    ["typst", '#csv( "data/x'],
    ["typst", '#read(\n"notes'],
    ["typst", '#import "@preview/x'],
    ["markdown", "[Viz](#u\u0301vod"],
    ["markdown", "\u05E8\u05D0\u05D4 @\u05E9\u05B8\u05C1\u05DC"],
    ["bibtex", "crossref = {\u092A\u0930\u093F"],
    ["markdown", "```{r}\n#| "],
    ["markdown", "```{python}\n#| label: a\n#| fig-c"],
    ["typst", "```python\n#|"],
    ["typst", "```r\n  #| ec"],
  ] as const)("recognizes a trigger in %s: %s", (syntax, source) => {
    expect(triggered(source, syntax)).toBe(true);
  });

  it.each([
    "an email address in prose",
    "a citation key alone",
  ])("leaves %s without a BibTeX trigger", (source) => {
    expect(triggered(source, "bibtex")).toBe(false);
  });

  it.each([
    "a/b",
    "// note",
    "https://example.com/x",
    '#myimage("x',
    "#",
    '#image("a.png", "b',
    '#image("a\nb',
    '#bibliography(("a.bib" "b',
    '#image("done") and "x',
    "Text #| ec",
    "#| echo: false",
    '#cite(<knuth84>) wrote "kn',
    '#cite(<knuth84>)\n\n#figure(image("a.png")) <kn',
  ])(
    "leaves %j without a Typst trigger",
    (source) => {
      expect(triggered(source, "typst")).toBe(false);
    },
  );

  it.each(["latex", "markdown", "typst", "bibtex"] as const)(
    "rejects an ordinary prose token in %s",
    (syntax) => {
      expect(triggered("ordinary prose typing", syntax)).toBe(false);
    },
  );

  it("allows explicit completion without a lexical trigger", () => {
    const state = EditorState.create({ doc: "ordinary prose" });
    const source = vi.fn(() => null);
    const gated = gateCompletionSource(source, "typst");

    gated(new CompletionContext(state, state.doc.length, true));

    expect(source).toHaveBeenCalledOnce();
  });

  it("does not invoke a gated source for automatic prose completion", () => {
    const state = EditorState.create({ doc: "ordinary prose typing" });
    const source = vi.fn(() => null);
    const gated = gateCompletionSource(source, "typst");

    gated(new CompletionContext(state, state.doc.length, false));

    expect(source).not.toHaveBeenCalled();
  });
});
