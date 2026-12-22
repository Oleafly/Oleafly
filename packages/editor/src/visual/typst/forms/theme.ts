import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { editorColor } from "../../../color-roles";

const UI_FONT = "var(--font-sans, ui-sans-serif, system-ui, sans-serif)";
const MONO = "var(--ofl-visual-mono, var(--font-mono, ui-monospace, Menlo, monospace))";
const TEXT = editorColor("text");
const SURFACE = editorColor("background");
const SECONDARY = "var(--muted-foreground)";
const EDGE = `color-mix(in oklch, ${TEXT} 30%, ${SURFACE})`;
const CHIP = `color-mix(in oklch, ${TEXT} 9%, ${SURFACE})`;
const CARD = {
  border: "1px solid var(--border)",
  borderRadius: "var(--radius-lg)",
  backgroundColor: "var(--card)",
  color: "var(--card-foreground)",
};
const FIELD_FOCUS = {
  borderColor: "var(--focus)",
  backgroundColor: "color-mix(in oklab, var(--accent) 40%, transparent)",
  outline: "none",
};
const BUTTON_FOCUS = {
  borderColor: "var(--focus)",
  backgroundColor: "var(--focus)",
  color: "var(--focus-foreground)",
  outline: "none",
};
const CONTROL_HEIGHT = "2.25rem";
const SCALE_TRACK = {
  height: "0.25rem",
  borderRadius: "999px",
  background:
    "linear-gradient(to right, var(--primary) var(--ofl-share), color-mix(in oklab, var(--card-foreground) 15%, transparent) var(--ofl-share))",
};
const SCALE_THUMB = {
  boxSizing: "border-box",
  width: "1rem",
  height: "1rem",
  border: "2px solid var(--primary)",
  borderRadius: "999px",
  backgroundColor: "var(--card)",
};
const SCALE_THUMB_FOCUS = { backgroundColor: "color-mix(in oklab, var(--primary) 30%, var(--card))" };
const CHEVRON = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") center / 1rem 1rem no-repeat`;

export const typstFormsThemeSpec = {
  ".ofl-visual-form-card": {
    margin: "6px 0",
    padding: "10px 12px",
    ...CARD,
    fontFamily: UI_FONT,
    fontSize: "0.875rem",
    lineHeight: "1.25rem",
    cursor: "default",
    containerType: "inline-size",
  },
  ".ofl-visual-form-header": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: "8px",
    rowGap: "4px",
    minHeight: "1.75rem",
    marginBottom: "0.5rem",
    minWidth: "0",
  },
  ".ofl-visual-form-title": {
    fontWeight: "600",
    whiteSpace: "nowrap",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  ".ofl-visual-form-summary": {
    flex: "1 1 6em",
    color: SECONDARY,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    minWidth: "0",
  },
  ".ofl-visual-form-reveal": {
    marginLeft: "auto",
  },
  ".ofl-visual-form-popover .ofl-visual-form-fields": {
    gridTemplateColumns: "fit-content(45%) minmax(0, 1fr) auto",
  },
  ".ofl-visual-form-fields": {
    display: "grid",
    gridTemplateColumns: "9em minmax(0, 1fr) auto",
    columnGap: "0.75rem",
    rowGap: "0.5rem",
    alignItems: "start",
  },
  "@container (max-width: 30em)": {
    ".ofl-visual-form-fields, .ofl-visual-form-popover .ofl-visual-form-fields": {
      gridTemplateColumns: "minmax(0, 1fr) auto",
      rowGap: "0.25rem",
    },
    ".ofl-visual-form-label": {
      gridColumn: "1 / -1",
      minHeight: "0",
      marginTop: "4px",
    },
  },
  ".ofl-visual-form-field": {
    display: "contents",
  },
  ".ofl-visual-form-label": {
    minHeight: CONTROL_HEIGHT,
    display: "flex",
    alignItems: "center",
    color: SECONDARY,
    overflowWrap: "anywhere",
  },
  ".ofl-visual-form-value": {
    minWidth: "0",
  },
  ".ofl-visual-form-control": {
    display: "flex",
    alignItems: "center",
    minHeight: CONTROL_HEIGHT,
    minWidth: "0",
  },
  ".ofl-visual-form-actions": {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    minHeight: CONTROL_HEIGHT,
  },
  ".ofl-visual-form-empty::before": {
    content: '"—"',
    color: SECONDARY,
  },
  ".ofl-visual-form-input": {
    flex: "1 1 auto",
    minWidth: "0",
    minHeight: CONTROL_HEIGHT,
    boxSizing: "border-box",
    margin: "0",
    padding: "0 0.75rem",
    border: "1px solid var(--input)",
    borderRadius: "var(--radius-md)",
    backgroundColor: "var(--field)",
    color: "inherit",
    font: "inherit",
    outline: "none",
    resize: "vertical",
  },
  "textarea.ofl-visual-form-input": {
    padding: "0.5rem 0.75rem",
  },
  ".ofl-visual-form-select": {
    position: "relative",
    display: "flex",
    flex: "1 1 auto",
    minWidth: "0",
  },
  ".ofl-visual-form-select::after": {
    content: '""',
    position: "absolute",
    top: "50%",
    right: "0.75rem",
    width: "1rem",
    height: "1rem",
    marginTop: "-0.5rem",
    backgroundColor: "currentColor",
    opacity: "0.5",
    pointerEvents: "none",
    WebkitMask: CHEVRON,
    mask: CHEVRON,
  },
  "select.ofl-visual-form-input": {
    appearance: "none",
    paddingRight: "2.25rem",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
    cursor: "pointer",
  },
  "select.ofl-visual-form-input[data-unset]": {
    color: SECONDARY,
  },
  ".ofl-visual-form-number": {
    flex: "0 1 10em",
  },
  ".ofl-visual-form-input:focus, .ofl-visual-form-input:focus-visible": FIELD_FOCUS,
  ".ofl-visual-form-input:disabled": {
    opacity: "0.5",
    cursor: "not-allowed",
  },
  ".ofl-visual-form-switch": {
    appearance: "none",
    position: "relative",
    boxSizing: "border-box",
    width: "2.25rem",
    height: "1.25rem",
    margin: "0",
    flexShrink: "0",
    border: "1px solid transparent",
    borderRadius: "999px",
    backgroundColor: "color-mix(in oklab, var(--muted-foreground) 35%, transparent)",
    cursor: "pointer",
    outline: "none",
    transition: "background-color 150ms ease",
  },
  ".dark & .ofl-visual-form-switch": {
    borderColor: "var(--input)",
    backgroundColor: "var(--card)",
  },
  ".ofl-visual-form-switch::after": {
    content: '""',
    position: "absolute",
    top: "50%",
    left: "0",
    width: "1rem",
    height: "1rem",
    marginTop: "-0.5rem",
    borderRadius: "999px",
    backgroundColor: "#ffffff",
    transform: "translateX(0.125rem)",
    transition: "transform 150ms ease",
  },
  ".dark & .ofl-visual-form-switch::after": {
    backgroundColor: "var(--muted-foreground)",
  },
  ".ofl-visual-form-switch:checked, .dark & .ofl-visual-form-switch:checked": {
    borderColor: "transparent",
    backgroundColor: "var(--primary)",
  },
  ".ofl-visual-form-switch:checked::after, .dark & .ofl-visual-form-switch:checked::after": {
    backgroundColor: "#ffffff",
    transform: "translateX(1rem)",
  },
  ".ofl-visual-form-switch:focus-visible, .dark & .ofl-visual-form-switch:focus-visible": {
    borderWidth: "2px",
    borderColor: "var(--focus)",
    outline: "none",
  },
  ".ofl-visual-form-switch:disabled": {
    opacity: "0.5",
    cursor: "not-allowed",
  },
  ".ofl-visual-form-scale": {
    flex: "1 1 auto",
    minWidth: "0",
    height: "1rem",
    margin: "0",
    appearance: "none",
    background: "transparent",
    cursor: "pointer",
    outline: "none",
  },
  ".ofl-visual-form-scale::-webkit-slider-runnable-track": SCALE_TRACK,
  ".ofl-visual-form-scale::-moz-range-track": SCALE_TRACK,
  ".ofl-visual-form-scale::-webkit-slider-thumb": { ...SCALE_THUMB, appearance: "none", marginTop: "-0.375rem" },
  ".ofl-visual-form-scale::-moz-range-thumb": SCALE_THUMB,
  ".ofl-visual-form-scale:focus-visible::-webkit-slider-thumb": SCALE_THUMB_FOCUS,
  ".ofl-visual-form-scale:focus-visible::-moz-range-thumb": SCALE_THUMB_FOCUS,
  ".ofl-visual-form-scale[data-unset]": {
    opacity: "0.55",
  },
  ".ofl-visual-form-scale:disabled": {
    opacity: "0.5",
    cursor: "not-allowed",
  },
  ".ofl-visual-form-scale-value": {
    flexShrink: "0",
    minWidth: "2.5em",
    marginLeft: "0.75rem",
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
  },
  ".ofl-visual-form-action": {
    flexShrink: "0",
    boxSizing: "border-box",
    height: "1.75rem",
    padding: "0 0.625rem",
    border: "1px solid var(--input)",
    borderRadius: "min(var(--radius-md), 0.5rem)",
    backgroundColor: "transparent",
    color: "inherit",
    font: "inherit",
    fontSize: "0.75rem",
    fontWeight: "500",
    whiteSpace: "nowrap",
    cursor: "pointer",
    outline: "none",
  },
  ".dark & .ofl-visual-form-action": {
    backgroundColor: "color-mix(in oklab, var(--input) 30%, transparent)",
  },
  ".ofl-visual-form-action:hover": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".dark & .ofl-visual-form-action:hover": {
    backgroundColor: "color-mix(in oklab, var(--input) 50%, transparent)",
  },
  ".ofl-visual-form-hint .ofl-visual-form-action": {
    height: "1.5rem",
    marginLeft: "0.375rem",
    padding: "0 0.5rem",
    borderRadius: "min(var(--radius-md), 0.375rem)",
    fontSize: "0.6875rem",
  },
  ".ofl-visual-form-actions .ofl-visual-form-action, .dark & .ofl-visual-form-actions .ofl-visual-form-action": {
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: SECONDARY,
  },
  ".ofl-visual-form-actions .ofl-visual-form-action:hover, .dark & .ofl-visual-form-actions .ofl-visual-form-action:hover": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".ofl-visual-form-action:focus-visible, .dark & .ofl-visual-form-action:focus-visible, .dark & .ofl-visual-form-actions .ofl-visual-form-action:focus-visible": BUTTON_FOCUS,
  ".ofl-visual-form-hint": {
    marginTop: "2px",
    fontSize: "0.75rem",
    color: SECONDARY,
  },
  ".ofl-visual-form-missing": {
    color: "var(--destructive, #c4513f)",
  },
  ".ofl-visual-form-problem": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    marginTop: "4px",
    fontSize: "0.75rem",
    color: "var(--destructive, #c4513f)",
  },
  ".ofl-visual-form-source": {
    margin: "0",
    padding: "2px 6px",
    borderRadius: "4px",
    border: "1px solid var(--input)",
    backgroundColor: `var(--ofl-visual-chip, ${CHIP})`,
    fontFamily: MONO,
    fontSize: "0.75rem",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  ".ofl-visual-form-error": {
    margin: "6px 0",
    padding: "8px 12px",
    ...CARD,
    color: SECONDARY,
    fontFamily: UI_FONT,
    fontSize: "0.75rem",
  },
  ".ofl-visual-form-chip-button": {
    padding: "0 5px",
    border: `1px solid ${EDGE}`,
    borderRadius: "4px",
    backgroundColor: `var(--ofl-visual-chip, ${CHIP})`,
    color: "inherit",
    fontFamily: UI_FONT,
    fontSize: "0.85em",
    lineHeight: "1.25",
    cursor: "pointer",
    outline: "none",
    verticalAlign: "baseline",
  },
  ".ofl-visual-form-chip-button:hover": {
    backgroundColor: `var(--ofl-visual-chip-hover, ${EDGE})`,
  },
  ".ofl-visual-form-chip-button:focus-visible, .ofl-visual-form-chip-button[aria-expanded='true']": {
    borderColor: "var(--primary)",
    outline: "none",
  },
  ".ofl-visual-form-popover": {
    position: "fixed",
    // The chip sets top and left; these undo the browser's centring of an open <dialog>.
    right: "auto",
    bottom: "auto",
    margin: "0",
    zIndex: "60",
    width: "min(420px, calc(100vw - 16px))",
    maxHeight: "min(70vh, 520px)",
    overflowY: "auto",
    boxSizing: "border-box",
    padding: "10px 12px",
    ...CARD,
    boxShadow: "0 10px 28px -8px rgba(0, 0, 0, 0.35)",
    fontFamily: UI_FONT,
    fontSize: "0.875rem",
    lineHeight: "1.25rem",
    containerType: "inline-size",
  },
} as const;

export const typstFormsTheme: Extension = EditorView.theme(typstFormsThemeSpec);
