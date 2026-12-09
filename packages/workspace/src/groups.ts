import type { GroupNode, LayoutNode } from "./layout";

export const FIRST_GROUP = "g1";

export function groupsOf(node: LayoutNode): GroupNode[] {
  if (node.kind === "group") return [node];
  return node.children.flatMap(groupsOf);
}

export function activeViews(node: LayoutNode): string[] {
  return groupsOf(node).flatMap((group) => (group.active === null ? [] : [group.active]));
}

export function groupHolding(node: LayoutNode, viewId: string): string | null {
  return groupsOf(node).find((group) => group.views.includes(viewId))?.id ?? null;
}
