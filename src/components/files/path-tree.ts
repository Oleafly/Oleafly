export interface PathNode<N> {
  name: string;
  path: string;
  isDir: boolean;
  children: N[];
}

export type PathOrder = "foldersFirst" | "listed";

function sortFoldersFirst<N extends PathNode<N>>(nodes: N[]): void {
  nodes.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const node of nodes) sortFoldersFirst(node.children);
}

export function buildPathTree<E extends { path: string }, N extends PathNode<N>>(
  entries: readonly E[],
  isDir: (entry: E) => boolean,
  makeNode: (name: string, path: string, isDir: boolean, entry: E | null) => N,
  order: PathOrder = "foldersFirst",
): N[] {
  const roots: N[] = [];
  for (const entry of entries) {
    const parts = entry.path.split("/").filter(Boolean);
    let siblings = roots;
    parts.forEach((part, index) => {
      const last = index === parts.length - 1;
      const dir = last ? isDir(entry) : true;
      let node = siblings.find((candidate) => candidate.name === part && candidate.isDir === dir);
      if (!node) {
        node = makeNode(part, parts.slice(0, index + 1).join("/"), dir, last ? entry : null);
        siblings.push(node);
      }
      siblings = node.children;
    });
  }
  if (order === "foldersFirst") sortFoldersFirst(roots);
  return roots;
}
