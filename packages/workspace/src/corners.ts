import type { LayoutNode } from "./layout";

export function nodeShown(node: LayoutNode): boolean {
  return node.kind === "group" ? node.hidden !== true : node.children.some(nodeShown);
}

export function cornerGroup(node: LayoutNode, side: "left" | "right"): string | null {
  if (node.kind === "group") return node.hidden === true ? null : node.id;
  const shown = node.children.filter(nodeShown);
  const pick = node.direction === "row" && side === "right" ? shown.at(-1) : shown[0];
  return pick ? cornerGroup(pick, side) : null;
}
