// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { rtlRuns } from "@oleafly/latex/text-direction";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { languageForPath } from "./languages";
import { markRtlText } from "./rtl-text";
import { stubRangeGeometry } from "./test-geometry";
import { editorTheme } from "./theme";

let view: EditorView | null = null;

function open(path: string, doc: string): EditorView {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [languageForPath(path) ?? [], editorTheme()] }),
  });
  return view;
}

const runs = (editor: EditorView) =>
  [...editor.contentDOM.querySelectorAll(".cm-rtl-text")].map((run) => run.textContent);

beforeAll(stubRangeGeometry);

afterEach(() => {
  view?.destroy();
  view = null;
});

describe("rtlRuns", () => {
  it.each<[string, string, string[]]>([
    ["Persian with a zero-width non-joiner", "می‌خواهم API‌ها", ["می‌خواهم", "ها"]],
    ["Arabic with vowel signs", "الْعَرَبِيَّةُ، نعم", ["الْعَرَبِيَّةُ، نعم"]],
    ["Sorani Kurdish", "ڕۆژ بە ڵێ ۆ ە", ["ڕۆژ بە ڵێ ۆ ە"]],
    ["Urdu", "یہ ٹھیک ہے۔", ["یہ ٹھیک ہے۔"]],
    ["Pashto", "ښه ژوند ټول", ["ښه ژوند ټول"]],
    ["Sindhi", "ٻولي ڳالھ", ["ٻولي ڳالھ"]],
    ["Uyghur", "ئۇيغۇرچە", ["ئۇيغۇرچە"]],
    ["Hebrew with points", "שָׁלוֹם עולם", ["שָׁלוֹם עולם"]],
    ["Syriac", "ܫܠܡܐ", ["ܫܠܡܐ"]],
    ["Dhivehi", "ދިވެހި", ["ދިވެހި"]],
    ["N'Ko", "ߒߞߏ", ["ߒߞߏ"]],
    ["Fulani in Adlam", "𞤀𞤣𞤤𞤢𞤥", ["𞤀𞤣𞤤𞤢𞤥"]],
    ["Hanifi Rohingya", "𐴀𐴝", ["𐴀𐴝"]],
    ["Arabic and Persian digits", "٣٫٥ و ۱۲", ["٣٫٥ و ۱۲"]],
    ["Latin letters, digits and syntax", String.raw`\textbf{x} 12 + 3`, []],
  ])("finds %s", (_name, text, expected) => {
    expect([...rtlRuns(text)].map((run) => run.text)).toEqual(expected);
    for (const run of rtlRuns(text)) expect(text.slice(run.from, run.to)).toBe(run.text);
  });
});

describe("rtlText", () => {
  it("marks right-to-left words and leaves commands, digits and Latin text alone", () => {
    const editor = open("main.tex", String.raw`\title{عنوان API فارسی 12} % توضیح`);
    expect(runs(editor)).toEqual(["عنوان", "فارسی", "توضیح"]);
  });

  it.each(["refs.bib", "data.json", "notes.txt", "main.md", "script.py"])("works in %s", (path) => {
    expect(runs(open(path, "a = سلام دنیا"))).toEqual(["سلام دنیا"]);
  });

  it("follows edits", () => {
    const editor = open("main.tex", "plain");
    expect(runs(editor)).toEqual([]);
    editor.dispatch({ changes: { from: 5, insert: " سلام" } });
    expect(runs(editor)).toEqual(["سلام"]);
    editor.dispatch({ changes: { from: 5, to: 10 } });
    expect(runs(editor)).toEqual([]);
  });

  it("drops letter spacing only where letters join", () => {
    const editor = open("main.tex", "سلام x שלום x ދިވެހި");
    const joined = [...editor.contentDOM.querySelectorAll(".cm-joined-text")].map((run) => run.textContent);
    expect(joined).toEqual(["سلام"]);
    expect(runs(editor)).toEqual(["سلام", "שלום", "ދިވެހި"]);
  });

  it("marks a line drawn outside the editor without changing its text", () => {
    const line = document.createElement("div");
    line.innerHTML = "<span>متن x</span><b> یک</b><i> دو</i>";
    markRtlText(line);
    expect(line.textContent).toBe("متن x یک دو");
    expect([...line.querySelectorAll(".cm-rtl-text")].map((run) => run.textContent)).toEqual(["متن", "یک دو"]);
  });
});
