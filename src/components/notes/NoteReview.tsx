import type { Editor } from "@tiptap/core";
import { type RefObject, useLayoutEffect } from "react";
import {
  acceptActive,
  acceptAll,
  moveReview,
  rejectActive,
  rejectAll,
  type ReviewSummary,
  undoReject,
} from "./note-suggestions";
import { ReviewBar } from "./ReviewBar";

function shownIn(scroller: HTMLElement, editor: Editor): boolean | null {
  const active = editor.view.dom.querySelector(".note-diff-active");
  if (!active) return null;
  const view = scroller.getBoundingClientRect();
  const box = active.getBoundingClientRect();
  return box.top >= view.top && box.bottom <= view.bottom;
}

function useActiveChangeKept(editor: Editor, scrollRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    let height = scroller.clientHeight;
    let shown = shownIn(scroller, editor);
    const remember = () => {
      shown = shownIn(scroller, editor);
    };
    const observer = new ResizeObserver(() => {
      const shrank = scroller.clientHeight < height;
      height = scroller.clientHeight;
      if (shrank && shown !== null && shownIn(scroller, editor) === false) {
        editor.view.dom.querySelector(".note-diff-active")?.scrollIntoView({ block: "nearest" });
      }
      remember();
    });
    observer.observe(scroller);
    scroller.addEventListener("scroll", remember, { passive: true });
    editor.on("transaction", remember);
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", remember);
      editor.off("transaction", remember);
    };
  }, [editor, scrollRef]);
}

export function NoteReview({
  editor,
  review,
  scrollRef,
  canUndo = false,
  beforeAcceptAll,
}: Readonly<{
  editor: Editor;
  review: ReviewSummary;
  scrollRef: RefObject<HTMLElement | null>;
  canUndo?: boolean;
  beforeAcceptAll?: () => void;
}>) {
  useActiveChangeKept(editor, scrollRef);
  const settle = (run: (target: Editor) => unknown) => () => {
    run(editor);
    if (!editor.isDestroyed) editor.view.focus();
  };

  return (
    <div data-note-review className="shrink-0 px-6 pt-2">
      <ReviewBar
        count={review.count}
        index={review.index}
        onPrevious={() => moveReview(editor, -1)}
        onNext={() => moveReview(editor, 1)}
        onAccept={settle(acceptActive)}
        onReject={settle(rejectActive)}
        onAcceptAll={settle((target) => {
          beforeAcceptAll?.();
          acceptAll(target);
        })}
        onRejectAll={settle(rejectAll)}
        onUndo={canUndo ? settle(undoReject) : undefined}
      />
    </div>
  );
}
