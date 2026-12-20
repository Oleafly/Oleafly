import {
  EMAIL_ADDRESS_PATTERN,
  markdownToProse,
  maskToProse,
  type ProofreadingDiagnostic,
  type ProofreadingFormat,
  type ProofreadingMode,
  type ProofreadingSuggestion,
  type ProofreadingSurface,
  scanMathExpressions,
} from "@oleafly/editor";
import { isVendoredTypstPackagePath } from "@oleafly/editor/typst-syntax";
import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import {
  Decoration,
  DecorationSet,
  type EditorView,
} from "@tiptap/pm/view";
import { visualSourceLanguage } from "@/lib/document-engine";
import { isImeEnter } from "@/components/ai/composer/ime";
import {
  cancelProofreading,
  proofreadDocument,
} from "@/lib/proofreading/client";
import { scrollVisualSelectionLocally } from "./scroll";
import {
  type DictionaryWriteOutcome,
  dictionaryWordFromSelection,
  ignoreWordForProject,
  ignoreWordGlobally,
  useDictionary,
} from "@/lib/dictionary";
import { useFilesStore } from "@/store/files";
import { proofreadingPresentationDiagnostics, storePresentationDiagnostics } from "@/store/proofreading";
import { useSettingsStore } from "@/store/settings";
import { currentDictionaryLocale } from "@/lib/proofreading/effective-locale";
import { i18n } from "@/i18n";
import { isWysiwygActive } from "./controller";

export interface VisualProofreadingIssue
  extends ProofreadingDiagnostic {
  id: string;
  path: string;
  projectId: string | null;
  documentVersion: number;
  revision: number;
  requestGeneration: number;
  rawBlockSource?: {
    nodePosition: number;
    sourceFrom: number;
    sourceTo: number;
    sourceSnapshot: string;
  };
}

export interface VisualProofreadingIssueGroup {
  current: VisualProofreadingIssue;
  index: number;
  count: number;
  previous: VisualProofreadingIssue | null;
  next: VisualProofreadingIssue | null;
}

interface VisualProofreadingState {
  decorations: DecorationSet;
  issues: VisualProofreadingIssue[];
  dirty: boolean;
  revision: number;
  requestGeneration: number;
}

type VisualProofreadingMeta =
  | { type: "refresh" }
  | {
      type: "paint";
      doc: ProseMirrorNode;
      revision: number;
      requestGeneration: number;
      decorations: DecorationSet;
      issues: VisualProofreadingIssue[];
    };

interface ExtractedProse {
  text: string;
  map: number[];
  rawBlockIndex: number[];
  rawSourceOffset: number[];
  rawBlocks: {
    nodeFrom: number;
    nodeTo: number;
    source: string;
  }[];
  blockedPrefix: number[];
  gapPrefix: number[];
}

export interface ProofreadingDocument {
  path: string;
  projectId: string | null;
  documentVersion: number;
  format: ProofreadingFormat;
}

export interface ProtectedProseRange {
  from: number;
  to: number;
}

export interface ProofreadingTarget {
  surface: ProofreadingSurface;
  document: () => ProofreadingDocument | null;
  active: (view: EditorView) => boolean;
  mode: () => ProofreadingMode | null;
  locale: () => string;
  publish: (issue: VisualProofreadingIssue | null) => void;
  protect?: (text: string) => readonly ProtectedProseRange[];
  replacesNativeSpellcheck?: boolean;
}

interface ProofreadingPluginSpec {
  proofreadingTarget: ProofreadingTarget;
}

const visualProofreadingKey =
  new PluginKey<VisualProofreadingState>("visualProofreading");
const VISUAL_PROOFREADING_DEBOUNCE_MS = 800;
const VISUAL_PROOFREADING_COMPOSITION_RETRY_MS = 250;
let issueListener:
  | ((issue: VisualProofreadingIssue | null) => void)
  | null = null;
const resumers = new WeakMap<EditorView, () => void>();

export function proofreadingModeFor(
  spelling: boolean,
  grammar: boolean,
): ProofreadingMode | null {
  if (!grammar) return spelling ? "spelling" : null;
  return spelling ? "combined" : "grammar";
}

function checksSpelling(mode: ProofreadingMode | null): boolean {
  return mode === "spelling" || mode === "combined";
}

function formatForPath(path: string): ProofreadingFormat | null {
  return isVendoredTypstPackagePath(path) ? null : visualSourceLanguage(path);
}

function currentIdentity(): ProofreadingDocument | null {
  const files = useFilesStore.getState();
  const path = files.activePath;
  if (!path) return null;
  const format = formatForPath(path);
  return format
    ? {
        path,
        projectId: files.projectId,
        documentVersion: files.docVersion,
        format,
      }
    : null;
}

function visualMode(): ProofreadingMode | null {
  const settings = useSettingsStore.getState();
  return proofreadingModeFor(settings.spellcheck, settings.harper);
}

const VISUAL_TARGET: ProofreadingTarget = {
  surface: "visual",
  document: currentIdentity,
  active: () => isWysiwygActive(),
  mode: visualMode,
  locale: () => currentDictionaryLocale(),
  publish: (issue) => issueListener?.(issue),
  replacesNativeSpellcheck: true,
};

interface ProseAccumulator {
  text: string;
  map: number[];
  rawBlockIndex: number[];
  rawSourceOffset: number[];
  rawBlocks: ExtractedProse["rawBlocks"];
  blocked: boolean[];
  previousEnd: number;
}

function appendStructuralGap(
  accumulator: ProseAccumulator,
  position: number,
): void {
  if (!accumulator.text || position <= accumulator.previousEnd) return;
  accumulator.text += "\n";
  accumulator.map.push(position);
  accumulator.rawBlockIndex.push(-1);
  accumulator.rawSourceOffset.push(-1);
  accumulator.blocked.push(true);
}

function appendRawBlockProse(
  accumulator: ProseAccumulator,
  node: ProseMirrorNode,
  position: number,
  format: ProofreadingFormat,
): void {
  const source = String(node.attrs.source ?? "");
  const prose = format === "markdown" ? markdownToProse(source) : maskToProse(source);
  if (!prose.prose.trim()) return;
  appendStructuralGap(accumulator, position);
  const region = accumulator.rawBlocks.push({
    nodeFrom: position,
    nodeTo: position + node.nodeSize,
    source,
  }) - 1;
  for (let index = 0; index < prose.prose.length; index++) {
    accumulator.text += prose.prose[index];
    accumulator.map.push(position);
    accumulator.rawBlockIndex.push(region);
    accumulator.rawSourceOffset.push(prose.map[index] ?? -1);
    accumulator.blocked.push(false);
  }
  accumulator.previousEnd = position + node.nodeSize;
}

function appendTextProse(
  accumulator: ProseAccumulator,
  visibleText: string,
  position: number,
  format: ProofreadingFormat,
): void {
  appendStructuralGap(accumulator, position);
  const mathRanges = scanMathExpressions(visibleText, {
    format: format === "latex" ? "latex" : "markdown",
  });
  let mathRangeIndex = 0;
  for (let index = 0; index < visibleText.length; index++) {
    while (
      mathRangeIndex < mathRanges.length &&
      mathRanges[mathRangeIndex].to <= index
    ) {
      mathRangeIndex++;
    }
    const mathRange = mathRanges[mathRangeIndex];
    const hidden =
      mathRange !== undefined &&
      index >= mathRange.from &&
      index < mathRange.to;
    accumulator.text += hidden ? " " : visibleText[index];
    accumulator.map.push(position + index);
    accumulator.rawBlockIndex.push(-1);
    accumulator.rawSourceOffset.push(-1);
    accumulator.blocked.push(hidden);
  }
  accumulator.previousEnd = position + visibleText.length;
}

const PROTECTED_PROSE_PATTERNS = [
  /(?:https?:\/\/|www\.)[^\s<>()]+/giu,
  EMAIL_ADDRESS_PATTERN,
];

function maskProseRange(
  characters: string[],
  blocked: boolean[],
  from: number,
  to: number,
): void {
  const end = Math.min(characters.length, to);
  for (let index = Math.max(0, from); index < end; index++) {
    if (!/\s/u.test(characters[index])) characters[index] = " ";
    blocked[index] = true;
  }
}

function maskProtectedSpans(
  text: string,
  blocked: boolean[],
  protect?: (text: string) => readonly ProtectedProseRange[],
): string {
  const ranges: ProtectedProseRange[] = [];
  for (const pattern of PROTECTED_PROSE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      ranges.push({ from: match.index, to: match.index + match[0].length });
    }
  }
  ranges.push(...(protect?.(text) ?? []));
  if (ranges.length === 0) return text;
  const characters = text.split("");
  for (const range of ranges) {
    maskProseRange(characters, blocked, range.from, range.to);
  }
  return characters.join("");
}

function proseBoundaryPrefixes(accumulator: ProseAccumulator): {
  blockedPrefix: number[];
  gapPrefix: number[];
} {
  const { map, rawBlockIndex, rawSourceOffset, blocked } = accumulator;
  const blockedPrefix = new Array<number>(map.length + 1).fill(0);
  const gapPrefix = new Array<number>(map.length + 1).fill(0);
  for (let index = 0; index < map.length; index++) {
    blockedPrefix[index + 1] =
      blockedPrefix[index] + (blocked[index] ? 1 : 0);
    const sameRawBlock =
      index > 0 &&
      rawBlockIndex[index] >= 0 &&
      rawBlockIndex[index] === rawBlockIndex[index - 1] &&
      rawSourceOffset[index] === rawSourceOffset[index - 1] + 1;
    const contiguousDocumentText =
      index > 0 &&
      rawBlockIndex[index] < 0 &&
      rawBlockIndex[index - 1] < 0 &&
      map[index] === map[index - 1] + 1;
    gapPrefix[index + 1] =
      gapPrefix[index] +
      (index > 0 && !sameRawBlock && !contiguousDocumentText ? 1 : 0);
  }
  return { blockedPrefix, gapPrefix };
}

export function extractVisualProofreadingProse(
  doc: ProseMirrorNode,
  format: ProofreadingFormat,
  protect?: (text: string) => readonly ProtectedProseRange[],
): ExtractedProse {
  const accumulator: ProseAccumulator = {
    text: "",
    map: [],
    rawBlockIndex: [],
    rawSourceOffset: [],
    rawBlocks: [],
    blocked: [],
    previousEnd: -1,
  };

  doc.descendants((node, position, parent) => {
    if (node.type.name === "rawBlock") {
      appendRawBlockProse(accumulator, node, position, format);
      return false;
    }
    if (
      node.type.name === "rawInline" ||
      node.type.name === "codeBlock" ||
      (node.isAtom && !node.isText)
    ) {
      return false;
    }
    if (!node.isText || !node.text) return true;
    if (
      parent?.type.name === "codeBlock" ||
      node.marks.some((mark) => mark.type.name === "code")
    ) {
      return false;
    }
    appendTextProse(accumulator, node.text, position, format);
    return true;
  });
  const text = maskProtectedSpans(
    accumulator.text,
    accumulator.blocked,
    protect,
  );
  const { blockedPrefix, gapPrefix } = proseBoundaryPrefixes(accumulator);
  return {
    text,
    map: accumulator.map,
    rawBlockIndex: accumulator.rawBlockIndex,
    rawSourceOffset: accumulator.rawSourceOffset,
    rawBlocks: accumulator.rawBlocks,
    blockedPrefix,
    gapPrefix,
  };
}

interface VisualDiagnosticContext {
  doc: ProseMirrorNode;
  extraction: ExtractedProse;
  identity: {
    path: string;
    projectId: string | null;
    documentVersion: number;
  };
  revision: number;
  requestGeneration: number;
  sequence: number;
}

function mapVisualDiagnostic(
  diagnostic: ProofreadingDiagnostic,
  context: VisualDiagnosticContext,
): {
  issue: VisualProofreadingIssue;
  rawBlockKey: number | null;
  from: number;
  to: number;
} | null {
  const { doc, extraction, identity, revision, requestGeneration } = context;
  if (
    diagnostic.from < 0 ||
    diagnostic.to <= diagnostic.from ||
    diagnostic.from >= extraction.map.length ||
    diagnostic.to > extraction.map.length
  ) {
    return null;
  }
  const blocked =
    extraction.blockedPrefix[diagnostic.to] -
    extraction.blockedPrefix[diagnostic.from];
  const firstInternalIndex = Math.min(
    diagnostic.from + 1,
    diagnostic.to,
  );
  const structuralGaps =
    extraction.gapPrefix[diagnostic.to] -
    extraction.gapPrefix[firstInternalIndex];
  if (blocked > 0 || structuralGaps > 0) return null;
  const mappedRawBlock = extraction.rawBlockIndex[diagnostic.from];
  const rawBlock =
    mappedRawBlock >= 0
      ? extraction.rawBlocks[mappedRawBlock]
      : undefined;
  const from = rawBlock?.nodeFrom ?? extraction.map[diagnostic.from];
  const to =
    rawBlock?.nodeTo ??
    (extraction.map[
      Math.min(diagnostic.to, extraction.map.length) - 1
    ] ?? from) + 1;
  if (to <= from || to > doc.content.size) return null;
  const issue: VisualProofreadingIssue = {
    ...diagnostic,
    id: `${revision}:${requestGeneration}:${context.sequence}`,
    from,
    to,
    path: identity.path,
    projectId: identity.projectId,
    documentVersion: identity.documentVersion,
    revision,
    requestGeneration,
    ...(rawBlock
      ? {
          rawBlockSource: {
            nodePosition: rawBlock.nodeFrom,
            sourceFrom:
              extraction.rawSourceOffset[diagnostic.from],
            sourceTo:
              extraction.rawSourceOffset[diagnostic.to - 1] + 1,
            sourceSnapshot: rawBlock.source,
          },
        }
      : {}),
  };
  return {
    issue,
    rawBlockKey: rawBlock ? mappedRawBlock : null,
    from,
    to,
  };
}

export function visualProofreadingMessage(
  issue: Pick<ProofreadingDiagnostic, "source" | "word" | "message">,
): string {
  if (issue.source === "hunspell" && issue.word) {
    return i18n.t(($) => $.editor.package.spellcheck.notInDictionary, {
      word: issue.word,
    });
  }
  return issue.message;
}

function visualProofreadingLabel(
  issue: VisualProofreadingIssue,
  count: number,
): string {
  const message = visualProofreadingMessage(issue).replace(/[.。]\s*$/u, "");
  return count > 1
    ? i18n.t(($) => $.editor.visual.rawBlockFindings, { count, message })
    : i18n.t(($) => $.editor.visual.findingLabel, { message });
}

export function mapVisualProofreadingDiagnostics(
  doc: ProseMirrorNode,
  diagnostics: ProofreadingDiagnostic[],
  extraction: ExtractedProse,
  identity: {
    path: string;
    projectId: string | null;
    documentVersion: number;
  },
  revision: number,
  requestGeneration: number,
): {
  issues: VisualProofreadingIssue[];
  decorations: DecorationSet;
} {
  const issues: VisualProofreadingIssue[] = [];
  const decorations: Decoration[] = [];
  const rawBlockDecorations = new Map<
    number,
    {
      from: number;
      to: number;
      firstIssue: VisualProofreadingIssue;
      count: number;
    }
  >();
  const decorationAttributes = (
    issue: VisualProofreadingIssue,
    count = 1,
  ) => ({
    class: `wysiwyg-proofreading is-${issue.source}`,
    role: "button",
    tabindex: "0",
    "aria-label": visualProofreadingLabel(issue, count),
    "aria-keyshortcuts": "Enter Space",
    "data-proofreading-issue": issue.id,
    "data-proofreading-count": String(count),
    title: visualProofreadingMessage(issue),
  });
  for (const diagnostic of diagnostics) {
    const mapped = mapVisualDiagnostic(diagnostic, {
      doc,
      extraction,
      identity,
      revision,
      requestGeneration,
      sequence: issues.length,
    });
    if (!mapped) continue;
    issues.push(mapped.issue);
    if (mapped.rawBlockKey === null) {
      decorations.push(
        Decoration.inline(
          mapped.from,
          mapped.to,
          decorationAttributes(mapped.issue),
        ),
      );
      continue;
    }
    const existing = rawBlockDecorations.get(mapped.rawBlockKey);
    if (existing) {
      existing.count += 1;
    } else {
      rawBlockDecorations.set(mapped.rawBlockKey, {
        from: mapped.from,
        to: mapped.to,
        firstIssue: mapped.issue,
        count: 1,
      });
    }
  }
  for (const rawBlock of rawBlockDecorations.values()) {
    decorations.push(
      Decoration.node(
        rawBlock.from,
        rawBlock.to,
        decorationAttributes(rawBlock.firstIssue, rawBlock.count),
        { proofreadingCount: rawBlock.count },
      ),
    );
  }
  return {
    issues,
    decorations: DecorationSet.create(doc, decorations),
  };
}

function issueFromTarget(
  view: EditorView,
  target: EventTarget | null,
): VisualProofreadingIssue | null {
  if (!(target instanceof Element)) return null;
  const id = target
    .closest<HTMLElement>("[data-proofreading-issue]")
    ?.dataset.proofreadingIssue;
  if (!id) return null;
  return (
    visualProofreadingKey
      .getState(view.state)
      ?.issues.find((issue) => issue.id === id) ?? null
  );
}

function untouchedDecorations(
  decorations: DecorationSet,
  transaction: Transaction,
): DecorationSet {
  if (decorations === DecorationSet.empty) return decorations;
  const mapped = decorations.map(transaction.mapping, transaction.doc);
  const touched: Decoration[] = [];
  const { maps } = transaction.mapping;
  maps.forEach((stepMap, index) => {
    const later = transaction.mapping.slice(index + 1);
    stepMap.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      touched.push(
        ...mapped.find(later.map(newStart, -1), later.map(newEnd, 1)),
      );
    });
  });
  return touched.length > 0 ? mapped.remove(touched) : mapped;
}

function applyVisualProofreadingState(
  transaction: Transaction,
  previous: VisualProofreadingState,
  nextState: EditorState,
): VisualProofreadingState {
  const meta = transaction.getMeta(
    visualProofreadingKey,
  ) as VisualProofreadingMeta | null;
  if (transaction.docChanged || meta?.type === "refresh") {
    return {
      decorations:
        meta?.type === "refresh"
          ? DecorationSet.empty
          : untouchedDecorations(previous.decorations, transaction),
      issues: [],
      dirty: true,
      revision: previous.revision + 1,
      requestGeneration: previous.requestGeneration,
    };
  }
  if (
    meta?.type === "paint" &&
    meta.doc === nextState.doc &&
    meta.revision === previous.revision &&
    meta.requestGeneration >= previous.requestGeneration
  ) {
    return {
      decorations: meta.decorations,
      issues: meta.issues,
      dirty: false,
      revision: previous.revision,
      requestGeneration: meta.requestGeneration,
    };
  }
  return previous;
}

function targetOf(state: EditorState): ProofreadingTarget | null {
  const spec = visualProofreadingKey.get(state)?.spec as
    | Partial<ProofreadingPluginSpec>
    | undefined;
  return spec?.proofreadingTarget ?? null;
}

function proofreadingPlugin(
  target: ProofreadingTarget,
): Plugin<VisualProofreadingState> {
  const spec: ProofreadingPluginSpec = { proofreadingTarget: target };
  return new Plugin<VisualProofreadingState>({
    ...spec,
    key: visualProofreadingKey,
    state: {
      init: () => ({
        decorations: DecorationSet.empty,
        issues: [],
        dirty: true,
        revision: 0,
        requestGeneration: 0,
      }),
      apply: (transaction, previous, _oldState, nextState) =>
        applyVisualProofreadingState(
          transaction,
          previous,
          nextState,
        ),
    },
    props: {
      ...(target.replacesNativeSpellcheck
        ? { attributes: (): Record<string, string> => (checksSpelling(target.mode()) ? { spellcheck: "false" } : {}) }
        : {}),
      decorations(state) {
        return (
          visualProofreadingKey.getState(state)?.decorations ??
          DecorationSet.empty
        );
      },
      handleDOMEvents: {
        click(view, event) {
          const issue = issueFromTarget(view, event.target);
          if (!issue) return false;
          event.preventDefault();
          event.stopPropagation();
          target.publish(issue);
          return true;
        },
        keydown(view, event) {
          if (event.key !== "Enter" && event.key !== " ") {
            return false;
          }
          if (view.composing || isImeEnter(event)) return false;
          const issue = issueFromTarget(view, event.target);
          if (!issue) return false;
          event.preventDefault();
          event.stopPropagation();
          target.publish(issue);
          return true;
        },
      },
    },
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let requestGeneration = 0;
      let requestedPath: string | null = null;
      let destroyed = false;
      let skipped = false;
      let cachedExtraction:
        | {
            doc: ProseMirrorNode;
            revision: number;
            extraction: ReturnType<typeof extractVisualProofreadingProse>;
          }
        | null = null;

      const paintEmpty = (
        doc: ProseMirrorNode,
        revision: number,
        request: number,
      ) => {
        if (destroyed || editorView.state.doc !== doc) return;
        editorView.dispatch(
          editorView.state.tr.setMeta(visualProofreadingKey, {
            type: "paint",
            doc,
            revision,
            requestGeneration: request,
            decorations: DecorationSet.empty,
            issues: [],
          } satisfies VisualProofreadingMeta),
        );
      };

      const schedule = (
        delay = VISUAL_PROOFREADING_DEBOUNCE_MS,
      ) => {
        if (timer !== null) clearTimeout(timer);
        const state = visualProofreadingKey.getState(
          editorView.state,
        );
        if (!state) return;
        const doc = editorView.state.doc;
        const revision = state.revision;
        const request = ++requestGeneration;
        timer = setTimeout(() => {
          timer = null;
          if (
            destroyed ||
            editorView.state.doc !== doc ||
            visualProofreadingKey.getState(editorView.state)
              ?.revision !== revision ||
            requestGeneration !== request
          ) {
            return;
          }
          if (editorView.composing) {
            schedule(VISUAL_PROOFREADING_COMPOSITION_RETRY_MS);
            return;
          }
          const identity = target.document();
          const active = target.active(editorView);
          const mode = target.mode();
          skipped = !active;
          if (!identity || !active || mode === null) {
            cancelProofreading(
              target.surface,
              requestedPath ?? identity?.path,
            );
            requestedPath = null;
            paintEmpty(doc, revision, request);
            return;
          }

          const settings = useSettingsStore.getState();
          const extraction = extractVisualProofreadingProse(
            doc,
            identity.format,
            target.protect,
          );
          const dictionary = useDictionary.getState();
          const ignoredWords = [
            ...dictionary.global,
            ...(identity.projectId
              ? (dictionary.ignored[identity.projectId] ?? [])
              : []),
          ];
          requestedPath = identity.path;
          void proofreadDocument({
            identity: {
              projectId: identity.projectId,
              path: identity.path,
              revision,
              surface: target.surface,
            },
            text: extraction.text,
            format: "plaintext",
            mode,
            ignoredWords,
            preferences: {
              showRegionalism: settings.showRegionalism,
              showWordChoice: settings.showWordChoice,
              dictionaryLocale: target.locale(),
            },
          })
            .then((result) => {
              const current = target.document();
              const ready =
                result.status === "ready" || result.status === "partial";
              const fresh =
                !destroyed &&
                editorView.state.doc === doc &&
                requestGeneration === request &&
                visualProofreadingKey.getState(editorView.state)
                  ?.revision === revision;
              const sameDocument =
                current?.path === identity.path &&
                current?.projectId === identity.projectId &&
                current?.documentVersion === identity.documentVersion;
              const active = target.active(editorView);
              if (!ready || !fresh || !sameDocument || !active) {
                if (
                  !ready &&
                  editorView.state.doc === doc &&
                  requestGeneration === request
                ) {
                  paintEmpty(doc, revision, request);
                }
                if (ready && fresh && sameDocument) skipped = true;
                return;
              }
              if (editorView.composing) {
                schedule(VISUAL_PROOFREADING_COMPOSITION_RETRY_MS);
                return;
              }
              cachedExtraction = { doc, revision, extraction };
              const painted = mapVisualProofreadingDiagnostics(
                doc,
                proofreadingPresentationDiagnostics(result),
                extraction,
                identity,
                revision,
                request,
              );
              editorView.dispatch(
                editorView.state.tr.setMeta(
                  visualProofreadingKey,
                  {
                    type: "paint",
                    doc,
                    revision,
                    requestGeneration: request,
                    ...painted,
                  } satisfies VisualProofreadingMeta,
                ),
              );
            })
            .catch(() => {
              // The client owns unavailable/cancelled status. Stale
              // failures must not repaint this document.
            });
        }, delay);
      };

      const onRetry = (event: Event) => {
        const detail = (
          event as CustomEvent<{
            surface?: string;
            path?: string;
          }>
        ).detail;
        if (
          detail?.surface !== target.surface ||
          (detail.path && detail.path !== target.document()?.path)
        ) {
          return;
        }
        schedule(0);
      };
      const onSettingsChanged = () => {
        cancelProofreading(
          target.surface,
          requestedPath ?? target.document()?.path,
        );
        requestedPath = null;
        target.publish(null);
        schedule(0);
      };
      const onPresentationChanged = () => {
        const state = visualProofreadingKey.getState(
          editorView.state,
        );
        const identity = target.document();
        if (
          state &&
          !state.dirty &&
          identity &&
          target.active(editorView) &&
          cachedExtraction?.doc === editorView.state.doc &&
          cachedExtraction.revision === state.revision
        ) {
          const diagnostics = storePresentationDiagnostics(
            target.surface,
            identity.projectId,
            identity.path,
          );
          if (diagnostics) {
            const request = ++requestGeneration;
            const painted = mapVisualProofreadingDiagnostics(
              editorView.state.doc,
              diagnostics,
              cachedExtraction.extraction,
              identity,
              state.revision,
              request,
            );
            editorView.dispatch(
              editorView.state.tr.setMeta(visualProofreadingKey, {
                type: "paint",
                doc: editorView.state.doc,
                revision: state.revision,
                requestGeneration: request,
                ...painted,
              } satisfies VisualProofreadingMeta),
            );
            return;
          }
        }
        schedule(0);
      };

      window.addEventListener(
        "oleafly:proofreading-retry",
        onRetry,
      );
      window.addEventListener(
        "oleafly:proofreading-settings-changed",
        onSettingsChanged,
      );
      window.addEventListener(
        "oleafly:proofreading-presentation-changed",
        onPresentationChanged,
      );
      const resume = () => {
        if (destroyed || !skipped || !target.active(editorView)) return;
        skipped = false;
        schedule(0);
      };
      resumers.set(editorView, resume);
      schedule(0);
      return {
        update(view, previousState) {
          const current = visualProofreadingKey.getState(view.state);
          const previous =
            visualProofreadingKey.getState(previousState);
          if (current?.dirty && current.issues.length === 0) {
            target.publish(null);
          }
          if (
            view.state.doc !== previousState.doc ||
            current?.revision !== previous?.revision ||
            (current?.dirty && !previous?.dirty)
          ) {
            if (
              (view.state.doc !== previousState.doc ||
                current?.revision !== previous?.revision) &&
              requestedPath
            ) {
              cancelProofreading(target.surface, requestedPath);
              requestedPath = null;
            }
            schedule();
          }
        },
        destroy() {
          destroyed = true;
          requestGeneration++;
          cachedExtraction = null;
          if (resumers.get(editorView) === resume) {
            resumers.delete(editorView);
          }
          if (timer !== null) clearTimeout(timer);
          timer = null;
          window.removeEventListener(
            "oleafly:proofreading-retry",
            onRetry,
          );
          window.removeEventListener(
            "oleafly:proofreading-settings-changed",
            onSettingsChanged,
          );
          window.removeEventListener(
            "oleafly:proofreading-presentation-changed",
            onPresentationChanged,
          );
          cancelProofreading(
            target.surface,
            requestedPath ?? target.document()?.path,
          );
          requestedPath = null;
          target.publish(null);
        },
      };
    },
  });
}

export function createProofreading(target: ProofreadingTarget) {
  return Extension.create({
    name: "visualProofreading",

    addProseMirrorPlugins() {
      return [proofreadingPlugin(target)];
    },
  });
}

export const VisualProofreading = createProofreading(VISUAL_TARGET);

export function setVisualProofreadingIssueListener(
  listener:
    | ((issue: VisualProofreadingIssue | null) => void)
    | null,
) {
  issueListener = listener;
}

export function refreshVisualProofreading(editor: Editor) {
  editor.view.dispatch(
    editor.state.tr.setMeta(visualProofreadingKey, {
      type: "refresh",
    } satisfies VisualProofreadingMeta),
  );
}

export function resumeVisualProofreading(editor: Editor) {
  resumers.get(editor.view)?.();
}

function currentIssue(
  editor: Editor,
  issue: VisualProofreadingIssue,
): VisualProofreadingIssue | null {
  const state = visualProofreadingKey.getState(editor.state);
  const target = targetOf(editor.state);
  const identity = target?.document();
  if (!state || !target || !identity) return null;
  if (
    identity.path !== issue.path ||
    identity.projectId !== issue.projectId ||
    identity.documentVersion !== issue.documentVersion ||
    !target.active(editor.view) ||
    state.dirty ||
    state.revision !== issue.revision ||
    state.requestGeneration !== issue.requestGeneration
  ) {
    return null;
  }
  return (
    state.issues.find((candidate) => candidate.id === issue.id) ?? null
  );
}

function publishCleared(editor: Editor): void {
  targetOf(editor.state)?.publish(null);
}

export function groupVisualProofreadingIssues(
  issues: readonly VisualProofreadingIssue[],
  issue: VisualProofreadingIssue,
): VisualProofreadingIssueGroup {
  const siblings = issue.rawBlockSource
    ? issues.filter(
        (candidate) =>
          candidate.rawBlockSource?.nodePosition ===
          issue.rawBlockSource?.nodePosition,
      )
    : [issue];
  const index = Math.max(
    0,
    siblings.findIndex((candidate) => candidate.id === issue.id),
  );
  return {
    current: siblings[index] ?? issue,
    index,
    count: siblings.length,
    previous: index > 0 ? (siblings[index - 1] ?? null) : null,
    next:
      index + 1 < siblings.length
        ? (siblings[index + 1] ?? null)
        : null,
  };
}

export function revealNextVisualIssue(
  editor: Editor,
  wanted: (kind: string | undefined) => boolean,
): boolean {
  const issues = (visualProofreadingKey.getState(editor.state)?.issues ?? [])
    .filter((issue) => wanted(issue.kind))
    .sort((left, right) => left.from - right.from);
  const after = editor.state.selection.to;
  const target = issues.find((issue) => issue.from > after) ?? issues[0];
  if (!target) return false;
  editor.chain().focus().setTextSelection({ from: target.from, to: target.to }).scrollIntoView().run();
  return true;
}

export function visualProofreadingIssueGroup(
  editor: Editor,
  issue: VisualProofreadingIssue,
): VisualProofreadingIssueGroup | null {
  const active = currentIssue(editor, issue);
  const state = visualProofreadingKey.getState(editor.state);
  if (!active || !state) return null;
  return groupVisualProofreadingIssues(state.issues, active);
}

export function isVisualProofreadingIssueCurrent(
  editor: Editor,
  issue: VisualProofreadingIssue,
): boolean {
  return currentIssue(editor, issue) !== null;
}

function cursorAfterSuggestion(
  suggestion: ProofreadingSuggestion,
  active: { from: number; to: number },
): number {
  if (suggestion.kind === 1) return active.from;
  if (suggestion.kind === 2) return active.to + suggestion.text.length;
  return active.from + suggestion.text.length;
}

export function applyVisualProofreadingSuggestion(
  editor: Editor,
  issue: VisualProofreadingIssue,
  suggestion: ProofreadingSuggestion,
): boolean {
  const active = currentIssue(editor, issue);
  if (!active || !editor.isEditable) return false;
  const before = editor.state.doc;
  if (active.rawBlockSource) {
    const {
      nodePosition,
      sourceFrom,
      sourceTo,
      sourceSnapshot,
    } = active.rawBlockSource;
    const node = editor.state.doc.nodeAt(nodePosition);
    const liveSource = String(node?.attrs.source ?? "");
    if (
      node?.type.name !== "rawBlock" ||
      liveSource !== sourceSnapshot ||
      sourceFrom < 0 ||
      sourceTo <= sourceFrom ||
      sourceTo > liveSource.length
    ) {
      return false;
    }
    const replacement =
      suggestion.kind === 1 ? "" : suggestion.text;
    const insertionPoint =
      suggestion.kind === 2 ? sourceTo : sourceFrom;
    const nextSource =
      liveSource.slice(0, insertionPoint) +
      replacement +
      liveSource.slice(sourceTo);
    const transaction = editor.state.tr.setNodeMarkup(
      nodePosition,
      undefined,
      { ...node.attrs, source: nextSource },
    );
    transaction.setSelection(
      TextSelection.near(
        transaction.doc.resolve(
          Math.min(
            nodePosition + 1,
            transaction.doc.content.size,
          ),
        ),
      ),
    );
    editor.view.dispatch(transaction);
    if (editor.state.doc === before) return false;
    scrollVisualSelectionLocally(editor.view);
    editor.view.focus();
    publishCleared(editor);
    return true;
  }
  const transaction = editor.state.tr;
  if (suggestion.kind === 2) {
    transaction.insertText(suggestion.text, active.to);
  } else if (suggestion.kind === 1) {
    transaction.delete(active.from, active.to);
  } else {
    transaction.insertText(
      suggestion.text,
      active.from,
      active.to,
    );
  }
  const cursor = cursorAfterSuggestion(suggestion, active);
  transaction.setSelection(
    TextSelection.near(
      transaction.doc.resolve(
        Math.min(cursor, transaction.doc.content.size),
      ),
    ),
  );
  editor.view.dispatch(transaction);
  if (editor.state.doc === before) return false;
  scrollVisualSelectionLocally(editor.view);
  editor.view.focus();
  publishCleared(editor);
  return true;
}

export function ignoreVisualProofreadingIssue(
  editor: Editor,
  issue: VisualProofreadingIssue,
  scope: "project" | "global",
): boolean {
  const active = currentIssue(editor, issue);
  const ignoredWord = active
    ? dictionaryWordFromSelection(active.word)
    : "";
  if (!active || !ignoredWord) return false;
  let outcome: DictionaryWriteOutcome;
  if (scope === "project") {
    if (!active.projectId) return false;
    outcome = ignoreWordForProject(active.projectId, ignoredWord);
  } else {
    outcome = ignoreWordGlobally(ignoredWord);
  }
  if (outcome !== "stored" && outcome !== "duplicate") return false;
  refreshVisualProofreading(editor);
  publishCleared(editor);
  return true;
}
