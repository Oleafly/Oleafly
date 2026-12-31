import { syntaxTree } from "@codemirror/language";
import type { ChangeDesc, EditorState, Text } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { Tree } from "@lezer/common";
import { loadsDocument } from "./collaboration";

const INLINE_READ_LINES = 5_000;
const READ_DELAY_MS = 250;

export interface StructureSource<T> {
  read(state: EditorState): T;
  followsTree?: boolean;
}

export class StructureReader<T> {
  structure: T;
  doc: Text;
  private tree: Tree | null;
  private changes: ChangeDesc | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly view: EditorView,
    private readonly source: StructureSource<T>,
    private readonly onLateRead: () => void,
  ) {
    const { state } = view;
    this.structure = source.read(state);
    this.doc = state.doc;
    this.tree = this.treeOf(state);
  }

  update(update: ViewUpdate): boolean {
    const treeChanged = this.treeOf(update.state) !== this.treeOf(update.startState);
    if (!update.docChanged && !treeChanged) return false;
    if (update.docChanged) this.changes = this.changes?.composeDesc(update.changes) ?? update.changes.desc;
    if (update.state.doc.lines <= INLINE_READ_LINES || loadsDocument(update)) this.read();
    else this.readSoon();
    return true;
  }

  positionThen(now: number): number {
    return this.changes?.invertedDesc.mapPos(now) ?? now;
  }

  positionNow(then: number): number {
    return this.changes?.mapPos(then, 1) ?? then;
  }

  destroy(): void {
    this.cancel();
  }

  private treeOf(state: EditorState): Tree | null {
    return this.source.followsTree ? syntaxTree(state) : null;
  }

  private cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private readSoon(): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.read();
      this.onLateRead();
    }, READ_DELAY_MS);
  }

  private read(): void {
    this.cancel();
    const { state } = this.view;
    const tree = this.treeOf(state);
    this.changes = null;
    if (this.doc === state.doc && this.tree === tree) return;
    this.doc = state.doc;
    this.tree = tree;
    this.structure = this.source.read(state);
  }
}
