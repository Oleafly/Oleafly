// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { languageForPath } from "@oleafly/editor";
import { afterEach, describe, expect, it } from "vitest";
import { askedWord, replaceWithSynonym, withCaseOf } from "./thesaurus";

function at(doc: string, path = "a.tex") {
  const position = doc.indexOf("|");
  const end = doc.lastIndexOf("|") - (doc.indexOf("|") === doc.lastIndexOf("|") ? 0 : 1);
  const language = languageForPath(path);
  return EditorState.create({
    doc: doc.replaceAll("|", ""),
    selection: { anchor: position, head: end },
    extensions: language ? [language] : [],
  });
}

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

describe("the word a thesaurus looks up", () => {
  it("is the word at the cursor or a short selection", () => {
    expect(askedWord(at("An impor|tant step"), "a.tex")).toMatchObject({ text: "important", from: 3, to: 12 });
    expect(askedWord(at("|point of view| here"), "a.tex")?.text).toBe("point of view");
    expect(askedWord(at("Müh|e"), "a.md")?.text).toBe("Mühe");
  });

  it("is not a command, math, a comment or a number", () => {
    expect(askedWord(at("\\sec|tion{A}"), "a.tex")).toBeNull();
    expect(askedWord(at("$alp|ha + b$"), "a.tex")).toBeNull();
    expect(askedWord(at("% rema|rk"), "a.tex")).toBeNull();
    expect(askedWord(at("in 20|24 we"), "a.tex")).toBeNull();
    expect(askedWord(at("#head|ing(x)"), "a.typ")).toBeNull();
    expect(askedWord(at("|a long selection of many words|"), "a.tex")).toBeNull();
  });
});

describe("a synonym in the text", () => {
  it("keeps the capital letters of the word it replaces", () => {
    expect(withCaseOf("Method", "procedure")).toBe("Procedure");
    expect(withCaseOf("method", "procedure")).toBe("procedure");
    expect(withCaseOf("METHOD", "way")).toBe("WAY");
    expect(withCaseOf("haus", "Heim")).toBe("Heim");
  });

  it("replaces the word, and only while it is still there", () => {
    view = new EditorView({ state: at("The Meth|od works") });
    const asked = askedWord(view.state, "a.tex");
    if (!asked) throw new Error("no word");
    replaceWithSynonym(view, asked, "procedure");
    expect(view.state.doc.toString()).toBe("The Procedure works");
    expect(view.state.selection.main.head).toBe("The Procedure".length);
    replaceWithSynonym(view, asked, "way");
    expect(view.state.doc.toString()).toBe("The Procedure works");
  });
});
