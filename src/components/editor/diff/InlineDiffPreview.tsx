import { useEffect, useRef } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { type DiffConfig, getChunks, unifiedMergeView } from "@codemirror/merge";
import { scrollEditorPositionLocally } from "@oleafly/editor";
import { editorTheme } from "../cm/theme";
import { languageForPath } from "../cm/languages";
import { i18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { MERGE_DIFF_CONFIG } from "./diff-config";

const MAX = 400_000;

export interface DiffSetup {
  diffConfig: DiffConfig;
  extension: Extension;
  mounted(view: EditorView | null): void;
}

export function InlineDiffPreview({
  path,
  oldText,
  newText,
  className,
  scrollToLine,
  ariaLabel,
  setup,
}: Readonly<{
  path: string;
  oldText: string;
  newText: string;
  className?: string;
  scrollToLine?: number;
  ariaLabel?: string;
  setup?: DiffSetup;
}>) {
  const hostRef = useRef<HTMLDivElement>(null);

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
    // Height must live on the EditorView so .cm-scroller is the scroll container.
    // If the host grows with the full doc and a parent overflows, scrollIntoView is a no-op.
    const view = new EditorView({
      doc: newText,
      extensions: [
        unifiedMergeView({ original: oldText, mergeControls: false, diffConfig: setup?.diffConfig ?? MERGE_DIFF_CONFIG }),
        setup?.extension ?? [],
        lineNumbers(),
        editorTheme(),
        ...(lang ? [lang] : []),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        EditorView.theme({
          "&": { height: "100%", fontSize: "0.75rem" },
          ".cm-scroller": {
            overflow: "auto",
            fontFamily: "var(--cm-font-family, ui-monospace, monospace)",
            lineHeight: "1.5",
          },
          ".cm-content": { padding: "6px 0" },
          ".cm-line": { padding: "0 10px" },
          ".cm-deletedChunk": { paddingLeft: "10px" },
          ".cm-gutters": { paddingRight: "4px" },
        }),
      ],
      parent: host,
    });
    if (ariaLabel) {
      view.scrollDOM.tabIndex = 0;
      view.scrollDOM.setAttribute("aria-label", ariaLabel);
    }
    setup?.mounted(view);

    const scrollToChange = () => {
      const chunks = getChunks(view.state)?.chunks;
      let pos: number | null = null;
      if (chunks && chunks.length > 0) {
        pos = chunks[0].fromB;
      } else if (scrollToLine != null && scrollToLine >= 1) {
        const n = Math.min(scrollToLine, view.state.doc.lines);
        pos = view.state.doc.line(n).from;
      }
      if (pos == null) return;
      const max = view.state.doc.length;
      const target = Math.min(Math.max(0, pos), max);
      scrollEditorPositionLocally(view, target);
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
      setup?.mounted(null);
      view.destroy();
      host.innerHTML = "";
    };
  }, [path, oldText, newText, scrollToLine, ariaLabel, setup]);

  return (
    <div
      ref={hostRef}
      className={cn("h-64 min-h-[12rem] w-full select-text overflow-hidden", className)}
    />
  );
}
