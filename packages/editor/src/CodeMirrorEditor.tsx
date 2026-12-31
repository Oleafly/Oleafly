import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  EditorState,
  Compartment,
  EditorSelection,
  Prec,
  Transaction,
  type Extension,
  type StateEffect,
  type Text,
} from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLineGutter,
  highlightSpecialChars,
  dropCursor,
  logException,
  rectangularSelection,
  type Command,
  type KeyBinding,
} from "@codemirror/view";
import {
  foldEffect,
  indentOnInput,
  indentUnit,
  bracketMatching,
} from "@codemirror/language";
import {
  defaultKeymap,
  historyField,
  historyKeymap,
  indentWithTab,
  isolateHistory,
} from "@codemirror/commands";
import {
  autocompletion,
  completionKeymap,
  closeBrackets,
  closeBracketsKeymap,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { highlightSelectionMatches } from "@codemirror/search";
import { setDiagnostics } from "@codemirror/lint";
import { CodeMirror, getCM, vim } from "@replit/codemirror-vim";

import { highlightActiveLineWhenCollapsed } from "./active-line";
import { cursorBlinking as cursorBlinkingExtension, type EditorCursorBlinking } from "./cursor-blink";
import { cursorFillsLine, type EditorCursorHeight } from "./cursor-height";
import { focusOnPointerWithoutScroll } from "./focus-without-scroll";
import type { EditorTranslator } from "./messages";
import { vscodeSearch } from "./search-panel";
import { editorTheme, opaqueGutter } from "./theme";
import { latexCommandCompletions, latexCompletions } from "./latex";
import { editorLanguageForPath } from "./languages";
import { markdownMathPairing } from "./markdown";
import { openArgumentCompletion } from "./latex-environments";
import { latexPairInputHandler, latexPairKeymap } from "./latex-pairs";
import { lazyExtension } from "./lazy-extension";
import { typstEditing } from "./typst-editing";
import { typstMathPaste } from "./typst-math-paste";
import { isVendoredTypstPackagePath } from "./typst-syntax";
import {
  type BackgroundDocumentEditor,
  centerWithinEditor,
  registerBackgroundDocumentEditor,
  setEditorDocumentPath,
  setEditorView,
} from "./controller";
import {
  cancelSourceProofreading,
  clearEditorProofreadingDiagnostics,
  diagnosticPresentationExtensions,
  refreshEditorProofreadingPresentation,
  spellLintExtensions,
  refreshEditorLints,
} from "./spellcheck";
import { mathPreviewEnabled, mathPreviewTooltip, setMathPreviewEnabled } from "./visual/math-preview";
import { createLatexLinter } from "./latex-linter";
import { bibtexCompletions } from "./bibtex-completions";
import { bibtexFolding } from "./bibtex-folding";
import { createBibtexLinter } from "./bibtex-linter";
import { latexFolding } from "./latex-folding";
import { ghostCompletion } from "./ghost-completion";
import { pasteOrder } from "./paste-order";
import {
  snippetAutoExpand,
  snippetGhostHint,
  snippetSessionExtension,
  withSnippetCompletions,
} from "./snippets/loader";
import { type SnippetPort, snippetPortFacet } from "./snippets/port";
import { bookmarkGutter } from "./bookmarks";
import { regionFolding } from "./fold-regions";
import { renumberMovedItems } from "./list-numbers";
import { mathKeys, type MathKeysLanguage } from "./math-keys";
import { tabOrderKeymap } from "./tab-order";
import { backgroundFullParse, editorEndRoom, editorOverlayScrollbars } from "./scroll-surface";
import { foldKeys } from "./fold-around";
import { cursorsAroundFolds } from "./fold-cursors";
import { foldArrows } from "./fold-marker";
import { gutterRail, type GutterRailSettings, visualAids, type VisualAids } from "./visual-aids";
import type { LineChange } from "./gutter-rail";
import type { BlockLanguage } from "./rail-blocks";
import { gateCompletionSource, type CompletionSyntax } from "./completion-trigger";
import { editorCommandKeymap, editorSearchKeymap } from "./editor-commands";
import { registerHostActions, unregisterHostActions } from "./host-save";
import "./vim-commands";
import type { VisualPorts } from "./visual/types";
import { minimalReplacement } from "./minimal-replacement";
import { editHistory } from "./undo-step";
import {
  assistantEditHistory,
  changesToUtf16Edits,
  documentLoad,
  localOrigin,
  remoteChange,
  sessionLineBreaks,
} from "./collaboration";
import {
  capturePathViewState,
  editedPathViewState,
  holdsText,
  type PathViewState,
  rememberPathState,
  remotePathViewState,
  takeSavedPathState,
} from "./path-view-state";
import { type DocumentSession, type RemoteChange, subscribeEdits, type Utf16Edit } from "./document-session";

export type { VisualImage, VisualPicture, VisualPorts, VisualRange } from "./visual/types";
export type { DocumentSession, RemoteChange, Utf16Edit } from "./document-session";

export type EditorKeymapMode = "default" | "vim" | "emacs";

export interface EditorStateCache {
  readonly states: Map<string, PathViewState>;
}

export function createEditorStateCache(): EditorStateCache {
  return { states: new Map() };
}

// The use* members are React hooks: must follow hook rules, and the host
// object identity must stay stable across renders.
export interface EditorHost {
  t: EditorTranslator;
  useActivePath(): string | null;
  getActivePath(): string | null;
  useDocVersion(): number;
  useCompletionSyntax(path: string | null): CompletionSyntax;
  getContent(path: string): string;
  setContent(path: string, content: string): void;
  documentSession?(path: string): DocumentSession | null;
  saveActive?(): void;
  closeActive?(): void;
  isEditLocked?(): boolean;
  useEditLocked?(): boolean;
  registerMutationOwner?(owner: {
    setLocked: (locked: boolean) => void;
    reconcile: () => void;
  }): () => void;
  stickyScroll?(kind: "latex" | "typst"): Extension;
  lineChanges?: {
    changes(path: string, doc: Text): readonly LineChange[];
    subscribe(onChange: () => void): () => void;
  };
  emacs?(): Extension;
  useSettings(): {
    keymap: EditorKeymapMode;
    spellcheck: boolean;
    harper: boolean;
    editorTheme: string;
    tabSize: number;
    lineWrap: boolean;
    autocomplete: boolean;
    autoCloseBrackets: boolean;
    autoCloseMath?: boolean;
    groupScripts?: boolean;
    scriptOperators?: boolean;
    mathTabOut?: boolean;
    mathCells?: boolean;
    growBrackets?: boolean;
    cursorBlinking: EditorCursorBlinking;
    highlightCurrentLine: boolean;
    cursorHeight: EditorCursorHeight;
    ghostCompletion: boolean;
    stickyScroll: boolean;
    mathPreview: boolean;
  } & VisualAids & GutterRailSettings;
  useLintRefreshDeps(): readonly unknown[];
  useEditorKeymap(): Readonly<Partial<Record<string, string>>>;
  editorCommands?: Readonly<Partial<Record<string, Command>>>;
  useVisualMode(): boolean;
  visualPorts?: VisualPorts;
  setMathPreview?(enabled: boolean): void;
}

const runVimHistory = (
  view: EditorView,
  command: "undo" | "redo",
): boolean => {
  const cm = getCM(view);
  if (!cm?.state.vim) return false;
  cm.operation(() => CodeMirror.commands[command](cm));
  return true;
};

const vimHostHistoryGuard: KeyBinding[] = [
  { key: "Mod-z", run: (view) => runVimHistory(view, "undo") },
  { key: "Mod-Shift-z", run: (view) => runVimHistory(view, "redo") },
  ...["Ctrl-y", "Mod-y"].map((key) => ({
    key,
    run: (view: EditorView) => Boolean(getCM(view)?.state.vim),
  })),
];

const editabilityExtensions = (locked: boolean) => [
  EditorState.readOnly.of(locked),
  EditorView.editable.of(!locked),
];

function vimModeExtension(): Extension {
  // Ghost completion and LaTeX pairing both contain highest-precedence
  // keymaps. Vim must precede those too. If Vim declines a platform history
  // chord (for example Ctrl+Y when it cannot scroll farther), consume it
  // before CodeMirror's ordinary undo/redo map can reinterpret the command.
  return Prec.highest([
    vim({ status: true }),
    keymap.of(vimHostHistoryGuard),
  ]);
}

function keymapModeExtension(mode: EditorKeymapMode, host: EditorHost): Extension {
  if (mode === "vim") return vimModeExtension();
  if (mode === "emacs") return host.emacs?.() ?? [];
  return [];
}

function recordedKeys(keys: ReturnType<EditorHost["useEditorKeymap"]>, host: EditorHost): Extension {
  return Prec.high(keymap.of(editorCommandKeymap(keys, host.editorCommands)));
}

function indentExtensions(tabSize: number): Extension {
  return [indentUnit.of(" ".repeat(tabSize)), EditorState.tabSize.of(tabSize)];
}

const lfText = (text: string): string => text.replace(/\r\n?/gu, "\n");

function lfEdits(edits: Utf16Edit[]): Utf16Edit[] {
  return edits.map((edit) => (edit.insert.includes("\r") ? { ...edit, insert: lfText(edit.insert) } : edit));
}

// Local inserts into a session-bound editor are written with LF, so a pasted
// CRLF or a lone carriage return can't make the editor and the session count
// the text differently. Remote changes and the session's own text stay as the
// session sent them.
//
// Undo and redo dispatch with `filter: false`, so they skip this filter, and
// need nothing of their own. History records the change this filter already
// rewrote, so a redo puts back line feeds. An undo puts back text the document
// held, and a bound document never holds a carriage return: an unbound
// editor splits lines on every break and keeps none, local inserts are
// rewritten here, and the shared text is LF only, since the desktop writes
// LF into it. If one ever got in, the length check after each change would
// take the session's text back.
const lfLocalInserts = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged || transaction.annotation(remoteChange) || transaction.annotation(documentLoad)) {
    return transaction;
  }
  const fixes: { from: number; to: number; insert: string }[] = [];
  transaction.changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
    const text = inserted.toString();
    for (let index = text.indexOf("\r"); index !== -1; index = text.indexOf("\r", index + 1)) {
      const at = fromB + index;
      fixes.push(text[index + 1] === "\n" ? { from: at, to: at + 1, insert: "" } : { from: at, to: at + 1, insert: "\n" });
    }
  });
  return fixes.length === 0 ? transaction : [transaction, { changes: fixes, sequential: true }];
});

const boundLineBreaks = [sessionLineBreaks, lfLocalInserts];

function matchSessionLineBreaks(view: EditorView, compartment: Compartment, bound: boolean): void {
  if ((view.state.facet(EditorState.lineSeparator) === "\n") === bound) return;
  view.dispatch({ effects: compartment.reconfigure(bound ? boundLineBreaks : []) });
}

function realignWithSession(view: EditorView, session: DocumentSession): void {
  const current = view.state.doc.toString();
  const next = session.text();
  if (current === next) return;
  view.dispatch({
    filter: false,
    changes: minimalReplacement(current, next),
    annotations: [Transaction.addToHistory.of(false), documentLoad.of(true)],
  });
}

interface BackgroundSession {
  session: DocumentSession;
  stop: () => void;
}

class EditorSessions {
  private readonly states: Map<string, PathViewState>;
  private readonly background = new Map<string, BackgroundSession>();
  private current: DocumentSession | null = null;
  private currentVersion = 0;
  private sending = false;
  private stopCurrent: (() => void) | null = null;

  constructor(states: Map<string, PathViewState>) {
    this.states = states;
  }

  get active(): DocumentSession | null {
    return this.current;
  }

  get readOnly(): boolean {
    return this.current?.readOnly === true;
  }

  bind(session: DocumentSession, view: EditorView): void {
    this.currentVersion = session.version();
    if (this.current === session) return;
    this.dropBackgroundOf(session);
    this.current = session;
    const hear = (change: RemoteChange) => {
      this.currentVersion = change.version;
      let applied = true;
      try {
        applyRemoteChange(view, change);
      } catch (error) {
        logException(view.state, error, "shared document");
        applied = false;
      }
      this.keepAligned(view, session, !applied);
    };
    this.stopCurrent = subscribeEdits(session, hear, (change) => {
      if (!this.sending) hear(change);
    });
  }

  sendLocal(view: EditorView, transactions: readonly Transaction[]): boolean {
    const session = this.current;
    if (!session) return false;
    if (view.compositionStarted) session.holdLocal?.();
    for (const transaction of transactions) {
      if (!transaction.docChanged || transaction.annotation(remoteChange) || transaction.annotation(documentLoad)) {
        continue;
      }
      this.sending = true;
      try {
        session.applyLocal(
          lfEdits(changesToUtf16Edits(transaction.changes)),
          this.currentVersion,
          localOrigin(transaction),
        );
      } catch (error) {
        logException(view.state, error, "shared document");
        this.keepAligned(view, session, true);
        return true;
      } finally {
        this.sending = false;
      }
      this.currentVersion = session.version();
    }
    this.keepAligned(view, session, false);
    if (!view.compositionStarted) session.releaseLocal?.();
    return true;
  }

  compositionEnded(view: EditorView): void {
    if (!view.compositionStarted) this.current?.releaseLocal?.();
  }

  private keepAligned(view: EditorView, session: DocumentSession, force: boolean): void {
    if (this.current !== session) return;
    if (!force && view.state.doc.length === session.text().length) return;
    realignWithSession(view, session);
    this.currentVersion = session.version();
  }

  release(backgroundPath: string | null): void {
    const session = this.current;
    session?.releaseLocal?.();
    this.stopCurrent?.();
    this.stopCurrent = null;
    this.current = null;
    if (session && backgroundPath) this.keepInBackground(backgroundPath, session);
  }

  takeBackground(path: string): void {
    this.background.get(path)?.stop();
    this.background.delete(path);
  }

  hasBackground(path: string): boolean {
    return this.background.has(path);
  }

  prune(): void {
    for (const path of Array.from(this.background.keys())) {
      if (!this.states.has(path)) this.takeBackground(path);
    }
  }

  releaseAll(): void {
    this.release(null);
    for (const path of Array.from(this.background.keys())) this.takeBackground(path);
  }

  private dropBackgroundOf(session: DocumentSession): void {
    for (const [path, entry] of Array.from(this.background)) {
      if (entry.session === session) this.takeBackground(path);
    }
  }

  private keepInBackground(path: string, session: DocumentSession): void {
    this.dropBackgroundOf(session);
    let key = path;
    const followMove = () => {
      if (session.path !== key) key = this.follow(key, session.path, entry);
    };
    const hear = (change: RemoteChange) => {
      followMove();
      const saved = this.states.get(key);
      if (saved) this.states.set(key, remotePathViewState(saved, change.edits));
    };
    const stopChanges = subscribeEdits(session, hear, hear);
    const stopMoves = session.subscribeMove?.(followMove) ?? (() => {});
    const entry: BackgroundSession = {
      session,
      stop: () => {
        stopChanges();
        stopMoves();
      },
    };
    this.background.set(path, entry);
  }

  private follow(from: string, to: string, entry: BackgroundSession): string {
    const saved = this.states.get(from);
    this.states.delete(from);
    if (saved) this.states.set(to, saved);
    if (this.background.get(from) === entry) this.background.delete(from);
    this.background.get(to)?.stop();
    this.background.set(to, entry);
    return to;
  }
}

function applyRemoteChange(view: EditorView, change: RemoteChange): void {
  view.dispatch({
    changes: change.edits,
    annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)],
    filter: false,
  });
}

function dispatchDocumentSync(
  view: EditorView,
  current: string,
  next: string,
  pathChanged: boolean,
  selection: EditorSelection | undefined,
  effects: StateEffect<unknown>[],
): void {
  if (current === next && !pathChanged) {
    view.dispatch({ effects, selection });
    return;
  }
  if (pathChanged) {
    view.dispatch({
      filter: false,
      changes: { from: 0, to: view.state.doc.length, insert: next },
      selection,
      effects,
      annotations: documentLoad.of(true),
    });
    return;
  }
  view.dispatch({
    filter: false,
    changes: minimalReplacement(current, next),
    effects,
    annotations: [Transaction.addToHistory.of(false), documentLoad.of(true)],
  });
}

const NON_TEXT_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);
const FOCUS_HOLDERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="menubar"], dialog';

function focusHeldElsewhere(view: EditorView): boolean {
  const active = view.dom.ownerDocument.activeElement;
  if (!(active instanceof HTMLElement) || view.dom.contains(active)) return false;
  if (active.closest(FOCUS_HOLDERS)) return true;
  if (active instanceof HTMLTextAreaElement || active.isContentEditable) return true;
  return active instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(active.type);
}

function restorePathHistory(
  view: EditorView,
  compartment: Compartment,
  restorable: PathViewState | undefined,
): void {
  const saved = restorable?.state.field(historyField, false);
  view.dispatch({
    effects: compartment.reconfigure(saved ? [historyField.init(() => saved), editHistory()] : editHistory()),
  });
  if (restorable) view.dispatch({ effects: [restorable.scroll, ...restorable.folds.map((fold) => foldEffect.of(fold))] });
}

function clearEditorDocument(
  view: EditorView,
  compartments: Compartment[],
  historyCompartment: Compartment,
): void {
  view.dispatch(setDiagnostics(view.state, []));
  view.dispatch({
    filter: false,
    changes: {
      from: 0,
      to: view.state.doc.length,
      insert: "",
    },
    effects: compartments.map((compartment) => compartment.reconfigure([])),
  });
  view.dispatch({
    effects: historyCompartment.reconfigure(
      editHistory(),
    ),
  });
}

function resolveForPath<T>(resolve: ((path: string | null) => T[]) | undefined, path: string): T[] {
  return resolve?.(path) ?? [];
}

function spellExtensionsForPath(
  path: string,
  proofreading: { spell: boolean; harper: boolean },
): Extension {
  return isProseSourcePath(path) && (proofreading.spell || proofreading.harper)
    ? spellLintExtensions(proofreading)
    : [];
}

export const isLatexSourcePath = (path: string | null): boolean =>
  !!path && /\.(?:tex|latex|ltx|rnw|jnw|sty|cls|tikz|pgf)$/i.test(path);
export const isBibtexSourcePath = (path: string | null): boolean =>
  !!path && /\.bib$/i.test(path);
export const isTypstSourcePath = (path: string | null): boolean =>
  !!path && /\.typ$/i.test(path);
export const isProseSourcePath = (path: string | null): boolean =>
  !!path &&
  !isVendoredTypstPackagePath(path) &&
  /\.(?:tex|latex|ltx|rnw|jnw|md|markdown|qmd|rmd|typ)$/i.test(path);
const isLatexDocumentPath = (path: string | null): boolean =>
  !!path && /\.(?:tex|latex|ltx)$/i.test(path);
const isMarkdownDocumentPath = (path: string | null): boolean =>
  !!path && /\.(?:md|markdown|qmd|rmd)$/i.test(path);
const isQuartoDocumentPath = (path: string | null): boolean =>
  !!path && /\.(?:qmd|rmd)$/i.test(path);

export function supportsVisualMode(path: string | null): boolean {
  return isLatexDocumentPath(path) || isTypstSourcePath(path);
}

function visualRendersPath(
  path: string | null,
  visualActive: boolean,
  ports: VisualPorts | undefined,
): boolean {
  return visualActive && !!ports && supportsVisualMode(path);
}

type VisualModule = Pick<typeof import("./visual"), "latexTreeSupport" | "visualMode" | "typstVisualMode">;

let visualModule: VisualModule | null = null;
let visualModuleLoading: Promise<VisualModule> | null = null;

function loadVisualModule(): Promise<VisualModule> {
  visualModuleLoading ??= import("./visual").then((module) => {
    visualModule = module;
    return module;
  });
  return visualModuleLoading;
}

function foldingForPath(path: string): Extension {
  if (isLatexSourcePath(path)) return latexFolding();
  return isBibtexSourcePath(path) ? bibtexFolding() : [];
}

function languageExtensionFor(path: string | null, visual: VisualModule | null): Extension {
  if (!path) return [];
  const language = visual && isLatexDocumentPath(path) ? visual.latexTreeSupport() : editorLanguageForPath(path);
  return [language, foldingForPath(path)];
}

function visualExtensionFor(
  visual: VisualModule | null,
  ports: VisualPorts | undefined,
  path: string | null,
): Extension {
  if (!visual || !ports) return [];
  return isTypstSourcePath(path) ? visual.typstVisualMode(ports, path) : visual.visualMode(ports);
}

interface VisualCompartments {
  language: Compartment;
  visual: Compartment;
  wrap: Compartment;
}

function applyVisualCompartments(
  view: EditorView,
  compartments: VisualCompartments,
  path: string | null,
  rendered: boolean,
  ports: VisualPorts | undefined,
  lineWrap: boolean,
): void {
  view.dispatch({
    effects: visualCompartmentEffects(compartments, path, rendered, ports, lineWrap),
  });
  view.requestMeasure();
}

function visualCompartmentEffects(
  compartments: VisualCompartments,
  path: string | null,
  rendered: boolean,
  ports: VisualPorts | undefined,
  lineWrap: boolean,
): StateEffect<unknown>[] {
  return [
    compartments.language.reconfigure(languageExtensionFor(path, rendered ? visualModule : null)),
    compartments.visual.reconfigure(visualExtensionFor(rendered ? visualModule : null, ports, path)),
    compartments.wrap.reconfigure(lineWrapExtensionFor(lineWrap, rendered)),
  ];
}

function applyVisualModeWhenLoaded(
  rendered: boolean,
  isCurrent: () => boolean,
  apply: () => void,
): void {
  if (!rendered || visualModule) return;
  loadVisualModule().then(
    () => {
      if (isCurrent()) apply();
    },
    () => undefined,
  );
}

function lineWrapExtensionFor(lineWrap: boolean, visualRendered: boolean): Extension {
  return lineWrap || visualRendered ? EditorView.lineWrapping : opaqueGutter;
}

function mathPreviewForPath(path: string | null, enabled: boolean): Extension[] {
  if (isLatexDocumentPath(path)) {
    return [mathPreviewTooltip("latex"), mathPreviewEnabled.of(enabled)];
  }
  if (isMarkdownDocumentPath(path)) {
    return [mathPreviewTooltip("markdown"), mathPreviewEnabled.of(enabled)];
  }
  if (isTypstSourcePath(path)) {
    return [mathPreviewTooltip("typst"), mathPreviewEnabled.of(enabled)];
  }
  return [];
}

function overrideSources(sources: CompletionSource[], snippets: SnippetPort | null): CompletionSource[] {
  return snippets ? withSnippetCompletions(sources) : sources;
}

function ghostTools(
  wordGhosts: boolean,
  sources: CompletionSource[],
  syntax: CompletionSyntax,
  snippets: SnippetPort | null,
): Extension[] {
  if (snippets) return [ghostCompletion(wordGhosts ? sources : [], syntax, snippetGhostHint())];
  return wordGhosts ? [ghostCompletion(sources, syntax)] : [];
}

function snippetTools(snippets: SnippetPort | null): Extension[] {
  return snippets ? [snippetPortFacet.of(snippets), snippetSessionExtension()] : [];
}

interface SourceToolOptions {
  syntax: CompletionSyntax;
  completionSources: CompletionSource[];
  ghostSources: CompletionSource[];
  autocomplete: boolean;
  ghost: boolean;
  mathPreview: boolean;
  snippets: SnippetPort | null;
}

function latexSourceTools(
  { syntax, completionSources, ghostSources, autocomplete, ghost, snippets }: SourceToolOptions,
  gatedCompletionSources: CompletionSource[],
  mathPreviewExtensions: Extension[],
): Extension[] {
  const staticLatexSource =
    completionSources.length > 0 ? latexCommandCompletions : latexCompletions;
  return [
    ...ghostTools(ghost, [...ghostSources, staticLatexSource], syntax, snippets),
    autocompletion({
      override: overrideSources([...gatedCompletionSources, staticLatexSource], snippets),
      activateOnTyping: autocomplete,
      closeOnBlur: true,
      activateOnTypingDelay: 0,
    }),
    ...(autocomplete ? [openArgumentCompletion] : []),
    ...mathPreviewExtensions,
    createLatexLinter(),
  ];
}

let chunkOptionsLoading: Promise<typeof import("./chunk-options")> | null = null;

function loadChunkOptions(): Promise<typeof import("./chunk-options")> {
  chunkOptionsLoading ??= import("./chunk-options");
  return chunkOptionsLoading;
}

function preloadChunkOptions(): void {
  loadChunkOptions().then(
    () => undefined,
    () => undefined,
  );
}

const quartoChunkOptionCompletions: CompletionSource = (context) =>
  loadChunkOptions().then((module) => module.quartoChunkOptionCompletions(context));

const calepinChunkOptionCompletions: CompletionSource = (context) =>
  loadChunkOptions().then((module) => module.calepinChunkOptionCompletions(context));

function sourceToolsForPath(path: string | null, options: SourceToolOptions): Extension[] {
  return [...snippetTools(options.snippets), ...languageSourceTools(path, options)];
}

function languageSourceTools(path: string | null, options: SourceToolOptions): Extension[] {
  const { syntax, completionSources, ghostSources, autocomplete, ghost, mathPreview, snippets } = options;
  const synchronousSources = new Set(ghostSources);
  const gatedCompletionSources = completionSources.map((source) =>
    synchronousSources.has(source) ? gateCompletionSource(source, syntax) : source,
  );
  const mathPreviewExtensions = mathPreviewForPath(path, mathPreview);
  const wordGhosts = ghost && ghostSources.length > 0;

  if (isLatexSourcePath(path)) {
    return latexSourceTools(options, gatedCompletionSources, mathPreviewExtensions);
  }

  if (isBibtexSourcePath(path)) {
    return [
      ...ghostTools(wordGhosts, ghostSources, syntax, snippets),
      autocompletion({
        override: overrideSources(
          [...gatedCompletionSources, gateCompletionSource(bibtexCompletions, syntax)],
          snippets,
        ),
        activateOnTyping: autocomplete,
        closeOnBlur: true,
        activateOnTypingDelay: 0,
      }),
      createBibtexLinter(),
    ];
  }

  if (isTypstSourcePath(path)) {
    preloadChunkOptions();
    return [
      ...mathPreviewExtensions,
      typstMathPaste(),
      ...ghostTools(wordGhosts, ghostSources, syntax, snippets),
      autocompletion({
        override: overrideSources([...gatedCompletionSources, calepinChunkOptionCompletions], snippets),
        activateOnTyping: autocomplete,
        closeOnBlur: true,
        activateOnTypingDelay: 0,
      }),
    ];
  }

  const quarto = isQuartoDocumentPath(path);
  if (quarto) preloadChunkOptions();
  const popupSources = overrideSources(
    quarto ? [...gatedCompletionSources, quartoChunkOptionCompletions] : gatedCompletionSources,
    snippets,
  );
  return [
    ...mathPreviewExtensions,
    ...ghostTools(wordGhosts, ghostSources, syntax, snippets),
    ...(popupSources.length > 0
      ? [
          autocompletion({
            override: popupSources,
            activateOnTyping: autocomplete,
            closeOnBlur: true,
            activateOnTypingDelay: 0,
          }),
        ]
      : []),
  ];
}

function stickyScrollFor(host: EditorHost, path: string | null): Extension[] {
  const kind = isTypstSourcePath(path) ? "typst" : isLatexSourcePath(path) ? "latex" : null;
  return kind && host.stickyScroll ? [host.stickyScroll(kind)] : [];
}

function blockLanguage(path: string | null): BlockLanguage | null {
  if (isLatexSourcePath(path)) return "latex";
  if (isTypstSourcePath(path)) return "typst";
  return isBibtexSourcePath(path) ? "bibtex" : null;
}

function gutterRailFor(
  host: EditorHost,
  language: BlockLanguage | null,
  { blockRail = "off", changeMarks = false }: GutterRailSettings,
): Extension {
  const { lineChanges } = host;
  const changes = changeMarks && lineChanges
    ? {
        forOpenFile() {
          const path = host.getActivePath();
          return (doc: Text) => (path === null ? [] : lineChanges.changes(path, doc));
        },
        subscribe: lineChanges.subscribe,
      }
    : undefined;
  return gutterRail(language, blockRail, changes);
}

function scriptGroupsFor(operators: boolean) {
  return {
    latex: lazyExtension(() =>
      import("./latex-scripts").then((module) => module.latexScriptGroups(operators)),
    ),
    typst: lazyExtension(() =>
      import("./typst-scripts").then((module) => module.typstScriptGroups(operators)),
    ),
  };
}

const plainScriptGroups = scriptGroupsFor(false);
const operatorScriptGroups = scriptGroupsFor(true);

interface EditorPrefs {
  autoCloseBrackets: boolean;
  autoCloseMath: boolean;
  groupScripts: boolean;
  scriptOperators: boolean;
  mathTabOut: boolean;
  mathCells: boolean;
  growBrackets: boolean;
  cursorBlinking: EditorCursorBlinking;
  highlightCurrentLine: boolean;
  cursorHeight: EditorCursorHeight;
}

function mathKeysLanguage(path: string | null): MathKeysLanguage | null {
  if (isLatexSourcePath(path)) return "latex";
  if (isTypstSourcePath(path)) return "typst";
  return isMarkdownDocumentPath(path) ? "markdown" : null;
}

function editorPrefExtensions(
  path: string | null,
  {
    autoCloseBrackets,
    autoCloseMath,
    groupScripts,
    scriptOperators,
    mathTabOut,
    mathCells,
    growBrackets,
    cursorBlinking,
    highlightCurrentLine,
    cursorHeight,
  }: EditorPrefs,
  snippets: boolean,
): Extension[] {
  const math = autoCloseBrackets && autoCloseMath;
  const scriptVariant = scriptOperators ? operatorScriptGroups : plainScriptGroups;
  const scripts = autoCloseBrackets && groupScripts ? scriptVariant : null;
  const latexPairs = isLatexSourcePath(path)
    ? [
        scripts ? scripts.latex() : [],
        latexPairInputHandler({ math, brackets: autoCloseBrackets }),
        ...(math ? [Prec.highest(keymap.of(latexPairKeymap))] : []),
      ]
    : [];
  const typstPairs = isTypstSourcePath(path)
    ? [
        scripts ? scripts.typst() : [],
        typstEditing({ math, wrap: autoCloseBrackets }),
      ]
    : [];
  const mathLanguage = mathKeysLanguage(path);
  return [
    snippets ? snippetAutoExpand() : [],
    autoCloseBrackets ? closeBrackets() : [],
    ...latexPairs,
    ...typstPairs,
    math && isMarkdownDocumentPath(path) ? markdownMathPairing() : [],
    mathLanguage === "typst" || mathLanguage === "markdown" ? renumberMovedItems() : [],
    mathLanguage ? mathKeys({ language: mathLanguage, tabOut: mathTabOut, cells: mathCells, growBrackets }) : [],
    cursorBlinkingExtension(cursorBlinking),
    highlightCurrentLine ? highlightActiveLineWhenCollapsed() : [],
    cursorHeight === "line" ? cursorFillsLine() : [],
  ];
}

export function CodeMirrorEditor({
  active = true,
  passive = false,
  cache,
  host,
  extraExtensions,
  extraExtensionsForPath,
  extraCompletionSourcesForPath,
  extraGhostCompletionSourcesForPath,
  extraKeymap,
  snippets,
}: Readonly<{
  active?: boolean;
  passive?: boolean;
  cache?: EditorStateCache;
  host: EditorHost;
  extraExtensions?: Extension[];
  extraExtensionsForPath?: (path: string | null) => Extension[];
  extraCompletionSourcesForPath?: (path: string | null) => CompletionSource[];
  extraGhostCompletionSourcesForPath?: (path: string | null) => CompletionSource[];
  // Checked before the default keymaps (CodeMirror keymap precedence: earlier
  // extensions in the array win).
  extraKeymap?: KeyBinding[];
  snippets?: SnippetPort;
}>) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const vimCompartmentRef = useRef<Compartment | null>(null);
  const vimModeBridgeRef = useRef<{
    cm: CodeMirror;
    modeHandler: () => void;
    tabHandler: (event: KeyboardEvent) => void;
    view: EditorView;
  } | null>(null);
  const spellCompartmentRef = useRef<Compartment | null>(null);
  const langCompartmentRef = useRef<Compartment | null>(null);
  const historyCompartmentRef = useRef<Compartment | null>(null);
  const sourceToolsCompartmentRef = useRef<Compartment | null>(null);
  const hostToolsCompartmentRef = useRef<Compartment | null>(null);
  const prevPathRef = useRef<string | null>(null);
  const capturedRef = useRef<string | null>(null);
  const pathStatesRef = useRef(cache?.states ?? new Map<string, PathViewState>());
  const suppressSyncRef = useRef(false);
  const synchronizeRef = useRef<() => void>(() => {});
  const sessionsRef = useRef(new EditorSessions(pathStatesRef.current));
  const snippetsRef = useRef<SnippetPort | null>(snippets ?? null);
  snippetsRef.current = snippets ?? null;

  const editorPrefsCompartmentRef = useRef<Compartment | null>(null);
  const stickyCompartmentRef = useRef<Compartment | null>(null);
  const aidsCompartmentRef = useRef<Compartment | null>(null);
  const railCompartmentRef = useRef<Compartment | null>(null);
  const editabilityCompartmentRef = useRef<Compartment | null>(null);
  const indentCompartmentRef = useRef<Compartment | null>(null);
  const lineWrapCompartmentRef = useRef<Compartment | null>(null);
  const editorKeymapCompartmentRef = useRef<Compartment | null>(null);
  const visualCompartmentRef = useRef<Compartment | null>(null);
  const lineBreakCompartmentRef = useRef<Compartment | null>(null);
  const activePath = host.useActivePath();
  const visualActive = host.useVisualMode();
  const visualActiveRef = useRef(visualActive);
  visualActiveRef.current = visualActive;
  const completionSyntax = host.useCompletionSyntax(activePath);
  const docVersion = host.useDocVersion();
  const hostEditLocked = host.useEditLocked?.() ?? false;
  const {
    keymap: keymapMode,
    spellcheck,
    harper,
    editorTheme: editorThemeId,
    tabSize,
    lineWrap,
    autocomplete,
    autoCloseBrackets,
    autoCloseMath = true,
    groupScripts = true,
    scriptOperators = false,
    mathTabOut = true,
    mathCells = false,
    growBrackets = false,
    cursorBlinking,
    highlightCurrentLine,
    cursorHeight,
    ghostCompletion: ghostCompletionEnabled,
    stickyScroll: stickyScrollEnabled,
    mathPreview,
    indentGuides,
    bracketColors,
    minimap,
    blockRail,
    changeMarks,
  } = host.useSettings();
  const railLanguage = blockLanguage(activePath);
  const rail = useMemo(
    () => gutterRailFor(host, railLanguage, { blockRail, changeMarks }),
    [host, railLanguage, blockRail, changeMarks],
  );
  const lineWrapRef = useRef(lineWrap);
  lineWrapRef.current = lineWrap;
  const vimEnabled = keymapMode === "vim";
  const editorKeys = host.useEditorKeymap();
  const editorKeysSignature = JSON.stringify(editorKeys);
  const editorKeysRef = useRef(editorKeys);
  editorKeysRef.current = editorKeys;
  const lintDeps = host.useLintRefreshDeps();

  const detachVimModeBridge = () => {
    const current = vimModeBridgeRef.current;
    if (!current) return;
    current.cm.off("vim-mode-change", current.modeHandler);
    current.view.contentDOM.removeEventListener(
      "keydown",
      current.tabHandler,
      true,
    );
    vimModeBridgeRef.current = null;
  };

  const attachVimModeBridge = (view: EditorView) => {
    const cm = getCM(view);
    if (!cm) {
      view.setTabFocusMode(false);
      return;
    }
    const updateTabFocusMode = () => {
      // Outside insert/replace mode, Tab belongs to browser focus navigation,
      // not indentWithTab. This prevents the upstream normal-mode insertion
      // bug without trapping keyboard users inside the editor.
      view.setTabFocusMode(Boolean(cm.state.vim && !cm.state.vim.insertMode));
    };
    const letNormalModeTabLeaveEditor = (event: KeyboardEvent) => {
      if (
        event.key === "Tab" &&
        cm.state.vim &&
        !cm.state.vim.insertMode
      ) {
        // CodeMirror's built-in tab-focus mode checks keyCode. Some webview
        // automation and assistive input paths report only `key`, so stop its
        // editor listener without canceling the browser's focus traversal.
        event.stopImmediatePropagation();
      }
    };
    cm.on("vim-mode-change", updateTabFocusMode);
    view.contentDOM.addEventListener(
      "keydown",
      letNormalModeTabLeaveEditor,
      true,
    );
    vimModeBridgeRef.current = {
      cm,
      modeHandler: updateTabFocusMode,
      tabHandler: letNormalModeTabLeaveEditor,
      view,
    };
    updateTabFocusMode();
  };

  useLayoutEffect(() => {
    if (!hostRef.current) return;
    const initialPath = host.getActivePath();
    const initialSession = initialPath ? (host.documentSession?.(initialPath) ?? null) : null;
    const initialContent = initialSession?.text() ?? (initialPath ? host.getContent(initialPath) : "");
    const vimCompartment = new Compartment();
    vimCompartmentRef.current = vimCompartment;
    const spellCompartment = new Compartment();
    spellCompartmentRef.current = spellCompartment;
    const langCompartment = new Compartment();
    langCompartmentRef.current = langCompartment;
    const historyCompartment = new Compartment();
    historyCompartmentRef.current = historyCompartment;
    const sourceToolsCompartment = new Compartment();
    sourceToolsCompartmentRef.current = sourceToolsCompartment;
    const hostToolsCompartment = new Compartment();
    hostToolsCompartmentRef.current = hostToolsCompartment;
    const editorPrefsCompartment = new Compartment();
    editorPrefsCompartmentRef.current = editorPrefsCompartment;
    const stickyCompartment = new Compartment();
    stickyCompartmentRef.current = stickyCompartment;
    const aidsCompartment = new Compartment();
    aidsCompartmentRef.current = aidsCompartment;
    const railCompartment = new Compartment();
    railCompartmentRef.current = railCompartment;
    const indentCompartment = new Compartment();
    indentCompartmentRef.current = indentCompartment;
    const lineWrapCompartment = new Compartment();
    lineWrapCompartmentRef.current = lineWrapCompartment;
    const editorKeymapCompartment = new Compartment();
    editorKeymapCompartmentRef.current = editorKeymapCompartment;
    const visualCompartment = new Compartment();
    visualCompartmentRef.current = visualCompartment;
    const lineBreakCompartment = new Compartment();
    lineBreakCompartmentRef.current = lineBreakCompartment;
    prevPathRef.current = passive || (initialPath !== null && pathStatesRef.current.has(initialPath)) ? null : initialPath;
    const initialVisual = visualRendersPath(
      initialPath,
      visualActiveRef.current,
      host.visualPorts,
    );
    const initialCompletionSources =
      extraCompletionSourcesForPath?.(initialPath) ?? [];
    const initialGhostCompletionSources =
      extraGhostCompletionSourcesForPath?.(initialPath) ?? [];

    const editability = new Compartment();
    editabilityCompartmentRef.current = editability;
    const state = EditorState.create({
      doc: initialContent,
      extensions: [
        lineBreakCompartment.of(initialSession ? boundLineBreaks : []),
        EditorView.clipboardInputFilter.of(lfText),
        vimCompartment.of(keymapModeExtension(keymapMode, host)),
        editorKeymapCompartment.of(recordedKeys(editorKeys, host)),
        lineNumbers(),
        centerWithinEditor,
        focusOnPointerWithoutScroll,
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        railCompartment.of(rail),
        foldArrows,
        cursorsAroundFolds,
        regionFolding(),
        passive ? [] : bookmarkGutter(),
        editorPrefsCompartment.of(
          editorPrefExtensions(
            initialPath,
            {
              autoCloseBrackets,
              autoCloseMath,
              groupScripts,
              scriptOperators,
              mathTabOut,
              mathCells,
              growBrackets,
              cursorBlinking,
              highlightCurrentLine,
              cursorHeight,
            },
            snippetsRef.current !== null,
          ),
        ),
        stickyCompartment.of(
          stickyScrollEnabled ? stickyScrollFor(host, initialPath) : [],
        ),
        aidsCompartment.of(visualAids({ indentGuides, bracketColors, minimap })),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        indentCompartment.of(indentExtensions(tabSize)),
        bracketMatching(),
        rectangularSelection({ eventFilter: (event) => event.altKey && event.shiftKey }),
        EditorView.clickAddsSelectionRange.of((event) => event.altKey && !event.shiftKey),
        highlightSelectionMatches(),
        ...diagnosticPresentationExtensions(),
        lineWrapCompartment.of(lineWrapExtensionFor(lineWrap, initialVisual)),
        langCompartment.of(languageExtensionFor(initialPath, initialVisual ? visualModule : null)),
        visualCompartment.of(visualExtensionFor(initialVisual ? visualModule : null, host.visualPorts, initialPath)),
        editorTheme(),
        editorOverlayScrollbars(),
        editorEndRoom(),
        backgroundFullParse(),
        historyCompartment.of(editHistory()),
        assistantEditHistory,
        vscodeSearch(host.t),
        sourceToolsCompartment.of(
          passive
            ? []
            : sourceToolsForPath(initialPath, {
                syntax: completionSyntax,
                completionSources: initialCompletionSources,
                ghostSources: initialGhostCompletionSources,
                autocomplete,
                ghost: ghostCompletionEnabled,
                mathPreview,
                snippets: snippetsRef.current,
              }),
        ),
        editability.of(editabilityExtensions((host.isEditLocked?.() ?? false) || initialSession?.readOnly === true)),
        EditorState.transactionFilter.of((transaction) =>
          transaction.docChanged && (host.isEditLocked?.() || sessionsRef.current.readOnly) ? [] : transaction),
        ...(extraExtensions ?? []),
        hostToolsCompartment.of(extraExtensionsForPath?.(initialPath) ?? []),
        pasteOrder(),
        tabOrderKeymap(),
        keymap.of([...completionKeymap]),
        keymap.of([
          ...(extraKeymap ?? []),
          indentWithTab,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...editorSearchKeymap,
          ...historyKeymap,
          ...foldKeys,
        ]),
        spellCompartment.of(
          !passive && isProseSourcePath(initialPath) && (spellcheck || harper)
            ? spellLintExtensions({ spell: spellcheck, harper })
            : []
        ),
        EditorView.domEventHandlers({
          compositionend: (_event, view) => {
            setTimeout(() => sessionsRef.current.compositionEnded(view), 0);
          },
        }),
        EditorView.updateListener.of((vu) => {
          if (!vu.docChanged) sessionsRef.current.compositionEnded(vu.view);
          if (vu.docChanged && !sessionsRef.current.sendLocal(vu.view, vu.transactions) && !suppressSyncRef.current) {
            const path = host.getActivePath();
            if (path) host.setContent(path, vu.state.doc.toString());
          }
          for (const transaction of vu.transactions) {
            for (const effect of transaction.effects) {
              if (effect.is(setMathPreviewEnabled)) host.setMathPreview?.(effect.value);
            }
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    if (initialSession) sessionsRef.current.bind(initialSession, view);
    applyVisualModeWhenLoaded(
      initialVisual,
      () => viewRef.current === view,
      () => {
        const path = host.getActivePath();
        const rendered = visualRendersPath(path, visualActiveRef.current, host.visualPorts);
        applyVisualCompartments(
          view,
          { language: langCompartment, visual: visualCompartment, wrap: lineWrapCompartment },
          path,
          rendered,
          host.visualPorts,
          lineWrapRef.current,
        );
      },
    );
    registerHostActions(view, { save: host.saveActive, close: host.closeActive });
    const editSavedDocument: BackgroundDocumentEditor = (path, base, changes) => {
      const saved = pathStatesRef.current.get(path);
      if (!saved || !holdsText(saved, base) || prevPathRef.current === path || sessionsRef.current.hasBackground(path)) {
        return false;
      }
      pathStatesRef.current.set(path, editedPathViewState(saved, changes));
      return true;
    };
    const editPassiveDocument: BackgroundDocumentEditor = (path, base, changes) => {
      if (prevPathRef.current !== path || sessionsRef.current.active || view.state.doc.toString() !== base) return false;
      const suppressed = suppressSyncRef.current;
      suppressSyncRef.current = true;
      view.dispatch({ changes: [...changes], annotations: isolateHistory.of("full") });
      suppressSyncRef.current = suppressed;
      return true;
    };
    const unregisterBackgroundEditor = registerBackgroundDocumentEditor(passive ? editPassiveDocument : editSavedDocument);
    if (vimEnabled) attachVimModeBridge(view);
    if (!passive) {
      setEditorView(view);
      setEditorDocumentPath(prevPathRef.current);
    }
    const unregisterMutationOwner = passive ? undefined : host.registerMutationOwner?.({
      setLocked: (locked) => view.dispatch({
        effects: editability.reconfigure(
          editabilityExtensions(locked || (host.isEditLocked?.() ?? false) || sessionsRef.current.readOnly),
        ),
      }),
      reconcile: () => synchronizeRef.current(),
    });
    if (!passive) view.focus();

    return () => {
      const leaving = prevPathRef.current;
      if (cache && leaving !== null) {
        rememberPathState(pathStatesRef.current, leaving, capturePathViewState(view, sessionsRef.current.active !== null));
      }
      sessionsRef.current.releaseAll();
      unregisterBackgroundEditor();
      unregisterMutationOwner?.();
      if (!passive) {
        cancelSourceProofreading(leaving ?? undefined);
        setEditorDocumentPath(null);
      }
      detachVimModeBridge();
      view.setTabFocusMode(false);
      unregisterHostActions(view);
      view.destroy();
      if (!passive) setEditorView(null);
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the source editor mounted at its real panel dimensions while Visual
  // mode is active. CodeMirror virtualizes its document using measured line
  // heights, so mounting it under `display: none` (zero width/height) can feed
  // invalid wrap and block-widget measurements into the height map. Once the
  // source pane becomes visible, measure before the browser paints the next
  // frame; this preserves the document, selection, history, and extension
  // state without recreating the editor.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!active || !view) return;
    view.requestMeasure();
    const frame = requestAnimationFrame(() => view.requestMeasure());
    return () => cancelAnimationFrame(frame);
  }, [active]);

  useLayoutEffect(() => {
    const view = viewRef.current;
    const leaving = prevPathRef.current;
    if (!view || leaving === null || leaving === activePath) return;
    rememberPathState(pathStatesRef.current, leaving, capturePathViewState(view, sessionsRef.current.active !== null));
    capturedRef.current = leaving;
  }, [activePath]);

  synchronizeRef.current = () => {
    const activePath = host.getActivePath();
    const view = viewRef.current;
    if (!view) return;
    if (!activePath) {
      cancelSourceProofreading(prevPathRef.current ?? undefined);
      pathStatesRef.current.clear();
      sessionsRef.current.releaseAll();
      suppressSyncRef.current = true;
      clearEditorDocument(
        view,
        [
          langCompartmentRef.current!,
          visualCompartmentRef.current!,
          sourceToolsCompartmentRef.current!,
          hostToolsCompartmentRef.current!,
          spellCompartmentRef.current!,
          historyCompartmentRef.current!,
        ],
        historyCompartmentRef.current!,
      );
      prevPathRef.current = null;
      capturedRef.current = null;
      if (!passive) setEditorDocumentPath(null);
      queueMicrotask(() => {
        suppressSyncRef.current = false;
      });
      return;
    }
    const session = host.documentSession?.(activePath) ?? null;
    const activeContent = session ? session.text() : host.getContent(activePath);
    const pathChanged = prevPathRef.current !== activePath;
    const leavingPath = pathChanged ? prevPathRef.current : null;
    if (leavingPath && !passive) cancelSourceProofreading(leavingPath);
    suppressSyncRef.current = true;
    const current = view.state.doc.toString();
    const sessions = sessionsRef.current;
    if (leavingPath && capturedRef.current !== leavingPath) {
      rememberPathState(
        pathStatesRef.current,
        leavingPath,
        capturePathViewState(view, sessions.active !== null),
      );
    }
    if (pathChanged || sessions.active !== session) {
      sessions.release(leavingPath);
      sessions.takeBackground(activePath);
      sessions.prune();
    }
    const { restorable, selection } = takeSavedPathState(
      pathStatesRef.current,
      activePath,
      pathChanged,
      activeContent,
    );
    const visualRendered = visualRendersPath(
      activePath,
      visualActiveRef.current,
      host.visualPorts,
    );
    const completionSources = resolveForPath(extraCompletionSourcesForPath, activePath);
    const ghostCompletionSources = resolveForPath(extraGhostCompletionSourcesForPath, activePath);
    const effects = visualCompartmentEffects(
      {
        language: langCompartmentRef.current!,
        visual: visualCompartmentRef.current!,
        wrap: lineWrapCompartmentRef.current!,
      },
      activePath,
      visualRendered,
      host.visualPorts,
      lineWrap,
    );
    applyVisualModeWhenLoaded(
      visualRendered,
      () => viewRef.current === view && host.getActivePath() === activePath,
      () => {
        const rendered = visualRendersPath(activePath, visualActiveRef.current, host.visualPorts);
        applyVisualCompartments(
          view,
          {
            language: langCompartmentRef.current!,
            visual: visualCompartmentRef.current!,
            wrap: lineWrapCompartmentRef.current!,
          },
          activePath,
          rendered,
          host.visualPorts,
          lineWrapRef.current,
        );
      },
    );
    effects.push(
      sourceToolsCompartmentRef.current!.reconfigure(
        passive
          ? []
          : sourceToolsForPath(activePath, {
              syntax: completionSyntax,
              completionSources,
              ghostSources: ghostCompletionSources,
              autocomplete,
              ghost: ghostCompletionEnabled,
              mathPreview,
              snippets: snippetsRef.current,
            }),
      ),
      hostToolsCompartmentRef.current!.reconfigure(resolveForPath(extraExtensionsForPath, activePath)),
      spellCompartmentRef.current!.reconfigure(
        passive ? [] : spellExtensionsForPath(activePath, { spell: spellcheck, harper }),
      ),
    );
    if (pathChanged) {
      effects.push(historyCompartmentRef.current!.reconfigure([]));
    }
    if (editabilityCompartmentRef.current) {
      effects.push(
        editabilityCompartmentRef.current.reconfigure(
          editabilityExtensions((host.isEditLocked?.() ?? false) || session?.readOnly === true),
        ),
      );
    }
    matchSessionLineBreaks(view, lineBreakCompartmentRef.current!, session !== null);
    dispatchDocumentSync(view, current, activeContent, pathChanged, selection, effects);
    if (pathChanged) {
      restorePathHistory(view, historyCompartmentRef.current!, restorable);
    }
    if (session) sessions.bind(session, view);
    prevPathRef.current = activePath;
    capturedRef.current = null;
    if (!passive) setEditorDocumentPath(activePath);
    queueMicrotask(() => {
      suppressSyncRef.current = false;
    });
    if (pathChanged && !passive && !focusHeldElsewhere(view)) view.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  };
  useEffect(() => synchronizeRef.current(), [activePath, docVersion]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = editabilityCompartmentRef.current;
    if (!view || !compartment) return;
    const locked = hostEditLocked || (host.isEditLocked?.() ?? false) || sessionsRef.current.readOnly;
    if (view.state.readOnly === locked) return;
    view.dispatch({ effects: compartment.reconfigure(editabilityExtensions(locked)) });
  }, [host, hostEditLocked]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = stickyCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(
        stickyScrollEnabled ? stickyScrollFor(host, activePath) : [],
      ),
    });
  }, [activePath, stickyScrollEnabled, host]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = aidsCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({ effects: compartment.reconfigure(visualAids({ indentGuides, bracketColors, minimap })) });
  }, [indentGuides, bracketColors, minimap]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = railCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({ effects: compartment.reconfigure(rail) });
  }, [rail]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = vimCompartmentRef.current;
    if (!view || !compartment) return;
    detachVimModeBridge();
    view.setTabFocusMode(false);
    view.dispatch({
      effects: compartment.reconfigure(keymapModeExtension(keymapMode, host)),
    });
    if (keymapMode === "vim") attachVimModeBridge(view);
  }, [keymapMode, host]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = indentCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({ effects: compartment.reconfigure(indentExtensions(tabSize)) });
  }, [tabSize]);

  useEffect(() => {
    const view = viewRef.current;
    const languageCompartment = langCompartmentRef.current;
    const visualCompartment = visualCompartmentRef.current;
    const wrapCompartment = lineWrapCompartmentRef.current;
    if (!view || !languageCompartment || !visualCompartment || !wrapCompartment) {
      return;
    }
    const path = host.getActivePath();
    const visualRendered = visualRendersPath(path, visualActive, host.visualPorts);
    applyVisualCompartments(
      view,
      { language: languageCompartment, visual: visualCompartment, wrap: wrapCompartment },
      path,
      visualRendered,
      host.visualPorts,
      lineWrap,
    );
    applyVisualModeWhenLoaded(
      visualRendered,
      () => viewRef.current === view && host.getActivePath() === path,
      () => {
        const rendered = visualRendersPath(path, visualActiveRef.current, host.visualPorts);
        applyVisualCompartments(
          view,
          { language: languageCompartment, visual: visualCompartment, wrap: wrapCompartment },
          path,
          rendered,
          host.visualPorts,
          lineWrapRef.current,
        );
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineWrap, visualActive]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = editorKeymapCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(recordedKeys(editorKeysRef.current, host)),
    });
  }, [editorKeysSignature, host]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = editorPrefsCompartmentRef.current;
    if (!view || !compartment) return;
    view.dispatch({
      effects: compartment.reconfigure(
        editorPrefExtensions(
          activePath,
          {
            autoCloseBrackets,
            autoCloseMath,
            groupScripts,
            scriptOperators,
            mathTabOut,
            mathCells,
            growBrackets,
            cursorBlinking,
            highlightCurrentLine,
            cursorHeight,
          },
          snippets !== undefined,
        ),
      ),
    });
  }, [activePath, autoCloseBrackets, autoCloseMath, groupScripts, scriptOperators, mathTabOut, mathCells, growBrackets, cursorBlinking, highlightCurrentLine, cursorHeight, snippets]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = sourceToolsCompartmentRef.current;
    if (!view || !compartment || passive) return;
    const path = host.getActivePath();
    view.dispatch({
      effects: compartment.reconfigure(
        sourceToolsForPath(path, {
          syntax: completionSyntax,
          completionSources: extraCompletionSourcesForPath?.(path) ?? [],
          ghostSources: extraGhostCompletionSourcesForPath?.(path) ?? [],
          autocomplete,
          ghost: ghostCompletionEnabled,
          mathPreview,
          snippets: snippetsRef.current,
        }),
      ),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autocomplete, ghostCompletionEnabled, completionSyntax, mathPreview, snippets]);

  useEffect(() => {
    const view = viewRef.current;
    const compartment = spellCompartmentRef.current;
    if (!view || !compartment || passive) return;
    if (!spellcheck && !harper) {
      cancelSourceProofreading(host.getActivePath() ?? undefined);
      clearEditorProofreadingDiagnostics(view);
    }
    view.dispatch({
      effects: compartment.reconfigure(
        isProseSourcePath(host.getActivePath()) && (spellcheck || harper)
          ? spellLintExtensions({ spell: spellcheck, harper })
          : []
      ),
    });
  }, [spellcheck, harper]);

  useEffect(() => {
    refreshEditorLints(viewRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, lintDeps);

  useEffect(() => {
    const refreshSettings = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          spellcheck?: boolean;
          harper?: boolean;
        }>
      ).detail;
      if (
        detail?.spellcheck === false &&
        detail.harper === false
      ) {
        // The Settings event is synchronous, while React applies the
        // compartment reconfiguration later. Do not force the still-mounted
        // previous linter to start one final request after both providers have
        // been disabled.
        cancelSourceProofreading();
        clearEditorProofreadingDiagnostics(viewRef.current);
        return;
      }
      refreshEditorLints(viewRef.current);
    };
    const refreshPresentation = () =>
      refreshEditorProofreadingPresentation(viewRef.current);
    window.addEventListener(
      "oleafly:proofreading-settings-changed",
      refreshSettings,
    );
    window.addEventListener(
      "oleafly:proofreading-presentation-changed",
      refreshPresentation,
    );
    return () => {
      window.removeEventListener(
        "oleafly:proofreading-settings-changed",
        refreshSettings,
      );
      window.removeEventListener(
        "oleafly:proofreading-presentation-changed",
        refreshPresentation,
      );
    };
  }, []);

  return (
    <div
      ref={hostRef}
      data-editor-active={active ? "true" : "false"}
      data-editor-theme={editorThemeId}
      className="h-full min-h-0 overflow-hidden"
    />
  );
}
