import {
  AlignLeft,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  ArrowUpToLine,
  Asterisk,
  Bold,
  Bookmark,
  BookmarkX,
  BookPlus,
  CaseLower,
  CaseSensitive,
  CaseUpper,
  Command as CommandIcon,
  CopyPlus,
  Code,
  Crosshair,
  Divide,
  Download,
  Eraser,
  ExternalLink,
  Focus,
  FileDiff,
  FileJson,
  AppWindow,
  FolderOpen,
  Hammer,
  Hash,
  Highlighter,
  History,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Keyboard,
  LibraryBig,
  Link,
  List,
  MessageSquareCode,
  MessageSquarePlus,
  Mic,
  Monitor,
  NotebookPen,
  Moon,
  MoveVertical,
  Package,
  PanelTopClose,
  Pencil,
  PenTool,
  Play,
  Plus,
  Quote,
  RefreshCw,
  Replace,
  RotateCcw,
  Rows3,
  Save,
  ScanEye,
  ScanSearch,
  SearchCode,
  SeparatorHorizontal,
  Settings,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Square,
  Table2,
  SquareArrowOutUpRight,
  SquareTerminal,
  Strikethrough,
  Sun,
  Table,
  Tag,
  ToolCase,
  Trash2,
  Type,
  Underline,
  X,
  Zap,
  Braces,
  ClipboardPlus,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { ClockCheck } from "@/components/icons/ClockCheck";
import { FileIcon } from "@/components/files/fileIcon";
import { pressedKey } from "@oleafly/editor/pressed-key";
import { registerCommand, type AppContext } from "@oleafly/registry";
import type { Editor, TiptapEditorHTMLElement } from "@tiptap/core";
import { getWysiwygEditor, isWysiwygActive } from "@/components/editor/wysiwyg/controller";
import type { MarkdownTarget } from "@/components/editor/markdown-model";
import { collabRichTextLock } from "@/lib/collab-live-bridge";
import { noteHistoryAt } from "@/lib/open-note-editors";
import { projectCovered } from "@/lib/project-covered";
import { activeFileReadOnly } from "@/lib/read-only-files";
import { linkLanguageFor } from "@/lib/file-links";
import { i18n } from "@/i18n";
import { useSettingsStore } from "@/store/settings";
import { hasBookmarks, removeAllBookmarks } from "@/lib/bookmarks";
import { canPreviewSelection, previewSelection } from "@/features/selection-preview";
import { sectionActionsAvailable } from "@/lib/section-moves";
import { cursorInTable, runTableAction, TABLE_ACTION_GROUPS } from "@/lib/table-tools";
import { useReplaceInProject } from "@/store/replace-in-project";
import { useBuildRecipesStore } from "@/store/build-recipes";
import { openCompilerOptionsSettings } from "@/store/compiler-options";
import { useCompileStore } from "@/store/compile";
import { useTypstDocumentPanelStore } from "@/store/typst-document-panels";
import { useCitationStore } from "@/store/citation";
import { openMissingCitations, openZoteroUpdates } from "@/features/zotero-actions";
import { useZoteroLibraryStore } from "@/store/zotero-library";
import { clearBuildCache, quickCaptureOpen } from "@/lib/tauri";
import { isTauri } from "@tauri-apps/api/core";
import { getEditorView, insertAtCursor, wrapSelection } from "@/components/editor/cm/controller";
import { runMarkdownFormatting } from "@/components/editor/markdown-keymap";
import {
  closeEnvironmentAtCursor,
  deleteLineCommand,
  duplicateSelection,
  EDITOR_COMMANDS,
  type EditorCommandId,
  lowercaseSelection,
  surroundSelectionWithEnvironment,
  titleCaseSelection,
  uppercaseSelection,
} from "@oleafly/editor";
import { handoffToAssistant, revealAssistant } from "@/features/assistant-handoff";
import { toggleFastMath } from "@/features/snippets/fast-math";
import { canSaveSelection, openSaveSnippet } from "@/features/snippets/save-dialog";
import { forwardFromCursor, openPdfAtCursor } from "@/features/synctex";
import { exportCurrentPdf } from "@/features/export";
import { useFilesStore } from "@/store/files";
import {
  closeAllEditorTabs,
  closeAssistantTabs,
  currentEditorTabs,
  openAssistantTabs,
} from "@/components/editor/editor-tabs";
import { useDocumentCitationUiStore } from "@/store/document-citation-ui";
import { openNewTerminal } from "@/lib/terminal-open";
import { runCiteOleaflyAction } from "@/features/cite-oleafly";
import { requestThemePreference } from "@/lib/theme";
import { showSourceControlGraph } from "@/lib/source-control-events";
import {
  engineSyncsPath,
  formattingForPath,
  formattingProfileForPath,
  pathUsesEngineSource,
  sourceLanguageForPath,
  supportsFigureTools,
  type EngineFormattingAction,
} from "@/lib/document-engine";
import { findReferences, goToDefinition, startRename } from "@/lib/index/nav";
import {
  addTypstLabel,
  insertTypstAlignedMath,
  insertTypstDisplayMath,
  insertTypstFigure,
  insertTypstFootnote,
  insertTypstFraction,
  insertTypstLink,
  insertTypstMath,
  insertTypstNumberedEquation,
  insertTypstQuote,
  insertTypstRawInline,
  insertTypstReference,
  insertTypstStrikethrough,
  insertTypstTable,
  insertTypstUnderline,
  toggleTypstComment,
  typstLanguageServiceOffers,
} from "@/components/editor/typst-commands";
import {
  TOOL_DEFINITIONS,
  toolDescription,
  toolName,
  toolTags,
  type ToolDefinition,
} from "@/lib/tool-catalog";
import {
  openDiagramComposerChooser,
  openHomePage,
  openNotes,
  openTool,
  openToolsGallery,
} from "@/features/open-tool";
import { openFolderInNewWindow, openFolderWithPicker, openNewWindow } from "@/features/open-folder";
import { logError } from "@/lib/log";
import { notifyError } from "@/lib/toast";
import { openTypstPackages } from "@/components/typst-packages/open";
import { openLatexPackages } from "@/components/packages/open";
import { useChapterImportStore } from "@/store/chapter-import";
import { matchesShortcut, shortcutKey, useShortcutStore } from "@/store/shortcuts";
import { useEditorKeymapStore } from "@/store/editor-keymap";
import { builtInKey } from "@/lib/built-in-keys";
import { editorActionKeys, untakenBuiltInKey } from "@/lib/editor-action-keys";
import { toggleZenMode } from "@/lib/zen-mode";
import { canDetachPreview, detachPreview, showPreviewInWindow, showPreviewPane, togglePreviewPane } from "@/lib/compile-preview";
import { currentLiveOffer } from "@/features/live-pages/availability";
import { isPreviewDetached } from "@/store/preview-detached";
import {
  PANES,
  moveChanges,
  movePaneToEdge,
  paneLayoutIsDefault,
  resetPaneLayout,
  swapEditorAndPreview,
  usePaneLayoutStore,
  type PaneId,
  type Side,
} from "@/store/pane-layout";
import { SAVED_LAYOUT_LIMIT, useSavedLayoutsStore } from "@/store/saved-layouts";
import { zoomApp } from "@/lib/app-zoom";
import { LAYOUT_PRESET_ICONS, SavedLayoutIcon } from "@/components/icons/LayoutPresetIcons";
import {
  formatSource,
  formattingAvailable,
  type FormatScope,
} from "@/components/editor/cm/language-service-format";

const engine = () => useFilesStore.getState().engine;
const engineLoaded = () => useFilesStore.getState().engineLoaded;
const activeUsesEngineSource = () => {
  const files = useFilesStore.getState();
  return pathUsesEngineSource(files.engine, files.activePath);
};
const activeSourceLanguage = () =>
  engineLoaded() ? sourceLanguageForPath(useFilesStore.getState().activePath) : null;
const activeIsLatexSource = () => activeSourceLanguage() === "latex";
const activeIsTypstSource = () => activeSourceLanguage() === "typst";
const activeIsLatexOrTypstSource = () => activeIsLatexSource() || activeIsTypstSource();
const projectSupportsCitations = () => engineLoaded() && engine().capabilities.features.includes("citations");
const supportsCitations = () => projectSupportsCitations() && activeUsesEngineSource();
const supportsSyncTeX = () => engineLoaded() && engineSyncsPath(engine(), useFilesStore.getState().activePath);
const activeFormattingProfile = () =>
  formattingProfileForPath(engine(), engineLoaded(), useFilesStore.getState().activePath);
let focusOutsidePalette: WeakRef<Element> | null = null;
const rememberFocus = (event: FocusEvent) => {
  if (event.target instanceof Element && !event.target.closest("[cmdk-dialog]")) {
    focusOutsidePalette = new WeakRef(event.target);
  }
};
const shown = (element: Element) => element.isConnected && !element.closest("[hidden], [inert]");
const focusedOutsidePalette = (): Element | null => {
  const element = focusOutsidePalette?.deref() ?? null;
  return element && shown(element) ? element : null;
};
const dialogInFront = () =>
  Boolean(focusedOutsidePalette()?.closest('[role="dialog"], [role="alertdialog"]'));
const noteWritable = (editor: Editor) => !editor.isDestroyed && editor.isEditable && shown(editor.view.dom);
const noteEditorInFocus = (): Editor | null => {
  const dom = focusedOutsidePalette()?.closest<TiptapEditorHTMLElement>(".ProseMirror");
  if (!dom?.editor || noteHistoryAt(dom) === null) return null;
  return noteWritable(dom.editor) ? dom.editor : null;
};
const projectEditorShown = () => !projectCovered() && !dialogInFront() && (isWysiwygActive() || getEditorView() !== null);
const sourceEditorShown = () => projectEditorShown() && !isWysiwygActive();
const projectFormattingAvailable = () => projectEditorShown() && engineLoaded() && activeFormattingProfile() !== "none";
export const engineFormattingAvailable = () => noteEditorInFocus() !== null || projectFormattingAvailable();
const VISUAL_FORMATTING: Readonly<Record<EngineFormattingAction, (target: MarkdownTarget) => void>> = {
  bold: (target) => target.bold(),
  italic: (target) => target.italic(),
  section: (target) => target.heading(1),
  list: (target) => target.bullet(),
};
const visualWritable = (editor: Editor) =>
  !editor.isDestroyed &&
  editor.isEditable &&
  getWysiwygEditor() === editor &&
  projectEditorShown() &&
  !activeFileReadOnly() &&
  collabRichTextLock(useFilesStore.getState().projectId) === null;
const runRichTextFormatting = (editor: Editor, writable: (editor: Editor) => boolean, action: EngineFormattingAction) => {
  if (!writable(editor)) return;
  void import("@/components/editor/markdown-model").then(({ visualTarget }) => {
    if (writable(editor)) VISUAL_FORMATTING[action](visualTarget(editor));
  });
};
export const runEngineFormatting = (action: EngineFormattingAction) => {
  const note = noteEditorInFocus();
  if (note) {
    runRichTextFormatting(note, noteWritable, action);
    return;
  }
  if (!projectFormattingAvailable()) return;
  if (activeFormattingProfile() === "markdown") {
    const visual = getWysiwygEditor();
    if (isWysiwygActive() && visual) runRichTextFormatting(visual, visualWritable, action);
    else runMarkdownFormatting(getEditorView(), action);
    return;
  }
  const formatting = formattingForPath(engine(), engineLoaded(), useFilesStore.getState().activePath, action);
  if (!formatting) return;
  if (formatting.kind === "wrap") wrapSelection(formatting.before, formatting.after);
  else insertAtCursor(formatting.text);
};

const toggleTheme = () => window.dispatchEvent(new CustomEvent("oleafly:toggle-theme"));
const openNewProject = () => useSettingsStore.getState().setNewProjectOpen(true);
const BLANK_PROJECTS = [
  { format: "LaTeX", template: "blank", file: "main.tex" },
  { format: "Typst", template: "blank-typst", file: "main.typ" },
  { format: "Markdown", template: "blank-markdown", file: "main.md" },
  { format: "Quarto", template: "blank-quarto", file: "main.qmd" },
  { format: "Calepin", template: "blank-calepin", file: "main.typ" },
] as const;
const createBlankProject = (template: string) =>
  useFilesStore
    .getState()
    .createFromTemplate(i18n.t(($) => $.library.newProject.untitled), template)
    .catch((error: unknown) =>
      notifyError("create blank project", error, i18n.t(($) => $.library.newProject.createFailed)),
    );
const ENGLISH_KEYWORDS = {
  createProject: "new project create template gallery",
  newBlankProject: "new blank empty project document create scratch",
  theme: "theme dark light appearance mode",
  generateFigure: "figure diagram draw tikz cetz fletcher typst plot chart illustration",
  diagramComposer: "diagram figure tikz composer draw canvas",
  notes: "notes notebook knowledge ideas research journal",
  tools: "tools latex pdf equation bibtex table lab search deadlines gallery",
  settings: "settings preferences options",
  clearCache: "clear build cache clean rebuild stale reset aux",
  newTerminal: "terminal shell console new",
  showDiff: "diff changes turn edits agent review compare",
  documentCitationScan: "citations literature scan document paragraph references find",
  citeOleafly: "citation bibtex bibliography acknowledge oleafly",
  zoteroAddMissing: "zotero missing citations undefined keys bib bibliography repair add better bibtex",
  zoteroUpdate: "zotero update refresh bib entries bibliography changed",
  zoteroSync: "zotero sync refresh library reload",
  closeEnvironment: "close end environment begin latex",
  previewSelection: "preview selection quick compile snippet equation table figure tikz",
  scrollSync: "scroll sync together follow continuous pdf editor",
  sections: "section heading chapter move reorder promote demote level outline structure",
  tableTools: "table tabular row column cell align border booktabs",
  openPdfElsewhere: "external pdf viewer sumatrapdf skim okular zathura open",
  buildRecipes: "recipe build latexmkrc arguments arara make draft steps toolchain",
  compilerOptions: "compiler options flags arguments command line pdflatex xelatex lualatex latexmk tectonic",
  despiteErrors: "compile recompile despite errors force partial pdf nonstopmode",
  surroundEnvironment: "surround wrap environment begin end latex",
  appearance: "theme appearance mode",
  saveSettingsToFolder: "save project settings folder project.json share main document engine",
  openFolder: "open folder directory existing local files disk",
  newWindow: "new window another second project side by side",
  openFolderNewWindow: "open folder new window another second project side by side",
  insertFileLink: "link file path note reference href markdown typst latex",
  formatDocument: "format tidy indent typstyle typst tex-fmt latexindent latex",
  formatSelection: "format selection tidy indent typstyle typst",
  typstPackages: "typst universe packages import library browse vendor",
  latexPackages: "latex ctan packages usepackage preamble install tlmgr browse",
  addChapterFromProject: "thesis chapter paper import merge copy project word docx",
  closeAllEditorTabs: "close all editor tabs files",
  closeAssistantTabs: "close editor tabs files assistant ai agent opened",
  assistantChat: "assistant ai agent chat conversation",
  startDictation: "dictate dictation voice speech microphone transcribe speak talk",
  shortcutReference: "keyboard shortcuts keybindings hotkeys keys",
  zenMode: "zen distraction free focus full screen hide interface minimal writing",
  fastMath: "fast math snippets expand as you type fraction subscript greek latex typst",
  insertSnippet: "snippets templates triggers browse insert",
  saveSnippet: "snippet template save selection reuse",
  visualSettings: "visual mode font typeface text size line height paragraph spacing indent justify heading color zen writing",
  togglePreview: "pdf preview show hide split editor only layout view",
  detachPreview: "pdf preview detach separate new window pop out undock second screen",
  dockPreview: "pdf preview dock attach back window reattach join",
  resetPaneLayout: "reset pane layout order move panels sidebar assistant editor preview terminal default",
  movePaneToEdge: "move pane edge dock side split stack layout",
  moveTerminalUnderAssistant: "move terminal under below assistant chat column stack dock",
  swapEditorPreview: "swap editor preview pdf sides pane order layout",
  saveLayout: "save layout custom arrangement panes sizes name",
  applySavedLayout: "layout saved custom arrangement panes switch apply",
  zoomIn: "zoom in bigger larger magnify scale interface window",
  zoomOut: "zoom out smaller shrink scale interface window",
  resetZoom: "reset zoom actual size 100 percent scale interface window",
  notationTable: "insert notation symbols definitions glossary math",
} as const;

const PANE_EDGE_ICONS = [
  ["left", ArrowLeftToLine],
  ["right", ArrowRightToLine],
  ["top", ArrowUpToLine],
  ["bottom", ArrowDownToLine],
] as const satisfies readonly (readonly [Side, unknown])[];

function paneMovesToEdge(pane: PaneId, side: Side): boolean {
  return moveChanges(usePaneLayoutStore.getState().layout, pane, { kind: "edge", side });
}

const UNDER_ASSISTANT = { kind: "pane", pane: "assistant", side: "bottom" } as const;

const runLanguageServiceFormat = (scope: FormatScope) => {
  const view = getEditorView();
  if (!view) return;
  void formatSource(view, scope);
  view.focus();
};

const EDITOR_COMMAND_KEYWORDS = {
  uppercase: "uppercase upper case capitals selection",
  lowercase: "lowercase lower case selection",
  titleCase: "title case capitalize selection",
  duplicate: "duplicate copy line selection",
  deleteLine: "delete remove line",
} as const;

const EDITOR_COMMAND_PALETTE = [
  { id: "uppercase", run: uppercaseSelection, icon: CaseUpper, order: 491 },
  { id: "lowercase", run: lowercaseSelection, icon: CaseLower, order: 492 },
  { id: "titleCase", run: titleCaseSelection, icon: CaseSensitive, order: 493 },
  { id: "duplicate", run: duplicateSelection, icon: CopyPlus, order: 494 },
  { id: "deleteLine", run: deleteLineCommand, icon: Eraser, order: 495 },
] as const;

const SECTION_COMMANDS = [
  { id: "moveSectionUp", icon: ArrowUp, order: 495.1 },
  { id: "moveSectionDown", icon: ArrowDown, order: 495.2 },
  { id: "promoteSection", icon: IndentDecrease, order: 495.3 },
  { id: "demoteSection", icon: IndentIncrease, order: 495.4 },
] as const;

const MARK_COMMANDS = [
  { id: "highlightText", icon: Highlighter, order: 495.5, languages: ["typst", "latex", "markdown"] },
  { id: "strikeText", icon: Strikethrough, order: 495.51, languages: ["typst", "latex", "markdown"] },
  { id: "insertPageBreak", icon: SeparatorHorizontal, order: 495.52, languages: ["typst", "latex"] },
  { id: "toggleEquationNumber", icon: Hash, order: 495.53, languages: ["latex"] },
] as const;

const BOOKMARK_COMMANDS = [
  { id: "toggleBookmark", icon: Bookmark, order: 495.6 },
  { id: "nextBookmark", icon: ArrowDown, order: 495.61 },
  { id: "previousBookmark", icon: ArrowUp, order: 495.62 },
] as const;

const EDITOR_COMMAND_WORDS: Readonly<Record<string, string>> = {
  highlightText: "highlight mark marker background",
  strikeText: "strikethrough strike cross out",
  insertPageBreak: "page break new page pagebreak newpage clearpage",
  toggleEquationNumber: "equation number unnumbered display math brackets align star",
  toggleBookmark: "bookmark line mark ribbon",
  nextBookmark: "bookmark next jump",
  previousBookmark: "bookmark previous jump",
};

const APPEARANCE_LABEL = {
  system: () => i18n.t(($) => $.shell.commands.appearance.useSystem),
  light: () => i18n.t(($) => $.shell.commands.appearance.useLight),
  dark: () => i18n.t(($) => $.shell.commands.appearance.useDark),
} as const;

const themeLabel = (ctx: AppContext) =>
  ctx.theme === "dark"
    ? i18n.t(($) => $.shell.commands.theme.toLight)
    : i18n.t(($) => $.shell.commands.theme.toDark);
const themeIcon = (ctx: AppContext) =>
  ctx.theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />;
const TOOL_COMMAND_ICON_COLOR: Record<ToolDefinition["tone"], string> = {
  rose: "text-rose-600 dark:text-rose-300",
  violet: "text-violet-600 dark:text-violet-300",
  emerald: "text-emerald-600 dark:text-emerald-300",
  cyan: "text-cyan-600 dark:text-cyan-300",
  blue: "text-blue-600 dark:text-blue-300",
  sky: "text-sky-600 dark:text-sky-300",
  amber: "text-amber-600 dark:text-amber-300",
};

type CommandFilesState = ReturnType<typeof useFilesStore.getState>;

function selectedEditorText(): string | undefined {
  const view = getEditorView();
  if (!view) return undefined;
  const sel = view.state.selection.main;
  if (sel.from === sel.to) return undefined;
  return view.state.sliceDoc(sel.from, sel.to).trim() || undefined;
}

function documentScanSource(files: CommandFilesState): string | undefined {
  const selected = selectedEditorText();
  if (selected) return selected;
  const active = files.activePath;
  if (active && /\.tex$/i.test(active)) {
    const content = files.files[active]?.content?.trim();
    if (content) return content;
  }
  if (files.mainDoc) {
    const content = files.files[files.mainDoc]?.content?.trim();
    if (content) return content;
  }
  return undefined;
}

function documentScanBibOverride(files: CommandFilesState): string | null {
  return (
    files.tree
      .filter((entry) => !entry.is_dir && entry.path.endsWith(".bib"))
      .map((entry) => files.files[entry.path]?.content ?? "")
      .filter(Boolean)
      .join("\n\n") || null
  );
}

type PaletteRegistrar = (cmd: Omit<Parameters<typeof registerCommand>[0], "surfaces">) => void;

function onEditor(palette: PaletteRegistrar, editorShown: () => boolean): PaletteRegistrar {
  return ({ when, run, ...cmd }) =>
    palette({
      ...cmd,
      when: (ctx) => editorShown() && (when?.(ctx) ?? true),
      run: (ctx) => {
        if (editorShown()) run(ctx);
      },
    });
}

const TYPST_NAVIGATION_KEYWORDS = {
  goToDefinition: "definition jump symbol navigate typst",
  findReferences: "references usages symbol typst",
  renameSymbol: "rename symbol refactor typst",
  toggleComment: "comment uncomment line block typst",
} as const;

const DOCUMENT_SETTINGS_KEYWORDS =
  "documentclass geometry babel polyglossia fontspec setspace secnumdepth numberwithin yaml frontmatter pandoc mainfont variants";

function runWithEditorView(action: (view: NonNullable<ReturnType<typeof getEditorView>>) => unknown) {
  const view = getEditorView();
  if (view) action(view);
}

function registerTypstPaletteCommands(palette: PaletteRegistrar, editing: PaletteRegistrar) {
  const insertGroup = () => i18n.t(($) => $.shell.commandGroups.insert);
  const editorGroup = () => i18n.t(($) => $.shell.commandGroups.editor);
  const insertions = [
    ["underline", () => i18n.t(($) => $.shell.commands.underline.label), Underline, 411, insertTypstUnderline, "underline"],
    ["strikethrough", () => i18n.t(($) => $.shell.commands.strikethrough.label), Strikethrough, 412, insertTypstStrikethrough],
    ["inline-code", () => i18n.t(($) => $.shell.commands.inlineCode.label), Code, 413, insertTypstRawInline, "typewriter"],
    ["link", () => i18n.t(($) => $.shell.commands.link.label), Link, 414, insertTypstLink],
    ["footnote", () => i18n.t(($) => $.shell.commands.footnote.label), Asterisk, 435, insertTypstFootnote],
    ["quote", () => i18n.t(($) => $.shell.commands.quote.label), Quote, 436, insertTypstQuote],
    ["inline-math", () => i18n.t(($) => $.shell.commands.inlineMath.label), Sigma, 461, insertTypstMath, "inlineMath"],
    [
      "numbered-equation",
      () => i18n.t(($) => $.shell.commands.numberedEquation.label),
      Hash,
      462,
      () => void insertTypstNumberedEquation(),
      "equation",
    ],
    ["aligned-equations", () => i18n.t(($) => $.shell.commands.alignedEquations.label), Rows3, 463, insertTypstAlignedMath],
    ["fraction", () => i18n.t(($) => $.shell.commands.fraction.label), Divide, 464, insertTypstFraction, "fraction"],
    ["cross-reference", () => i18n.t(($) => $.shell.commands.crossReference.label), Tag, 471, insertTypstReference],
  ] as const;
  for (const [id, label, Icon, order, run, action] of insertions) {
    editing({
      id: `palette.typst-${id}`,
      group: insertGroup,
      label,
      icon: () => <Icon className="size-4" />,
      keys: action ? () => editorActionKeys(action)[0] ?? "" : undefined,
      order,
      when: activeIsTypstSource,
      run,
    });
  }
  const insightsProject = () => {
    if (!engineLoaded()) return false;
    const format = engine().source_format;
    if (format === "latex") {
      const kind = useFilesStore.getState().projectKind;
      return kind !== "diagram" && kind !== "image";
    }
    return format === "typst" || format === "markdown";
  };
  palette({
    id: "palette.document-insights",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.typstInsights.label),
    keywords: () => i18n.t(($) => $.shell.commands.typstInsights.keywords),
    icon: () => <ScanSearch className="size-4" />,
    order: 296,
    when: insightsProject,
    run: () => useTypstDocumentPanelStore.getState().openPanel("insights"),
  });
  palette({
    id: "palette.document-settings",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.typstDocumentSettings.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.typstDocumentSettings.keywords)} ${DOCUMENT_SETTINGS_KEYWORDS}`,
    icon: () => <SlidersHorizontal className="size-4" />,
    order: 297,
    when: insightsProject,
    run: () => useTypstDocumentPanelStore.getState().openPanel("settings"),
  });
  const navigation = [
    {
      id: "go-to-definition",
      feature: "definition",
      label: () => i18n.t(($) => $.shell.commands.goToDefinition.label),
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.goToDefinition.keywords)} ${TYPST_NAVIGATION_KEYWORDS.goToDefinition}`,
      icon: ArrowRightToLine,
      keyId: "goToDefinition",
      order: 482,
      run: goToDefinition,
    },
    {
      id: "find-references",
      feature: "references",
      label: () => i18n.t(($) => $.shell.commands.findReferences.label),
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.findReferences.keywords)} ${TYPST_NAVIGATION_KEYWORDS.findReferences}`,
      icon: SearchCode,
      keyId: "findReferences",
      order: 483,
      run: findReferences,
    },
    {
      id: "rename-symbol",
      feature: "rename",
      label: () => i18n.t(($) => $.shell.commands.renameSymbol.label),
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.renameSymbol.keywords)} ${TYPST_NAVIGATION_KEYWORDS.renameSymbol}`,
      icon: Pencil,
      keyId: "renameSymbol",
      order: 484,
      run: startRename,
    },
  ] as const;
  for (const entry of navigation) {
    editing({
      id: `palette.typst-${entry.id}`,
      group: editorGroup,
      label: entry.label,
      keywords: entry.keywords,
      icon: () => <entry.icon className="size-4" />,
      keys: () => builtInKey(entry.keyId),
      order: entry.order,
      when: () => activeIsTypstSource() && typstLanguageServiceOffers(entry.feature),
      run: () => runWithEditorView(entry.run),
    });
  }
  editing({
    id: "palette.typst-toggle-comment",
    group: editorGroup,
    label: () => i18n.t(($) => $.shell.commands.toggleComment.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.toggleComment.keywords)} ${TYPST_NAVIGATION_KEYWORDS.toggleComment}`,
    icon: () => <MessageSquareCode className="size-4" />,
    keys: () => useEditorKeymapStore.getState().keys.toggleComment,
    order: 485,
    when: activeIsTypstSource,
    run: toggleTypstComment,
  });
}

export function registerOmnibarCommands() {
  registerCommand({
    id: "omnibar.create",
    surfaces: ["omnibar"],
    label: () => i18n.t(($) => $.shell.commands.createProject.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.createProject.keywords)} ${ENGLISH_KEYWORDS.createProject}`,
    icon: () => <Plus className="size-4" />,
    order: 10,
    run: openNewProject,
  });
  registerCommand({
    id: "omnibar.theme",
    surfaces: ["omnibar"],
    label: themeLabel,
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.theme.keywords)} ${ENGLISH_KEYWORDS.theme}`,
    icon: themeIcon,
    order: 40,
    run: toggleTheme,
  });
  registerCommand({
    id: "omnibar.figure",
    surfaces: ["omnibar"],
    label: () => i18n.t(($) => $.shell.commands.generateFigure.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.generateFigure.keywords)} ${ENGLISH_KEYWORDS.generateFigure}`,
    icon: () => <Sparkles className="size-4" />,
    order: 30,
    when: (ctx) => !!ctx.projectId && supportsFigureTools(engine(), engineLoaded()),
    run: () => {
      useSettingsStore.getState().setAssistantOpen(true);
      handoffToAssistant("Draw a figure of ");
    },
  });
  registerCommand({
    id: "omnibar.diagram-composer",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.diagramComposer.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.diagramComposer.keywords)} ${ENGLISH_KEYWORDS.diagramComposer}`,
    slash: ["diagram-composer", "diagram"],
    hint: "/diagram-composer",
    icon: () => <PenTool className="size-4" />,
    order: 20,
    run: () => openDiagramComposerChooser(),
  });
  registerCommand({
    id: "omnibar.notes",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.notes.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.notes.keywords)} ${ENGLISH_KEYWORDS.notes}`,
    icon: () => <NotebookPen className="size-4" />,
    order: 21,
    when: () => useSettingsStore.getState().notes === true,
    run: () => void openNotes(),
  });
  registerCommand({
    id: "omnibar.notes-quick-capture",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.notesQuickCapture.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.notesQuickCapture.keywords)} quick capture jot inbox`,
    icon: () => <NotebookPen className="size-4" />,
    keys: () => shortcutKey("notesQuickCapture"),
    order: 22,
    when: () => isTauri() && useSettingsStore.getState().notes === true,
    run: () => void quickCaptureOpen().catch((error: unknown) => logError("open quick capture", error)),
  });
  registerCommand({
    id: "omnibar.tools",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.tools.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.tools.keywords)} ${ENGLISH_KEYWORDS.tools}`,
    slash: ["tools"],
    hint: "/tools",
    icon: () => <ToolCase className="size-4" />,
    order: 290,
    when: (ctx) => ctx.latexToolsEnabled === true,
    run: () => void openToolsGallery(),
  });
  TOOL_DEFINITIONS.forEach((tool, index) => {
    registerCommand({
      id: `tool.${tool.id}`,
      surfaces: ["omnibar", "palette"],
      group: () => i18n.t(($) => $.shell.commandGroups.tools),
      label: () => i18n.t(($) => $.shell.commands.openTool, { name: toolName(tool.id) }),
      keywords: () =>
        `${toolName(tool.id)} ${toolDescription(tool.id)} ${toolTags(tool.id).join(" ")} ${tool.slash.join(" ")}`,
      slash: tool.slash,
      hint: `/${tool.slash[0]}`,
      icon: () => (
        <tool.icon
          className={`size-4 ${TOOL_COMMAND_ICON_COLOR[tool.tone]}`}
        />
      ),
      order: 330 + index,
      when: (ctx) => ctx.latexToolsEnabled === true,
      run: () => void openTool(tool),
    });
  });
  registerCommand({
    id: "omnibar.settings",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.settings.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.settings.keywords)} ${ENGLISH_KEYWORDS.settings}`,
    icon: () => <Settings className="size-4" />,
    keys: () => shortcutKey("openSettings"),
    order: 50,
    run: () => useSettingsStore.getState().setSettingsOpen(true),
  });
}

const startDictation = () =>
  Promise.all([import("@/lib/dictation"), import("@/store/dictation")])
    .then(([dictation, { useDictationStore }]) => {
      if (!dictation.requestDictation()) revealAssistant();
      return useDictationStore.getState().hold ? dictation.releaseDictation : null;
    })
    .catch((error: unknown) => {
      void logError("start dictation", error);
      return null;
    });
const startDictationCommand = () => void startDictation();
let heldDictation: Promise<(() => void) | null> | null = null;
const startDictationKey = (event: KeyboardEvent) => {
  if (event.defaultPrevented || event.repeat) return;
  if (!matchesShortcut(event, useShortcutStore.getState().bindings.startDictation)) return;
  event.preventDefault();
  heldDictation = startDictation();
};
const HELD_MODIFIERS = { Meta: "mod", Control: "ctrl", Shift: "shift", Alt: "alt" } as const;
const releaseDictationKey = (event: KeyboardEvent) => {
  if (!heldDictation) return;
  const binding = useShortcutStore.getState().bindings.startDictation;
  const modifier = HELD_MODIFIERS[event.key as keyof typeof HELD_MODIFIERS];
  const released = modifier
    ? Boolean(binding[modifier]) || (modifier === "ctrl" && Boolean(binding.mod))
    : pressedKey(event) === binding.key.toLowerCase();
  if (!released) return;
  const held = heldDictation;
  heldDictation = null;
  void held.then((release) => release?.());
};

export function registerPaletteCommands() {
  const ins = (text: string) => () => insertAtCursor(text);
  const latexFigure = ins(
    "\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{}\n  \\caption{}\n\\end{figure}\n",
  );
  const latexTable = ins(
    "\\begin{table}[htbp]\n  \\centering\n  \\caption{}\n  \\begin{tabular}{ll}\n    & \\\\\n  \\end{tabular}\n\\end{table}\n",
  );
  const latexEquation = ins("\\begin{equation}\n  \n\\end{equation}\n");
  const latexLabel = ins(String.raw`\label{}`);
  const palette: PaletteRegistrar = (cmd) => registerCommand({ ...cmd, surfaces: ["palette"] });
  const editing = onEditor(palette, projectEditorShown);
  const sourceEditing = onEditor(palette, sourceEditorShown);
  globalThis.document?.addEventListener("focusin", rememberFocus, true);
  globalThis.document?.addEventListener("keydown", startDictationKey, true);
  globalThis.document?.addEventListener("keyup", releaseDictationKey, true);

  palette({
    id: "palette.new-project",
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.newProject.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.createProject.keywords)} ${ENGLISH_KEYWORDS.createProject}`,
    icon: () => <Plus className="size-4" />,
    keys: () => shortcutKey("newProject"),
    order: 100,
    run: openNewProject,
  });
  BLANK_PROJECTS.forEach(({ format, template, file }, index) => {
    palette({
      id: `palette.new-${template}`,
      group: () => i18n.t(($) => $.shell.commandGroups.project),
      label: () => i18n.t(($) => $.shell.commands.newBlankProject.label, { format }),
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.newBlankProject.keywords)} ${ENGLISH_KEYWORDS.newBlankProject}`,
      icon: () => <FileIcon name={file} />,
      order: 101 + index,
      run: () => void createBlankProject(template),
    });
  });
  registerCommand({
    id: "palette.open-folder",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.openFolder.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.openFolder.keywords)} ${ENGLISH_KEYWORDS.openFolder}`,
    icon: () => <FolderOpen className="size-4" />,
    keys: () => shortcutKey("openFolder"),
    order: 110,
    run: () => void openFolderWithPicker(),
  });
  registerCommand({
    id: "palette.open-folder-new-window",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.openFolderNewWindow.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.openFolderNewWindow.keywords)} ${ENGLISH_KEYWORDS.openFolderNewWindow}`,
    icon: () => <FolderOpen className="size-4" />,
    order: 111,
    when: () => isTauri(),
    run: () => void openFolderInNewWindow(),
  });
  registerCommand({
    id: "palette.new-window",
    surfaces: ["omnibar", "palette"],
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.newWindow.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.newWindow.keywords)} ${ENGLISH_KEYWORDS.newWindow}`,
    icon: () => <AppWindow className="size-4" />,
    keys: () => shortcutKey("newWindow"),
    order: 112,
    when: () => isTauri(),
    run: () => void openNewWindow(),
  });
  palette({
    id: "palette.save-settings-to-folder",
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.saveSettingsToFolder.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.saveSettingsToFolder.keywords)} ${ENGLISH_KEYWORDS.saveSettingsToFolder}`,
    icon: () => <FileJson className="size-4" />,
    order: 120,
    when: (ctx) => !!ctx.projectId && useFilesStore.getState().manifestHome === "device",
    run: () => void useFilesStore.getState().saveSettingsToFolder(),
  });
  const projectNotesShown = (ctx: AppContext) =>
    !!ctx.projectId && ctx.projectKind !== "note" && useSettingsStore.getState().notes;
  palette({
    id: "palette.project-notes",
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.projectNotes.open),
    keywords: () => `${i18n.t(($) => $.shell.commands.projectNotes.keywords)} notes research linked related project`,
    icon: () => <NotebookPen className="size-4" />,
    order: 125,
    when: projectNotesShown,
    run: () => {
      const settings = useSettingsStore.getState();
      settings.setRailTab("notes");
      settings.setShowTree(true);
    },
  });
  palette({
    id: "palette.new-project-note-file",
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.projectNotes.newShared),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.projectNotes.keywords)} notes research new create project shared file folder`,
    icon: () => <NotebookPen className="size-4" />,
    order: 126,
    when: projectNotesShown,
    run: (ctx) => {
      const projectId = ctx.projectId;
      if (!projectId) return;
      void import("@/components/notes/project-note-actions").then(
        (module) => module.createProjectNoteFile(projectId, ""),
        (error: unknown) => logError("load project notes", error),
      );
    },
  });
  palette({
    id: "palette.new-project-note",
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.projectNotes.newPersonal),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.projectNotes.keywords)} notes research new create project personal private mine`,
    icon: () => <NotebookPen className="size-4" />,
    order: 127,
    when: projectNotesShown,
    run: (ctx) => {
      const projectId = ctx.projectId;
      if (!projectId) return;
      void import("@/components/notes/project-notes").then(
        (module) => module.startProjectNote(projectId),
        (error: unknown) => logError("load project notes", error),
      );
    },
  });

  palette({
    id: "palette.recompile",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.recompile.label),
    icon: () => <Play className="size-4" />,
    keys: () => shortcutKey("recompile"),
    order: 200,
    run: () => void useCompileStore.getState().recompile(),
  });
  palette({
    id: "palette.recompile-despite-errors",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.despiteErrors.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.despiteErrors.keywords)} ${ENGLISH_KEYWORDS.despiteErrors}`,
    icon: () => <Play className="size-4" />,
    order: 201,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().source_format === "latex",
    run: () => void useCompileStore.getState().recompile({ despiteErrors: true }),
  });
  palette({
    id: "palette.compiler-options",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.compilerOptions.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.compilerOptions.keywords)} ${ENGLISH_KEYWORDS.compilerOptions}`,
    icon: () => <SlidersHorizontal className="size-4" />,
    order: 213,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().source_format === "latex",
    run: openCompilerOptionsSettings,
  });
  palette({
    id: "palette.build-recipes",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.buildRecipes.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.buildRecipes.keywords)} ${ENGLISH_KEYWORDS.buildRecipes}`,
    icon: () => <Hammer className="size-4" />,
    order: 212,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().source_format === "latex",
    run: () => {
      const { projectId } = useFilesStore.getState();
      if (projectId) useBuildRecipesStore.getState().open(projectId);
    },
  });
  palette({
    id: "palette.autocompile",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () =>
      useCompileStore.getState().autoCompile
        ? i18n.t(($) => $.shell.commands.autoCompile.disable)
        : i18n.t(($) => $.shell.commands.autoCompile.enable),
    icon: () => <Zap className="size-4" />,
    order: 210,
    run: () => {
      const c = useCompileStore.getState();
      c.setAutoCompile(!c.autoCompile);
    },
  });
  palette({
    id: "palette.live-pages",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () =>
      useCompileStore.getState().live
        ? i18n.t(($) => $.shell.commands.livePages.disable)
        : i18n.t(($) => $.shell.commands.livePages.enable),
    icon: () => <Zap className="size-4" />,
    order: 215,
    when: () => currentLiveOffer()?.obstacle === null,
    run: () => {
      const { live, setCompileTiming } = useCompileStore.getState();
      setCompileTiming(live ? "auto" : "live");
      if (!live) showPreviewPane();
    },
  });
  editing({
    id: "palette.synctex",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () =>
      engineLoaded() && engine().id === "typst"
        ? i18n.t(($) => $.shell.commands.synctex.typstLabel)
        : i18n.t(($) => $.shell.commands.synctex.label),
    icon: () => <Crosshair className="size-4" />,
    keys: () => shortcutKey("forwardSync"),
    order: 220,
    when: supportsSyncTeX,
    run: () => void forwardFromCursor(),
  });
  sourceEditing({
    id: "palette.preview-selection",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.editor.selectionPreview.command),
    keywords: () => ENGLISH_KEYWORDS.previewSelection,
    icon: () => <ScanEye className="size-4" />,
    order: 221,
    when: canPreviewSelection,
    run: () => void previewSelection(),
  });
  palette({
    id: "palette.toggle-scroll-sync",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () =>
      useSettingsStore.getState().scrollSync
        ? i18n.t(($) => $.shell.commands.scrollSync.disable)
        : i18n.t(($) => $.shell.commands.scrollSync.enable),
    keywords: () => ENGLISH_KEYWORDS.scrollSync,
    icon: () => <MoveVertical className="size-4" />,
    order: 223,
    when: supportsSyncTeX,
    run: () => {
      const settings = useSettingsStore.getState();
      settings.setScrollSync(!settings.scrollSync);
    },
  });
  palette({
    id: "palette.open-pdf-elsewhere",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.openPdfElsewhere.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.openPdfElsewhere.keywords)} ${ENGLISH_KEYWORDS.openPdfElsewhere}`,
    icon: () => <ExternalLink className="size-4" />,
    order: 222,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().capabilities.produces_pdf,
    run: () => void openPdfAtCursor(),
  });
  palette({
    id: "palette.export-pdf",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.exportPdf.label),
    icon: () => <Download className="size-4" />,
    order: 230,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().capabilities.produces_pdf,
    run: () => void exportCurrentPdf(),
  });
  palette({
    id: "palette.clear-cache",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.clearCache.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.clearCache.keywords)} ${ENGLISH_KEYWORDS.clearCache}`,
    icon: () => <Trash2 className="size-4" />,
    order: 240,
    when: (ctx) => !!ctx.projectId,
    run: (ctx) => {
      const pid = ctx.projectId;
      if (!pid) return;
      void (async () => {
        try {
          await clearBuildCache(pid);
        } catch {
          /* best effort: fall through to a normal recompile */
        }
        await useCompileStore.getState().recompile();
      })();
    },
  });

  palette({
    id: "palette.word-count",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.wordCount.label),
    icon: () => <Sigma className="size-4" />,
    order: 300,
    run: () => useSettingsStore.getState().setWordCountOpen(true),
  });
  palette({
    id: "palette.history",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.gitHistory.label),
    icon: () => <List className="size-4" />,
    order: 310,
    when: (ctx) => !!ctx.projectId,
    run: () => {
      const settings = useSettingsStore.getState();
      settings.setRailTab("source");
      settings.setShowTree(true);
      showSourceControlGraph();
    },
  });
  palette({
    id: "palette.checkpoints",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.checkpoints.label),
    icon: () => <ClockCheck className="size-4" />,
    order: 315,
    run: () => useSettingsStore.getState().openVersioning(),
  });
  palette({
    id: "palette.show-diff",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.showDiff.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.showDiff.keywords)} ${ENGLISH_KEYWORDS.showDiff}`,
    icon: () => <FileDiff className="size-4" />,
    keys: () => shortcutKey("toggleDiffPanel"),
    order: 316,
    when: (ctx) => !!ctx.projectId,
    run: () =>
      void import("@/components/editor/diff/turn-diff")
        .then((diff) => diff.showDiffPanel())
        .catch((error: unknown) => logError("show diff", error)),
  });
  palette({
    id: "palette.new-terminal",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.newTerminal.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.newTerminal.keywords)} ${ENGLISH_KEYWORDS.newTerminal}`,
    icon: () => <SquareTerminal className="size-4" />,
    keys: () => shortcutKey("newTerminal"),
    order: 318,
    when: (ctx) => !!ctx.projectId,
    run: () => openNewTerminal(),
  });
  editing({
    id: "palette.add-citation",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.addCitation.label),
    icon: () => <Quote className="size-4" />,
    hint: () => i18n.t(($) => $.shell.commands.addCitation.hint),
    order: 320,
    when: supportsCitations,
    run: () => useCitationStore.getState().setOpen(true),
  });
  palette({
    id: "palette.zotero-add-missing",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.zoteroAddMissing.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.zoteroAddMissing.keywords)} ${ENGLISH_KEYWORDS.zoteroAddMissing}`,
    icon: () => <LibraryBig className="size-4" />,
    order: 320,
    when: (ctx) => !!ctx.projectId && projectSupportsCitations(),
    run: openMissingCitations,
  });
  palette({
    id: "palette.zotero-update",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.zoteroUpdate.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.zoteroUpdate.keywords)} ${ENGLISH_KEYWORDS.zoteroUpdate}`,
    icon: () => <RefreshCw className="size-4" />,
    order: 320,
    when: (ctx) => !!ctx.projectId && projectSupportsCitations(),
    run: openZoteroUpdates,
  });
  palette({
    id: "palette.add-chapter-from-project",
    group: () => i18n.t(($) => $.shell.commandGroups.project),
    label: () => i18n.t(($) => $.shell.commands.addChapterFromProject.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.addChapterFromProject.keywords)} ${ENGLISH_KEYWORDS.addChapterFromProject}`,
    icon: () => <BookPlus className="size-4" />,
    order: 126,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().source_format === "latex",
    run: () => useChapterImportStore.getState().setOpen(true),
  });
  palette({
    id: "palette.zotero-sync",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.zoteroSync.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.zoteroSync.keywords)} ${ENGLISH_KEYWORDS.zoteroSync}`,
    icon: () => <RefreshCw className="size-4" />,
    order: 320,
    run: () => {
      void useZoteroLibraryStore.getState().sync({ force: true });
    },
  });
  palette({
    id: "palette.typst-packages",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.typstPackages.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.typstPackages.keywords)} ${ENGLISH_KEYWORDS.typstPackages}`,
    icon: () => <Package className="size-4" />,
    order: 321,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().id === "typst",
    run: openTypstPackages,
  });
  palette({
    id: "palette.latex-packages",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.latexPackages.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.latexPackages.keywords)} ${ENGLISH_KEYWORDS.latexPackages}`,
    icon: () => <Package className="size-4" />,
    order: 321,
    when: (ctx) => !!ctx.projectId && engineLoaded() && engine().source_format === "latex",
    run: openLatexPackages,
  });
  palette({
    id: "document-citation-scan",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.documentCitationScan.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.documentCitationScan.keywords)} ${ENGLISH_KEYWORDS.documentCitationScan}`,
    icon: () => <LibraryBig className="size-4 text-blue-600 dark:text-blue-300" />,
    order: 322,
    run: () => {
      const files = useFilesStore.getState();
      useDocumentCitationUiStore
        .getState()
        .requestDocumentScan(
          documentScanSource(files),
          documentScanBibOverride(files),
        );
      void openHomePage("literature-search");
    },
  });

  palette({
    id: "palette.cite-oleafly",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.citeOleafly.label),
    icon: () => <Quote className="size-4" />,
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.citeOleafly.keywords)} ${ENGLISH_KEYWORDS.citeOleafly}`,
    order: 395,
    when: (ctx) => !!ctx.projectId,
    run: () => void runCiteOleaflyAction(),
  });
  palette({
    id: "palette.bold",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.bold.label),
    icon: () => <Bold className="size-4" />,
    keys: () => builtInKey("bold"),
    order: 400,
    when: engineFormattingAvailable,
    run: () => runEngineFormatting("bold"),
  });
  palette({
    id: "palette.italic",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.italic.label),
    icon: () => <Italic className="size-4" />,
    keys: () => builtInKey("italic"),
    order: 410,
    when: engineFormattingAvailable,
    run: () => runEngineFormatting("italic"),
  });
  palette({
    id: "palette.section",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.section.label),
    icon: () => <Square className="size-4" />,
    order: 420,
    when: engineFormattingAvailable,
    run: () => runEngineFormatting("section"),
  });
  sourceEditing({
    id: "palette.insert-file-link",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.insertFileLink.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.insertFileLink.keywords)} ${ENGLISH_KEYWORDS.insertFileLink}`,
    icon: () => <Link className="size-4" />,
    order: 425,
    when: (ctx) => linkLanguageFor(ctx.activeDocumentPath) !== null,
    run: () => void import("@/features/file-links").then((links) => links.startFileLinkInsertion()),
  });
  palette({
    id: "palette.list",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.list.label),
    icon: () => <List className="size-4" />,
    order: 430,
    when: engineFormattingAvailable,
    run: () => runEngineFormatting("list"),
  });
  sourceEditing({
    id: "palette.figure",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.figure.label),
    icon: () => <ImageIcon className="size-4" />,
    order: 440,
    when: activeIsLatexOrTypstSource,
    run: () => {
      if (activeIsTypstSource()) void insertTypstFigure();
      else latexFigure();
    },
  });
  sourceEditing({
    id: "palette.table",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.table.label),
    icon: () => <Table className="size-4" />,
    order: 450,
    when: activeIsLatexOrTypstSource,
    run: () => {
      if (activeIsTypstSource()) void insertTypstTable(2, 2);
      else latexTable();
    },
  });
  sourceEditing({
    id: "palette.notation-table",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.notationTable.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.notationTable.keywords)} ${ENGLISH_KEYWORDS.notationTable}`,
    icon: () => <Sigma className="size-4" />,
    order: 455,
    when: activeIsLatexSource,
    run: () =>
      void import("@/features/notation-table").then(
        (module) => module.insertNotationTable(),
        (error: unknown) => logError("load notation table", error),
      ),
  });
  sourceEditing({
    id: "palette.equation",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.equation.label),
    icon: () => <Sigma className="size-4" />,
    keys: () => editorActionKeys(activeIsTypstSource() ? "displayMath" : "equation")[0] ?? "",
    order: 460,
    when: activeIsLatexOrTypstSource,
    run: () => {
      if (activeIsTypstSource()) insertTypstDisplayMath();
      else latexEquation();
    },
  });
  sourceEditing({
    id: "palette.label",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.label.label),
    icon: () => <Tag className="size-4" />,
    order: 470,
    when: activeIsLatexOrTypstSource,
    run: () => {
      if (activeIsTypstSource()) void addTypstLabel();
      else latexLabel();
    },
  });
  registerTypstPaletteCommands(palette, sourceEditing);

  sourceEditing({
    id: "palette.close-environment",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.closeEnvironment.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.closeEnvironment.keywords)} ${ENGLISH_KEYWORDS.closeEnvironment}`,
    icon: () => <Square className="size-4" />,
    keys: () => editorActionKeys("closeEnvironment")[0] ?? "",
    order: 480,
    when: activeIsLatexSource,
    run: () => {
      const view = getEditorView();
      if (!view) return;
      const spec = closeEnvironmentAtCursor(view.state);
      if (!spec) return;
      view.dispatch(spec);
      view.focus();
    },
  });
  sourceEditing({
    id: "palette.surround-environment",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.surroundEnvironment.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.surroundEnvironment.keywords)} ${ENGLISH_KEYWORDS.surroundEnvironment}`,
    icon: () => <PenTool className="size-4" />,
    keys: () => editorActionKeys("insertEnvironment")[0] ?? "",
    order: 490,
    when: activeIsLatexSource,
    run: () => {
      const view = getEditorView();
      if (!view) return;
      if (surroundSelectionWithEnvironment(view)) view.focus();
    },
  });
  sourceEditing({
    id: "palette.format-document",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.formatDocument.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.formatDocument.keywords)} ${ENGLISH_KEYWORDS.formatDocument}`,
    icon: () => <AlignLeft className="size-4" />,
    keys: () => untakenBuiltInKey("formatTypstDocument"),
    order: 488,
    when: formattingAvailable,
    run: () => runLanguageServiceFormat("document"),
  });
  sourceEditing({
    id: "palette.format-selection",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.formatSelection.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.formatSelection.keywords)} ${ENGLISH_KEYWORDS.formatSelection}`,
    icon: () => <AlignLeft className="size-4" />,
    order: 489,
    when: formattingAvailable,
    run: () => runLanguageServiceFormat("selection"),
  });
  TABLE_ACTION_GROUPS.flat().forEach((action, index) => {
    sourceEditing({
      id: `palette.table-${action}`,
      group: () => i18n.t(($) => $.shell.commandGroups.editor),
      label: () =>
        i18n.t(($) => $.editor.tableTools.command, { action: i18n.t(($) => $.editor.tableTools.actions[action]) }),
      keywords: () => ENGLISH_KEYWORDS.tableTools,
      icon: () => <Table2 className="size-4" />,
      order: 492 + index / 100,
      when: () => activeIsLatexSource() && cursorInTable(),
      run: () => void runTableAction(action),
    });
  });
  const editorKeyCommand = (
    entry: { readonly id: EditorCommandId; readonly icon: typeof ArrowUp; readonly order: number },
    when?: () => boolean,
  ) =>
    sourceEditing({
      id: `palette.editor-${entry.id}`,
      group: () => i18n.t(($) => $.shell.commandGroups.editor),
      label: () => i18n.t(($) => $.settings.shortcuts.editorKeys.labels[entry.id]),
      keywords: () => EDITOR_COMMAND_WORDS[entry.id] ?? "",
      icon: () => <entry.icon className="size-4" />,
      keys: () => useEditorKeymapStore.getState().keys[entry.id],
      order: entry.order,
      ...(when ? { when } : {}),
      run: () => {
        const view = getEditorView();
        if (!view) return;
        EDITOR_COMMANDS[entry.id](view);
        view.focus();
      },
    });
  for (const entry of MARK_COMMANDS) {
    editorKeyCommand(entry, () => (entry.languages as readonly string[]).includes(activeSourceLanguage() ?? ""));
  }
  for (const entry of BOOKMARK_COMMANDS) editorKeyCommand(entry);
  palette({
    id: "palette.replace-in-project",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.replaceInProject.title),
    keywords: () => "find replace search all files project substitute regex",
    icon: () => <Replace className="size-4" />,
    keys: () => useEditorKeymapStore.getState().keys.replaceInProject,
    order: 485,
    when: (ctx) => !!ctx.projectId,
    run: () => useReplaceInProject.getState().open(),
  });
  sourceEditing({
    id: "palette.remove-bookmarks",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.removeBookmarks.label),
    keywords: () => "bookmark remove clear all",
    icon: () => <BookmarkX className="size-4" />,
    order: 495.63,
    when: hasBookmarks,
    run: removeAllBookmarks,
  });
  for (const entry of SECTION_COMMANDS) {
    sourceEditing({
      id: `palette.section-${entry.id}`,
      group: () => i18n.t(($) => $.shell.commandGroups.editor),
      label: () => i18n.t(($) => $.settings.shortcuts.editorKeys.labels[entry.id]),
      keywords: () => ENGLISH_KEYWORDS.sections,
      icon: () => <entry.icon className="size-4" />,
      keys: () => useEditorKeymapStore.getState().keys[entry.id],
      order: entry.order,
      when: sectionActionsAvailable,
      run: () => {
        const view = getEditorView();
        if (!view) return;
        EDITOR_COMMANDS[entry.id](view);
        view.focus();
      },
    });
  }
  for (const entry of EDITOR_COMMAND_PALETTE) {
    sourceEditing({
      id: `palette.editor-${entry.id}`,
      group: () => i18n.t(($) => $.shell.commandGroups.editor),
      label: () => i18n.t(($) => $.settings.shortcuts.editorKeys.labels[entry.id]),
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.editorCommands.keywords[entry.id])} ${EDITOR_COMMAND_KEYWORDS[entry.id]}`,
      icon: () => <entry.icon className="size-4" />,
      keys: () => useEditorKeymapStore.getState().keys[entry.id],
      order: entry.order,
      run: () => {
        const view = getEditorView();
        if (!view) return;
        entry.run(view);
        view.focus();
      },
    });
  }
  palette({
    id: "palette.close-all-editor-tabs",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.closeAllEditorTabs.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.closeAllEditorTabs.keywords)} ${ENGLISH_KEYWORDS.closeAllEditorTabs}`,
    icon: () => <X className="size-4" />,
    order: 496,
    when: () => currentEditorTabs().length > 0,
    run: () => closeAllEditorTabs(),
  });
  palette({
    id: "palette.close-assistant-tabs",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.closeAssistantTabs.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.closeAssistantTabs.keywords)} ${ENGLISH_KEYWORDS.closeAssistantTabs}`,
    icon: () => <Sparkles className="size-4" />,
    order: 497,
    when: () => openAssistantTabs().length > 0,
    run: () => closeAssistantTabs(),
  });
  const agentTabs = () => import("@/components/ai/tabs/reveal-agent-tab");
  const agentTabsFailed = (error: unknown) => logError("open the assistant", error);
  palette({
    id: "palette.assistant-new-chat",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.ai.header.newChat),
    keywords: () => ENGLISH_KEYWORDS.assistantChat,
    icon: () => <MessageSquarePlus className="size-4" />,
    order: 319,
    when: (ctx) => !!ctx.projectId,
    run: () => void agentTabs().then((tabs) => tabs.startAgentChat(useFilesStore.getState().projectId)).catch(agentTabsFailed),
  });
  palette({
    id: "palette.assistant-history",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.ai.header.chatHistory),
    keywords: () => ENGLISH_KEYWORDS.assistantChat,
    icon: () => <History className="size-4" />,
    order: 320,
    when: (ctx) => !!ctx.projectId,
    run: () =>
      void agentTabs()
        .then((tabs) => tabs.runAgentTabAction(useFilesStore.getState().projectId, "history"))
        .catch(agentTabsFailed),
  });
  palette({
    id: "palette.start-dictation",
    group: () => i18n.t(($) => $.shell.commandGroups.tools),
    label: () => i18n.t(($) => $.shell.commands.startDictation.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.startDictation.keywords)} ${ENGLISH_KEYWORDS.startDictation}`,
    icon: () => <Mic className="size-4" />,
    keys: () => shortcutKey("startDictation"),
    order: 321,
    when: () => isTauri(),
    run: startDictationCommand,
  });
  palette({
    id: "palette.shortcut-reference",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.settings.shortcuts.actions.shortcutReference.label),
    keywords: () =>
      `${i18n.t(($) => $.editor.hotkeys.title)} ${i18n.t(($) => $.shell.settings.search.keywords.shortcuts)} ${ENGLISH_KEYWORDS.shortcutReference}`,
    icon: () => <Keyboard className="size-4" />,
    keys: () => shortcutKey("shortcutReference"),
    order: 505,
    run: () => useSettingsStore.getState().setHotkeysOpen(true),
  });

  palette({
    id: "palette.theme",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: themeLabel,
    icon: themeIcon,
    order: 500,
    run: toggleTheme,
  });
  for (const [preference, Icon, order] of [
    ["system", Monitor, 501],
    ["light", Sun, 502],
    ["dark", Moon, 503],
  ] as const) {
    palette({
      id: `palette.theme-${preference}`,
      group: () => i18n.t(($) => $.shell.commandGroups.settings),
      label: APPEARANCE_LABEL[preference],
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.appearance.keywords)} ${ENGLISH_KEYWORDS.appearance} ${preference}`,
      icon: () => <Icon className="size-4" />,
      order,
      run: () => requestThemePreference(preference),
    });
  }
  palette({
    id: "palette.vim",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () =>
      useSettingsStore.getState().vim
        ? i18n.t(($) => $.shell.commands.vim.disable)
        : i18n.t(($) => $.shell.commands.vim.enable),
    icon: () => <CommandIcon className="size-4" />,
    order: 510,
    run: () => useSettingsStore.getState().toggleVim(),
  });
  sourceEditing({
    id: "palette.fast-math",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.fastMath.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.fastMath.keywords)} ${ENGLISH_KEYWORDS.fastMath}`,
    icon: () => <Zap className="size-4" />,
    order: 512,
    when: activeIsLatexOrTypstSource,
    run: () => void toggleFastMath(activeIsTypstSource() ? "typst" : "latex"),
  });
  sourceEditing({
    id: "snippets.insert",
    group: () => i18n.t(($) => $.shell.commandGroups.insert),
    label: () => i18n.t(($) => $.shell.commands.insertSnippet.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.insertSnippet.keywords)} ${ENGLISH_KEYWORDS.insertSnippet}`,
    icon: () => <Braces className="size-4" />,
    order: 405,
    run: () => useSettingsStore.getState().setSearchOpen(true, "/snippets "),
  });
  sourceEditing({
    id: "snippets.saveSelection",
    group: () => i18n.t(($) => $.shell.commandGroups.editor),
    label: () => i18n.t(($) => $.shell.commands.saveSnippet.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.saveSnippet.keywords)} ${ENGLISH_KEYWORDS.saveSnippet}`,
    icon: () => <ClipboardPlus className="size-4" />,
    order: 496,
    when: canSaveSelection,
    run: () => {
      openSaveSnippet();
    },
  });
  palette({
    id: "palette.zen-mode",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.zenMode.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.zenMode.keywords)} ${ENGLISH_KEYWORDS.zenMode}`,
    icon: () => <Focus className="size-4" />,
    keys: () => shortcutKey("toggleZenMode"),
    order: 515,
    when: (ctx) => !!ctx.projectId,
    run: () => {
      toggleZenMode();
    },
  });
  palette({
    id: "palette.visual-settings",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.visualSettings.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.visualSettings.keywords)} ${ENGLISH_KEYWORDS.visualSettings}`,
    icon: () => <Type className="size-4" />,
    order: 516,
    run: () => useSettingsStore.getState().openSettingsAt("appearance", "visual"),
  });
  palette({
    id: "palette.toggle-preview",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.togglePreview.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.togglePreview.keywords)} ${ENGLISH_KEYWORDS.togglePreview}`,
    icon: () => {
      const Icon = LAYOUT_PRESET_ICONS["editor-preview"];
      return <Icon className="size-4" />;
    },
    keys: () => shortcutKey("togglePreview"),
    order: 516,
    when: (ctx) => !!ctx.projectId,
    run: () => {
      togglePreviewPane();
    },
  });
  palette({
    id: "palette.detach-preview",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.detachPreview.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.detachPreview.keywords)} ${ENGLISH_KEYWORDS.detachPreview}`,
    icon: () => <SquareArrowOutUpRight className="size-4" />,
    order: 516,
    when: (ctx) => isTauri() && canDetachPreview(ctx.projectId),
    run: () => void detachPreview(),
  });
  palette({
    id: "palette.dock-preview",
    group: () => i18n.t(($) => $.shell.commandGroups.compile),
    label: () => i18n.t(($) => $.shell.commands.dockPreview.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.dockPreview.keywords)} ${ENGLISH_KEYWORDS.dockPreview}`,
    icon: () => <PanelTopClose className="size-4" />,
    order: 516,
    when: (ctx) => isPreviewDetached(ctx.projectId),
    run: () => showPreviewInWindow(),
  });
  for (const pane of PANES) {
    for (const [side, Icon] of PANE_EDGE_ICONS) {
      palette({
        id: `palette.move-${pane}-to-${side}`,
        group: () => i18n.t(($) => $.shell.commandGroups.settings),
        label: () =>
          i18n.t(($) => $.shell.commands.movePaneToEdge[side], {
            pane: i18n.t(($) => $.shell.commands.paneNames[pane]),
          }),
        keywords: () =>
          `${i18n.t(($) => $.shell.commands.movePaneToEdge.keywords)} ${ENGLISH_KEYWORDS.movePaneToEdge} ${pane}`,
        icon: () => <Icon className="size-4" />,
        order: 516,
        when: (ctx) => !!ctx.projectId && paneMovesToEdge(pane, side),
        run: () => movePaneToEdge(pane, side),
      });
    }
  }
  palette({
    id: "palette.move-terminal-under-assistant",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.moveTerminalUnderAssistant.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.moveTerminalUnderAssistant.keywords)} ${ENGLISH_KEYWORDS.moveTerminalUnderAssistant}`,
    icon: () => <SquareTerminal className="size-4" />,
    order: 516,
    when: (ctx) => !!ctx.projectId && moveChanges(usePaneLayoutStore.getState().layout, "terminal", UNDER_ASSISTANT),
    run: () => usePaneLayoutStore.getState().move("terminal", UNDER_ASSISTANT),
  });
  palette({
    id: "palette.swap-editor-preview",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.swapEditorPreview.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.swapEditorPreview.keywords)} ${ENGLISH_KEYWORDS.swapEditorPreview}`,
    icon: () => <ArrowLeftRight className="size-4" />,
    order: 516,
    when: (ctx) => !!ctx.projectId,
    run: () => swapEditorAndPreview(),
  });
  palette({
    id: "palette.reset-pane-layout",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.resetPaneLayout.label),
    keywords: () =>
      `${i18n.t(($) => $.shell.commands.resetPaneLayout.keywords)} ${ENGLISH_KEYWORDS.resetPaneLayout}`,
    icon: () => <RotateCcw className="size-4" />,
    order: 516,
    when: (ctx) => !!ctx.projectId && !paneLayoutIsDefault(),
    run: () => resetPaneLayout(),
  });
  palette({
    id: "palette.save-layout",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () => i18n.t(($) => $.shell.commands.saveLayout.label),
    keywords: () => `${i18n.t(($) => $.shell.commands.saveLayout.keywords)} ${ENGLISH_KEYWORDS.saveLayout}`,
    icon: () => <Save className="size-4" />,
    order: 516,
    when: (ctx) => !!ctx.projectId,
    run: () => useSavedLayoutsStore.getState().startNaming(null),
  });
  for (let slot = 0; slot < SAVED_LAYOUT_LIMIT; slot += 1) {
    const saved = () => useSavedLayoutsStore.getState().layouts[slot];
    palette({
      id: `palette.saved-layout-${slot}`,
      group: () => i18n.t(($) => $.shell.commandGroups.settings),
      label: () => i18n.t(($) => $.shell.commands.applySavedLayout.label, { name: saved()?.name ?? "" }),
      keywords: () =>
        `${i18n.t(($) => $.shell.commands.applySavedLayout.keywords)} ${ENGLISH_KEYWORDS.applySavedLayout}`,
      icon: () => {
        const layout = saved();
        const Fallback = LAYOUT_PRESET_ICONS["editor-preview"];
        return layout ? (
          <SavedLayoutIcon tree={layout.tree} flags={layout.flags} className="size-4" />
        ) : (
          <Fallback className="size-4" />
        );
      },
      order: 516,
      when: (ctx) => !!ctx.projectId && saved() !== undefined,
      run: () => {
        const layout = saved();
        if (layout) useSavedLayoutsStore.getState().apply(layout.id);
      },
    });
  }
  for (const [id, direction, Icon, order] of [
    ["zoomIn", 1, ZoomIn, 517],
    ["zoomOut", -1, ZoomOut, 518],
    ["resetZoom", 0, RotateCcw, 519],
  ] as const) {
    palette({
      id: `palette.${id}`,
      group: () => i18n.t(($) => $.shell.commandGroups.settings),
      label: () => i18n.t(($) => $.shell.commands[id].label),
      keywords: () => `${i18n.t(($) => $.shell.commands[id].keywords)} ${ENGLISH_KEYWORDS[id]}`,
      icon: () => <Icon className="size-4" />,
      keys: () => shortcutKey(id),
      order,
      run: () => zoomApp(direction),
    });
  }
  palette({
    id: "palette.spellcheck",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () =>
      useSettingsStore.getState().spellcheck
        ? i18n.t(($) => $.shell.commands.spellcheck.disable)
        : i18n.t(($) => $.shell.commands.spellcheck.enable),
    icon: () => <Sigma className="size-4" />,
    order: 520,
    run: () => useSettingsStore.getState().toggleSpellcheck(),
  });
  palette({
    id: "palette.offline",
    group: () => i18n.t(($) => $.shell.commandGroups.settings),
    label: () =>
      useSettingsStore.getState().offline
        ? i18n.t(($) => $.shell.commands.offline.online)
        : i18n.t(($) => $.shell.commands.offline.offline),
    icon: () => <Zap className="size-4" />,
    order: 530,
    run: () => {
      const s = useSettingsStore.getState();
      s.setOffline(!s.offline);
    },
  });
}
