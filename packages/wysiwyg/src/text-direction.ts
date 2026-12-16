import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { firstStrongDirection, hasRtlText, type TextDirection } from "@oleafly/latex/text-direction";

const blockDirectionKey = new PluginKey<DecorationSet>("blockDirection");
const rtlByNode = new WeakMap<ProseMirrorNode, boolean>();
const directionByNode = new WeakMap<ProseMirrorNode, TextDirection | null>();

function containsRtl(node: ProseMirrorNode): boolean {
  if (node.isText) return hasRtlText(node.text ?? "");
  const known = rtlByNode.get(node);
  if (known !== undefined) return known;
  const found = node.children.some(containsRtl);
  rtlByNode.set(node, found);
  return found;
}

function readDirection(node: ProseMirrorNode): TextDirection | null {
  if (node.type.spec.code) return null;
  for (const child of node.children) {
    const direction = child.isText
      ? !child.marks.some((mark) => mark.type.spec.code) && firstStrongDirection(child.text ?? "")
      : directionOf(child);
    if (direction) return direction;
  }
  return null;
}

function directionOf(node: ProseMirrorNode): TextDirection | null {
  const known = directionByNode.get(node);
  if (known !== undefined) return known;
  const direction = readDirection(node);
  directionByNode.set(node, direction);
  return direction;
}

function collect(parent: ProseMirrorNode, start: number, inherited: TextDirection, found: Decoration[]): void {
  let above = inherited;
  parent.forEach((node, offset) => {
    if (!node.isBlock || node.isAtom || node.type.spec.code) return;
    const from = start + offset;
    if (node.type.spec.tableRole) {
      collect(node, from + 1, inherited, found);
      return;
    }
    above = directionOf(node) ?? above;
    if (above !== inherited) found.push(Decoration.node(from, from + node.nodeSize, { dir: above }));
    if (!node.isTextblock) collect(node, from + 1, above, found);
  });
}

function blockDirections(doc: ProseMirrorNode): DecorationSet {
  if (!containsRtl(doc)) return DecorationSet.empty;
  const found: Decoration[] = [];
  collect(doc, 0, "ltr", found);
  return DecorationSet.create(doc, found);
}

export const BlockDirection = Extension.create({
  name: "blockDirection",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockDirectionKey,
        state: {
          init: (_config, state) => blockDirections(state.doc),
          apply: (transaction, before) => (transaction.docChanged ? blockDirections(transaction.doc) : before),
        },
        props: { decorations: (state) => blockDirectionKey.getState(state) },
      }),
    ];
  },
});
