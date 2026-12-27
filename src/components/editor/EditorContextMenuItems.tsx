import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { EditorView } from "@codemirror/view";
import {
  AlignLeft,
  ArrowDown,
  ArrowDownToLine,
  ArrowDownUp,
  ArrowLeft,
  ArrowLeftToLine,
  ArrowRight,
  ArrowRightToLine,
  ArrowUp,
  ArrowUpToLine,
  Asterisk,
  Bold,
  BookmarkPlus,
  Braces,
  ClipboardPaste,
  Code,
  Copy,
  Divide,
  FileDown,
  FilePen,
  Hash,
  Heading,
  Image,
  Italic,
  Link,
  List,
  type LucideIcon,
  MessageSquareCode,
  MessageSquarePlus,
  Pencil,
  Plus,
  Quote,
  Rows3,
  ScanEye,
  Scissors,
  SearchCode,
  Sigma,
  Sparkles,
  SpellCheck,
  SquareSigma,
  Strikethrough,
  Table,
  Trash2,
  Tag,
  TextSelect,
  Type,
  Underline,
} from "lucide-react";
import { cursorInTable, runTableAction, type SourceTableAction, TABLE_ACTION_GROUPS } from "@/lib/table-tools";
import { displayMathAt, EDITOR_COMMANDS, isNumberedDisplay } from "@oleafly/editor";
import { LATEX_CODE_SOURCE } from "@oleafly/latex";
import { canPreviewSelection, previewSelection } from "@/features/selection-preview";
import { builtInKey } from "@/lib/built-in-keys";
import { useShortcutKey } from "@/store/shortcuts";
import { untakenBuiltInKey, useEditorActionKey } from "@/lib/editor-action-keys";
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { getEditorView, wrapSelectionOrPlaceholder } from "./cm/controller";
import { SynonymsMenu } from "./SynonymsMenu";
import { commentTarget, requestComment, useCommentsRail } from "@/components/collab/comments-rail";
import { useCollabReady } from "@/components/collab/CollabSlots";
import { openInlineEdit } from "./cm/inline-ai/openSession";
import { formatSource, type FormatScope } from "./cm/language-service-format";
import { copySelection, cutSelection, hasSelectedText, pasteClipboard, selectAllText } from "./clipboard-commands";
import {
  explainMissingAnalysis,
  findReferences,
  goToDefinition,
  showLookupResult,
  startRename,
} from "@/lib/index/nav";
import { useFileRename } from "@/lib/file-references/rename-trigger";
import { goToSyncTex } from "@/features/synctex";
import { engineSyncsPath, sourceLanguageForPath } from "@/lib/document-engine";
import { saveEquationAsPng, saveEquationAsSvg } from "@/features/equation-export";
import { convertLatexMathAtSelection } from "./convert-latex-math";
import type { MarkdownTarget } from "./markdown-model";
import { ActionsSubmenu } from "@/features/actions/ActionsSubmenu";
import { openSaveSnippet } from "@/features/snippets/save-dialog";
import { WrapSubmenu } from "@/features/snippets/WrapSubmenu";
import { useTableImportStore } from "@/store/table-import";
import { useStyleRuleDialogStore } from "@/store/style-rule-dialog";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import {
  HEADING_LEVELS,
  insertAlign,
  insertBlockquote,
  insertBold,
  insertCode,
  insertEnumerate,
  insertEquation,
  insertFigure,
  insertFootnote,
  insertFraction,
  insertHeading,
  insertItalic,
  insertItemize,
  insertLabel,
  insertRef,
  insertTable,
  insertUnderline,
} from "@/components/editor/latex-commands";
import {
  TYPST_HEADING_LEVELS,
  addTypstLabel,
  insertTypstAlignedMath,
  insertTypstBold,
  insertTypstBulletList,
  insertTypstDisplayMath,
  insertTypstFigure,
  insertTypstFootnote,
  insertTypstFraction,
  insertTypstHeading,
  insertTypstItalic,
  insertTypstLink,
  insertTypstMath,
  insertTypstNumberedEquation,
  insertTypstNumberedList,
  insertTypstQuote,
  insertTypstRawInline,
  insertTypstReference,
  insertTypstStrikethrough,
  insertTypstTable,
  insertTypstUnderline,
  toggleTypstComment,
  typstLanguageServiceOffers,
} from "@/components/editor/typst-commands";

function runLanguageServiceFormat(scope: FormatScope) {
  const view = getEditorView();
  if (!view) return;
  void formatSource(view, scope);
}

function FormatItems() {
  const { t } = useTranslation(["common", "editor"]);
  const formattable = useFilesStore((state) => !LATEX_CODE_SOURCE.test(state.activePath ?? ""));
  if (!formattable) return null;
  return (
    <>
      <ContextMenuItem keys={untakenBuiltInKey("formatTypstDocument")} onClick={() => runLanguageServiceFormat("document")}>
        <AlignLeft className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.formatDocument)}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => runLanguageServiceFormat("selection")}>
        <AlignLeft className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.formatSelection)}
      </ContextMenuItem>
    </>
  );
}

function withView(action: (view: EditorView) => unknown) {
  const view = getEditorView();
  if (view) void action(view);
}

function useFileRenameAvailable(): boolean {
  const fileRename = useFileRename();
  const view = getEditorView();
  return fileRename !== null && view !== null && fileRename.pathReferenceUnderCursor(view) !== null;
}

function RenameFileMenuItem({ separator = false }: Readonly<{ separator?: boolean }>) {
  const { t } = useTranslation(["common", "editor"]);
  const fileRename = useFileRename();
  const view = getEditorView();
  if (!fileRename || !view || !fileRename.pathReferenceUnderCursor(view)) return null;
  return (
    <>
      <ContextMenuItem keys={builtInKey("renameSymbol")}
        data-testid="context-rename-file"
        onClick={() => {
          const current = getEditorView();
          if (current) fileRename.startFileRenameAtCursor(current);
        }}
      >
        <FilePen className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.renameFile)}
      </ContextMenuItem>
      {separator && <ContextMenuSeparator />}
    </>
  );
}

function CommentMenuEntry() {
  const { t } = useTranslation(["collab"]);
  const target = commentTarget(getEditorView());
  return (
    <ContextMenuItem keys={builtInKey("addComment")}
      data-testid="context-comment"
      disabled={!target}
      onClick={() => requestComment(getEditorView())}
    >
      <MessageSquarePlus className="mr-2 size-4" /> {t(($) => $.collab.comments.add)}
    </ContextMenuItem>
  );
}

function CommentMenuItem() {
  const ready = useCollabReady();
  const canCompose = useCommentsRail((state) => state.canCompose);
  return ready && canCompose ? <CommentMenuEntry /> : null;
}

function ClipboardMenuItems() {
  const { t } = useTranslation(["common", "editor"]);
  const view = getEditorView();
  const selected = view !== null && hasSelectedText(view.state);
  const readOnly = !view || view.state.readOnly;
  return (
    <>
      <ContextMenuItem keys={builtInKey("cut")} disabled={!selected || readOnly} onClick={() => withView(cutSelection)}>
        <Scissors className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.cut)}
      </ContextMenuItem>
      <ContextMenuItem keys={builtInKey("copy")} disabled={!selected} onClick={() => withView(copySelection)}>
        <Copy className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.copy)}
      </ContextMenuItem>
      <ContextMenuItem keys={builtInKey("paste")} disabled={readOnly} onClick={() => withView(pasteClipboard)}>
        <ClipboardPaste className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.paste)}
      </ContextMenuItem>
      <ContextMenuItem keys={builtInKey("selectAll")} disabled={!view} onClick={() => withView(selectAllText)}>
        <TextSelect className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.selectAll)}
      </ContextMenuItem>
    </>
  );
}

function EditMenuItems() {
  const { t } = useTranslation(["common", "editor", "shell"]);
  const actionKey = useEditorActionKey();
  const view = getEditorView();
  const selected = view !== null && hasSelectedText(view.state);
  return (
    <>
      <ContextMenuItem keys={actionKey("askAi")} onClick={() => withView(openInlineEdit)}>
        <Sparkles className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.askAi)}
      </ContextMenuItem>
      <ContextMenuItem data-testid="context-save-snippet" disabled={!selected} onClick={() => openSaveSnippet()}>
        <Braces className="mr-2 size-4" /> {t(($) => $.shell.snippets.saveAsSnippet)}
      </ContextMenuItem>
      {selected && view?.state.readOnly === false ? <WrapSubmenu /> : null}
      <ActionsSubmenu />
      <CommentMenuItem />
      <SynonymsMenu />
      <ContextMenuSeparator />
      <ClipboardMenuItems />
      <ContextMenuSeparator />
    </>
  );
}

function Submenu({
  icon: Icon,
  label,
  className = "w-56",
  children,
}: Readonly<{ icon: LucideIcon; label: string; className?: string; children: ReactNode }>) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Icon className="mr-2 size-4" /> {label}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent className={className}>{children}</ContextMenuSubContent>
    </ContextMenuSub>
  );
}

function ImportExportSubmenu({ children }: Readonly<{ children?: ReactNode }>) {
  const { t } = useTranslation(["common", "editor"]);
  const setTableImportOpen = useTableImportStore((state) => state.setOpen);
  return (
    <Submenu icon={ArrowDownUp} label={t(($) => $.editor.contextMenu.importExport)} className="w-64">
      <ContextMenuItem onClick={() => setTableImportOpen(true)} data-testid="context-table-from-file">
        <Table className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.tableFromFile)}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => void saveEquationAsSvg()} data-testid="context-export-equation-svg">
        <FileDown className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.equationAsSvg)}
      </ContextMenuItem>
      <ContextMenuItem onClick={() => void saveEquationAsPng()} data-testid="context-export-equation-png">
        <FileDown className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.equationAsPng)}
      </ContextMenuItem>
      {children}
    </Submenu>
  );
}

function TypstNavigationItems({ pdfSync }: Readonly<{ pdfSync: boolean }>) {
  const { t } = useTranslation(["common", "editor"]);
  const forwardSyncKey = useShortcutKey("forwardSync");
  const definition = typstLanguageServiceOffers("definition");
  const references = typstLanguageServiceOffers("references");
  const rename = typstLanguageServiceOffers("rename");
  const renameFile = useFileRenameAvailable();
  if (!pdfSync && !definition && !references && !rename && !renameFile) return null;
  return (
    <>
      {pdfSync && (
        <ContextMenuItem keys={forwardSyncKey} onClick={goToSyncTex}>
          <ArrowRight className="mr-2 size-4" /> {t(($) => $.editor.toolbar.goToPdfTypst)}
        </ContextMenuItem>
      )}
      {definition && (
        <ContextMenuItem keys={builtInKey("goToDefinition")} onClick={() => withView(goToDefinition)}>
          <ArrowRightToLine className="mr-2 size-4" /> {t(($) => $.editor.toolbar.goToDefinition)}
        </ContextMenuItem>
      )}
      {references && (
        <ContextMenuItem keys={builtInKey("findReferences")} onClick={() => withView(findReferences)}>
          <SearchCode className="mr-2 size-4" /> {t(($) => $.editor.toolbar.findReferences)}
        </ContextMenuItem>
      )}
      {rename && (
        <ContextMenuItem keys={builtInKey("renameSymbol")} onClick={() => withView(startRename)}>
          <Pencil className="mr-2 size-4" /> {t(($) => $.editor.toolbar.renameSymbol)}
        </ContextMenuItem>
      )}
      <RenameFileMenuItem />
      <ContextMenuSeparator />
    </>
  );
}

function TypstMenuItems({ pdfSync }: Readonly<{ pdfSync: boolean }>) {
  const { t } = useTranslation(["common", "editor"]);
  const actionKey = useEditorActionKey();
  return (
    <>
      <TypstNavigationItems pdfSync={pdfSync} />
      <Submenu icon={Type} label={t(($) => $.editor.contextMenu.format)}>
        <ContextMenuItem keys={builtInKey("bold")} onClick={insertTypstBold}>
          <Bold className="mr-2 size-4" /> {t(($) => $.editor.toolbar.bold)}
        </ContextMenuItem>
        <ContextMenuItem keys={builtInKey("italic")} onClick={insertTypstItalic}>
          <Italic className="mr-2 size-4" /> {t(($) => $.editor.toolbar.italic)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("underline")} onClick={insertTypstUnderline}>
          <Underline className="mr-2 size-4" /> {t(($) => $.editor.toolbar.underline)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertTypstStrikethrough}>
          <Strikethrough className="mr-2 size-4" /> {t(($) => $.editor.toolbar.strikethrough)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("typewriter")} onClick={insertTypstRawInline}>
          <Code className="mr-2 size-4" /> {t(($) => $.editor.toolbar.inlineCode)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertTypstLink}>
          <Link className="mr-2 size-4" /> {t(($) => $.editor.toolbar.insertLink)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("toggleComment")} onClick={toggleTypstComment}>
          <MessageSquareCode className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.toggleComment)}
        </ContextMenuItem>
      </Submenu>
      <Submenu icon={Plus} label={t(($) => $.editor.contextMenu.insert)}>
        <Submenu icon={Heading} label={t(($) => $.editor.toolbar.heading)} className="w-44">
          {TYPST_HEADING_LEVELS.map((level) => (
            <ContextMenuItem key={level.hLabel} onClick={() => insertTypstHeading(level)}>
              {level.label()}
            </ContextMenuItem>
          ))}
        </Submenu>
        <Submenu icon={List} label={t(($) => $.editor.toolbar.list)} className="w-44">
          <ContextMenuItem onClick={insertTypstBulletList}>{t(($) => $.editor.toolbar.bulletedList)}</ContextMenuItem>
          <ContextMenuItem onClick={insertTypstNumberedList}>{t(($) => $.editor.toolbar.numberedList)}</ContextMenuItem>
        </Submenu>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => void insertTypstFigure()}>
          <Image className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.figure)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void insertTypstTable(3, 3)}>
          <Table className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.table)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem keys={actionKey("inlineMath")} onClick={insertTypstMath}>
          <Sigma className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.inlineMath)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("displayMath")} onClick={insertTypstDisplayMath}>
          <SquareSigma className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.displayMath)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("equation")} onClick={() => void insertTypstNumberedEquation()}>
          <Hash className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.numberedEquation)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertTypstAlignedMath}>
          <Rows3 className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.alignedEquations)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("fraction")} onClick={insertTypstFraction}>
          <Divide className="mr-2 size-4" /> {t(($) => $.editor.toolbar.fraction)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={insertTypstQuote}>
          <Quote className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.quote)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertTypstFootnote}>
          <Asterisk className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.footnote)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertTypstReference}>
          <Tag className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.crossReference)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => void addTypstLabel()}>
          <BookmarkPlus className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.addLabel)}
        </ContextMenuItem>
      </Submenu>
      <ImportExportSubmenu>
        <ContextMenuItem onClick={() => void convertLatexMathAtSelection()} data-testid="context-convert-latex-math">
          <Sigma className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.convertLatexMath)}
        </ContextMenuItem>
      </ImportExportSubmenu>
      <ContextMenuSeparator />
      <FormatItems />
    </>
  );
}

function markdownAction(act: (target: MarkdownTarget) => void) {
  return () => {
    void import("./markdown-model").then((model) => act(model.sourceTarget(getEditorView)));
  };
}

function MarkdownMenuItems() {
  const { t } = useTranslation(["common", "editor"]);
  return (
    <>
      <RenameFileMenuItem separator />
      <Submenu icon={Type} label={t(($) => $.editor.contextMenu.format)}>
        <ContextMenuItem onClick={markdownAction((target) => target.bold())}>
          <Bold className="mr-2 size-4" /> {t(($) => $.editor.toolbar.bold)}
        </ContextMenuItem>
        <ContextMenuItem onClick={markdownAction((target) => target.italic())}>
          <Italic className="mr-2 size-4" /> {t(($) => $.editor.toolbar.italic)}
        </ContextMenuItem>
      </Submenu>
      <Submenu icon={Plus} label={t(($) => $.editor.contextMenu.insert)}>
        <ContextMenuItem onClick={markdownAction((target) => target.heading(1))}>
          <Heading className="mr-2 size-4" /> {t(($) => $.editor.toolbar.heading)}
        </ContextMenuItem>
        <ContextMenuItem onClick={markdownAction((target) => target.bullet())}>
          <List className="mr-2 size-4" /> {t(($) => $.editor.toolbar.bulletedList)}
        </ContextMenuItem>
        <ContextMenuItem onClick={markdownAction((target) => target.table())}>
          <Table className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.table)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => wrapSelectionOrPlaceholder("$$\n", "\n$$\n", "")}>
          <Sigma className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.equation)}
        </ContextMenuItem>
      </Submenu>
    </>
  );
}

function LatexNavigationItems({ pdfSync }: Readonly<{ pdfSync: boolean }>) {
  const { t } = useTranslation(["common", "editor"]);
  const forwardSyncKey = useShortcutKey("forwardSync");
  return (
    <>
      {pdfSync && (
        <ContextMenuItem keys={forwardSyncKey} onClick={goToSyncTex}>
          <ArrowRight className="mr-2 size-4" /> {t(($) => $.editor.toolbar.goToPdf)}
        </ContextMenuItem>
      )}
      <ContextMenuItem keys={builtInKey("goToDefinition")}
        onClick={() => {
          const view = getEditorView();
          if (view && !goToDefinition(view)) {
            showLookupResult(t(($) => $.editor.contextMenu.noIndexedSymbol));
          }
        }}
      >
        <ArrowRightToLine className="mr-2 size-4" /> {t(($) => $.editor.toolbar.goToDefinition)}
      </ContextMenuItem>
      <ContextMenuItem keys={builtInKey("findReferences")}
        onClick={() => {
          const view = getEditorView();
          if (view && !findReferences(view)) {
            showLookupResult(t(($) => $.editor.contextMenu.noIndexedSymbol));
          }
        }}
      >
        <SearchCode className="mr-2 size-4" /> {t(($) => $.editor.toolbar.findReferences)}
      </ContextMenuItem>
      <ContextMenuItem keys={builtInKey("renameSymbol")}
        onClick={() => {
          const view = getEditorView();
          if (!view || startRename(view)) return;
          if (useIndexStore.getState().index) {
            showLookupResult(t(($) => $.editor.contextMenu.noRenamableSymbol));
          } else {
            explainMissingAnalysis(view.state.doc.toString());
          }
        }}
      >
        <Pencil className="mr-2 size-4" /> {t(($) => $.editor.toolbar.renameSymbol)}
      </ContextMenuItem>
      <RenameFileMenuItem />
      <ContextMenuSeparator />
    </>
  );
}

function openStyleRuleFromSelection() {
  const view = getEditorView();
  const selection = view?.state.selection.main;
  const selected = view && selection && !selection.empty ? view.state.sliceDoc(selection.from, selection.to) : "";
  useStyleRuleDialogStore.getState().show(selected.split("\n")[0].slice(0, 200));
}

function EquationNumberItem() {
  const { t } = useTranslation(["editor"]);
  const view = getEditorView();
  const math = view && !view.state.readOnly ? displayMathAt(view.state) : null;
  if (!math) return null;
  return (
    <ContextMenuItem data-testid="context-equation-number" onClick={() => withView(EDITOR_COMMANDS.toggleEquationNumber)}>
      <Hash className="mr-2 size-4" />{" "}
      {isNumberedDisplay(math)
        ? t(($) => $.editor.contextMenu.removeEquationNumber)
        : t(($) => $.editor.contextMenu.addEquationNumber)}
    </ContextMenuItem>
  );
}

const TABLE_ICONS: Readonly<Partial<Record<SourceTableAction, LucideIcon>>> = {
  rowAbove: ArrowUpToLine,
  rowBelow: ArrowDownToLine,
  moveRowUp: ArrowUp,
  moveRowDown: ArrowDown,
  deleteRow: Trash2,
  columnLeft: ArrowLeftToLine,
  columnRight: ArrowRightToLine,
  moveColumnLeft: ArrowLeft,
  moveColumnRight: ArrowRight,
  deleteColumn: Trash2,
  cutColumn: Scissors,
  copyColumn: Copy,
  pasteColumn: ClipboardPaste,
};

function TableToolsMenu() {
  const { t } = useTranslation(["editor"]);
  if (!cursorInTable()) return null;
  return (
    <Submenu icon={Table} label={t(($) => $.editor.tableTools.title)} className="w-60">
      {TABLE_ACTION_GROUPS.map((group, index) => (
        <Fragment key={group[0]}>
          {index > 0 && <ContextMenuSeparator />}
          {group.map((action) => {
            const Icon = TABLE_ICONS[action];
            return (
              <ContextMenuItem
                key={action}
                data-testid={`table-${action}`}
                className={Icon ? undefined : "pl-8"}
                onClick={() => void runTableAction(action)}
              >
                {Icon && <Icon className="mr-2 size-4" />} {t(($) => $.editor.tableTools.actions[action])}
              </ContextMenuItem>
            );
          })}
        </Fragment>
      ))}
    </Submenu>
  );
}

function LatexMenuItems({ pdfSync }: Readonly<{ pdfSync: boolean }>) {
  const { t } = useTranslation(["common", "editor"]);
  const actionKey = useEditorActionKey();
  return (
    <>
      <LatexNavigationItems pdfSync={pdfSync} />
      <TableToolsMenu />
      <EquationNumberItem />
      {canPreviewSelection() && (
        <ContextMenuItem data-testid="context-preview-selection" onClick={() => void previewSelection()}>
          <ScanEye className="mr-2 size-4" /> {t(($) => $.editor.selectionPreview.action)}
        </ContextMenuItem>
      )}
      <Submenu icon={Type} label={t(($) => $.editor.contextMenu.format)}>
        <ContextMenuItem keys={builtInKey("bold")} onClick={insertBold}>
          <Bold className="mr-2 size-4" /> {t(($) => $.editor.toolbar.bold)}
        </ContextMenuItem>
        <ContextMenuItem keys={builtInKey("italic")} onClick={insertItalic}>
          <Italic className="mr-2 size-4" /> {t(($) => $.editor.toolbar.italic)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("underline")} onClick={insertUnderline}>
          <Underline className="mr-2 size-4" /> {t(($) => $.editor.toolbar.underline)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("typewriter")} onClick={insertCode}>
          <Code className="mr-2 size-4" /> {t(($) => $.editor.toolbar.inlineCode)}
        </ContextMenuItem>
      </Submenu>
      <Submenu icon={Plus} label={t(($) => $.editor.contextMenu.insert)}>
        <Submenu icon={Heading} label={t(($) => $.editor.toolbar.heading)} className="w-44">
          {HEADING_LEVELS.map((level) => (
            <ContextMenuItem key={level.hLabel} onClick={() => insertHeading(level)}>
              {level.label()}
            </ContextMenuItem>
          ))}
        </Submenu>
        <Submenu icon={List} label={t(($) => $.editor.toolbar.list)} className="w-44">
          <ContextMenuItem onClick={insertItemize}>{t(($) => $.editor.contextMenu.itemize)}</ContextMenuItem>
          <ContextMenuItem onClick={insertEnumerate}>{t(($) => $.editor.contextMenu.enumerate)}</ContextMenuItem>
        </Submenu>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={insertFigure}>
          <Image className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.figure)}
        </ContextMenuItem>
        <ContextMenuItem onClick={() => insertTable(3, 3)}>
          <Table className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.table)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem keys={actionKey("equation")} onClick={insertEquation}>
          <Sigma className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.equation)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertAlign}>
          <Rows3 className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.align)}
        </ContextMenuItem>
        <ContextMenuItem keys={actionKey("fraction")} onClick={insertFraction}>
          <Divide className="mr-2 size-4" /> {t(($) => $.editor.toolbar.fraction)}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={insertBlockquote}>
          <Quote className="mr-2 size-4" /> {t(($) => $.editor.toolbar.blockquote)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertFootnote}>
          <Asterisk className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.footnote)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertRef}>
          <Tag className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.crossReference)}
        </ContextMenuItem>
        <ContextMenuItem onClick={insertLabel}>
          <Tag className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.label)}
        </ContextMenuItem>
      </Submenu>
      <ContextMenuItem onClick={openStyleRuleFromSelection} data-testid="context-make-style-rule">
        <SpellCheck className="mr-2 size-4" /> {t(($) => $.editor.contextMenu.makeStyleRule)}
      </ContextMenuItem>
      <ImportExportSubmenu />
      <ContextMenuSeparator />
      <FormatItems />
    </>
  );
}

export function EditorContextMenuItems() {
  const { t } = useTranslation(["common", "editor"]);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const menuProfile = useFilesStore((s) =>
    sourceLanguageForPath(s.activePath) ??
    (s.engineLoaded ? s.engine.capabilities.formatting_profile : "none"),
  );
  const projectKind = useFilesStore((s) => s.projectKind);
  const engine = useFilesStore((s) => s.engine);
  const activePath = useFilesStore((s) => s.activePath);
  const syncTexSupported =
    projectKind !== "image" && projectKind !== "diagram" && engineLoaded && engineSyncsPath(engine, activePath);
  let items: ReactNode;
  if (!engineLoaded) {
    items = <ContextMenuItem disabled>{t(($) => $.editor.contextMenu.engineUnavailable)}</ContextMenuItem>;
  } else if (menuProfile === "typst") {
    items = <TypstMenuItems pdfSync={syncTexSupported && engine.id === "typst"} />;
  } else if (menuProfile === "markdown") {
    items = <MarkdownMenuItems />;
  } else {
    items = <LatexMenuItems pdfSync={syncTexSupported} />;
  }
  return (
    <>
      {engineLoaded && <EditMenuItems />}
      {items}
    </>
  );
}
