import { EditorSelection, type EditorState, type SelectionRange } from "@codemirror/state";
import { type Command, EditorView, type Panel } from "@codemirror/view";
import {
  search,
  getSearchQuery,
  setSearchQuery,
  SearchQuery,
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
  closeSearchPanel,
  openSearchPanel,
  selectMatches,
} from "@codemirror/search";
import { rangeIsInView } from "./controller";
import type { EditorTranslator } from "./messages";
import { preserveCase } from "./preserve-case";

const ICON_PATHS = {
  chevronRight: ["m9 18 6-6-6-6"],
  chevronDown: ["m6 9 6 6 6-6"],
  up: ["m18 15-6-6-6 6"],
  down: ["m6 9 6 6 6-6"],
  selectAll: ["M3 12h.01", "M3 18h.01", "M3 6h.01", "M8 12h13", "M8 18h13", "M8 6h13"],
  close: ["M18 6 6 18", "m6 6 12 12"],
  search: ["M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16", "m21 21-4.35-4.35"],
} as const;

const SVG_NS = "http://www.w3.org/2000/svg";

function icon(paths: readonly string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  // Keep controls usable even before CodeMirror mounts the base theme. Raw
  // SVGs without intrinsic dimensions default to 300x150 in WebKit.
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("cm-vs-icon");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

let nextPanelId = 0;

function btn(
  content: string | readonly string[],
  title: string,
  onClick: () => void,
  extraClass = "",
): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  if (typeof content === "string") b.textContent = content;
  else b.append(icon(content));
  b.title = title;
  b.setAttribute("aria-label", title);
  b.className = `cm-vs-btn ${extraClass}`.trim();
  b.onmousedown = (e) => e.preventDefault();
  b.onclick = onClick;
  return b;
}

function setPressed(button: HTMLButtonElement, pressed: boolean): void {
  button.classList.toggle("active", pressed);
  button.setAttribute("aria-pressed", String(pressed));
}

function selectionIsMatch(
  view: EditorView,
  query: SearchQuery,
  from: number,
  to: number,
): boolean {
  if (from === to || !query.valid) return false;
  const it = query.getCursor(view.state, from, to) as Iterator<{
    from: number;
    to: number;
  }>;
  for (let r = it.next(); !r.done; r = it.next()) {
    if (r.value.from === from && r.value.to === to) return true;
  }
  return false;
}

const REPLACE_ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  r: "\r",
  t: "\t",
  "\\": "\\",
};

function keepDoubleSpace(input: HTMLInputElement, event: InputEvent): void {
  if (event.inputType !== "insertText" || event.data !== ". ") return;
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? start;
  const space = start === end ? start - 1 : start;
  if (end - space !== 1 || input.value[space] !== " ") return;
  event.preventDefault();
  input.setRangeText(" ", end, end, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function literalField(input: HTMLInputElement): HTMLInputElement {
  input.className = "cm-vs-input";
  input.dir = "auto";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("autocorrect", "off");
  input.setAttribute("autocapitalize", "off");
  input.addEventListener("beforeinput", (event) => keepDoubleSpace(input, event));
  return input;
}

function firstMatchFrom(state: EditorState, query: SearchQuery, from: number): SelectionRange | null {
  for (const start of [from, 0]) {
    const cursor = query.getCursor(state, start);
    for (let next = cursor.next(); !next.done; next = cursor.next()) {
      if (next.value.to > next.value.from) return EditorSelection.range(next.value.from, next.value.to);
    }
  }
  return null;
}

function replacementText(query: SearchQuery): string {
  if (query.literal) return query.replace;
  return query.replace.replace(
    /\\([nrt\\])/g,
    (escape, ch: string) => REPLACE_ESCAPES[ch] ?? escape,
  );
}

function countSearchMatches(
  view: EditorView,
  query: SearchQuery,
): { total: number; cur: number } | null {
  const sel = view.state.selection.main;
  let total = 0;
  let cur = 0;
  try {
    const it = query.getCursor(view.state) as Iterator<{
      from: number;
      to: number;
    }>;
    let r = it.next();
    while (!r.done && total < 2000) {
      total++;
      if (r.value.from === sel.from && r.value.to === sel.to) cur = total;
      r = it.next();
    }
  } catch {
    return null;
  }
  return { total, cur };
}

function createSearchPanel(view: EditorView, t: EditorTranslator): Panel {
  const q0 = getSearchQuery(view.state);
  let caseSensitive = q0.caseSensitive;
  let wholeWord = q0.wholeWord;
  let regexp = q0.regexp;
  let preserveCaseOn = false;
  let expanded = false;

  const wrap = document.createElement("div");
  wrap.className = "cm-vs-search";
  wrap.setAttribute("role", "search");
  wrap.setAttribute("aria-label", t("search.panel"));
  const replaceRowId = `cm-vs-replace-${++nextPanelId}`;

  const expandBtn = btn(ICON_PATHS.chevronRight, t("search.toggleReplace"), () => {
    expanded = !expanded;
    replaceRow.style.display = expanded ? "flex" : "none";
    expandBtn.replaceChildren(
      icon(expanded ? ICON_PATHS.chevronDown : ICON_PATHS.chevronRight),
    );
    expandBtn.setAttribute("aria-expanded", String(expanded));
    if (expanded) replaceInput.focus({ preventScroll: true });
  });
  expandBtn.classList.add("cm-vs-expand");
  expandBtn.setAttribute("aria-controls", replaceRowId);
  expandBtn.setAttribute("aria-expanded", "false");

  const findInput = literalField(document.createElement("input"));
  findInput.placeholder = t("search.find");
  findInput.setAttribute("aria-label", t("search.find"));
  findInput.setAttribute("main-field", "true");
  findInput.value = q0.search;

  const caseBtn = btn("Aa", t("search.matchCase"), () => {
    caseSensitive = !caseSensitive;
    setPressed(caseBtn, caseSensitive);
    seek();
  });
  setPressed(caseBtn, caseSensitive);
  const wordBtn = btn("ab", t("search.matchWholeWord"), () => {
    wholeWord = !wholeWord;
    setPressed(wordBtn, wholeWord);
    seek();
  });
  setPressed(wordBtn, wholeWord);
  wordBtn.style.textDecoration = "underline";
  const reBtn = btn(".*", t("search.useRegex"), () => {
    regexp = !regexp;
    setPressed(reBtn, regexp);
    seek();
  });
  setPressed(reBtn, regexp);

  const count = document.createElement("span");
  count.className = "cm-vs-count";
  count.setAttribute("role", "status");
  count.setAttribute("aria-live", "polite");
  count.setAttribute("aria-atomic", "true");

  const prevBtn = btn(ICON_PATHS.up, t("search.previousMatch"), () => {
    findPrevious(view);
    refresh();
  });
  const nextBtn = btn(ICON_PATHS.down, t("search.nextMatch"), () => {
    findNext(view);
    refresh();
  });
  const selAllBtn = btn(ICON_PATHS.selectAll, t("search.selectAllMatches"), () => selectMatches(view));
  const closeBtn = btn(ICON_PATHS.close, t("search.close"), () => closeSearchPanel(view));

  const findRow = document.createElement("div");
  findRow.className = "cm-vs-row";
  const findBox = document.createElement("div");
  findBox.className = "cm-vs-box";
  const findGlyph = icon(ICON_PATHS.search);
  findGlyph.classList.add("cm-vs-lead");
  findBox.append(findGlyph, findInput, caseBtn, wordBtn, reBtn);
  findRow.append(findBox, count, prevBtn, nextBtn, selAllBtn, closeBtn);

  const replaceInput = literalField(document.createElement("input"));
  replaceInput.placeholder = t("search.replace");
  replaceInput.setAttribute("aria-label", t("search.replace"));
  replaceInput.value = q0.replace;
  const replaceRow = document.createElement("div");
  replaceRow.id = replaceRowId;
  replaceRow.className = "cm-vs-row";
  replaceRow.style.display = "none";
  const preserveBtn = btn("AB", t("search.preserveCase"), () => {
    preserveCaseOn = !preserveCaseOn;
    setPressed(preserveBtn, preserveCaseOn);
  });
  setPressed(preserveBtn, preserveCaseOn);
  const replaceBox = document.createElement("div");
  replaceBox.className = "cm-vs-box";
  replaceBox.append(replaceInput, preserveBtn);

  const doReplaceNext = () => {
    if (preserveCaseOn && !regexp) {
      const q = getSearchQuery(view.state);
      const sel = view.state.selection.main;
      if (selectionIsMatch(view, q, sel.from, sel.to)) {
        const matched = view.state.sliceDoc(sel.from, sel.to);
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: preserveCase(matched, replacementText(q)) } });
      }
      findNext(view);
    } else {
      replaceNext(view);
    }
    refresh();
  };
  const doReplaceAll = () => {
    if (preserveCaseOn && !regexp) {
      const q = getSearchQuery(view.state);
      if (q.search && q.valid) {
        const changes: { from: number; to: number; insert: string }[] = [];
        try {
          const it = q.getCursor(view.state) as Iterator<{ from: number; to: number }>;
          let r = it.next();
          while (!r.done) {
            const matched = view.state.sliceDoc(r.value.from, r.value.to);
            changes.push({ from: r.value.from, to: r.value.to, insert: preserveCase(matched, replacementText(q)) });
            r = it.next();
          }
        } catch {
          /* invalid query */
        }
        if (changes.length) view.dispatch({ changes });
      }
    } else {
      replaceAll(view);
    }
    refresh();
  };

  const replaceBtn = btn(t("search.replaceAction"), t("search.replaceNext"), doReplaceNext);
  const replaceAllBtn = btn(t("search.replaceAllAction"), t("search.replaceAll"), doReplaceAll);
  replaceRow.append(replaceBox, replaceBtn, replaceAllBtn);

  const rows = document.createElement("div");
  rows.className = "cm-vs-rows";
  rows.append(findRow, replaceRow);
  wrap.append(expandBtn, rows);

  const panelAction = panelKeyAction(isApplePlatform());
  wrap.addEventListener("keydown", (e) => {
    const action = panelAction(e);
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if (action === "case") caseBtn.click();
    else if (action === "word") wordBtn.click();
    else if (action === "regex") reBtn.click();
    else if (action === "preserve") preserveBtn.click();
    else if (action === "selectAll") selectMatches(view);
    else if (action === "replaceOne") doReplaceNext();
    else doReplaceAll();
  });

  function commit() {
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          search: findInput.value,
          replace: replaceInput.value,
          caseSensitive,
          wholeWord,
          regexp,
        }),
      ),
    });
    refresh();
  }

  function seek() {
    commit();
    const query = getSearchQuery(view.state);
    if (!query.search || !query.valid) return;
    const match = firstMatchFrom(view.state, query, view.state.selection.main.from);
    if (!match) return;
    view.dispatch({ selection: match, effects: scrollToMatch(match, view), userEvent: "select.search" });
  }

  function refresh() {
    const q = getSearchQuery(view.state);
    if (!q.search || !q.valid) {
      count.textContent = q.search && !q.valid ? t("search.invalid") : "";
      return;
    }
    const tally = countSearchMatches(view, q);
    if (!tally) {
      count.textContent = "";
      return;
    }
    const { total, cur } = tally;
    const capped = total >= 2000 ? "2000+" : String(total);
    if (total === 0) {
      count.textContent = t("search.noResults");
    } else if (cur > 0) {
      count.textContent = t("search.matchPosition", {
        current: cur,
        total: capped,
      });
    } else {
      count.textContent = t("search.matchCount", { count: total, total: capped });
    }
  }

  findInput.addEventListener("input", seek);
  replaceInput.addEventListener("input", commit);
  findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) findPrevious(view);
      else findNext(view);
      refresh();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
    }
  });
  replaceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (isApplePlatform() ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      doReplaceAll();
    } else if (e.key === "Enter") {
      e.preventDefault();
      doReplaceNext();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearchPanel(view);
    }
  });

  return {
    dom: wrap,
    top: true,
    mount() {
      findInput.focus({ preventScroll: true });
      findInput.select();
      refresh();
    },
    update(u) {
      const queried = u.transactions.some((t) => t.effects.some((e) => e.is(setSearchQuery)));
      if (queried) {
        const search = getSearchQuery(u.state).search;
        if (search !== findInput.value) findInput.value = search;
      }
      if (u.docChanged || u.selectionSet || queried) refresh();
    },
  };
}

// EditorView.theme (not baseTheme) so the z-index override beats CodeMirror's
// default `.cm-panels` stacking, keeping the widget below app modals (z-80).
const searchTheme = EditorView.theme({
  ".cm-panels.cm-panels-top": {
    position: "absolute",
    top: "0",
    left: "0",
    right: "0",
    border: "none",
    borderBottom: "none",
    backgroundColor: "transparent",
    zIndex: "20",
    pointerEvents: "none",
  },
  ".cm-vs-search": {
    position: "relative",
    pointerEvents: "auto",
    display: "flex",
    alignItems: "flex-start",
    gap: "4px",
    marginLeft: "auto",
    width: "fit-content",
    maxWidth: "min(34rem, calc(100% - 12px))",
    padding: "6px",
    borderRadius: "0.5rem",
    border: "1px solid var(--border, rgba(128,128,128,0.3))",
    background: "var(--popover, #fff)",
    color: "var(--popover-foreground, inherit)",
    boxShadow:
      "0 20px 25px -5px oklch(0 0 0 / 0.1), 0 8px 10px -6px oklch(0 0 0 / 0.1)",
    font: "12px system-ui, sans-serif",
  },
  ".cm-vs-rows": {
    display: "flex",
    flex: "1 1 auto",
    minWidth: "0",
    flexDirection: "column",
    gap: "4px",
  },
  ".cm-vs-expand": {
    alignSelf: "flex-start",
    width: "20px",
    minWidth: "20px",
    height: "28px",
    color: "var(--muted-foreground, #888)",
  },
  ".cm-vs-row": {
    display: "flex",
    alignItems: "center",
    gap: "4px",
    margin: "0",
    minWidth: "0",
  },
  ".cm-vs-box": {
    display: "flex",
    flex: "1 1 auto",
    minWidth: "0",
    alignItems: "center",
    gap: "2px",
    paddingLeft: "6px",
    borderRadius: "0.375rem",
    border: "1px solid var(--border, rgba(128,128,128,0.3))",
    background: "var(--background, #000)",
  },
  ".cm-vs-lead": {
    width: "14px",
    height: "14px",
    flexShrink: "0",
    color: "var(--muted-foreground, #888)",
  },
  ".cm-vs-icon": { width: "14px", height: "14px" },
  ".cm-vs-input": {
    flex: "1 1 auto",
    width: "11rem",
    minWidth: "3.5rem",
    maxWidth: "40vw",
    height: "28px",
    border: "none",
    outline: "none",
    borderRadius: "0.25rem",
    background: "transparent",
    color: "inherit",
    padding: "0 4px",
    font: "12px system-ui, sans-serif",
  },
  ".cm-vs-input::placeholder": { color: "var(--muted-foreground, #999)" },
  ".cm-vs-input:focus": { outline: "none" },
  ".cm-vs-input:focus-visible": { outline: "none" },
  ".cm-vs-box:focus-within": {
    borderColor: "var(--ring, #2563eb)",
  },
  ".cm-vs-btn": {
    flexShrink: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "28px",
    height: "28px",
    padding: "0 6px",
    border: "none",
    borderRadius: "0.375rem",
    background: "transparent",
    color: "var(--muted-foreground, #666)",
    cursor: "pointer",
    font: "11px system-ui, sans-serif",
  },
  ".cm-vs-btn:hover": {
    background: "var(--accent, rgba(128,128,128,0.15))",
    color: "var(--accent-foreground, #111)",
  },
  ".cm-vs-btn:focus-visible": {
    background: "color-mix(in srgb, var(--ring, #2563eb) 12%, transparent)",
  },
  ".cm-vs-btn.active": {
    background: "color-mix(in srgb, var(--primary, #2563eb) 20%, transparent)",
    color: "var(--foreground, #111)",
  },
  ".cm-vs-count": {
    flexShrink: "0",
    minWidth: "3.25rem",
    padding: "0 4px",
    color: "var(--muted-foreground, #888)",
    fontSize: "0.6875rem",
    fontVariantNumeric: "tabular-nums",
    textAlign: "center",
    whiteSpace: "nowrap",
  },
});

const panelBorderOverride = EditorView.baseTheme({
  "&light .cm-panels-top": { borderBottom: "none" },
  "&dark .cm-panels-top": { borderBottom: "none" },
});

type PanelKeyAction = "case" | "word" | "regex" | "preserve" | "selectAll" | "replaceOne" | "replaceAll";

const TOGGLE_CODES: Readonly<Record<string, PanelKeyAction>> = {
  KeyC: "case",
  KeyW: "word",
  KeyR: "regex",
  KeyP: "preserve",
};

function isApplePlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

function panelKeyAction(mac: boolean): (event: KeyboardEvent) => PanelKeyAction | null {
  return (event) => {
    const primary = mac ? event.metaKey : event.ctrlKey;
    const other = mac ? event.ctrlKey : event.metaKey;
    if (other) return null;
    if (event.key === "Enter" && event.altKey) return primary ? "replaceAll" : "selectAll";
    if (event.code === "Digit1" && primary && event.shiftKey && !event.altKey) return "replaceOne";
    if (event.shiftKey || !event.altKey || primary !== mac) return null;
    const action = TOGGLE_CODES[event.code] ?? null;
    return mac && action === "preserve" ? null : action;
  };
}

export const openReplacePanel: Command = (view) => {
  openSearchPanel(view);
  const toggle = view.dom.querySelector<HTMLButtonElement>(".cm-vs-search .cm-vs-expand");
  if (toggle?.getAttribute("aria-expanded") === "false") toggle.click();
  return true;
};

export function scrollToMatch(range: SelectionRange, view: EditorView) {
  return EditorView.scrollIntoView(range, { y: rangeIsInView(view, range) ? "nearest" : "center" });
}

export function vscodeSearch(t: EditorTranslator) {
  return [
    search({ top: true, scrollToMatch, createPanel: (view) => createSearchPanel(view, t) }),
    searchTheme,
    panelBorderOverride,
  ];
}
