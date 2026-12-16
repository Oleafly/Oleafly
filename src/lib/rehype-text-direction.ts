import { firstStrongDirection, type TextDirection } from "@oleafly/latex/text-direction";

interface TreeNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TreeNode[];
}

const DIRECTED = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "th", "td"]);

function directionOf(node: TreeNode): TextDirection | null {
  if (node.type === "text") return firstStrongDirection(node.value ?? "");
  if (node.tagName === "code") return null;
  for (const child of node.children ?? []) {
    const direction = directionOf(child);
    if (direction) return direction;
  }
  return null;
}

function setDirections(parent: TreeNode, inherited: TextDirection): void {
  for (const node of parent.children ?? []) {
    let direction = inherited;
    if (DIRECTED.has(node.tagName ?? "")) {
      direction = directionOf(node) ?? inherited;
      if (direction !== inherited) node.properties = { ...node.properties, dir: direction };
    }
    setDirections(node, direction);
  }
}

export function rehypeTextDirection() {
  return (tree: TreeNode) => setDirections(tree, "ltr");
}
