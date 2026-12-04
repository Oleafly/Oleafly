import { LateKeys, type PastedData, pastedData } from "@oleafly/editor/late-keys";
import { Extension } from "@tiptap/core";
import { type EditorState, Plugin, PluginKey, Selection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

const pasteOrderKey = new PluginKey("pasteOrder");

function restore(view: EditorView, before: EditorState): void {
  const after = view.state.doc;
  const tr = view.state.tr;
  const start = after.content.findDiffStart(before.doc.content);
  if (start !== null) {
    const end = after.content.findDiffEnd(before.doc.content);
    let endAfter = end?.a ?? start;
    let endBefore = end?.b ?? start;
    const overlap = start - Math.min(endAfter, endBefore);
    if (overlap > 0) {
      endAfter += overlap;
      endBefore += overlap;
    }
    tr.replace(start, endAfter, before.doc.slice(start, endBefore));
  }
  tr.setSelection(Selection.fromJSON(tr.doc, before.selection.toJSON()));
  view.dispatch(tr.setMeta("addToHistory", false).setMeta("uiEvent", "paste"));
}

function replay(view: EditorView, data: PastedData): void {
  if (data.html) view.pasteHTML(data.html);
  else view.pasteText(data.text);
}

function watchPaste(lateKeys: LateKeys, view: EditorView, event: ClipboardEvent): void {
  const data = pastedData(event.clipboardData);
  if (!data) return;
  const before = view.state;
  const time = event.timeStamp;
  queueMicrotask(() => {
    const after = view.state.doc;
    if (after === before.doc) return;
    lateKeys.pasted(time, {
      rewind: () => {
        if (view.isDestroyed || view.state.doc !== after) return false;
        restore(view, before);
        return true;
      },
      replay: () => {
        if (!view.isDestroyed) replay(view, data);
      },
    });
  });
}

function pasteOrderPlugin(): Plugin {
  const lateKeys = new LateKeys();
  return new Plugin({
    key: pasteOrderKey,
    view: () => ({ destroy: () => lateKeys.forget() }),
    props: {
      handleDOMEvents: {
        paste(view, event) {
          watchPaste(lateKeys, view, event);
          return false;
        },
        keydown(_view, event) {
          lateKeys.keyDown(event);
          return false;
        },
        keyup(_view, event) {
          lateKeys.keyUp(event);
          return false;
        },
        mousedown() {
          lateKeys.settle();
          return false;
        },
        blur() {
          lateKeys.blur();
          return false;
        },
      },
    },
  });
}

export const PasteOrder = Extension.create({
  name: "pasteOrder",
  priority: 1000,
  addProseMirrorPlugins() {
    return [pasteOrderPlugin()];
  },
});
