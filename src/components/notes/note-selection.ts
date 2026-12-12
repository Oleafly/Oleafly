import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode, Slice } from "@tiptap/pm/model";
import { type EditorState, NodeSelection, Plugin, PluginKey, type Selection as EditorSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { trimTrailingCharacter } from "@/lib/trim-character";
import { noteBlockName } from "./note-blocks";
import { isRemoteTransaction } from "./note-live-doc";
import { serializeNoteMarkdown } from "./note-markdown";

export const COVERED_CLASS = "note-in-selection";
export const STRAY_SELECTION = "data-note-stray-selection";
export const SELECTING = "data-note-selecting";
export const SELECTION_ROOT = "note-selection-root";
const SELECTION_ROOT_TYPES: ReadonlySet<string> = new Set(["callout", "codeBlock", "taskItem", "tableCell", "tableHeader"]);

export function selectingAttributes(state: EditorState): Record<string, string> {
  return state.selection.empty ? {} : { [SELECTING]: "" };
}

const selectionKey = new PluginKey<DecorationSet>("noteSelection");
const pickedKey = new PluginKey<EditorSelection>("notePickedSelection");

export function selectsAsWhole(node: ProseMirrorNode): boolean {
  if (node.type.name === "codeBlock") return noteBlockName(String(node.attrs.language ?? "")) !== undefined;
  return node.isAtom && !node.isText && node.type.name !== "hardBreak";
}

function selectionMarks(state: EditorState): { covered: Decoration[]; roots: Decoration[] } {
  const { selection, doc } = state;
  const covered: Decoration[] = [];
  const roots: Decoration[] = [];
  if (selection.empty) return { covered, roots };
  const ranged = !(selection instanceof NodeSelection);
  for (const { $from, $to } of selection.ranges) {
    const from = $from.pos;
    const to = $to.pos;
    doc.nodesBetween(from, to, (node, pos) => {
      const end = pos + node.nodeSize;
      if (SELECTION_ROOT_TYPES.has(node.type.name)) roots.push(Decoration.node(pos, end, { class: SELECTION_ROOT }));
      if (!selectsAsWhole(node)) return true;
      if (ranged && pos >= from && end <= to) covered.push(Decoration.node(pos, end, { class: COVERED_CLASS }));
      return false;
    });
  }
  return { covered, roots };
}

function selectionDecorations(state: EditorState): DecorationSet {
  const { covered, roots } = selectionMarks(state);
  const decorations = [...covered, ...roots];
  return decorations.length > 0 ? DecorationSet.create(state.doc, decorations) : DecorationSet.empty;
}

const SOURCE_LEAVES = new Set(["mathInline", "rawInline"]);

function leafText(node: ProseMirrorNode): string {
  if (node.type.name === "hardBreak") return "\n";
  return SOURCE_LEAVES.has(node.type.name) ? String(node.attrs.source) : "";
}

export function singleTextblock(slice: Slice): ProseMirrorNode | null {
  if (slice.openStart === 0 || slice.openStart !== slice.openEnd) return null;
  let content = slice.content;
  for (let depth = 1; depth <= slice.openStart; depth += 1) {
    const only = content.childCount === 1 ? content.firstChild : null;
    if (!only) return null;
    if (only.isTextblock) return depth === slice.openStart ? only : null;
    content = only.content;
  }
  return null;
}

export type WholeNoteText = (doc: ProseMirrorNode) => string;

export function noteClipboardText(slice: Slice, doc: ProseMirrorNode, wholeNote: WholeNoteText | null = null): string {
  const textblock = singleTextblock(slice);
  if (textblock) return textblock.textBetween(0, textblock.content.size, "\n", leafText);
  const whole = slice.openStart === 0 && slice.openEnd === 0 && slice.content.eq(doc.content);
  const copied = whole ? doc : doc.type.createAndFill(null, slice.content);
  if (!copied) return "";
  const text = whole && wholeNote ? wholeNote(copied) : serializeNoteMarkdown(copied.toJSON());
  return trimTrailingCharacter(text, "\n");
}

function insideWidget(view: EditorView, node: Node | null): boolean {
  if (!node || !view.dom.contains(node)) return true;
  const element = node instanceof Element ? node : node.parentElement;
  const widget = element?.closest('[contenteditable="false"]');
  return Boolean(widget && widget !== view.dom && view.dom.contains(widget));
}

type StraySync = (selection: Selection | null) => void;

const straySyncs = new WeakMap<Document, Set<StraySync>>();

function syncStraySelections(event: Event): void {
  const owner = event.currentTarget as Document;
  const selection = owner.getSelection();
  for (const sync of straySyncs.get(owner) ?? []) sync(selection);
}

function straySyncsOf(owner: Document): Set<StraySync> {
  let syncs = straySyncs.get(owner);
  if (!syncs) {
    syncs = new Set();
    straySyncs.set(owner, syncs);
    owner.addEventListener("selectionchange", syncStraySelections);
  }
  return syncs;
}

interface HeldSelection {
  anchorNode: Node;
  anchorOffset: number;
  focusNode: Node;
  focusOffset: number;
  picked: EditorSelection | undefined;
}

function heldIn(view: EditorView, selection: Selection): HeldSelection | null {
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  if (!anchorNode || !focusNode || !view.dom.contains(anchorNode) || !view.dom.contains(focusNode)) return null;
  return { anchorNode, anchorOffset, focusNode, focusOffset, picked: pickedKey.getState(view.state) };
}

function placeable(view: EditorView, node: Node, offset: number): boolean {
  return view.dom.contains(node) && offset <= (node instanceof CharacterData ? node.length : node.childNodes.length);
}

function holds(selection: Selection, held: HeldSelection): boolean {
  return (
    selection.anchorNode === held.anchorNode &&
    selection.anchorOffset === held.anchorOffset &&
    selection.focusNode === held.focusNode &&
    selection.focusOffset === held.focusOffset
  );
}

export function watchStraySelection(view: EditorView): { update(): void; destroy(): void } {
  const owner = view.dom.ownerDocument;
  let held: HeldSelection | null = null;
  const sync: StraySync = (selection) => {
    const stray =
      !selection?.rangeCount ||
      insideWidget(view, selection.anchorNode) ||
      insideWidget(view, selection.focusNode);
    view.dom.toggleAttribute(STRAY_SELECTION, stray);
    held = stray && selection ? heldIn(view, selection) : null;
  };
  const syncs = straySyncsOf(owner);
  syncs.add(sync);
  sync(owner.getSelection());
  return {
    update() {
      const selection = owner.getSelection();
      if (!held || !selection || holds(selection, held)) return;
      const { anchorNode, anchorOffset, focusNode, focusOffset, picked } = held;
      if (pickedKey.getState(view.state) !== picked || !placeable(view, anchorNode, anchorOffset) || !placeable(view, focusNode, focusOffset)) {
        held = null;
        return;
      }
      selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    },
    destroy() {
      syncs.delete(sync);
      if (syncs.size === 0 && straySyncs.get(owner) === syncs) {
        owner.removeEventListener("selectionchange", syncStraySelections);
        straySyncs.delete(owner);
      }
      view.dom.removeAttribute(STRAY_SELECTION);
    },
  };
}

export interface NoteSelectionOptions {
  wholeNote: WholeNoteText | null;
}

export const NoteSelection = Extension.create<NoteSelectionOptions>({
  name: "noteSelection",

  addOptions() {
    return { wholeNote: null };
  },

  addProseMirrorPlugins() {
    const { wholeNote } = this.options;
    return [
      new Plugin<DecorationSet>({
        key: selectionKey,
        state: {
          init: (_config, state) => selectionDecorations(state),
          apply: (tr, value, old, state) => {
            if (!tr.docChanged && (!tr.selectionSet || old.selection.eq(state.selection))) return value;
            return selectionDecorations(state);
          },
        },
        props: {
          attributes: selectingAttributes,
          decorations: (state) => selectionKey.getState(state),
          clipboardTextSerializer: (slice, view) => noteClipboardText(slice, view.state.doc, wholeNote),
        },
      }),
      new Plugin<EditorSelection>({
        key: pickedKey,
        state: {
          init: (_config, state) => state.selection,
          apply: (tr, picked, _old, state) => (tr.selectionSet && !isRemoteTransaction(tr) ? state.selection : picked),
        },
        view: watchStraySelection,
      }),
    ];
  },
});
