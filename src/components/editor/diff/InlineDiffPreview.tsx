import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { getChunks, unifiedMergeView } from "@codemirror/merge";
import { deletedLineDirection, scrollEditorPositionLocally } from "@oleafly/editor";
import { editorTheme } from "../cm/theme";
import { languageForPath } from "../cm/languages";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settings";
import { MERGE_DIFF_CONFIG } from "./diff-config";
import { COLLAPSE_UNCHANGED, OPAQUE_GUTTER, unchangedLinesPhrase } from "./merge-views";

const MAX = 400_000;

const FIT_CONTENT = "max-h-96 min-h-24";
const CHANGE_CONTEXT = 36;

function onlyAddsOrRemoves(oldText: string, newText: string): boolean {
  const shorter = Math.min(oldText.length, newText.length);
  let start = 0;
  while (start < shorter && oldText.charCodeAt(start) === newText.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < shorter - start &&
    oldText.charCodeAt(oldText.length - 1 - end) === newText.charCodeAt(newText.length - 1 - end)
  ) end++;
  return start + end === shorter;
}

export function InlineDiffPreview({
  path,
  oldText,
  newText,
  className,
  scrollToLine,
  ariaLabel,
}: Readonly<{
  path: string;
  oldText: string;
  newText: string;
  className?: string;
  scrollToLine?: number;
  ariaLabel?: string;
}>) {
  const hostRef = useRef<HTMLDivElement>(null);
  const wrap = useSettingsStore((state) => state.editorLineWrap);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.innerHTML = "";
    if (oldText.length > MAX || newText.length > MAX) {
      const note = document.createElement("div");
      note.className = "px-3 py-2 text-[0.6875rem] text-muted-foreground";
      note.textContent = i18n.t(($) => $.editor.diff.previewTooLarge);
      host.appendChild(note);
      return;
    }
    const lang = languageForPath(path);
    const view = new EditorView({
      doc: newText,
      extensions: [
        unifiedMergeView({
          original: oldText,
          mergeControls: false,
          highlightChanges: !onlyAddsOrRemoves(oldText, newText),
          diffConfig: MERGE_DIFF_CONFIG,
          collapseUnchanged: COLLAPSE_UNCHANGED,
        }),
        deletedLineDirection,
        lineNumbers(),
        editorTheme(),
        unchangedLinesPhrase(),
        ...(lang ? [lang] : []),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        wrap ? EditorView.lineWrapping : OPAQUE_GUTTER,
        EditorView.theme({
          "&": { flex: "1 1 auto", minHeight: "0", fontSize: "0.75rem" },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "var(--cm-font-family, ui-monospace, monospace)",
            lineHeight: "1.5",
          },
          ".cm-content": { padding: "6px 0" },
          ".cm-line": { padding: "0 10px" },
          ".cm-deletedChunk": { paddingLeft: "10px" },
          ".cm-deletedLine[dir=rtl]": { paddingRight: "10px" },
          ".cm-gutters": { paddingRight: "4px" },
        }),
      ],
      parent: host,
    });
    if (ariaLabel) {
      view.scrollDOM.tabIndex = 0;
      view.scrollDOM.setAttribute("aria-label", ariaLabel);
    }

    const scrollToChange = () => {
      const first = getChunks(view.state)?.chunks[0];
      if (first) {
        const block = view.lineBlockAt(Math.min(first.fromB, view.state.doc.length));
        view.scrollDOM.scrollTop = Math.max(0, view.documentPadding.top + block.top - CHANGE_CONTEXT);
        const words = view.contentDOM.querySelector(".cm-deletedText, .cm-changedText");
        if (!words) return;
        const below = words.getBoundingClientRect().bottom - view.scrollDOM.getBoundingClientRect().bottom;
        if (below > 0) view.scrollDOM.scrollTop += below + CHANGE_CONTEXT;
        return;
      }
      if (scrollToLine == null || scrollToLine < 1) return;
      scrollEditorPositionLocally(view, view.state.doc.line(Math.min(scrollToLine, view.state.doc.lines)).from);
    };

    let frame = 0;
    view.requestMeasure({
      read: () => null,
      write: () => {
        frame = requestAnimationFrame(() => {
          scrollToChange();
          frame = requestAnimationFrame(scrollToChange);
        });
      },
    });

    return () => {
      cancelAnimationFrame(frame);
      view.destroy();
      host.innerHTML = "";
    };
  }, [path, oldText, newText, scrollToLine, ariaLabel, wrap]);

  return (
    <div
      ref={hostRef}
      className={cn("flex w-full select-text flex-col overflow-hidden", className ?? FIT_CONTENT)}
    />
  );
}
