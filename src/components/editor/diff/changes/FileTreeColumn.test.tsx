// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { loadNamespace } from "@/i18n";
import workspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import type { TurnChange } from "@/lib/agent-turns";
import { diffTree, FileTreeColumn, treeRows } from "./FileTreeColumn";

function file(index: number, path: string, change: TurnChange["change"] = "modified"): TurnChange {
  return { index, path, change, beforeSize: 1, afterSize: 1, added: 1, removed: 0, alsoEditedHere: false, build: false };
}

const LABEL = "Files changed in Turn 2";

const FILES = [
  file(0, "main.tex"),
  file(1, "chapters/one/intro.tex", "added"),
  file(2, "chapters/one/methods.tex"),
  file(3, "refs.bib", "deleted"),
];

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

describe("diffTree", () => {
  it("keeps the list order, flattens single-folder chains and opens every folder at first", () => {
    const rows = treeRows(diffTree(FILES), new Set());
    expect(rows.map(({ node, depth }) => `${depth}:${node.name}`)).toEqual([
      "0:main.tex",
      "0:chapters/one",
      "1:intro.tex",
      "1:methods.tex",
      "0:refs.bib",
    ]);
    expect(treeRows(diffTree(FILES), new Set(["chapters/one"])).map(({ node }) => node.name)).toEqual([
      "main.tex",
      "chapters/one",
      "refs.bib",
    ]);
  });
});

describe("FileTreeColumn", () => {
  it("names the tree, counts the files, folds folders and reveals a picked file", () => {
    const onReveal = vi.fn();
    render(<FileTreeColumn files={FILES} label={LABEL} selected="refs.bib" onReveal={onReveal} />);
    const tree = screen.getByRole("complementary", { name: LABEL });
    expect(tree).toHaveTextContent("Files4");
    expect(within(tree).getByRole("button", { name: "refs.bib" })).toHaveAttribute("aria-current", "location");
    expect(within(tree).getByRole("img", { name: "Deleted" })).toBeInTheDocument();
    fireEvent.click(within(tree).getByRole("button", { name: workspace.files.collapseAll }));
    expect(within(tree).queryByRole("button", { name: "intro.tex" })).toBeNull();
    fireEvent.click(within(tree).getByRole("button", { name: workspace.files.expandAll }));
    fireEvent.click(within(tree).getByRole("button", { name: "intro.tex" }));
    expect(onReveal).toHaveBeenCalledWith("chapters/one/intro.tex");
    fireEvent.click(within(tree).getByRole("button", { name: "chapters/one" }));
    expect(within(tree).queryByRole("button", { name: "methods.tex" })).toBeNull();
  });

  it("folds and unfolds a folder from its chevron", () => {
    render(<FileTreeColumn files={FILES} label={LABEL} selected={null} onReveal={vi.fn()} />);
    const tree = screen.getByRole("complementary", { name: LABEL });
    fireEvent.click(within(tree).getByRole("button", { name: "Collapse chapters/one" }));
    expect(within(tree).queryByRole("button", { name: "intro.tex" })).toBeNull();
    fireEvent.click(within(tree).getByRole("button", { name: "Expand chapters/one" }));
    expect(within(tree).getByRole("button", { name: "intro.tex" })).toBeInTheDocument();
  });

  it("dims the files it's told to leave muted, and a folder only when every file in it is", () => {
    const muted = new Set(["refs.bib", "chapters/one/intro.tex"]);
    const view = render(<FileTreeColumn files={FILES} label={LABEL} selected={null} muted={muted} onReveal={vi.fn()} />);
    const tree = screen.getByRole("complementary", { name: LABEL });
    const dimmed = (name: string) => within(tree).getByText(name).closest("[data-muted]");
    expect(dimmed("refs.bib")).toHaveClass("text-muted-foreground");
    expect(dimmed("intro.tex")).not.toBeNull();
    expect(dimmed("main.tex")).toBeNull();
    expect(dimmed("chapters/one")).toBeNull();
    view.unmount();
    render(<FileTreeColumn files={FILES} label={LABEL} selected={null} muted={new Set([...muted, "chapters/one/methods.tex"])} onReveal={vi.fn()} />);
    expect(within(screen.getByRole("complementary", { name: LABEL })).getByText("chapters/one").closest("[data-muted]")).not.toBeNull();
  });

  it("offers no fold-all button when every file sits at the top", () => {
    render(<FileTreeColumn files={[FILES[0], FILES[3]]} label={LABEL} selected={null} onReveal={vi.fn()} />);
    const tree = screen.getByRole("complementary", { name: LABEL });
    expect(tree).toHaveTextContent("Files2");
    expect(within(tree).queryByRole("button", { name: workspace.files.collapseAll })).toBeNull();
  });
});
