// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), logError: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useToastStore } from "@/store/toast";
import { formatsOnSave, formatSource, formattingAvailable, languageServiceFormattingKeymap } from "./language-service-format";
import { formatLatex, isLatexFormattable, spacingEdits, verbatimEnvironments } from "./latex-format";

const BEFORE = "\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}\nLast   line\n";
const AFTER = "\\begin{itemize}\n  \\item one\n  \\item two\n\\end{itemize}\nLast line\n";
let view: EditorView | null = null;

function editor(doc = BEFORE, anchor = 0, head = anchor): EditorView {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: languageServiceFormattingKeymap() }),
  });
  return view;
}

beforeEach(() => {
  mocks.invoke.mockReset().mockResolvedValue(AFTER);
  mocks.logError.mockClear();
  useFilesStore.setState({ projectId: "p", activePath: "main.tex" } as never);
  useToastStore.setState({ toasts: [] });
});

afterEach(() => {
  view?.destroy();
  view = null;
  const settings = useSettingsStore.getState();
  settings.setLatexFormatOnSave(false);
  settings.setLatexFormatterWrap(false);
});

describe("spacingEdits", () => {
  const applied = (before: string, after: string) => {
    const edits = spacingEdits(before, after);
    return edits && [...edits].reverse().reduce((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), before);
  };

  it.each([
    [BEFORE, AFTER],
    ["a\n\n\n\nb", "a\n\nb\n"],
    ["  a b", "a b"],
    ["% a long comment", "% a long\n% comment"],
    ["50\\% off", "50\\%  off"],
    ["", "\n"],
    ["same", "same"],
  ])("turns %j into %j", (before, after) => {
    expect(applied(before, after)).toBe(after);
  });

  it("touches only the spaces that differ", () => {
    expect(spacingEdits("a  b c", "a b c")).toEqual([{ from: 2, to: 3, insert: "" }]);
  });

  it("gives up when anything but spacing differs", () => {
    expect(spacingEdits("a b", "a c")).toBeNull();
    expect(spacingEdits("a b", "a b c")).toBeNull();
  });
});

describe("verbatimEnvironments", () => {
  it("finds the code environments a project defines", () => {
    expect(
      verbatimEnvironments([
        String.raw`\lstnewenvironment{python}[1][]{\lstset{#1}}{}\DefineVerbatimEnvironment{code}{Verbatim}{}`,
        String.raw`\newminted{java}{}\newminted[shell]{bash}{}\newtcblisting{box}{}\NewTCBListing[auto]{ex}{}{}`,
      ]),
    ).toEqual(["box", "box*", "code", "code*", "ex", "ex*", "javacode", "javacode*", "python", "python*", "shell", "shell*"]);
    expect(verbatimEnvironments([String.raw`\newenvironment{plain}{}{}`])).toEqual([]);
    expect(verbatimEnvironments(["\\newminted [ shell ]\n {bash}{}\\DefineVerbatimEnvironment  {code}{Verbatim}{}"])).toEqual(["code", "code*", "shell", "shell*"]);
  });

  it("is quick about a command followed by a very long gap", () => {
    const started = performance.now();
    expect(verbatimEnvironments([`\\newminted${"\t".repeat(200_000)}`])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("formatLatex", () => {
  it("formats the document and leaves the cursor at the same word", async () => {
    const at = BEFORE.indexOf("two") + 1;
    const mounted = editor(BEFORE, at);
    await expect(formatLatex(mounted, "document")).resolves.toBe("formatted");
    expect(mounted.state.doc.toString()).toBe(AFTER);
    expect(mounted.state.selection.main.head).toBe(AFTER.indexOf("two") + 1);
    expect(mocks.invoke).toHaveBeenCalledWith("format_latex_source", {
      path: "main.tex",
      text: BEFORE,
      options: { indent: 2, wrapAt: null, alignTables: true, alignMath: true, verbatim: [] },
    });
  });

  it("formats only the selected lines, or the document when nothing is selected", async () => {
    const from = BEFORE.indexOf("one");
    const mounted = editor(BEFORE, from, from + 2);
    await formatLatex(mounted, "selection");
    expect(mounted.state.doc.toString()).toBe(BEFORE.replace("\\item one", "  \\item one"));
    mounted.dispatch({ changes: { from: 0, to: mounted.state.doc.length, insert: BEFORE }, selection: { anchor: 0 } });
    await formatLatex(mounted, "selection");
    expect(mounted.state.doc.toString()).toBe(AFTER);
  });

  it("passes the settings on", async () => {
    const settings = useSettingsStore.getState();
    settings.setLatexFormatterWrap(true);
    settings.setLatexFormatterLineWidth(100);
    settings.setLatexFormatterIndent(4);
    settings.setLatexFormatterAlign(false);
    await formatLatex(editor(), "document");
    expect(mocks.invoke.mock.calls[0][1].options).toEqual({ indent: 4, wrapAt: 100, alignTables: false, alignMath: false, verbatim: [] });
    settings.setLatexFormatterLineWidth(80);
    settings.setLatexFormatterIndent(2);
    settings.setLatexFormatterAlign(true);
  });

  it("drops the result when the text or the file changed meanwhile", async () => {
    const mounted = editor();
    mocks.invoke.mockImplementationOnce(async () => {
      mounted.dispatch({ changes: { from: 0, insert: "x" } });
      return AFTER;
    });
    await expect(formatLatex(mounted, "document")).resolves.toBe("stale");
    expect(mounted.state.doc.toString()).toBe(`x${BEFORE}`);
    mocks.invoke.mockImplementationOnce(async () => {
      useFilesStore.setState({ activePath: "other.tex" } as never);
      return AFTER;
    });
    await expect(formatLatex(mounted, "document")).resolves.toBe("stale");
  });

  it("reports an unchanged file, a refusal and a result with other text", async () => {
    mocks.invoke.mockResolvedValueOnce(BEFORE);
    await expect(formatLatex(editor(), "document")).resolves.toBe("unchanged");
    mocks.invoke.mockRejectedValueOnce("textChanged");
    await expect(formatLatex(editor(), "document")).resolves.toBe("failed");
    expect(mocks.logError).toHaveBeenCalledWith("format LaTeX", "textChanged");
    mocks.invoke.mockResolvedValueOnce("something else");
    await expect(formatLatex(editor(), "document")).resolves.toBe("failed");
  });

  it("is for LaTeX and BibTeX files", async () => {
    for (const path of ["a.tex", "a.ltx", "a.sty", "a.cls", "refs.bib"]) expect(isLatexFormattable(path)).toBe(true);
    for (const path of [null, "a.typ", "a.md"]) expect(isLatexFormattable(path)).toBe(false);
    useFilesStore.setState({ activePath: "a.md" } as never);
    await expect(formatLatex(editor(), "document")).resolves.toBe("unavailable");
  });
});

describe("formatting a LaTeX file from the app", () => {
  it("offers the commands and shows a message when formatting fails", async () => {
    expect(formattingAvailable()).toBe(true);
    mocks.invoke.mockRejectedValueOnce("failed");
    await expect(formatSource(editor(), "document")).resolves.toBe("failed");
    expect(useToastStore.getState().toasts).toHaveLength(1);
    mocks.invoke.mockRejectedValueOnce("failed");
    useToastStore.setState({ toasts: [] });
    await formatSource(editor(), "document", { quiet: true });
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it("formats on save only when asked to", () => {
    expect(formatsOnSave("main.tex")).toBe(false);
    useSettingsStore.getState().setLatexFormatOnSave(true);
    expect(formatsOnSave("main.tex")).toBe(true);
    expect(formatsOnSave("main.typ")).toBe(false);
  });
});
