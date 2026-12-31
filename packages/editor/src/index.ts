export * from "./controller";
export * from "./messages";
export { reportEditorError, setEditorErrorReporter, type EditorErrorReporter } from "./error-report";
export { editorTheme, opaqueGutter } from "./theme";
export { EDITOR_CURSOR_BLINKING, type EditorCursorBlinking } from "./cursor-blink";
export { EDITOR_CURSOR_HEIGHTS, type EditorCursorHeight } from "./cursor-height";
export {
  EDITOR_COLOR_IDS,
  SURFACE_COLORS,
  SYNTAX_ROLES,
  editorColor,
  editorColorVariable,
  resolvedEditorColor,
  themeColorValue,
  type EditorColorId,
  type SurfaceColor,
  type SyntaxRole,
} from "./color-roles";
export { syntaxTags } from "./syntax-colors";
export { languageForPath } from "./languages";
export { deletedLineDirection } from "./text-direction";
export { lazyExtension, lazyExtensionFilled } from "./lazy-extension";
export {
  createCompletionRequestGuard,
  completionRequestIsCurrent,
  type CompletionRequestGuard,
} from "./completion-request";
export {
  latexLanguage,
  latexMathLanguage,
  latexCompletions,
  latexCommandCompletions,
  latexDelimiterFamilyBefore,
  latexReferenceCitationCompletions,
  setBibKeysProvider,
  setLatexCorpusProvider,
  type LatexCorpusProvider,
  bibKeysFromSources,
  guardCompletionForSource,
} from "./latex";
export { bibtexLanguage } from "./bibtex";
export * from "./prose";
export {
  changeSection,
  documentSections,
  type SectionAction,
  type SectionHost,
  type SectionLanguage,
  type SectionProblem,
  setSectionHost,
  setSectionProblemReporter,
} from "./section-moves";
export { inSourceTable, sourceTableRange } from "./table-range";
export { type BookmarkHost, bookmarksOf, setBookmarkHost, showBookmarkAgain } from "./bookmarks";
export { displayMathAt, isNumberedDisplay } from "./display-math-switch";
export { latexMaskedSlice } from "./latex-lexical";
export { setEditorEndRoom } from "./scroll-surface";
export type { LineChange } from "./gutter-rail";
export { preloadVisualAids } from "./visual-aids";
export { latexFolding } from "./latex-folding";
export {
  applyEnvironmentName,
  closeEnvironmentOnEnter,
  innermostOpenEnvironment,
  openArgumentCompletion,
} from "./latex-environments";
export {
  inLatexIgnoredRegion,
  latexIgnoredRangesField,
  mathContextAt,
} from "./latex-lexical";
export type { SlashCommand, SnippetPort, SnippetSwitches } from "./snippets/port";
export { loadedSnippetRuntime, loadSnippetRuntime, snippetFieldSelected } from "./snippets/loader";
export { insertTemplate as insertSnippetTemplate, templateApply } from "./snippets/template";
export { latexSnippetLiteral } from "./latex-delimiters";
export {
  latexPairChange,
  latexPairInputHandler,
  latexPairKeymap,
  type LatexPairOptions,
} from "./latex-pairs";
export {
  commandWithOptionsEndsAt,
  gateCompletionSource,
  hyperrefOptionEndsAt,
  latexCommandBefore,
  shouldRunCompletionSource,
  type CompletionSyntax,
} from "./completion-trigger";
export {
  typstContextAt,
  typstContextInText,
  typstEditing,
  typstInputChange,
  type TypstContext,
  type TypstEditingOptions,
} from "./typst-editing";
export {
  continueListOnEnter,
  closeEnvironmentAtCursor,
  escapeSnippetText,
  surroundSelectionWithEnvironment,
  latexListKeymap,
  latexStructureKeymap,
} from "./latex-structure-commands";
export { createLatexLinter, lintLatexText } from "./latex-linter";
export { createBibtexLinter, lintBibtexText } from "./bibtex-linter";
export {
  bibtexCompletions,
  bibtexEntryCompletions,
  bibtexFieldCompletions,
} from "./bibtex-completions";
export {
  BIBLIOGRAPHY_STYLES,
  bibliographyStyles,
  setBibStyleProvider,
  setTypstCslStyleProvider,
  setTypstStyleVersionProvider,
  typstBibliographyStyles,
  typstStyleArgumentAt,
  type BibliographyStyle,
  type BibliographyStyleFamily,
  type TypstBibliographyStyle,
  type TypstStyleUsage,
} from "./bibliography-styles";
export { typstBibliographyStyleCompletions } from "./typst-bibliography-style-completions";
export {
  typstBibliographyParameterCompletions,
  typstSupportsMultipleBibliographies,
} from "./typst-bibliography-parameters";
export {
  scanMathExpressions,
  type MathDelimiter,
  type MathExpression,
  type MathExpressionStatus,
  type MathScanOptions,
  type MathSourceFormat,
} from "./math-source";
export { preserveCase } from "./preserve-case";
export {
  STICKY_MAX_LINES,
  scopesAtLine,
  stickyScopes,
  type StickyScope,
} from "./sticky-structure";
export { attachProofreadingCard, diagnosticCardSource } from "./diagnostic-card";
export { openReplacePanel, vscodeSearch } from "./search-panel";
export {
  diagnosticPresentationExtensions,
  spellLintExtensions,
  refreshEditorLints,
  refreshEditorProofreadingPresentation,
  clearEditorProofreadingDiagnostics,
  cancelSourceProofreading,
  createSpellLinter,
  createHarperLinter,
  setSpellHost,
  setProofreadingActionHost,
  type GrammarDiag,
  type GrammarSuggestion,
  type ProofreadingActionHost,
} from "./spellcheck";
export { editorLatexCommandNames, editorLatexEnvironmentNames, REFERENCE_COMPLETION_COMMANDS } from "./latex";
export { matchesInOrder, narrowOptions, rankedMatches, refinableResult } from "./completion-refine";
export {
  EDITOR_COMMANDS,
  setReplaceInProjectHost,
  EDITOR_COMMAND_IDS,
  deleteLineCommand,
  setGoToLineHost,
  duplicateSelection,
  editorCommandKeymap,
  lowercaseSelection,
  titleCaseSelection,
  uppercaseSelection,
  type EditorCommandId,
} from "./editor-commands";
export {
  requestedGhostCompletion,
  type GhostRequest,
  type GhostRequester,
} from "./ghost-completion";
