// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isValidElement } from "react";
import { type AppContext, commandGroup, commandKeys, commandKeywords, commandLabel, registry } from "@oleafly/registry";
import { setEditorView } from "@oleafly/editor";
import { bookmarkGutter } from "../../packages/editor/src/bookmarks";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ previewSelection: vi.fn(), openPdfAtCursor: vi.fn(), runTableAction: vi.fn(), formatSource: vi.fn() }));
vi.mock("@/features/selection-preview", async (original) => ({
  ...(await original<typeof import("@/features/selection-preview")>()),
  previewSelection: mocks.previewSelection,
}));
vi.mock("@/features/synctex", async (original) => ({
  ...(await original<typeof import("@/features/synctex")>()),
  openPdfAtCursor: mocks.openPdfAtCursor,
}));
vi.mock("@/lib/table-tools", async (original) => ({
  ...(await original<typeof import("@/lib/table-tools")>()),
  runTableAction: mocks.runTableAction,
}));

import enEditor from "@/i18n/locales/en/editor.json";
import enSettings from "@/i18n/locales/en/settings.json";
import enShell from "@/i18n/locales/en/shell.json";
import { LATEX_ENGINE } from "@/lib/document-engine";
import { TABLE_ACTION_GROUPS } from "@/lib/table-tools";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { useCompileStore } from "@/store/compile";
import { COMPILER_OPTIONS_SETTINGS_TARGET } from "@/store/compiler-options";
import { useFilesStore } from "@/store/files";
import { useReplaceInProject } from "@/store/replace-in-project";
import { useSettingsStore } from "@/store/settings";
import { registerPaletteCommands } from "./commands";

const CTX: AppContext = { projectId: "paper", projectKind: "document", theme: "light" };
const DOC = "\\documentclass{article}\n\\begin{document}\n\\section{One}\nfirst words\n\\section{Two}\n\\begin{tabular}{ll}\na & b \\\\\n\\end{tabular}\n\\[ x \\]\n\\end{document}\n";
const labels = enSettings.shortcuts.editorKeys.labels;
let view: EditorView;

function command(id: string) {
  const found = registry.commands.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

function open(path: string, doc = DOC, readOnly = false) {
  view?.destroy();
  useFilesStore.setState({ activePath: path, files: { [path]: { content: doc, dirty: false } } } as never);
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc, extensions: [bookmarkGutter(), EditorState.readOnly.of(readOnly)] }),
  });
  setEditorView(view);
}

function select(word: string) {
  const at = view.state.doc.toString().indexOf(word);
  view.dispatch({ selection: { anchor: at, head: at + word.length } });
}

const text = () => view.state.doc.toString();
const run = (id: string) => command(id).run(CTX);
const offered = (id: string) => command(id).when?.(CTX) ?? true;

beforeAll(() => {
  registerPaletteCommands();
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useFilesStore.setState({ projectId: "paper", mainDoc: "main.tex", engine: LATEX_ENGINE, engineLoaded: true, tree: [] } as never);
  open("main.tex");
});

afterEach(() => {
  setEditorView(null);
});

describe("commands of the editor tools", () => {
  it("have a name, words to find them by and an icon", () => {
    const ids = [
      "palette.build-recipes",
      "palette.compiler-options",
      "palette.recompile-despite-errors",
      "palette.preview-selection",
      "palette.toggle-scroll-sync",
      "palette.open-pdf-elsewhere",
      "palette.replace-in-project",
      "palette.remove-bookmarks",
      ...TABLE_ACTION_GROUPS.flat().map((action) => `palette.table-${action}`),
      ...["moveSectionUp", "moveSectionDown", "promoteSection", "demoteSection"].map((id) => `palette.section-${id}`),
      ...["highlightText", "strikeText", "insertPageBreak", "toggleEquationNumber", "toggleBookmark", "nextBookmark", "previousBookmark"].map(
        (id) => `palette.editor-${id}`,
      ),
    ];
    for (const id of ids) {
      const found = command(id);
      expect(commandLabel(found, CTX), id).toMatch(/\S/u);
      expect(commandGroup(found, CTX), id).toMatch(/\S/u);
      expect(commandKeywords(found, CTX), id).toMatch(/\S/u);
      expect(isValidElement(found.icon?.(CTX)), id).toBe(true);
      expect(typeof (commandKeys(found, CTX) ?? ""), id).toBe("string");
    }
  });

  it("mark, strike and break pages in the languages that can", () => {
    select("first");
    run("palette.editor-highlightText");
    expect(text()).toMatch(/\\(?:hl|colorbox)\b[^\n]*first/u);
    open("notes.md", "some words\n");
    expect(offered("palette.editor-strikeText")).toBe(true);
    expect(offered("palette.editor-insertPageBreak")).toBe(false);
    expect(offered("palette.editor-toggleEquationNumber")).toBe(false);
    select("some");
    run("palette.editor-strikeText");
    expect(text()).toBe("~~some~~ words\n");
  });

  it("move a section where there are sections", () => {
    select("first");
    expect(offered("palette.section-moveSectionDown")).toBe(true);
    run("palette.section-demoteSection");
    expect(text()).toContain("\\subsection{One}");
    open("data.csv", "a,b\n");
    expect(offered("palette.section-moveSectionDown")).toBe(false);
  });

  it("offer the table tools inside a table only", () => {
    expect(offered("palette.table-rowBelow")).toBe(false);
    select("a & b");
    expect(offered("palette.table-rowBelow")).toBe(true);
    run("palette.table-rowBelow");
    expect(mocks.runTableAction).toHaveBeenCalledWith("rowBelow");
  });

  it("set bookmarks and take them all away", () => {
    expect(offered("palette.remove-bookmarks")).toBe(false);
    run("palette.editor-toggleBookmark");
    expect(offered("palette.remove-bookmarks")).toBe(true);
    run("palette.remove-bookmarks");
    expect(offered("palette.remove-bookmarks")).toBe(false);
  });

  it("open the recipes and the replace window of the project", () => {
    expect(offered("palette.build-recipes")).toBe(true);
    run("palette.build-recipes");
    expect(useBuildRecipesStore.getState().projectId).toBe("paper");
    expect(offered("palette.replace-in-project")).toBe(true);
    run("palette.replace-in-project");
    expect(useReplaceInProject.getState().request).not.toBeNull();
    expect(command("palette.replace-in-project").when?.({ ...CTX, projectId: null })).toBe(false);
  });

  it("compile a LaTeX project despite errors and open its compiler options", () => {
    const recompile = vi.fn(async () => undefined);
    useCompileStore.setState({ recompile });
    for (const id of ["palette.recompile-despite-errors", "palette.compiler-options"]) expect(offered(id), id).toBe(true);
    run("palette.recompile-despite-errors");
    expect(recompile).toHaveBeenCalledWith({ despiteErrors: true });
    run("palette.compiler-options");
    expect(useSettingsStore.getState()).toMatchObject({ settingsOpen: true, settingsInitialSection: "engine", settingsScrollTarget: COMPILER_OPTIONS_SETTINGS_TARGET });
    useFilesStore.setState({ engine: { ...LATEX_ENGINE, id: "typst", source_format: "typst" } } as never);
    for (const id of ["palette.recompile-despite-errors", "palette.compiler-options"]) expect(offered(id), id).toBe(false);
  });

  it("preview the selection and open the PDF elsewhere", () => {
    expect(offered("palette.preview-selection")).toBe(true);
    run("palette.preview-selection");
    expect(mocks.previewSelection).toHaveBeenCalledTimes(1);
    expect(offered("palette.open-pdf-elsewhere")).toBe(true);
    run("palette.open-pdf-elsewhere");
    expect(mocks.openPdfAtCursor).toHaveBeenCalledTimes(1);
  });

  it("turn scrolling together on and off, and say which", () => {
    const toggle = command("palette.toggle-scroll-sync");
    useSettingsStore.getState().setScrollSync(false);
    expect(commandLabel(toggle, CTX)).toBe(enShell.commands.scrollSync.enable);
    run("palette.toggle-scroll-sync");
    expect(useSettingsStore.getState().scrollSync).toBe(true);
    expect(commandLabel(toggle, CTX)).toBe(enShell.commands.scrollSync.disable);
    run("palette.toggle-scroll-sync");
    expect(useSettingsStore.getState().scrollSync).toBe(false);
  });

  it("use the names of the shortcuts page and the table menu", () => {
    expect(commandLabel(command("palette.editor-nextBookmark"), CTX)).toBe(labels.nextBookmark);
    expect(commandLabel(command("palette.table-rowBelow"), CTX)).toContain(enEditor.tableTools.actions.rowBelow);
  });

  it("do nothing without an editor", () => {
    setEditorView(null);
    for (const id of ["palette.editor-highlightText", "palette.section-moveSectionUp"]) expect(() => run(id)).not.toThrow();
    expect(text()).toBe(DOC);
  });
});
