import { isEditorMutationLocked, registerEditorMutationOwner } from "@/lib/editor-mutation-lease";
import { aiCompletionExtension } from "@/lib/ai-completion";
import { functionKeyTextInput } from "@/lib/function-key-text";
import { collabDocumentSession } from "@/lib/collab-live-bridge";
import { activeFileReadOnly, useActiveFileReadOnly } from "@/lib/read-only-files";
import { isMarkdownPath } from "@/lib/wysiwyg-mode";
import { useEffect } from "react";
import type { Extension } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";
import { useShallow } from "zustand/react/shallow";
import {
  CodeMirrorEditor as CodeMirrorEditorCore,
  type EditorHost,
  type EditorStateCache,
  type VisualImage,
  type VisualPorts,
} from "@oleafly/editor/CodeMirrorEditor";
import { stickyScrollFor } from "@oleafly/editor/sticky-scroll";
import { emacsModeExtension } from "@oleafly/editor/emacs-mode";
import { markdownFormatKeymap } from "./markdown-keymap";
import {
  setGoToLineHost,
  setReplaceInProjectHost,
  setSpellHost,
  setBibKeysProvider,
  setEditorErrorReporter,
  setEditorTranslator,
  setTypstCslStyleProvider,
  setTypstStyleVersionProvider,
  closeEnvironmentOnEnter,
  latexListKeymap,
  latexStructureKeymap,
  preloadVisualAids,
  type EditorTranslator,
} from "@oleafly/editor";
import { setWysiwygTranslator, type WysiwygTranslator } from "@oleafly/wysiwyg";
import { i18n } from "@/i18n";
import { useGoToLineStore } from "@/store/go-to-line";
import { createLinkedTableLinter } from "./cm/linked-table-linter";
import { createPreflightLinter } from "./cm/preflight-linter";
import { createTypstPackageHintLinter } from "./cm/typst-package-hints";
import { createCompileErrorLinter } from "./cm/compile-error-linter";
import { hasTypstFormsLint, typstFormsLint } from "./cm/typst-forms-lint";
import { typstFormsPort } from "./visual-typst-forms";
import { imagePasteExtension } from "./cm/image-paste";
import { projectFileLinksExtension } from "./cm/file-links";
import { cursorSignalExtension } from "./cm/cursor-signal";
import { collabEditorSlot, commentsEditorSlot, suggestionsEditorSlot } from "./cm/editor-slots";
import { requestComment } from "@/components/collab/comments-rail";
import { historySignalExtension } from "./history-signal";
import { recompileShortcutBinding } from "./cm/recompile-shortcut";
import { EDITOR_KEY_COMMANDS } from "./cm/editor-key-commands";
import { codeIntel } from "./cm/code-intel";
import { hoverIntel } from "./cm/hover-intel";
import { projectMathMacros } from "./cm/math-macros";
import { inlineDiffPlugin } from "./cm/inline-ai/plugin";
import { toggleInlineEdit } from "./cm/inline-ai/openSession";
import {
  editorCompletionSourcesForPath,
  projectCompletionSourcesForPath,
  projectIntelligenceExtensions,
} from "./cm/project-intelligence";
import { bibCiteGutter } from "./cm/bib-cite-gutter";
import {
  languageServiceCompletion,
  languageServiceEditorExtensions,
} from "./cm/language-service";
import { formatsOnSave, saveFormattedDocument } from "./cm/language-service-format";
import { getEditorView } from "./cm/controller";
import { createSnippetPort } from "@/features/snippets/port";
import type { SnippetPort } from "@oleafly/editor";
import { resolveVisualAsset } from "./wysiwyg/asset-url";
import { useFormImagePickerStore } from "@/store/form-image-picker";
import { openVisualFigureEditor } from "./visual-figure-edit";
import { referenceKindIn } from "./visual-reference-kind";
import { completionSyntaxForPath, formattingForPath, formattingProfileForPath } from "@/lib/document-engine";
import { useReplaceInProject } from "@/store/replace-in-project";
import { useFastMath } from "@/features/snippets/fast-math";
import { announceSave } from "@/lib/save-hooks";
import { reportFileSaveFailure, useFilesStore } from "@/store/files";
import { projectBibKeys } from "@/lib/project-intelligence/retained";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";
import { useEditorKeymapStore } from "@/store/editor-keymap";
import { useCompileStore } from "@/store/compile";
import { useFileMode } from "@/store/visual-mode";
import { useDictionary, isWordIgnored, ignoreWordForProject, ignoreWordGlobally } from "@/lib/dictionary";
import { lineChangesSinceOpened } from "@/lib/opened-text";
import { installAuxNumbers } from "@/lib/aux-numbers";
import { installLatexCorpus } from "@/lib/latex-corpus";
import { installTypstMathHost } from "./cm/typst-math-host";
import { isSessionIgnoredWord } from "@/lib/proofreading/ignored";
import {
  cancelProofreading,
  getRetainedProofreadingResult,
  proofreadDocument,
  suggestSpelling,
} from "@/lib/proofreading/client";
import { currentDictionaryLocale } from "@/lib/proofreading/effective-locale";
import { proofreadingPresentationDiagnostics } from "@/store/proofreading";
import { logError } from "@/lib/log";
import { useEditorThemeId } from "@/hooks/use-editor-theme";
import { builtInKey } from "@/lib/built-in-keys";
import { editorAccessibility, editorAccessibleName } from "@/components/editor/cm/editor-a11y";
import { vscodeKeymap } from "@/components/editor/cm/vscode-keymap";

function sourceProofreadingContextKey(
  projectId: string | null,
): string {
  const settings = useSettingsStore.getState();
  const dictionary = useDictionary.getState();
  return JSON.stringify([
    settings.spellcheck,
    settings.harper,
    settings.languageTool,
    settings.languageToolServer,
    settings.languageToolForEnglish,
    settings.grammarDialect,
    currentDictionaryLocale(),
    settings.showRegionalism,
    settings.showWordChoice,
    [...settings.harperDisabledRules].sort((a, b) => Number(a > b) - Number(a < b)),
    [...settings.harperEnabledRules].sort((a, b) => Number(a > b) - Number(a < b)),
    dictionary.revision,
    [...dictionary.global].sort((a, b) => Number(a > b) - Number(a < b)),
    projectId
      ? [...(dictionary.ignored[projectId] ?? [])].sort((a, b) => Number(a > b) - Number(a < b))
      : [],
  ]);
}

function translate(
  key: string,
  params?: Record<string, string | number>,
): string {
  return (
    i18n.t as unknown as (
      key: string,
      params?: Record<string, string | number>,
    ) => string
  )(key, params);
}

const packageMessage: EditorTranslator = (key, params) =>
  translate(`editor:package.${key}`, params);

const wysiwygMessage: WysiwygTranslator = (key, params) =>
  translate(`editor:package.wysiwyg.${key}`, params);

setEditorTranslator(packageMessage);
setEditorErrorReporter((scope, error) => void logError(scope, error));
setWysiwygTranslator(wysiwygMessage);

setReplaceInProjectHost(() => {
  useReplaceInProject.getState().open();
  return true;
});

setGoToLineHost((view) => {
  if (view !== getEditorView()) return false;
  useGoToLineStore.getState().show();
  return true;
});

setSpellHost({
  t: packageMessage,
  getProjectId: () => useFilesStore.getState().projectId,
  getActivePath: () => useFilesStore.getState().activePath,
  getProofreadingContextKey: sourceProofreadingContextKey,
  getLintPrefs: () => {
    const s = useSettingsStore.getState();
    return {
      showRegionalism: s.showRegionalism,
      showWordChoice: s.showWordChoice,
      dialect: s.grammarDialect,
    };
  },
  proofread: (input) => {
    const contextKey = sourceProofreadingContextKey(
      input.projectId,
    );
    const dictionary = useDictionary.getState();
    const ignoredWords = [
      ...dictionary.global,
      ...(input.projectId
        ? (dictionary.ignored[input.projectId] ?? [])
        : []),
    ];
    return proofreadDocument({
      cacheKey: contextKey,
      identity: {
        projectId: input.projectId,
        path: input.path,
        revision: input.revision,
        surface: input.surface,
      },
      text: input.text,
      format: input.format,
      mode: input.mode,
      preferences: {
        ...input.preferences,
        dictionaryLocale: currentDictionaryLocale(),
      },
      ignoredWords,
    });
  },
  getRetainedProofreading: (input) =>
    getRetainedProofreadingResult({
      cacheKey: input.contextKey,
      projectId: input.projectId,
      path: input.path,
      text: input.text,
      mode: input.mode,
      surface: "source",
    }),
  presentDiagnostics: proofreadingPresentationDiagnostics,
  getDictionaryLocale: currentDictionaryLocale,
  suggest: (word) => suggestSpelling(word, currentDictionaryLocale()),
  cancelProofreading,
  isSessionIgnored: isSessionIgnoredWord,
  isWordIgnored,
  ignoreWordForProject,
  ignoreWordGlobally,
});

setTypstStyleVersionProvider(() => useFilesStore.getState().engine.typst_resolved?.version ?? null);
setTypstCslStyleProvider(() =>
  useFilesStore
    .getState()
    .tree.filter((entry) => !entry.is_dir && /\.csl$/i.test(entry.path))
    .map((entry) => `/${entry.path}`),
);

setBibKeysProvider(projectBibKeys);

const visualAids = (settings: ReturnType<typeof useSettingsStore.getState>) => ({
  blockRail: settings.editorBlockRail,
  changeMarks: settings.editorChangeMarks,
  indentGuides: settings.editorIndentGuides,
  bracketColors: settings.editorBracketColors,
  minimap: settings.editorMinimap,
});

void preloadVisualAids(visualAids(useSettingsStore.getState()));
installLatexCorpus();
installAuxNumbers();
installTypstMathHost();

function imageKind(path: string): VisualImage["kind"] {
  const lower = path.toLowerCase();
  if (lower.endsWith(".svg")) return "svg";
  if (lower.endsWith(".pdf")) return "pdf";
  return "raster";
}

const VISUAL_PORTS: VisualPorts = {
  resolveImage: (path) =>
    resolveVisualAsset(path).then((asset) =>
      asset ? { url: asset.url, kind: imageKind(asset.path) } : null,
    ),
  pickImages: async (options) => {
    const paths = await useFormImagePickerStore.getState().pick(options);
    return paths.map((path) => `/${path.replace(/^\/+/u, "")}`);
  },
  openFigureEditor: (range) => {
    void openVisualFigureEditor(range);
  },
  referenceKind: (key) => referenceKindIn(useIndexStore.getState().index, key),
  renderPicture: (source, preamble) =>
    import("./visual-picture").then((module) => module.renderVisualPicture(source, preamble)),
  typstForms: typstFormsPort,
};

export function saveActiveFromKeymap(): void {
  const { projectId, activePath } = useFilesStore.getState();
  const view = getEditorView();
  if (view && formatsOnSave(activePath)) {
    announceSave(activePath, saveFormattedDocument(view));
    return;
  }
  const saved = useFilesStore.getState().saveActive({ overwrite: true });
  announceSave(activePath, saved);
  saved.catch((error) => {
    if (projectId && activePath) {
      reportFileSaveFailure("editor save", projectId, activePath, error, true);
    } else {
      void logError("editor save", error);
    }
  });
}

export const EDITOR_HOST: EditorHost = {
  t: packageMessage,
  stickyScroll: stickyScrollFor,
  lineChanges: lineChangesSinceOpened,
  emacs: emacsModeExtension,
  useActivePath: () => useFilesStore((s) => s.activePath),
  getActivePath: () => useFilesStore.getState().activePath,
  useDocVersion: () => useFilesStore((s) => s.docVersion),
  useCompletionSyntax: (path) => {
    const sourceFormat = useFilesStore((s) => s.engine.source_format);
    return completionSyntaxForPath(path, sourceFormat);
  },
  getContent: (path) => useFilesStore.getState().files[path]?.content ?? "",
  setContent: (path, content) => useFilesStore.getState().setContent(path, content),
  documentSession: collabDocumentSession,
  saveActive: saveActiveFromKeymap,
  closeActive: () => {
    const { activePath, closeTab } = useFilesStore.getState();
    if (activePath) closeTab(activePath);
  },
  isEditLocked: () =>
    isEditorMutationLocked(useFilesStore.getState().projectId) || activeFileReadOnly(),
  useEditLocked: useActiveFileReadOnly,
  registerMutationOwner: (owner) => registerEditorMutationOwner({
    ...owner,
    projectId: () => useFilesStore.getState().projectId,
  }),
  useSettings: () => {
    const fastMath = useFastMath("latex");
    return {
    keymap: useSettingsStore((s) => s.editorKeymap),
    spellcheck: useSettingsStore((s) => s.spellcheck),
    harper: useSettingsStore((s) => s.harper),
    editorTheme: useEditorThemeId(),
    tabSize: useSettingsStore((s) => s.editorTabSize),
    lineWrap: useSettingsStore((s) => s.editorLineWrap),
    autocomplete: useSettingsStore((s) => s.editorAutocomplete),
    autoCloseBrackets: useSettingsStore((s) => s.editorAutoCloseBrackets),
    autoCloseMath: useSettingsStore((s) => s.editorAutoCloseMath),
    groupScripts: useSettingsStore((s) => s.editorGroupScripts),
    scriptOperators: useSettingsStore((s) => s.editorScriptOperators),
    mathTabOut: useSettingsStore((s) => s.editorMathTabOut),
    mathCells: useSettingsStore((s) => s.editorMathCells) && fastMath,
    growBrackets: useSettingsStore((s) => s.editorGrowBrackets) && fastMath,
    cursorBlinking: useSettingsStore((s) => s.editorCursorBlinking),
    highlightCurrentLine: useSettingsStore((s) => s.editorHighlightCurrentLine),
    cursorHeight: useSettingsStore((s) => s.editorCursorHeight),
    ghostCompletion: useSettingsStore((s) => s.editorGhostCompletion),
    stickyScroll: useSettingsStore((s) => s.editorStickyScroll),
    ...useSettingsStore(useShallow(visualAids)),
    mathPreview: useSettingsStore((s) => s.editorMathPreview),
    };
  },
  setMathPreview: (enabled) => useSettingsStore.getState().setEditorMathPreview(enabled),
  useEditorKeymap: () => useEditorKeymapStore((s) => s.keys),
  editorCommands: EDITOR_KEY_COMMANDS,
  useVisualMode: () => useFileMode(useFilesStore((s) => s.activePath)) === "visual",
  visualPorts: VISUAL_PORTS,
  useLintRefreshDeps: () => [
    useSettingsStore((s) => s.showRegionalism),
    useSettingsStore((s) => s.showWordChoice),
    useSettingsStore((s) => s.showPreflightHints),
    useDictionary((s) => s.global),
    useDictionary((s) => s.ignored),
    useCompileStore((s) => s.errors),
    useFilesStore((s) => s.projectWritingSettings),
  ],
};

const SHELL_EXTENSIONS: Extension[] = [
  inlineDiffPlugin,
  cursorSignalExtension(),
  historySignalExtension(),
  functionKeyTextInput,
  editorAccessibility,
  vscodeKeymap,
];

const LATEX_EXTENSIONS: Extension[] = [
  createPreflightLinter(),
  createLinkedTableLinter(),
  createCompileErrorLinter(),
  imagePasteExtension(),
];

const TYPST_EXTENSIONS: Extension[] = [
  createPreflightLinter("typst"),
  createCompileErrorLinter(),
  createTypstPackageHintLinter(),
  imagePasteExtension("typst"),
];

const PROJECT_INTELLIGENCE_EXTENSIONS: Extension[] = [
  projectFileLinksExtension(),
  codeIntel(),
  hoverIntel(),
  ...projectIntelligenceExtensions(),
  ...languageServiceEditorExtensions(),
];

function engineWrapsItalic(): boolean {
  const { activePath, engine, engineLoaded } = useFilesStore.getState();
  return (
    formattingProfileForPath(engine, engineLoaded, activePath) !== "markdown" &&
    formattingForPath(engine, engineLoaded, activePath, "italic")?.kind === "wrap"
  );
}

const EXTRA_KEYMAP: KeyBinding[] = [
  recompileShortcutBinding,
  {
    key: "Enter",
    run: (view) => {
      const settings = useSettingsStore.getState();
      return settings.editorAutoCloseBrackets &&
        settings.editorAutoCloseEnvironments
        ? closeEnvironmentOnEnter(view)
        : false;
    },
  },
  ...latexListKeymap,
  ...latexStructureKeymap,
  { key: builtInKey("italic"), run: engineWrapsItalic },
  { key: builtInKey("askAiEditSelection"), run: (v) => { toggleInlineEdit(v); return true; } },
  { key: builtInKey("addComment"), run: requestComment },
];

let snippetPort: SnippetPort | null = null;

function editorSnippetPort(): SnippetPort {
  snippetPort ??= createSnippetPort(() => useFilesStore.getState().activePath);
  return snippetPort;
}

export function CodeMirrorEditor({ active = true, cache }: Readonly<{ active?: boolean; cache?: EditorStateCache }>) {
  useEffect(
    () =>
      useSettingsStore.subscribe((settings, previous) => {
        const disabled =
          !settings.spellcheck && !settings.harper;
        const wasEnabled =
          previous.spellcheck || previous.harper;
        if (!disabled || !wasEnabled) return;
        cancelProofreading("source");
        cancelProofreading("visual");
      }),
    [],
  );

  return (
    <CodeMirrorEditorCore
      active={active}
      cache={cache}
      host={EDITOR_HOST}
      extraExtensions={[...SHELL_EXTENSIONS, collabEditorSlot(), commentsEditorSlot(), suggestionsEditorSlot()]}
      extraExtensionsForPath={(path) => [editorAccessibleName(path), ...pathExtensions(path)]}
      extraCompletionSourcesForPath={(path) =>
        editorCompletionSourcesForPath(path, languageServiceCompletion)
      }
      extraGhostCompletionSourcesForPath={projectCompletionSourcesForPath}
      extraKeymap={EXTRA_KEYMAP}
      snippets={editorSnippetPort()}
    />
  );
}

function pathExtensions(path: string | null): Extension[] {
  if (hasTypstFormsLint(path)) return [typstFormsLint(path)];
  if (!path || !/\.(?:tex|latex|ltx|rnw|jnw|sty|cls|md|markdown|qmd|rmd|typ|bib)$/i.test(path)) {
    return [];
  }
  const pathTools = /\.(?:tex|latex|ltx|rnw|jnw|typ|md|markdown|qmd|rmd)$/i.test(path) ? [aiCompletionExtension] : [];
  if (/\.(?:tex|latex|ltx|rnw|jnw|sty|cls)$/i.test(path)) {
    return [projectMathMacros(path), ...LATEX_EXTENSIONS, ...PROJECT_INTELLIGENCE_EXTENSIONS, ...pathTools];
  }
  if (/\.typ$/i.test(path)) return [...TYPST_EXTENSIONS, ...PROJECT_INTELLIGENCE_EXTENSIONS, ...pathTools];
  if (/\.bib$/i.test(path)) return [...PROJECT_INTELLIGENCE_EXTENSIONS, bibCiteGutter()];
  return isMarkdownPath(path)
    ? [projectMathMacros(path), markdownFormatKeymap, ...PROJECT_INTELLIGENCE_EXTENSIONS, ...pathTools]
    : [...PROJECT_INTELLIGENCE_EXTENSIONS, ...pathTools];
}
