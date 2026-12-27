// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { languageForPath } from "@oleafly/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToastStore } from "@/store/toast";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), pickOpenPath: vi.fn() }));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<object>()), invoke: mocks.invoke }));
vi.mock("@/lib/native-file-dialog", async (original) => ({ ...(await original<object>()), pickOpenPath: mocks.pickOpenPath }));

import { addThesaurusFile, askedWord, replaceWithSynonym, withCaseOf } from "./thesaurus";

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

describe("adding a thesaurus file", () => {
  const toasts = () => useToastStore.getState().toasts;

  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.pickOpenPath.mockReset();
    useToastStore.getState().reset();
  });

  it("names the languages that were added", async () => {
    mocks.pickOpenPath.mockResolvedValue("C:/words/dict-de.oxt");
    mocks.invoke.mockResolvedValue(["de_DE", "de_AT"]);
    await addThesaurusFile();
    expect(mocks.invoke).toHaveBeenCalledWith("add_thesaurus", expect.objectContaining({ path: "C:/words/dict-de.oxt" }));
    expect(toasts()[0].message).toContain("de-DE, de-AT");
  });

  it("does nothing when no file is picked, and says so when a file is no thesaurus", async () => {
    mocks.pickOpenPath.mockResolvedValueOnce(null);
    await addThesaurusFile();
    expect(mocks.invoke).not.toHaveBeenCalled();
    mocks.pickOpenPath.mockResolvedValue("notes.dat");
    mocks.invoke.mockRejectedValue(new Error("not a thesaurus"));
    await addThesaurusFile();
    expect(toasts()).toHaveLength(1);
  });
});
