import { Prec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { syntaxHighlighting } from "@codemirror/language";
import { EDITOR_USER_FONT_SMOOTHING, editorColor, editorColorDeclarations } from "./color-roles";
import { rtlText } from "./rtl-text";
import { editorHighlightStyle } from "./syntax-colors";

export const EDITOR_LINE_HEIGHT = "1.7";

export const EDITOR_LINE_HEIGHT_CSS = `var(--cm-line-height, ${EDITOR_LINE_HEIGHT})`;

const chromeTheme = EditorView.theme({
  // Paint properties belong on the bare theme class: CodeMirror copies the
  // theme classes onto the tooltip host it mounts under `tooltips({ parent })`
  // so tooltips inherit the editor's colors and type scale.
  "&": {
    ...editorColorDeclarations(),
    backgroundColor: editorColor("background"),
    color: editorColor("text"),
    fontSize: "var(--cm-font-size, 13px)",
    WebkitFontSmoothing: `var(${EDITOR_USER_FONT_SMOOTHING}, var(--font-smoothing))`,
  },
  "&.cm-editor": {
    height: "100%",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-scroller": {
    fontFamily: "var(--cm-font-family, var(--font-mono))",
    lineHeight: EDITOR_LINE_HEIGHT_CSS,
    minHeight: "0",
    overflow: "auto",
  },
  ".cm-content": {
    caretColor: "var(--cm-cursor-custom, var(--cm-cursor, var(--primary)))",
    letterSpacing: "var(--cm-letter-spacing, normal)",
    padding: "10px 0",
  },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: editorColor("lineNumbers"),
    border: "none",
    userSelect: "none",
    WebkitUserSelect: "none",
    cursor: "default",
    paddingLeft: "var(--cm-gutter-inset, 6px)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "transparent",
    color: editorColor("text"),
  },
  ".cm-activeLine": {
    backgroundColor: "var(--cm-active-line, color-mix(in oklch, var(--muted) 45%, transparent))",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: `${editorColor("selection")} !important`,
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--cm-cursor-custom, var(--cm-cursor, var(--primary)))",
    borderLeftWidth: "var(--cm-cursor-width, 1px)",
    marginLeft: "calc(var(--cm-cursor-width, 1px) / -2)",
  },
  ".cm-cursor": {
    boxSizing: "content-box",
    paddingBlock: "var(--cm-cursor-extend, 0px)",
    marginTop: "calc(-1 * var(--cm-cursor-extend, 0px))",
  },
  "&.cm-editor .cm-fat-cursor": {
    background: "var(--cm-cursor-custom, #ff9696)",
  },
  ".cm-panels": {
    color: "var(--popover-foreground)",
  },
  ".cm-panels-bottom": {
    borderTop: "1px solid var(--border)",
  },
  "&.cm-editor .cm-panels.cm-panels-bottom:has(> .cm-vim-panel)": {
    position: "absolute",
    top: "auto",
    right: "auto",
    left: "50%",
    transform: "translateX(-50%)",
    marginBottom: "3rem",
    maxWidth: "calc(100% - 2rem)",
    border: "none",
    backgroundColor: "transparent",
    pointerEvents: "none",
  },
  "&.cm-editor .cm-vim-panel": {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.25rem",
    height: "1.75rem",
    padding: "0.25rem 1rem",
    borderRadius: "999px",
    border: "1px solid rgba(0, 0, 0, 0.1)",
    backgroundColor: "color-mix(in oklab, var(--background) 55%, transparent)",
    boxShadow: "0 10px 36px -10px rgba(0, 0, 0, 0.3), inset 0 1px 0 0 rgba(255, 255, 255, 0.7)",
    backdropFilter: "blur(40px) saturate(1.5)",
    WebkitBackdropFilter: "blur(40px) saturate(1.5)",
    color: "var(--foreground)",
    fontFamily: "var(--font-sans)",
    fontSize: "0.875rem",
    fontWeight: "600",
    fontVariantNumeric: "tabular-nums",
  },
  ".dark &.cm-editor .cm-vim-panel": {
    borderColor: "rgba(255, 255, 255, 0.12)",
    backgroundColor: "color-mix(in oklab, var(--background) 45%, transparent)",
    boxShadow: "0 10px 36px -10px rgba(0, 0, 0, 0.7), inset 0 1px 0 0 rgba(255, 255, 255, 0.1)",
  },
  "&.cm-editor .cm-vim-panel:has(input) > span:last-child": {
    display: "none",
  },
  "&.cm-editor .cm-panels.cm-panels-bottom:has(> .cm-vim-panel input)": {
    width: "min(34rem, calc(100% - 2rem))",
    pointerEvents: "auto",
  },
  "&.cm-editor .cm-vim-panel:has(input), .dark &.cm-editor .cm-vim-panel:has(input)": {
    display: "flex",
    height: "auto",
    padding: "6px",
    borderRadius: "0.5rem",
    border: "1px solid var(--border)",
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    boxShadow: "0 20px 25px -5px oklch(0 0 0 / 0.1), 0 8px 10px -6px oklch(0 0 0 / 0.1)",
    backdropFilter: "none",
    WebkitBackdropFilter: "none",
    fontSize: "0.75rem",
    fontWeight: "400",
  },
  "&.cm-editor .cm-vim-panel:has(input) div": {
    minWidth: "0",
    alignItems: "center",
  },
  "&.cm-editor .cm-vim-panel span:has(> input)": {
    alignItems: "center",
    minWidth: "0",
    height: "28px",
    paddingLeft: "6px",
    borderRadius: "0.375rem",
    border: "1px solid var(--border)",
    backgroundColor: "var(--background)",
    whiteSpace: "nowrap",
  },
  "&.cm-editor .cm-vim-panel span:has(> input:focus)": {
    borderColor: "var(--ring)",
  },
  "&.cm-editor .cm-vim-panel:has(input) div > span:not(:has(input))": {
    flexShrink: "1",
    minWidth: "0",
    marginLeft: "6px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: "var(--muted-foreground)",
    fontSize: "0.6875rem",
  },
  "&.cm-editor .cm-vim-panel input": {
    flex: "1",
    minWidth: "0",
    border: "none",
    backgroundColor: "transparent",
    color: "var(--foreground)",
    font: "inherit",
    fontFamily: "var(--font-mono)",
    fontWeight: "500",
  },
  ".cm-textfield": {
    backgroundColor: "var(--background)",
    color: "var(--foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in oklch, var(--primary) 25%, transparent)",
    borderRadius: "2px",
  },
  ".cm-searchMatch-selected": {
    backgroundColor: "color-mix(in oklch, var(--primary) 50%, transparent)",
  },
  ".cm-button": {
    backgroundColor: "var(--secondary)",
    color: "var(--secondary-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
    backgroundImage: "none",
  },
  ".cm-button:hover": {
    backgroundColor: "var(--accent)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-md)",
    boxShadow: "0 4px 12px rgba(0,0,0,.12)",
  },
  ".cm-tooltip-autocomplete": {
    padding: "4px",
    borderRadius: "0.625rem",
  },
  ".cm-tooltip-autocomplete > ul": {
    fontFamily: "inherit",
    maxHeight: "18rem",
  },
  ".cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    height: "auto",
    padding: "5px 8px",
    borderRadius: "0.375rem",
    lineHeight: "1.3",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "color-mix(in oklch, var(--primary) 22%, transparent)",
    color: "var(--foreground)",
  },
  ".cm-tooltip-autocomplete > ul > li .cm-completionLabel": {
    color: "var(--foreground)",
  },
  ".cm-tooltip-autocomplete > ul > li .cm-completionMatchedText": {
    color: "var(--primary)",
    fontWeight: "600",
    textDecoration: "none",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionMatchedText": {
    color: "var(--foreground)",
  },
  ".cm-tooltip-autocomplete ul li .cm-completionDetail": {
    marginLeft: "auto",
    paddingLeft: "12px",
    color: "var(--muted-foreground)",
    fontStyle: "italic",
    fontSize: "0.9em",
    whiteSpace: "nowrap",
  },
  ".cm-tooltip-autocomplete > ul > li .cm-completionIcon": {
    display: "none",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    color: "var(--muted-foreground)",
    border: "none",
    borderRadius: "var(--radius-sm)",
    padding: "0 4px",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    paddingRight: "2px",
    paddingLeft: "var(--cm-gutter-number-inset, 4px)",
    minWidth: "var(--cm-gutter-min-width, 2.5em)",
  },
  ".cm-lintRange": {
    textDecorationLine: "underline",
    textDecorationStyle: "wavy",
    textDecorationThickness: "0.7px",
    textDecorationSkipInk: "none",
    textUnderlinePosition: "under",
  },
  ".cm-lintRange-error": { backgroundImage: "none", textDecorationColor: "#f11" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecorationColor: "orange" },
  ".cm-lintRange-info": { backgroundImage: "none", textDecorationColor: "#999" },
  ".cm-lintRange-hint": { backgroundImage: "none", textDecorationColor: "#66d" },
  ".cm-inline-del": {
    backgroundColor: "color-mix(in oklch, var(--destructive) 18%, transparent)",
    textDecoration: "line-through",
    textDecorationColor: "color-mix(in oklch, var(--destructive) 70%, transparent)",
  },
  ".cm-inline-add": {
    backgroundColor: "color-mix(in oklch, oklch(0.72 0.19 149) 20%, transparent)",
    borderRadius: "2px",
  },
  ".cm-inline-target": {
    backgroundColor: "color-mix(in oklch, var(--primary) 18%, transparent)",
    borderRadius: "2px",
  },
  ".cm-inline-fading": {
    opacity: "0.45",
  },
  ".cm-inline-stream": {
    marginLeft: "0.5ch",
  },
  ".cm-inline-prompt": {
    width: "100%",
    boxSizing: "border-box",
    padding: "0 8px 0 2px",
  },
});

export { editorHighlightStyle };

export const opaqueGutter = Prec.high(
  EditorView.theme({ ".cm-gutters": { backgroundColor: editorColor("background") } }),
);

export const editorTheme = () => [
  chromeTheme,
  syntaxHighlighting(editorHighlightStyle),
  rtlText,
];
