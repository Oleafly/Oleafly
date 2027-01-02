import { foldGutter } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { hideGutterLabel, showGutterLabel } from "./gutter-label";
import { editorMessage } from "./messages";

/**
 * Fold gutter markers drawn as chevrons, with the app's tooltip instead of the
 * browser's.
 *
 * `foldGutter`'s built-in marker sets a `title` attribute, which renders as a
 * native OS tooltip: a different font, a different delay, and no relation to
 * the tooltips everywhere else in the app. Supplying `markerDOM` replaces that
 * marker entirely, `title` included.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const CHEVRON = {
  open: "m6 9 6 6 6-6",
  closed: "m9 18 6-6-6-6",
};

export function foldMarkerDOM(open: boolean): HTMLElement {
  const button = document.createElement("span");
  button.className = "cm-fold-marker";
  button.setAttribute("aria-hidden", "true");
  button.dataset.foldState = open ? "open" : "closed";

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  // Give the marker an intrinsic size as well as the matching theme rule
  // below. If CodeMirror's runtime stylesheet is delayed or rejected, an
  // unsized inline SVG otherwise falls back to 300x150 and paints over the
  // document until the source looks completely blank.
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", open ? CHEVRON.open : CHEVRON.closed);
  svg.append(path);
  button.append(svg);

  button.addEventListener("mouseenter", () => {
    const { right, top, height } = button.getBoundingClientRect();
    showGutterLabel(editorMessage(open ? "fold.foldLine" : "fold.unfoldLine"), right, top + height / 2);
  });
  button.addEventListener("mouseleave", hideGutterLabel);
  // The marker is removed from the DOM as soon as the fold toggles, which fires
  // no mouseleave.
  button.addEventListener("mousedown", hideGutterLabel);
  return button;
}

const foldMarkerTheme = EditorView.baseTheme({
  ".cm-foldGutter .cm-fold-marker": {
    padding: "0",
  },
  ".cm-fold-marker": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "12px",
    height: "1.2em",
    cursor: "pointer",
    color: "var(--muted-foreground)",
    opacity: "0.65",
  },
  ".cm-fold-marker:hover": { opacity: "1" },
  ".cm-fold-marker svg": { width: "12px", height: "12px" },
});

export const foldArrows = [
  foldGutter({
    markerDOM: foldMarkerDOM,
    domEventHandlers: {
      mousedown: (view) => {
        view.focus();
        return true;
      },
    },
  }),
  foldMarkerTheme,
];
