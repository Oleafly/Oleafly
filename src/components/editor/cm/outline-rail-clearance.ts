import { Prec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { VISUAL_MIN_SIDE_PADDING } from "@oleafly/editor/visual/appearance";

const OUTLINE_DOCUMENT = /\.(?:tex|latex|ltx|typ|md|markdown|qmd|rmd)$/iu;

export function isOutlineDocument(path: string | null | undefined): boolean {
  return !!path && OUTLINE_DOCUMENT.test(path);
}

export const outlineRailClearance = Prec.highest(
  EditorView.theme({ ".cm-content": { paddingRight: VISUAL_MIN_SIDE_PADDING } }),
);
