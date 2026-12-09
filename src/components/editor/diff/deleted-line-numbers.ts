import type { Extension } from "@codemirror/state";
import { type BlockInfo, type EditorView, GutterMarker, gutterWidgetClass, lineNumberWidgetMarker } from "@codemirror/view";
import { getChunks, getOriginalDoc, mergeViewSiblings } from "@codemirror/merge";
import { DELETED_NUMBER } from "./number-cells";

interface DeletedLines {
  first: number;
  count: number;
}

function deletedLinesAt(view: EditorView, block: BlockInfo): DeletedLines | null {
  if (mergeViewSiblings(view)) return null;
  const chunk = getChunks(view.state)?.chunks.find((entry) => entry.fromB === block.from && entry.fromA < entry.toA);
  if (!chunk) return null;
  const original = getOriginalDoc(view.state);
  const first = original.lineAt(chunk.fromA).number;
  return { first, count: original.lineAt(chunk.endA).number - first + 1 };
}

function deletedChunkAt(view: EditorView, at: number): HTMLElement | null {
  for (const chunk of view.contentDOM.querySelectorAll<HTMLElement>(".cm-deletedChunk")) {
    if (view.posAtDOM(chunk) === at) return chunk;
  }
  return null;
}

const placements = new WeakMap<Node, ResizeObserver>();

class DeletedLineNumbers extends GutterMarker {
  constructor(
    readonly lines: DeletedLines,
    readonly at: number,
  ) {
    super();
  }

  eq(other: GutterMarker): boolean {
    return (
      other instanceof DeletedLineNumbers &&
      other.at === this.at &&
      other.lines.first === this.lines.first &&
      other.lines.count === this.lines.count
    );
  }

  toDOM(view: EditorView): Node {
    const column = document.createElement("div");
    column.className = "relative h-full";
    column.style.minWidth = `${String(this.lines.first + this.lines.count - 1).length}ch`;
    const cells = Array.from({ length: this.lines.count }, (_, index) => {
      const cell = column.appendChild(document.createElement("div"));
      cell.className = "absolute inset-x-0";
      cell.style.top = `${index * view.defaultLineHeight}px`;
      cell.textContent = String(this.lines.first + index);
      return cell;
    });
    let watched: HTMLElement | null = null;
    const place = () =>
      view.requestMeasure({
        read: () => {
          const chunk = deletedChunkAt(view, this.at);
          if (!chunk) return null;
          const top = chunk.getBoundingClientRect().top;
          const lines = [...chunk.querySelectorAll(".cm-deletedLine")].map((line) => line.getBoundingClientRect().top - top);
          return { chunk, lines };
        },
        write: (measured) => {
          if (!measured) return;
          measured.lines.forEach((top, index) => {
            if (cells[index]) cells[index].style.top = `${top}px`;
          });
          if (measured.chunk !== watched) {
            watched = measured.chunk;
            observer?.disconnect();
            observer?.observe(watched);
          }
        },
      });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (observer) placements.set(column, observer);
    place();
    return column;
  }

  destroy(dom: Node): void {
    placements.get(dom)?.disconnect();
    placements.delete(dom);
  }
}

export const deletedLineNumbers: Extension = [
  lineNumberWidgetMarker.of((view, _widget, block) => {
    const lines = deletedLinesAt(view, block);
    return lines ? new DeletedLineNumbers(lines, block.from) : null;
  }),
  gutterWidgetClass.of((view, _widget, block) => (deletedLinesAt(view, block) ? DELETED_NUMBER : null)),
];
