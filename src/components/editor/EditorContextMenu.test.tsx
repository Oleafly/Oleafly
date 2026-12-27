// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { LATEX_ENGINE, UNKNOWN_ENGINE } from "@/lib/document-engine";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import { keyText } from "@/lib/keyboard";
import { useFilesStore } from "@/store/files";

const view = vi.hoisted(() => ({
  dispatch: vi.fn(),
  posAtCoords: vi.fn(() => 7),
  state: {
    readOnly: false,
    doc: { toString: () => "See \\ref{fig:plot}." },
    selection: { main: { empty: true, from: 0, to: 0 } },
  },
}));

const formatting = vi.hoisted(() => ({
  formatSource: vi.fn(async () => "formatted"),
}));

const controller = vi.hoisted(() => ({
  getEditorView: vi.fn<() => unknown>(() => null),
  insertAtCursor: vi.fn(),
  insertTemplate: vi.fn(),
  wrapSelection: vi.fn(),
  wrapSelectionOrPlaceholder: vi.fn(),
}));

const clipboard = vi.hoisted(() => ({
  hasSelectedText: vi.fn((_state: unknown) => false),
  copySelection: vi.fn(async (_view: unknown) => {}),
  cutSelection: vi.fn(async (_view: unknown) => {}),
  pasteClipboard: vi.fn(async (_view: unknown) => {}),
  selectAllText: vi.fn((_view: unknown) => {}),
}));

const convertMath = vi.hoisted(() => ({ convertLatexMathAtSelection: vi.fn(async () => {}) }));

const nav = vi.hoisted(() => ({
  goToDefinition: vi.fn(() => true),
  findReferences: vi.fn(() => true),
  startRename: vi.fn(() => true),
  showLookupResult: vi.fn(),
  explainMissingAnalysis: vi.fn(() => true),
}));

const projectIndex = vi.hoisted(() => ({ state: { index: {} as unknown } }));

const fileRename = vi.hoisted(() => ({
  pathReferenceUnderCursor: vi.fn<(view: unknown) => unknown>(() => null),
  startFileRenameAtCursor: vi.fn((_view: unknown) => true),
}));

const inlineAi = vi.hoisted(() => ({ openInlineEdit: vi.fn() }));
const snippetDialog = vi.hoisted(() => ({ openSaveSnippet: vi.fn(() => true) }));
const synctex = vi.hoisted(() => ({ goToSyncTex: vi.fn() }));
const toasts = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));

const equationExport = vi.hoisted(() => ({
  saveEquationAsSvg: vi.fn(async () => {}),
  saveEquationAsPng: vi.fn(async () => {}),
}));

const latexCommands = vi.hoisted(() => ({
  insertAlign: vi.fn(),
  insertBlockquote: vi.fn(),
  insertBold: vi.fn(),
  insertCode: vi.fn(),
  insertEnumerate: vi.fn(),
  insertEquation: vi.fn(),
  insertFigure: vi.fn(),
  insertFootnote: vi.fn(),
  insertFraction: vi.fn(),
  insertHeading: vi.fn(),
  insertItalic: vi.fn(),
  insertItemize: vi.fn(),
  insertLabel: vi.fn(),
  insertRef: vi.fn(),
  insertTable: vi.fn(),
  insertUnderline: vi.fn(),
}));

const typstCommands = vi.hoisted(() => ({
  addTypstLabel: vi.fn(async () => {}),
  insertTypstAlignedMath: vi.fn(),
  insertTypstBold: vi.fn(),
  insertTypstBulletList: vi.fn(),
  insertTypstDisplayMath: vi.fn(),
  insertTypstFigure: vi.fn(async () => {}),
  insertTypstFootnote: vi.fn(),
  insertTypstFraction: vi.fn(),
  insertTypstHeading: vi.fn(),
  insertTypstItalic: vi.fn(),
  insertTypstLink: vi.fn(),
  insertTypstMath: vi.fn(),
  insertTypstNumberedEquation: vi.fn(async () => {}),
  insertTypstNumberedList: vi.fn(),
  insertTypstQuote: vi.fn(),
  insertTypstRawInline: vi.fn(),
  insertTypstReference: vi.fn(),
  insertTypstStrikethrough: vi.fn(),
  insertTypstTable: vi.fn(async () => {}),
  insertTypstUnderline: vi.fn(),
  toggleTypstComment: vi.fn(),
  typstLanguageServiceOffers: vi.fn((_feature: string) => false),
}));

const markdownTarget = vi.hoisted(() => ({ bold: vi.fn(), italic: vi.fn(), table: vi.fn(), heading: vi.fn(), bullet: vi.fn() }));
vi.mock("./markdown-model", () => ({ sourceTarget: () => markdownTarget }));
vi.mock("./cm/controller", () => controller);
vi.mock("@/components/editor/typst-commands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/editor/typst-commands")>();
  return { ...actual, ...typstCommands };
});
vi.mock("@/components/editor/cm/controller", () => controller);
vi.mock("./cm/inline-ai/openSession", () => inlineAi);
vi.mock("@/features/snippets/save-dialog", () => snippetDialog);
vi.mock("./cm/language-service-format", () => formatting);
const table = vi.hoisted(() => ({ inside: false, run: vi.fn(async () => undefined) }));
const equation = vi.hoisted(() => ({ at: null as null | { environment: string | null } }));
vi.mock("@oleafly/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@oleafly/editor")>()),
  displayMathAt: () => equation.at,
}));
const selectionPreview = vi.hoisted(() => ({ available: false, show: vi.fn(async () => undefined) }));
vi.mock("@/features/selection-preview", () => ({
  canPreviewSelection: () => selectionPreview.available,
  previewSelection: selectionPreview.show,
}));
vi.mock("./SynonymsMenu", () => ({ SynonymsMenu: () => null }));
vi.mock("@/lib/table-tools", () => ({
  cursorInTable: () => table.inside,
  runTableAction: table.run,
  TABLE_ACTION_GROUPS: [["rowAbove", "rowBelow"], ["alignCells"]],
}));
vi.mock("@/lib/index/nav", () => nav);
vi.mock("@/lib/file-references/rename-at-cursor", () => fileRename);
vi.mock("@/features/synctex", () => synctex);
vi.mock("@/features/equation-export", () => equationExport);
vi.mock("./clipboard-commands", () => clipboard);
vi.mock("./convert-latex-math", () => convertMath);
vi.mock("@/lib/toast", () => ({ toast: toasts }));
vi.mock("@/store/project-index", () => ({
  useIndexStore: { getState: () => projectIndex.state },
}));

vi.mock("@/components/editor/latex-commands", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/editor/latex-commands")>();
  return { ...actual, ...latexCommands };
});

import { HEADING_LEVELS } from "@/components/editor/latex-commands";
import { TYPST_HEADING_LEVELS } from "@/components/editor/typst-commands";
import { loadFileRename } from "@/lib/file-references/rename-trigger";
import { useTableImportStore } from "@/store/table-import";
import { EditorContextMenu, EditorContextMenuItems } from "./EditorContextMenu";

const menu = en.contextMenu;
const toolbar = en.toolbar;

function engineWithProfile(profile: string): DocumentEngineDescriptor {
  return {
    ...LATEX_ENGINE,
    capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: profile },
  } as DocumentEngineDescriptor;
}

function openMenu(
  engine: DocumentEngineDescriptor,
  engineLoaded: boolean,
  projectKind = "",
  activePath: string | null = null,
) {
  cleanup();
  useFilesStore.setState({ engine, engineLoaded, projectKind, activePath });
  render(
    <EditorContextMenu>
      <div data-testid="editor-surface" />
    </EditorContextMenu>,
  );
  const trigger = screen.getByTestId("editor-surface").parentElement as HTMLElement;
  fireEvent.contextMenu(trigger, { clientX: 12, clientY: 34 });
  return trigger;
}

function openSubmenus(...labels: string[]) {
  for (const label of labels) fireEvent.click(screen.getByText(label));
}

function clickPath(...labels: string[]) {
  openSubmenus(...labels.slice(0, -1));
  fireEvent.click(screen.getByText(labels[labels.length - 1]));
}

describe("EditorContextMenu", () => {
  beforeAll(() => EditorContextMenuItems.preload(), 30_000);

  beforeEach(() => {
    vi.clearAllMocks();
    controller.getEditorView.mockReturnValue(view);
    nav.goToDefinition.mockReturnValue(true);
    nav.findReferences.mockReturnValue(true);
    nav.startRename.mockReturnValue(true);
    projectIndex.state = { index: {} };
    typstCommands.typstLanguageServiceOffers.mockImplementation(() => false);
    fileRename.pathReferenceUnderCursor.mockReturnValue(null);
    clipboard.hasSelectedText.mockReturnValue(false);
  });

  it("offers only a disabled notice before an engine is loaded", () => {
    openMenu(UNKNOWN_ENGINE, false);

    expect(screen.getByText(menu.engineUnavailable)).toBeInTheDocument();
    expect(screen.queryByText(menu.askAi)).not.toBeInTheDocument();
  });

  it("shows the table tools only inside a table", () => {
    openMenu(LATEX_ENGINE, true);
    expect(screen.queryByText(en.tableTools.title)).not.toBeInTheDocument();
    table.inside = true;
    try {
      openMenu(LATEX_ENGINE, true);
      openSubmenus(en.tableTools.title);
      fireEvent.click(screen.getByTestId("table-rowBelow"));
      expect(table.run).toHaveBeenCalledWith("rowBelow");
    } finally {
      table.inside = false;
    }
  });

  it("numbers a display equation, or takes its number away", () => {
    openMenu(LATEX_ENGINE, true);
    expect(screen.queryByTestId("context-equation-number")).not.toBeInTheDocument();
    try {
      equation.at = { environment: null };
      openMenu(LATEX_ENGINE, true);
      expect(screen.getByTestId("context-equation-number")).toHaveTextContent(menu.addEquationNumber);
      equation.at = { environment: "equation" };
      openMenu(LATEX_ENGINE, true);
      expect(screen.getByTestId("context-equation-number")).toHaveTextContent(menu.removeEquationNumber);
    } finally {
      equation.at = null;
    }
  });

  it("previews the selected code when something can be previewed", () => {
    openMenu(LATEX_ENGINE, true);
    expect(screen.queryByTestId("context-preview-selection")).not.toBeInTheDocument();
    selectionPreview.available = true;
    try {
      openMenu(LATEX_ENGINE, true);
      fireEvent.click(screen.getByTestId("context-preview-selection"));
      expect(selectionPreview.show).toHaveBeenCalledOnce();
    } finally {
      selectionPreview.available = false;
    }
  });

  it("places the caret at the pointer before opening", () => {
    openMenu(LATEX_ENGINE, true);

    expect(view.posAtCoords).toHaveBeenCalledWith({ x: 12, y: 34 });
    expect(view.dispatch).toHaveBeenCalledWith({ selection: { anchor: 7 } });
  });

  it("keeps a selection the pointer lands in", () => {
    view.state.selection.main = { empty: false, from: 4, to: 10 };
    try {
      openMenu(LATEX_ENGINE, true);
      expect(view.dispatch).not.toHaveBeenCalled();
    } finally {
      view.state.selection.main = { empty: true, from: 0, to: 0 };
    }
  });

  it("formats the document or the selection from the Typst menu", () => {
    openMenu(engineWithProfile("typst"), true);
    fireEvent.click(screen.getByText(menu.formatDocument));
    expect(formatting.formatSource).toHaveBeenCalledWith(view, "document");

    openMenu(engineWithProfile("typst"), true);
    fireEvent.click(screen.getByText(menu.formatSelection));
    expect(formatting.formatSource).toHaveBeenCalledWith(view, "selection");
  });

  it("formats from the LaTeX menu", () => {
    formatting.formatSource.mockClear();
    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(menu.formatDocument));
    expect(formatting.formatSource).toHaveBeenCalledWith(view, "document");
  });

  // Nineteen menu walks: 3.3 s on a Windows runner, over 5 s under load.
  it("writes Typst markup from the Typst menu", () => {
    openMenu(engineWithProfile("typst"), true);

    fireEvent.click(screen.getByText(menu.askAi));
    expect(inlineAi.openInlineEdit).toHaveBeenCalledWith(view);

    const items: [string, string, keyof typeof typstCommands][] = [
      [menu.format, toolbar.bold, "insertTypstBold"],
      [menu.format, toolbar.italic, "insertTypstItalic"],
      [menu.format, toolbar.underline, "insertTypstUnderline"],
      [menu.format, toolbar.strikethrough, "insertTypstStrikethrough"],
      [menu.format, toolbar.inlineCode, "insertTypstRawInline"],
      [menu.format, toolbar.insertLink, "insertTypstLink"],
      [menu.format, menu.toggleComment, "toggleTypstComment"],
      [menu.insert, menu.figure, "insertTypstFigure"],
      [menu.insert, menu.inlineMath, "insertTypstMath"],
      [menu.insert, menu.displayMath, "insertTypstDisplayMath"],
      [menu.insert, menu.numberedEquation, "insertTypstNumberedEquation"],
      [menu.insert, menu.alignedEquations, "insertTypstAlignedMath"],
      [menu.insert, toolbar.fraction, "insertTypstFraction"],
      [menu.insert, menu.quote, "insertTypstQuote"],
      [menu.insert, menu.footnote, "insertTypstFootnote"],
      [menu.insert, menu.crossReference, "insertTypstReference"],
      [menu.insert, menu.addLabel, "addTypstLabel"],
    ];
    for (const [submenu, label, command] of items) {
      openMenu(engineWithProfile("typst"), true);
      clickPath(submenu, label);
      expect(typstCommands[command], label).toHaveBeenCalledOnce();
    }

    openMenu(engineWithProfile("typst"), true);
    clickPath(menu.insert, menu.table);
    expect(typstCommands.insertTypstTable).toHaveBeenCalledWith(3, 3);
    expect(controller.wrapSelection).not.toHaveBeenCalled();
    expect(latexCommands.insertBold).not.toHaveBeenCalled();
  }, 15_000);

  it("jumps to the PDF from the Typst menu only when the project can sync", () => {
    const typst = { ...engineWithProfile("typst"), id: "typst", source_extensions: ["typ"] } as DocumentEngineDescriptor;
    openMenu(typst, true, "", "main.typ");
    fireEvent.click(screen.getByText(toolbar.goToPdfTypst));
    expect(synctex.goToSyncTex).toHaveBeenCalledOnce();

    const unsupported = {
      ...typst,
      capabilities: { ...typst.capabilities, supports_synctex: false },
    } as DocumentEngineDescriptor;
    openMenu(unsupported, true, "", "main.typ");
    expect(screen.queryByText(toolbar.goToPdfTypst)).not.toBeInTheDocument();

    openMenu(LATEX_ENGINE, true, "", "notes.typ");
    expect(screen.queryByText(toolbar.goToPdfTypst)).not.toBeInTheDocument();
    expect(screen.queryByText(toolbar.goToPdf)).not.toBeInTheDocument();
  });

  it("offers no PDF jump for a LaTeX file the Typst project does not compile", () => {
    const typst = {
      ...LATEX_ENGINE,
      id: "typst",
      source_extensions: ["typ"],
      capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst" },
    } as DocumentEngineDescriptor;
    openMenu(typst, true, "", "notes.tex");
    expect(screen.queryByText(toolbar.goToPdf)).not.toBeInTheDocument();
    expect(screen.queryByText(toolbar.goToPdfTypst)).not.toBeInTheDocument();

    openMenu(LATEX_ENGINE, true, "", "chapters/intro.tex");
    expect(screen.getByText(toolbar.goToPdf)).toBeInTheDocument();
  });

  it("opens the Typst heading and list submenus", () => {
    openMenu(engineWithProfile("typst"), true);
    openSubmenus(menu.insert, toolbar.heading);
    for (const level of TYPST_HEADING_LEVELS) {
      expect(screen.getByText(level.label())).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText(TYPST_HEADING_LEVELS[2].label()));
    expect(typstCommands.insertTypstHeading).toHaveBeenCalledWith(TYPST_HEADING_LEVELS[2]);

    openMenu(engineWithProfile("typst"), true);
    clickPath(menu.insert, toolbar.list, toolbar.numberedList);
    expect(typstCommands.insertTypstNumberedList).toHaveBeenCalledOnce();
  });

  it("shows Typst navigation only for features the language server offers", () => {
    openMenu(engineWithProfile("typst"), true, "", "main.typ");
    expect(screen.queryByText(toolbar.goToDefinition)).not.toBeInTheDocument();
    expect(screen.queryByText(toolbar.renameSymbol)).not.toBeInTheDocument();

    typstCommands.typstLanguageServiceOffers.mockImplementation((feature) => feature !== "references");
    openMenu(engineWithProfile("typst"), true, "", "main.typ");
    expect(screen.queryByText(toolbar.findReferences)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText(toolbar.goToDefinition));
    expect(nav.goToDefinition).toHaveBeenCalledWith(view);

    openMenu(engineWithProfile("typst"), true, "", "main.typ");
    fireEvent.click(screen.getByText(toolbar.renameSymbol));
    expect(nav.startRename).toHaveBeenCalledWith(view);
  });

  it("exports the equation under the caret as SVG or PNG from the Typst menu", () => {
    openMenu(engineWithProfile("typst"), true);
    clickPath(menu.importExport, menu.equationAsSvg);
    expect(equationExport.saveEquationAsSvg).toHaveBeenCalledOnce();

    openMenu(engineWithProfile("typst"), true);
    clickPath(menu.importExport, menu.equationAsPng);
    expect(equationExport.saveEquationAsPng).toHaveBeenCalledOnce();
    expect(equationExport.saveEquationAsSvg).toHaveBeenCalledOnce();
  });

  it("writes Markdown markup from the Markdown menu, toggling marks, headings, lists and tables like the toolbar", async () => {
    openMenu(engineWithProfile("markdown"), true);

    fireEvent.click(screen.getByText(menu.askAi));
    expect(inlineAi.openInlineEdit).toHaveBeenCalledWith(view);

    openMenu(engineWithProfile("markdown"), true);
    clickPath(menu.format, toolbar.bold);
    await vi.waitFor(() => expect(markdownTarget.bold).toHaveBeenCalledOnce());

    openMenu(engineWithProfile("markdown"), true);
    clickPath(menu.format, toolbar.italic);
    await vi.waitFor(() => expect(markdownTarget.italic).toHaveBeenCalledOnce());
    expect(controller.wrapSelection).not.toHaveBeenCalled();

    openMenu(engineWithProfile("markdown"), true);
    clickPath(menu.insert, toolbar.heading);
    await vi.waitFor(() => expect(markdownTarget.heading).toHaveBeenCalledWith(1));

    openMenu(engineWithProfile("markdown"), true);
    clickPath(menu.insert, toolbar.bulletedList);
    await vi.waitFor(() => expect(markdownTarget.bullet).toHaveBeenCalledOnce());
    expect(controller.insertAtCursor).not.toHaveBeenCalled();

    openMenu(engineWithProfile("markdown"), true);
    clickPath(menu.insert, menu.table);
    await vi.waitFor(() => expect(markdownTarget.table).toHaveBeenCalledOnce());

    openMenu(engineWithProfile("markdown"), true);
    clickPath(menu.insert, menu.equation);
    expect(controller.wrapSelectionOrPlaceholder).toHaveBeenCalledWith("$$\n", "\n$$\n", "");
  });

  it("lists every LaTeX entry with its shortcut", () => {
    openMenu(LATEX_ENGINE, true);

    expect(screen.getByText(menu.askAi)).toHaveTextContent(keyText("Mod-l"));
    expect(screen.getByText(toolbar.goToDefinition)).toHaveTextContent(keyText("F12"));
    expect(screen.getByText(toolbar.findReferences)).toHaveTextContent(keyText("Shift-F12"));
    expect(screen.getByText(toolbar.renameSymbol)).toHaveTextContent(keyText("F2"));
    expect(screen.getByText(toolbar.goToPdf)).toBeInTheDocument();

    openSubmenus(menu.format);
    expect(screen.getByText(toolbar.bold)).toHaveTextContent(keyText("Mod-b"));
    expect(screen.getByText(toolbar.italic)).toHaveTextContent(keyText("Mod-i"));
    expect(screen.getByText(toolbar.underline)).toBeInTheDocument();
    expect(screen.getByText(toolbar.inlineCode)).toBeInTheDocument();

    openMenu(LATEX_ENGINE, true);
    openSubmenus(menu.insert);
    for (const label of [
      toolbar.heading,
      toolbar.list,
      toolbar.fraction,
      toolbar.blockquote,
      menu.figure,
      menu.table,
      menu.align,
      menu.equation,
      menu.footnote,
      menu.crossReference,
      menu.label,
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("hides the SyncTeX entry for project kinds that have no source mapping", () => {
    openMenu(LATEX_ENGINE, true, "image");

    expect(screen.queryByText(toolbar.goToPdf)).not.toBeInTheDocument();
  });

  it("runs the LaTeX insert commands", () => {
    const items: [string, string, keyof typeof latexCommands][] = [
      [menu.format, toolbar.bold, "insertBold"],
      [menu.format, toolbar.italic, "insertItalic"],
      [menu.format, toolbar.underline, "insertUnderline"],
      [menu.format, toolbar.inlineCode, "insertCode"],
      [menu.insert, menu.figure, "insertFigure"],
      [menu.insert, menu.equation, "insertEquation"],
      [menu.insert, menu.align, "insertAlign"],
      [menu.insert, toolbar.fraction, "insertFraction"],
      [menu.insert, toolbar.blockquote, "insertBlockquote"],
      [menu.insert, menu.footnote, "insertFootnote"],
      [menu.insert, menu.crossReference, "insertRef"],
      [menu.insert, menu.label, "insertLabel"],
    ];
    for (const [submenu, label, command] of items) {
      openMenu(LATEX_ENGINE, true);
      clickPath(submenu, label);
      expect(latexCommands[command], label).toHaveBeenCalledOnce();
    }

    openMenu(LATEX_ENGINE, true);
    clickPath(menu.insert, menu.table);
    expect(latexCommands.insertTable).toHaveBeenCalledWith(3, 3);
  });

  it("opens the heading and list submenus", () => {
    openMenu(LATEX_ENGINE, true);

    openSubmenus(menu.insert, toolbar.heading);
    for (const level of HEADING_LEVELS) {
      expect(screen.getByText(level.label())).toBeInTheDocument();
    }
    fireEvent.click(screen.getByText(HEADING_LEVELS[1].label()));
    expect(latexCommands.insertHeading).toHaveBeenCalledWith(HEADING_LEVELS[1]);

    openMenu(LATEX_ENGINE, true);
    openSubmenus(menu.insert, toolbar.list);
    expect(screen.getByText(menu.enumerate)).toBeInTheDocument();
    fireEvent.click(screen.getByText(menu.itemize));
    expect(latexCommands.insertItemize).toHaveBeenCalledOnce();
  });

  it("explains a missing symbol in the shared lookup notice", () => {
    nav.goToDefinition.mockReturnValue(false);
    nav.findReferences.mockReturnValue(false);
    nav.startRename.mockReturnValue(false);

    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.goToDefinition));
    expect(nav.showLookupResult).toHaveBeenCalledWith(menu.noIndexedSymbol);

    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.findReferences));
    expect(nav.showLookupResult).toHaveBeenCalledTimes(2);
    expect(nav.showLookupResult).toHaveBeenLastCalledWith(menu.noIndexedSymbol);

    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.renameSymbol));
    expect(nav.showLookupResult).toHaveBeenLastCalledWith(menu.noRenamableSymbol);
    expect(nav.explainMissingAnalysis).not.toHaveBeenCalled();
    expect(toasts.info).not.toHaveBeenCalled();
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("adds nothing when navigation has already explained itself", () => {
    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.goToDefinition));
    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.findReferences));
    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.renameSymbol));

    expect(nav.goToDefinition).toHaveBeenCalledWith(view);
    expect(nav.findReferences).toHaveBeenCalledWith(view);
    expect(nav.startRename).toHaveBeenCalledWith(view);
    expect(nav.showLookupResult).not.toHaveBeenCalled();
    expect(toasts.info).not.toHaveBeenCalled();
  });

  it("explains the analysis state instead of denying a rename before the index exists", () => {
    nav.startRename.mockReturnValue(false);
    projectIndex.state = { index: null };

    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.renameSymbol));

    expect(nav.explainMissingAnalysis).toHaveBeenCalledWith(view.state.doc.toString());
    expect(nav.showLookupResult).not.toHaveBeenCalled();
    expect(toasts.info).not.toHaveBeenCalled();
  });

  it("stays quiet when navigation succeeds and jumps to the PDF", () => {
    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.goToDefinition));
    expect(nav.showLookupResult).not.toHaveBeenCalled();
    expect(toasts.info).not.toHaveBeenCalled();

    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(toolbar.goToPdf));
    expect(synctex.goToSyncTex).toHaveBeenCalledOnce();
  });

  it("follows the file language for a Typst file in a LaTeX project", () => {
    openMenu(LATEX_ENGINE, true, "", "notes.typ");
    openSubmenus(menu.insert);
    expect(screen.queryByText(menu.align)).not.toBeInTheDocument();
    expect(screen.getByText(menu.alignedEquations)).toBeInTheDocument();

    openMenu(LATEX_ENGINE, true, "", "notes.typ");
    clickPath(menu.format, toolbar.bold);
    expect(typstCommands.insertTypstBold).toHaveBeenCalledOnce();
    expect(latexCommands.insertBold).not.toHaveBeenCalled();
  });

  it("follows the file language for a Markdown file in a Typst project", async () => {
    openMenu(engineWithProfile("typst"), true, "", "README.md");
    expect(screen.queryByText(menu.importExport)).not.toBeInTheDocument();
    clickPath(menu.format, toolbar.bold);
    await vi.waitFor(() => expect(markdownTarget.bold).toHaveBeenCalled());
    expect(typstCommands.insertTypstBold).not.toHaveBeenCalled();
  });

  it("follows the file language for a LaTeX file in a Typst project", () => {
    openMenu(engineWithProfile("typst"), true, "", "appendix.tex");
    clickPath(menu.format, toolbar.bold);
    expect(latexCommands.insertBold).toHaveBeenCalledOnce();
    expect(controller.wrapSelection).not.toHaveBeenCalled();
  });

  it("keeps the engine menu for files without a source language", () => {
    openMenu(engineWithProfile("typst"), true, "", "refs.bib");
    clickPath(menu.format, toolbar.bold);
    expect(typstCommands.insertTypstBold).toHaveBeenCalledOnce();
  });

  it("skips the caret placement when no editor view is mounted", () => {
    controller.getEditorView.mockReturnValue(null);

    openMenu(LATEX_ENGINE, true);
    fireEvent.click(screen.getByText(menu.askAi));

    expect(view.dispatch).not.toHaveBeenCalled();
    expect(inlineAi.openInlineEdit).not.toHaveBeenCalled();
  });

  it("offers Rename file only when the caret is on a file path", async () => {
    await loadFileRename();
    openMenu(LATEX_ENGINE, true, "", "main.tex");
    expect(screen.queryByText(menu.renameFile)).not.toBeInTheDocument();

    fileRename.pathReferenceUnderCursor.mockReturnValue({ raw: "figures/plot" });
    for (const [engine, path] of [
      [LATEX_ENGINE, "main.tex"],
      [engineWithProfile("typst"), "main.typ"],
      [engineWithProfile("markdown"), "README.md"],
    ] as const) {
      openMenu(engine, true, "", path);
      fireEvent.click(screen.getByText(menu.renameFile));
      expect(fileRename.startFileRenameAtCursor).toHaveBeenLastCalledWith(view);
    }
    expect(fileRename.startFileRenameAtCursor).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["LaTeX", LATEX_ENGINE, true],
    ["Typst", engineWithProfile("typst"), true],
    ["Markdown", engineWithProfile("markdown"), false],
  ] as const)("groups the %s menu into submenus", (_name, engine, importExport) => {
    openMenu(engine, true);

    const roots = screen.getAllByRole("menuitem").map((item) => item.textContent?.replace(/\s+/gu, " ").trim());
    expect(roots.slice(0, 7)).toEqual([
      `${menu.askAi}${keyText("Mod-l")}`,
      enShell.snippets.saveAsSnippet,
      enShell.actions.label,
      `${menu.cut}${keyText("Mod-x")}`,
      `${menu.copy}${keyText("Mod-c")}`,
      `${menu.paste}${keyText("Mod-v")}`,
      `${menu.selectAll}${keyText("Mod-a")}`,
    ]);
    expect(screen.getByText(menu.format)).toHaveAttribute("aria-haspopup", "menu");
    expect(screen.getByText(menu.insert)).toHaveAttribute("aria-haspopup", "menu");
    expect(Boolean(screen.queryByText(menu.importExport))).toBe(importExport);
    for (const nested of [toolbar.bold, menu.table, menu.tableFromFile, menu.equationAsSvg]) {
      expect(screen.queryByText(nested)).not.toBeInTheDocument();
    }
  });

  it("saves the selection as a snippet only while text is selected", () => {
    controller.getEditorView.mockReturnValue(view);
    openMenu(LATEX_ENGINE, true);
    expect(screen.getByTestId("context-save-snippet")).toHaveAttribute("data-disabled");
    clipboard.hasSelectedText.mockReturnValue(true);
    openMenu(LATEX_ENGINE, true);
    const item = screen.getByTestId("context-save-snippet");
    expect(item).not.toHaveAttribute("data-disabled");
    fireEvent.click(item);
    expect(snippetDialog.openSaveSnippet).toHaveBeenCalledOnce();
    clipboard.hasSelectedText.mockReturnValue(false);
    controller.getEditorView.mockReturnValue(null);
  });

  it("keeps the file imports and equation exports in Import and export", () => {
    useTableImportStore.setState({ open: false });
    openMenu(LATEX_ENGINE, true);
    openSubmenus(menu.importExport);
    expect(screen.getByTestId("context-export-equation-svg")).toHaveTextContent(menu.equationAsSvg);
    expect(screen.getByTestId("context-export-equation-png")).toHaveTextContent(menu.equationAsPng);
    expect(screen.queryByTestId("context-convert-latex-math")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("context-table-from-file"));
    expect(useTableImportStore.getState().open).toBe(true);
    useTableImportStore.setState({ open: false });

    openMenu(engineWithProfile("typst"), true);
    openSubmenus(menu.importExport);
    expect(screen.getByTestId("context-table-from-file")).toHaveTextContent(menu.tableFromFile);
    fireEvent.click(screen.getByTestId("context-convert-latex-math"));
    expect(convertMath.convertLatexMathAtSelection).toHaveBeenCalledOnce();
  });

  it("opens nested submenus from the keyboard", () => {
    openMenu(LATEX_ENGINE, true);

    fireEvent.keyDown(screen.getByText(menu.insert), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByText(toolbar.heading), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByText(HEADING_LEVELS[2].label()), { key: "Enter" });

    expect(latexCommands.insertHeading).toHaveBeenCalledWith(HEADING_LEVELS[2]);
  });

  it("enables Cut and Copy only for selected text, and Cut and Paste only in an editable view", () => {
    openMenu(LATEX_ENGINE, true);
    expect(screen.getByText(menu.cut)).toHaveAttribute("data-disabled");
    expect(screen.getByText(menu.copy)).toHaveAttribute("data-disabled");
    expect(screen.getByText(menu.paste)).not.toHaveAttribute("data-disabled");
    expect(screen.getByText(menu.selectAll)).not.toHaveAttribute("data-disabled");

    clipboard.hasSelectedText.mockReturnValue(true);
    openMenu(LATEX_ENGINE, true);
    expect(clipboard.hasSelectedText).toHaveBeenCalledWith(view.state);
    expect(screen.getByText(menu.cut)).not.toHaveAttribute("data-disabled");
    expect(screen.getByText(menu.copy)).not.toHaveAttribute("data-disabled");

    view.state.readOnly = true;
    try {
      openMenu(engineWithProfile("markdown"), true);
      expect(screen.getByText(menu.cut)).toHaveAttribute("data-disabled");
      expect(screen.getByText(menu.copy)).not.toHaveAttribute("data-disabled");
      expect(screen.getByText(menu.paste)).toHaveAttribute("data-disabled");
    } finally {
      view.state.readOnly = false;
    }

    controller.getEditorView.mockReturnValue(null);
    openMenu(engineWithProfile("typst"), true);
    for (const label of [menu.cut, menu.copy, menu.paste, menu.selectAll]) {
      expect(screen.getByText(label), label).toHaveAttribute("data-disabled");
    }
  });

  it("runs the clipboard commands on the editor", () => {
    clipboard.hasSelectedText.mockReturnValue(true);
    const commands: [string, keyof typeof clipboard][] = [
      [menu.cut, "cutSelection"],
      [menu.copy, "copySelection"],
      [menu.paste, "pasteClipboard"],
      [menu.selectAll, "selectAllText"],
    ];
    for (const [label, command] of commands) {
      openMenu(LATEX_ENGINE, true);
      fireEvent.click(screen.getByText(label));
      expect(clipboard[command], label).toHaveBeenCalledWith(view);
    }
  });
});
