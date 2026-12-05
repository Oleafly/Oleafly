import { ChangeSet, type EditorState, type Extension, Prec, Transaction } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { LateKeys, type PastedData, pastedData } from "./late-keys";

interface Capture {
  time: number;
  before: EditorState;
  changes: ChangeSet;
  data: PastedData;
}

const replays = new WeakSet<Event>();

function pasteEvent(data: PastedData): ClipboardEvent | null {
  if (typeof DataTransfer !== "function" || typeof ClipboardEvent !== "function") return null;
  const transfer = new DataTransfer();
  if (data.text) transfer.setData("text/plain", data.text);
  if (data.html) transfer.setData("text/html", data.html);
  const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
  const carried = event.clipboardData;
  return carried && carried.getData("text/plain") === data.text && carried.getData("text/html") === data.html ? event : null;
}

function replayPaste(view: EditorView, data: PastedData): void {
  const event = pasteEvent(data);
  if (event) {
    replays.add(event);
    view.contentDOM.dispatchEvent(event);
    if (event.defaultPrevented) return;
  }
  if (data.text) view.dispatch(view.state.replaceSelection(data.text), { userEvent: "input.paste", scrollIntoView: true });
}

class PasteOrderPlugin {
  readonly lateKeys = new LateKeys();
  private capture: Capture | null = null;

  constructor(readonly view: EditorView) {}

  update(update: ViewUpdate): void {
    if (this.capture && update.docChanged) this.capture.changes = this.capture.changes.compose(update.changes);
  }

  pasteStarted(event: ClipboardEvent): void {
    if (replays.has(event)) return;
    const data = pastedData(event.clipboardData);
    if (!data) return;
    const before = this.view.state;
    this.capture = { time: event.timeStamp, before, changes: ChangeSet.empty(before.doc.length), data };
    queueMicrotask(() => this.pasteFinished());
  }

  private pasteFinished(): void {
    const capture = this.capture;
    this.capture = null;
    if (!capture || capture.changes.empty) return;
    const after = this.view.state.doc;
    this.lateKeys.pasted(capture.time, {
      rewind: () => this.rewind(capture, after),
      replay: () => replayPaste(this.view, capture.data),
    });
  }

  private rewind(capture: Capture, after: EditorState["doc"]): boolean {
    if (this.view.state.doc !== after) return false;
    this.view.dispatch({
      changes: capture.changes.invert(capture.before.doc),
      selection: capture.before.selection,
      annotations: [Transaction.addToHistory.of(false), Transaction.userEvent.of("input.paste")],
    });
    return true;
  }

  destroy(): void {
    this.lateKeys.forget();
  }
}

const plugin = ViewPlugin.fromClass(PasteOrderPlugin, {
  eventHandlers: {
    paste(event) {
      this.pasteStarted(event);
      return false;
    },
    keydown(event) {
      this.lateKeys.keyDown(event);
      return false;
    },
    keyup(event) {
      this.lateKeys.keyUp(event);
      return false;
    },
    mousedown() {
      this.lateKeys.settle();
      return false;
    },
    blur() {
      this.lateKeys.blur();
      return false;
    },
  },
});

export function pasteOrder(): Extension {
  return Prec.highest(plugin);
}
