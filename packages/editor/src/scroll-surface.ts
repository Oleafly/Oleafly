import { forceParsing, syntaxTreeAvailable } from "@codemirror/language";
import { type Extension, StateEffect } from "@codemirror/state";
import { type BlockInfo, BlockType, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import {
  attachOverlayScrollbar,
  NATIVE_SCROLLBAR_HIDDEN_CLASS,
  type OverlayScrollbarHandle,
} from "./overlay-scrollbar";
import { editorColor } from "./color-roles";

const nativeScrollbarHidden = EditorView.baseTheme({
  [`.cm-scroller.${NATIVE_SCROLLBAR_HIDDEN_CLASS}`]: {
    scrollbarWidth: "none",
  },
  [`.cm-scroller.${NATIVE_SCROLLBAR_HIDDEN_CLASS}::-webkit-scrollbar`]: {
    display: "none",
    width: "0",
    height: "0",
  },
});

const overlayScrollbarPlugin = ViewPlugin.fromClass(
  class {
    private readonly handle: OverlayScrollbarHandle;

    constructor(view: EditorView) {
      this.handle = attachOverlayScrollbar({
        scroller: view.scrollDOM,
        host: view.dom,
        axes: ["y", "x"],
        observe: [view.contentDOM],
      });
    }

    update(update: ViewUpdate) {
      if (update.geometryChanged || update.heightChanged || update.viewportChanged) {
        this.handle.update();
      }
    }

    destroy() {
      this.handle.destroy();
    }
  },
);

export function editorOverlayScrollbars(): Extension {
  return [nativeScrollbarHidden, overlayScrollbarPlugin];
}

export function textBlock(block: BlockInfo): BlockInfo {
  return Array.isArray(block.type) ? (block.type.find(({ type }) => type === BlockType.Text) ?? block) : block;
}

export const END_ROOM = "--cm-end-room";
export const endRoomChanged = StateEffect.define<null>();
export const minimapRoomChanged = StateEffect.define<null>();
const END_ROOM_PX = 36;

const endRoomTheme = EditorView.baseTheme({
  ".cm-scroller::after": {
    content: '""',
    flex: "none",
    position: "sticky",
    top: "0",
    right: "0",
    zIndex: "199",
    width: `var(${END_ROOM}, 0px)`,
    height: "100%",
    backgroundColor: editorColor("background"),
  },
});

export function editorEndRoomPx(view: EditorView): number {
  const raw = view.dom.style.getPropertyValue(END_ROOM).trim();
  if (!raw) return 0;
  if (raw.endsWith("px")) {
    const px = Number.parseFloat(raw);
    return Number.isFinite(px) && px > 0 ? Math.ceil(px) : 0;
  }
  if (raw.endsWith("rem")) {
    const value = Number.parseFloat(raw);
    const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    if (Number.isFinite(value) && value > 0 && Number.isFinite(root) && root > 0) {
      return Math.ceil(value * root);
    }
  }
  return END_ROOM_PX;
}

const endRoomMargin = EditorView.scrollMargins.of((view) => ({ right: editorEndRoomPx(view) }));

export function editorEndRoom(): Extension {
  return [endRoomTheme, endRoomMargin];
}

export function setEditorEndRoom(view: EditorView, room: string | null): void {
  const current = view.dom.style.getPropertyValue(END_ROOM);
  if ((room ?? "") === current) return;
  if (room) view.dom.style.setProperty(END_ROOM, room);
  else view.dom.style.removeProperty(END_ROOM);
  if (typeof view.dispatch === "function") view.dispatch({ effects: endRoomChanged.of(null) });
  view.requestMeasure();
}

export const FULL_PARSE_SLICE_MS = 4;
export const FULL_PARSE_PAUSE_MS = 12;
export const FULL_PARSE_MAX_LENGTH = 3_000_000;

const fullParsePlugin = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly view: EditorView) {
      this.schedule();
    }

    update(update: ViewUpdate) {
      if (update.docChanged) this.schedule();
    }

    destroy() {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
    }

    private complete(): boolean {
      const { state } = this.view;
      return state.doc.length > FULL_PARSE_MAX_LENGTH || syntaxTreeAvailable(state, state.doc.length);
    }

    private schedule() {
      if (this.timer !== null || this.complete()) return;
      this.timer = setTimeout(this.step, FULL_PARSE_PAUSE_MS);
    }

    private readonly step = () => {
      this.timer = null;
      if (this.complete()) return;
      forceParsing(this.view, this.view.state.doc.length, FULL_PARSE_SLICE_MS);
      this.schedule();
    };
  },
);

export function backgroundFullParse(): Extension {
  return fullParsePlugin;
}
