// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompletionContext, type Completion, type CompletionResult } from "@codemirror/autocomplete";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { LanguageServiceClient } from "@/lib/language-service";
import { activateInteractiveLanguageService } from "@/lib/analysis/interactive-language-service";
import { analyzeProjectFile } from "@/lib/project-intelligence/analyze-file";
import { assembleProjectIntelligence } from "@/lib/project-intelligence/assemble";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { setEditorDocumentPath } from "@oleafly/editor";
import type { PackageCatalog } from "@oleafly/latex-intelligence";

const corpus = vi.hoisted(() => ({
  corpusPackageNames: vi.fn((): { names: string[] } | null => ({ names: ["amsmath"] })),
  corpusClassNames: vi.fn((): { names: string[] } | null => ({ names: ["article"] })),
  loadedCatalogsFor: vi.fn((_names: readonly string[]) => new Map<string, PackageCatalog>()),
}));

vi.mock("@/lib/latex-corpus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/latex-corpus")>()),
  ...corpus,
}));

import { languageServiceCompletion } from "./language-service";

const range = (line: number, from: number, to: number) => ({
  start: { line, character: from },
  end: { line, character: to },
});

const requestCompletion = vi.fn();
const supports = vi.fn((_feature: string) => true);
let deactivate: (() => void) | null = null;
let views: EditorView[] = [];

function activate(text: string, active = "main.tex") {
  useFilesStore.setState({
    projectId: "project-ls",
    activePath: active,
    files: { [active]: { content: text, dirty: false } },
  });
  deactivate = activateInteractiveLanguageService({
    owner: {},
    projectId: "project-ls",
    projectRevision: 1,
    kind: active.endsWith(".typ") ? "tinymist" : "texlab",
    positionEncoding: "utf-16",
    client: {
      generation: 1,
      workspaceRoot: "/project",
      supports,
      capabilities: { completionTriggerCharacters: ["#"] },
      requestCompletion,
    } as unknown as LanguageServiceClient,
    documentForPath: (path) =>
      path === active ? { path, uri: `file:///project/${active}`, text, version: 1 } : null,
  });
}

async function complete(text: string, pos = text.length, explicit = true) {
  return languageServiceCompletion(
    new CompletionContext(EditorState.create({ doc: text }), pos, explicit),
  );
}

function editor(text: string, selection?: EditorSelection): EditorView {
  const view = new EditorView({
    state: EditorState.create({
      doc: text,
      selection: selection ?? EditorSelection.cursor(text.length),
      extensions: EditorState.allowMultipleSelections.of(true),
    }),
    parent: document.body,
  });
  views.push(view);
  return view;
}

function optionsOf(result: CompletionResult | null): readonly Completion[] {
  if (!result) throw new Error("expected completion options");
  return result.options;
}

function apply(view: EditorView, option: Completion, from = 0, to = 0) {
  const run = option.apply;
  if (typeof run !== "function") throw new Error("expected an apply function");
  run(view, option, from, to);
}

beforeEach(() => {
  requestCompletion.mockReset();
  supports.mockReset();
  supports.mockReturnValue(true);
  corpus.corpusPackageNames.mockReturnValue({ names: ["amsmath"] });
  corpus.corpusClassNames.mockReturnValue({ names: ["article"] });
  corpus.loadedCatalogsFor.mockReturnValue(new Map());
});

afterEach(() => {
  deactivate?.();
  deactivate = null;
  for (const view of views) view.destroy();
  views = [];
});

describe("when the language service is not asked", () => {
  it("skips files the language service does not handle", async () => {
    activate("\\sec", "notes.md");
    await expect(complete("\\sec")).resolves.toBeNull();
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("skips implicit LaTeX completion outside a command or argument", async () => {
    activate("plain words");
    await expect(complete("plain words", 11, false)).resolves.toBeNull();
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("asks implicitly inside a command and inside a package argument", async () => {
    requestCompletion.mockResolvedValue([{ label: "secnumdepth" }]);
    activate("\\sec");
    await expect(complete("\\sec", 4, false)).resolves.not.toBeNull();
    deactivate?.();
    activate("\\usepackage[x]{gra");
    await complete("\\usepackage[x]{gra", 18, false);
    expect(requestCompletion).toHaveBeenCalledTimes(2);
    expect(requestCompletion.mock.calls[0][0].context).toEqual({ triggerKind: 1 });
  });

  it("waits for the server's copy of the document to catch up before asking", async () => {
    activate("\\se");
    requestCompletion.mockResolvedValue([{ label: "secnumdepth" }]);
    const pending = complete("\\sec", 4, false);
    setTimeout(() => {
      deactivate?.();
      activate("\\sec");
    }, 40);
    await expect(pending).resolves.not.toBeNull();
    expect(requestCompletion).toHaveBeenCalledTimes(1);
  });

  it("gives up without asking when the server's copy never catches up", async () => {
    activate("\\se");
    await expect(complete("\\sec", 4, false)).resolves.toBeNull();
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("skips a client that does not support completion", async () => {
    activate("\\sec");
    supports.mockReturnValue(false);
    await expect(complete("\\sec")).resolves.toBeNull();
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("returns nothing when the request fails or goes stale", async () => {
    activate("\\sec");
    requestCompletion.mockRejectedValueOnce(new Error("starting"));
    await expect(complete("\\sec")).resolves.toBeNull();

    requestCompletion.mockImplementationOnce(async () => {
      useFilesStore.setState({
        files: { "main.tex": { content: "\\section", dirty: true } },
      });
      return [{ label: "section" }];
    });
    await expect(complete("\\sec")).resolves.toBeNull();
  });

  it("returns nothing for an empty or malformed answer", async () => {
    activate("\\sec");
    requestCompletion.mockResolvedValueOnce({ items: "nope" });
    await expect(complete("\\sec")).resolves.toBeNull();
    requestCompletion.mockResolvedValueOnce(42);
    await expect(complete("\\sec")).resolves.toBeNull();
  });
});

describe("normalising completion items", () => {
  it("maps LSP kinds onto CodeMirror completion types", async () => {
    activate("\\x");
    const kinds = [2, 3, 4, 5, 22, 6, 8, 10, 7, 9, 12, 13, 21, 14, 15, 17, 18, 19, 20, 23, 24, 1];
    requestCompletion.mockResolvedValue(
      kinds.map((kind) => ({ label: `k${kind}`, kind })),
    );
    const result = await complete("\\x");
    expect(result?.options.map((option) => option.type)).toEqual([
      "function",
      "function",
      "function",
      "type",
      "type",
      "variable",
      "variable",
      "variable",
      "class",
      "namespace",
      "property",
      "constant",
      "constant",
      "keyword",
      "snippet",
      "text",
      "text",
      "text",
      "variable",
      "type",
      "type",
      undefined,
    ]);
  });

  it("trims the package extension from details and reads documentation", async () => {
    activate("\\x");
    requestCompletion.mockResolvedValue({
      items: [
        { label: "a", detail: "amsmath.sty", documentation: "Plain docs" },
        { label: "b", detail: 7, documentation: { kind: "markdown", value: "**Rich**" } },
        { label: "c", detail: "\0", documentation: 3 },
        { label: "d", documentation: { kind: "markdown", value: 5 } },
      ],
    });
    const result = await complete("\\x");
    expect(
      result?.options.map(({ label, detail, info }) => ({ label, detail, info })),
    ).toEqual([
      { label: "a", detail: "amsmath", info: "Plain docs" },
      { label: "b", detail: undefined, info: "**Rich**" },
      { label: "c", detail: undefined, info: undefined },
      { label: "d", detail: undefined, info: undefined },
    ]);
  });

  it("lets the editor rank server commands with its own, matching after the backslash", async () => {
    activate("\\x");
    requestCompletion.mockResolvedValue([
      { label: "first", sortText: "0" },
      { label: "second", sortText: "1" },
    ]);
    const result = await complete("\\x");
    expect(result?.from).toBe(1);
    expect(result?.filter).toBeUndefined();
    expect(result?.options.map((option) => option.boost)).toEqual([undefined, undefined]);
  });

  it("leaves a command the editor has a template for to the editor", async () => {
    activate("\\beg");
    requestCompletion.mockResolvedValue([{ label: "begin" }, { label: "begingroup" }]);
    const result = await complete("\\beg");
    expect(result?.options.map((option) => option.label)).toEqual(["begingroup"]);
  });

  it("drops unlabelled and duplicate items", async () => {
    activate("\\x");
    requestCompletion.mockResolvedValue([
      { label: "" },
      { label: "\0" },
      { kind: 3 },
      { label: "dup" },
      { label: "dup" },
      { label: "dup", insertText: "dup2" },
    ]);
    const result = await complete("\\x");
    expect(result?.options.map((option) => option.label)).toEqual(["dup", "dup"]);
  });

  it("skips a malformed item and keeps the items after it", async () => {
    activate("\\x");
    requestCompletion.mockResolvedValue([{ label: "a" }, 7, null, { label: "b" }]);
    const result = await complete("\\x");
    expect(result?.options.map((option) => option.label)).toEqual(["a", "b"]);
  });

  it("caps the list at five hundred items", async () => {
    activate("\\x");
    requestCompletion.mockResolvedValue(
      Array.from({ length: 520 }, (_, index) => ({ label: `item${index}` })),
    );
    const result = await complete("\\x");
    expect(result?.options).toHaveLength(500);
  });

  it("leaves environments, labels and citations to the editor and the project", async () => {
    for (const text of ["\\begin{ite", "\\end{my", "\\ref{sec:", "\\cref{a,", "\\citep[p.~3]{kn", "\\hyperref[sec:", "\\label{"]) {
      activate(text);
      requestCompletion.mockResolvedValue([{ label: "itemize" }, { label: "myenv" }]);
      await expect(complete(text)).resolves.toBeNull();
      deactivate?.();
    }
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("leaves a delimiter family after a size command to the editor", async () => {
    for (const text of ["$\\left\\", "$\\bigl\\la", "$x \\right\\"]) {
      activate(text);
      requestCompletion.mockResolvedValue([{ label: "\\lambda" }]);
      await expect(complete(text)).resolves.toBeNull();
      deactivate?.();
    }
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("asks nothing inside a comment or a verbatim body", async () => {
    for (const text of ["% see \\sec", "\\begin{verbatim}\nraw \\stu"]) {
      activate(text);
      requestCompletion.mockResolvedValue([{ label: "\\section" }]);
      await expect(complete(text)).resolves.toBeNull();
      deactivate?.();
    }
    expect(requestCompletion).not.toHaveBeenCalled();
  });

  it("keeps only project-local packages inside \\usepackage", async () => {
    const text = "\\usepackage{ams";
    activate(text);
    requestCompletion.mockResolvedValue([
      { label: ".git" },
      { label: "amsmath" },
      { label: "mystyle" },
    ]);
    const result = await complete(text);
    expect(result?.options.map((option) => option.label)).toEqual(["mystyle"]);
    expect(corpus.corpusPackageNames).toHaveBeenCalled();
    expect(corpus.corpusClassNames).not.toHaveBeenCalled();
  });

  it("filters classes inside \\documentclass and copes with a missing corpus", async () => {
    const text = "\\documentclass[a4paper]{art";
    activate(text);
    requestCompletion.mockResolvedValue([
      { label: "article" },
      { label: ".vscode" },
      { label: "thesis" },
    ]);
    let result = await complete(text);
    expect(result?.options.map((option) => option.label)).toEqual(["thesis"]);

    corpus.corpusClassNames.mockReturnValue(null);
    result = await complete(text);
    expect(result?.options.map((option) => option.label)).toEqual(["article", "thesis"]);
  });

  it("returns null when the argument filter removes every item", async () => {
    const text = "\\usepackage{ams";
    activate(text);
    requestCompletion.mockResolvedValue([{ label: "amsmath" }]);
    await expect(complete(text)).resolves.toBeNull();
  });
});

describe("applying a completion", () => {
  it("replaces the server range with plain text", async () => {
    const text = "see \\sec";
    activate(text);
    requestCompletion.mockResolvedValue([
      { label: "sectionmark", textEdit: { newText: "\\sectionmark", range: range(0, 4, 8) } },
    ]);
    const result = await complete(text);
    const view = editor(text);
    apply(view, optionsOf(result)[0]);
    expect(view.state.doc.toString()).toBe("see \\sectionmark");
  });

  it("accepts an insert/replace edit and falls back for broken ranges", async () => {
    const text = "\\sec";
    activate(text);
    requestCompletion.mockResolvedValue([
      {
        label: "one",
        textEdit: { newText: "\\one", insert: range(0, 0, 4), replace: range(0, 0, 4) },
      },
      { label: "two", textEdit: { newText: "\\two", range: range(0, 3, 1) } },
      { label: "three", textEdit: { newText: "\\three", range: { start: { line: -1, character: 0 }, end: { line: 0, character: 1 } } } },
      { label: "four", textEdit: { newText: "\\four", range: { start: { line: 0.5, character: 0 }, end: { line: 0, character: 1 } } } },
      { label: "five", textEdit: { newText: "\\five", range: { start: { line: 0 }, end: { line: 0, character: 1 } } } },
      { label: "six", textEdit: { newText: "\\six", range: "bad" } },
      { label: "seven", textEdit: { newText: 7, range: range(0, 0, 4) } },
    ]);
    const result = await complete(text);
    expect(result?.from).toBe(1);
    const outcomes = optionsOf(result).map((option) => {
      const view = editor(text);
      apply(view, option);
      return view.state.doc.toString();
    });
    expect(outcomes).toEqual(["\\one", "\\two", "\\three", "\\four", "\\five", "\\six", "\\seven"]);
  });

  it("expands an LSP snippet into a CodeMirror snippet", async () => {
    const text = "\\fr";
    activate(text);
    requestCompletion.mockResolvedValue([
      {
        label: "fraction",
        insertTextFormat: 2,
        insertText: ["\\frac{", "$", "{1|num,top|}}{", "$", "2}"].join(""),
      },
    ]);
    const result = await complete(text);
    const view = editor(text);
    apply(view, optionsOf(result)[0]);
    expect(view.state.doc.toString()).toBe("\\frac{num}{}");
  });

  it("writes plain text for a snippet that brings additional edits", async () => {
    const text = "\\fr";
    activate(text);
    const snippetText = [
      "a\\",
      "$b ",
      "$",
      "{1:def} ",
      "$",
      "{2|one,two|} ",
      "$",
      "3 ",
      "$",
      "{4} ",
      "$",
      "{5|bad} ",
      "$x \\} \\\\ \\n ",
      "$",
      "{6:open",
    ].join("");
    requestCompletion.mockResolvedValue([
      {
        label: "snip",
        insertTextFormat: 2,
        textEdit: { newText: snippetText, range: range(0, 0, 3) },
        additionalTextEdits: [
          { newText: "% header\n", range: range(0, 0, 0) },
          { newText: "ignored", range: "bad" },
        ],
      },
    ]);
    const result = await complete(text);
    const view = editor(text);
    apply(view, optionsOf(result)[0]);
    expect(view.state.doc.toString()).toBe(
      ["% header\na$b def one   ", " $x } \\ \\n ", "$", "{6:open"].join(""),
    );
  });

  it("keeps a trailing dollar sign and a trailing backslash as text", async () => {
    const text = "\\fr";
    activate(text);
    requestCompletion.mockResolvedValue([
      { label: "a", insertTextFormat: 2, insertText: "x$", additionalTextEdits: [{ newText: "%", range: range(0, 0, 0) }] },
      { label: "b", insertTextFormat: 2, insertText: "y\\", additionalTextEdits: [{ newText: "%", range: range(0, 0, 0) }] },
    ]);
    const result = await complete(text);
    const outcomes = optionsOf(result).map((option) => {
      const view = editor(text);
      apply(view, option);
      return view.state.doc.toString();
    });
    expect(outcomes).toEqual(["%\\x$", "%\\y\\"]);
  });

  it("refuses overlapping or duplicate edits", async () => {
    const text = "\\sec";
    activate(text);
    requestCompletion.mockResolvedValue([
      {
        label: "overlap",
        textEdit: { newText: "\\section", range: range(0, 0, 4) },
        additionalTextEdits: [{ newText: "x", range: range(0, 2, 3) }],
      },
      {
        label: "same",
        textEdit: { newText: "\\section", range: range(0, 0, 0) },
        additionalTextEdits: [{ newText: "y", range: range(0, 0, 0) }],
      },
    ]);
    const result = await complete(text);
    for (const option of optionsOf(result)) {
      const view = editor(text);
      apply(view, option);
      expect(view.state.doc.toString()).toBe(text);
    }
  });

  it("follows text typed after the request and refuses once the token itself changed", async () => {
    const text = "\\sec";
    activate(text);
    requestCompletion.mockResolvedValue([{ label: "sectionmark", insertText: "\\sectionmark" }]);
    const option = optionsOf(await complete(text))[0];
    const typed = editor("\\sect");
    apply(typed, option, 1, 5);
    expect(typed.state.doc.toString()).toBe("\\sectionmark");
    const shifted = editor("Carol \\sec");
    apply(shifted, option, 7, 10);
    expect(shifted.state.doc.toString()).toBe("Carol \\sectionmark");
    const changed = editor("\\sxc");
    apply(changed, option, 1, 4);
    expect(changed.state.doc.toString()).toBe("\\sxc");
  });

  it("keeps a complete command list while typing and asks again for an incomplete one", async () => {
    activate("\\se");
    requestCompletion.mockResolvedValue([{ label: "setlength" }]);
    expect((await complete("\\se"))?.validFor).toBeDefined();
    requestCompletion.mockResolvedValue({ isIncomplete: true, items: [{ label: "setlength" }] });
    expect((await complete("\\se"))?.validFor).toBeUndefined();
  });

  it("narrows a server list as more is typed, by filter text and in server order", async () => {
    const text = "#k";
    activate(text, "main.typ");
    requestCompletion.mockResolvedValue([
      { label: "lamport", sortText: "2", filterText: "knuth lamport" },
      { label: "knuth", sortText: "1" },
      { label: "kopka", sortText: "3" },
    ]);
    const result = await complete(text);
    expect(result?.options.map((option) => option.label)).toEqual(["knuth", "lamport", "kopka"]);
    const narrowed = result?.update?.(result, 1, 4, new CompletionContext(EditorState.create({ doc: "#knu" }), 4, false));
    expect(narrowed?.options.map((option) => option.label)).toEqual(["knuth", "lamport"]);
    const none = result?.update?.(result, 1, 5, new CompletionContext(EditorState.create({ doc: "#knuz" }), 5, false));
    expect(none).toBeNull();
  });

  it("inserts at every cursor when several are active", async () => {
    const text = "x\nx";
    activate(text);
    requestCompletion.mockResolvedValue([
      { label: "xy", textEdit: { newText: "xy", range: range(1, 0, 1) } },
    ]);
    const result = await complete(text);
    const view = editor(
      text,
      EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)], 1),
    );
    apply(view, optionsOf(result)[0]);
    expect(view.state.doc.toString()).toBe("xy\nxy");
  });
});

describe("commands the project source already lists", () => {
  const initialIndex = useIndexStore.getState();
  const text = "\\documentclass{article}\n\\input{macros}\n\\begin{document}\n\\";
  const macros = "\\newcommand{\\mymacro}{x}\n";

  function installProject() {
    const snapshot = assembleProjectIntelligence({
      identity: { projectId: "project-ls", projectRevision: 1, requestGeneration: 1 },
      files: {
        "main.tex": analyzeProjectFile("main.tex", text, 1),
        "macros.tex": analyzeProjectFile("macros.tex", macros, 1),
      },
      knownFiles: ["main.tex", "macros.tex"],
      mainDocument: "main.tex",
      stats: { fileCount: 2, characterCount: text.length + macros.length, parsedFileCount: 2, reusedFileCount: 0, durationMs: 0 },
    });
    useIndexStore.setState({
      texts: { "main.tex": text, "macros.tex": macros },
      intelligenceState: { status: "success", identity: snapshot.identity, data: snapshot, stale: false },
    });
    setEditorDocumentPath("main.tex");
  }

  beforeEach(() => {
    corpus.loadedCatalogsFor.mockReturnValue(
      new Map([["class-article", { deps: [], macros: [{ name: "labelenumi" }], envs: [], keys: {}, args: [] }]]),
    );
    requestCompletion.mockResolvedValue([
      { label: "labelenumi", detail: "article.cls" },
      { label: "mymacro" },
      { label: "labelwidth", detail: "article.cls" },
    ]);
    activate(text);
  });

  afterEach(() => {
    setEditorDocumentPath(null);
    useIndexStore.setState({ texts: initialIndex.texts, intelligenceState: initialIndex.intelligenceState });
  });

  it("drops the server's copy of a class command and of a macro from another file", async () => {
    installProject();
    expect(optionsOf(await complete(text)).map((option) => option.label)).toEqual(["labelwidth"]);
  });

  it("keeps every server command while the project source has no snapshot", async () => {
    expect(optionsOf(await complete(text)).map((option) => option.label)).toEqual([
      "labelenumi",
      "mymacro",
      "labelwidth",
    ]);
  });
});
