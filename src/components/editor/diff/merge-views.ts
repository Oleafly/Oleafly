import { Compartment, EditorState, type Extension, Prec, type Text } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { type DiffConfig, getOriginalDoc, MergeView, unifiedMergeView } from "@codemirror/merge";
import { deletedLineDirection, editorColor } from "@oleafly/editor";
import { i18n } from "@/i18n";
import type { DiffMode } from "@/store/diff";
import { editorTheme } from "../cm/theme";
import { languageForPath } from "../cm/languages";
import { MERGE_DIFF_CONFIG } from "./diff-config";

export const COLLAPSE_UNCHANGED = { margin: 3, minSize: 4 } as const;

export const OPAQUE_GUTTER = Prec.high(
  EditorView.theme({ ".cm-gutters": { backgroundColor: editorColor("background") } }),
);

export function unchangedLinesPhrase(): Extension {
  return EditorState.phrases.of({
    "$ unchanged lines": i18n.t(($) => $.editor.diff.unchangedLines, { lines: "$" }),
  });
}

export interface DiffLook {
  wrap: boolean;
  collapse: boolean;
}

export interface DiffParts extends DiffLook {
  path: string;
  oldText: string;
  newText: string;
  mode: DiffMode;
  oldExtensions: readonly Extension[];
  newExtensions: readonly Extension[];
  diffConfig?: DiffConfig;
}

export interface MountedDiff {
  destroy(): void;
  reconfigure(look: DiffLook): void;
  nav: EditorView;
  original: EditorView | null;
}

function wrapping(wrap: boolean): Extension {
  return wrap ? EditorView.lineWrapping : [];
}

function collapsing(collapse: boolean) {
  return collapse ? COLLAPSE_UNCHANGED : undefined;
}

export function mountDiff(host: HTMLElement, parts: DiffParts): MountedDiff {
  const wrap = new Compartment();
  const lang = languageForPath(parts.path);
  const base = [
    Prec.lowest(lineNumbers()),
    editorTheme(),
    OPAQUE_GUTTER,
    unchangedLinesPhrase(),
    wrap.of(wrapping(parts.wrap)),
    ...(lang ? [lang] : []),
  ];
  const diffConfig = parts.diffConfig ?? MERGE_DIFF_CONFIG;
  let shown: DiffLook = { wrap: parts.wrap, collapse: parts.collapse };
  const changes = (look: DiffLook) => {
    const changed = { wrap: look.wrap !== shown.wrap, collapse: look.collapse !== shown.collapse };
    shown = { wrap: look.wrap, collapse: look.collapse };
    return changed;
  };
  if (parts.mode === "split") {
    const merge = new MergeView({
      a: { doc: parts.oldText, extensions: [...base, ...parts.oldExtensions] },
      b: { doc: parts.newText, extensions: [...base, ...parts.newExtensions] },
      parent: host,
      highlightChanges: true,
      gutter: true,
      collapseUnchanged: collapsing(parts.collapse),
      diffConfig,
    });
    return {
      destroy: () => merge.destroy(),
      reconfigure: (look) => {
        const changed = changes(look);
        if (changed.collapse) merge.reconfigure({ collapseUnchanged: collapsing(look.collapse) });
        if (!changed.wrap) return;
        for (const side of [merge.a, merge.b]) side.dispatch({ effects: wrap.reconfigure(wrapping(look.wrap)) });
      },
      nav: merge.b,
      original: merge.a,
    };
  }
  const unified = new Compartment();
  const unifiedFor = (original: string | Text, collapse: boolean) =>
    unifiedMergeView({ original, mergeControls: false, diffConfig, collapseUnchanged: collapsing(collapse) });
  const view = new EditorView({
    doc: parts.newText,
    extensions: [
      unified.of(unifiedFor(parts.oldText, parts.collapse)),
      deletedLineDirection,
      ...base,
      ...parts.newExtensions,
    ],
    parent: host,
  });
  return {
    destroy: () => view.destroy(),
    reconfigure: (look) => {
      const changed = changes(look);
      if (!changed.collapse && !changed.wrap) return;
      view.dispatch({
        effects: [
          ...(changed.collapse ? [unified.reconfigure(unifiedFor(getOriginalDoc(view.state), look.collapse))] : []),
          ...(changed.wrap ? [wrap.reconfigure(wrapping(look.wrap))] : []),
        ],
      });
    },
    nav: view,
    original: null,
  };
}
