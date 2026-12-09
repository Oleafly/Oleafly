import { describe, expect, it } from "vitest";
import { buildPathTree, type PathNode } from "./path-tree";

interface Node extends PathNode<Node> {
  listed: boolean;
}

function build(paths: readonly string[], order: "foldersFirst" | "listed" = "foldersFirst", dirs: readonly string[] = []) {
  return buildPathTree<{ path: string }, Node>(
    paths.map((path) => ({ path })),
    (entry) => dirs.includes(entry.path),
    (name, path, isDir, entry) => ({ name, path, isDir, listed: entry !== null, children: [] }),
    order,
  );
}

function shape(nodes: readonly Node[]): unknown[] {
  return nodes.map((node) => (node.isDir ? { [node.name]: shape(node.children) } : node.name));
}

describe("buildPathTree", () => {
  it("nests paths and sorts folders before files by name", () => {
    expect(shape(build(["main.tex", "sections/b.tex", "sections/a.tex", "appendix.tex"]))).toEqual([
      { sections: ["a.tex", "b.tex"] },
      "appendix.tex",
      "main.tex",
    ]);
  });

  it("keeps the given order in list order, so a folder sits at its first file", () => {
    expect(shape(build(["main.tex", "sections/b.tex", "intro.tex", "sections/a.tex"], "listed"))).toEqual([
      "main.tex",
      { sections: ["b.tex", "a.tex"] },
      "intro.tex",
    ]);
  });

  it("keeps a file and a folder with the same path apart and marks which nodes were listed", () => {
    const nodes = build(["notes", "notes/today.md"], "listed");
    expect(shape(nodes)).toEqual(["notes", { notes: ["today.md"] }]);
    expect(nodes.map((node) => node.listed)).toEqual([true, false]);
  });

  it("merges a listed folder with the folder its children created", () => {
    const nodes = build(["src/a.ts", "src"], "listed", ["src"]);
    expect(shape(nodes)).toEqual([{ src: ["a.ts"] }]);
  });
});
