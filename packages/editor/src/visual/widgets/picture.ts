import type { EditorState, Range, Text } from "@codemirror/state";
import { Decoration, type EditorView, WidgetType } from "@codemirror/view";
import { editorMessage } from "../../messages";
import { placeSelectionInsideBlock } from "../selection";
import type { VisualPicture, VisualPorts, VisualRange } from "../types";

export const PICTURE_ENVIRONMENTS: ReadonlySet<string> = new Set(["tikzpicture", "circuitikz", "tikzcd", "pgfpicture"]);

const BLANK = /^\s*$/u;
const TRAILING = /^\s*(?:%.*)?$/u;
const ON_PAGE = /^\s*\\begin\s*\{[a-z]+\}\s*\[[^\]]*\b(?:overlay|remember picture)\b/u;
const BEGIN_DOCUMENT = /^\s*\\begin\s*\{document\}/u;
const PREAMBLE_LINES = 4000;
const preambles = new WeakMap<Text, string>();
const MAX_TRACKED_HEIGHTS = 100;
const measuredHeights = new Map<string, number>();

function rememberHeight(source: string, height: number): void {
  measuredHeights.delete(source);
  measuredHeights.set(source, height);
  while (measuredHeights.size > MAX_TRACKED_HEIGHTS) {
    const oldest = measuredHeights.keys().next().value;
    if (oldest === undefined) break;
    measuredHeights.delete(oldest);
  }
}

function preambleOf(doc: Text): string {
  const known = preambles.get(doc);
  if (known !== undefined) return known;
  const lines: string[] = [];
  let found = false;
  const iterator = doc.iterLines(1, Math.min(doc.lines, PREAMBLE_LINES) + 1);
  for (let next = iterator.next(); !next.done; next = iterator.next()) {
    if (BEGIN_DOCUMENT.test(next.value)) {
      found = true;
      break;
    }
    lines.push(next.value);
  }
  const preamble = found ? lines.join("\n") : "";
  preambles.set(doc, preamble);
  return preamble;
}

function statusLine(text: string): HTMLElement {
  const status = document.createElement("span");
  status.className = "ofl-visual-picture-status";
  status.setAttribute("role", "status");
  status.textContent = text;
  return status;
}

class PictureWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly preamble: string,
    private readonly ports: VisualPorts,
  ) {
    super();
  }

  get estimatedHeight(): number {
    return measuredHeights.get(this.source) ?? 160;
  }

  eq(other: PictureWidget): boolean {
    return other.source === this.source && other.preamble === this.preamble;
  }

  toDOM(view: EditorView): HTMLElement {
    const host = document.createElement("div");
    host.className = "ofl-visual-picture";
    host.setAttribute("contenteditable", "false");
    host.append(statusLine(editorMessage("visual.picture.drawing")));
    host.addEventListener("mouseup", (event) => {
      event.preventDefault();
      view.dispatch(placeSelectionInsideBlock(view, event));
    });
    const done = (picture: VisualPicture) => {
      if (!host.isConnected) return;
      if ("error" in picture) {
        host.replaceChildren(statusLine(editorMessage("visual.picture.failed", { error: picture.error })));
        host.dataset.state = "failed";
        view.requestMeasure();
        return;
      }
      const image = document.createElement("img");
      image.className = "ofl-visual-picture-image";
      image.alt = "";
      image.addEventListener("load", () => {
        const height = host.getBoundingClientRect().height;
        if (height > 0) rememberHeight(this.source, height);
        view.requestMeasure();
      });
      image.src = picture.url;
      host.replaceChildren(image);
      host.dataset.state = "drawn";
    };
    this.ports
      .renderPicture?.(this.source, this.preamble)
      .then(done, (error: unknown) => done({ error: error instanceof Error ? error.message : String(error) }));
    return host;
  }

  ignoreEvent(event: Event): boolean {
    return event.type !== "mouseup";
  }
}

export function createPictureDecoration(
  range: VisualRange,
  state: EditorState,
  ports: VisualPorts | null,
): Range<Decoration>[] {
  if (!ports?.renderPicture) return [];
  const { doc } = state;
  const first = doc.lineAt(range.from);
  const last = doc.lineAt(range.to);
  if (!BLANK.test(doc.sliceString(first.from, range.from)) || !TRAILING.test(doc.sliceString(range.to, last.to))) return [];
  const source = doc.sliceString(range.from, range.to);
  if (ON_PAGE.test(source)) return [];
  const widget = new PictureWidget(source, preambleOf(doc), ports);
  return [Decoration.replace({ widget, block: true }).range(first.from, last.to)];
}
