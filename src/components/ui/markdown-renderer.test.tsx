// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MarkdownRenderer, {
  clearMarkdownDocumentCache,
  isMarkdownDocumentCached,
  renderMarkdownDocument,
} from "./markdown-renderer";
import { type CodeBlockInfo, CodeBlockActionsProvider } from "./markdown";
import { type PathResolver, PathResolverProvider, type PathTarget } from "./path-resolver";
import { resetRemoteImagesForTest, trustRemoteImageHost } from "@/lib/remote-image";

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));

function renderDocument(source: string) {
  return render(<div>{renderMarkdownDocument(source, false)}</div>);
}

beforeEach(() => {
  clearMarkdownDocumentCache();
  localStorage.clear();
  resetRemoteImagesForTest();
});

describe("markdown documents", () => {
  it("renders headings, lists, emphasis and a rule", () => {
    const { container } = renderDocument(
      ["# Title", "## Section", "### Detail", "", "- first", "- *second*", "", "1. one", "", "---", "", "~~gone~~"].join("\n"),
    );

    expect(screen.getByRole("heading", { level: 1, name: "Title" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Section" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Detail" })).toBeTruthy();
    const [bullets, numbered] = screen.getAllByRole("list");
    expect(bullets.tagName).toBe("UL");
    expect(within(bullets).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["first", "second"]);
    expect(within(bullets).getByText("second").tagName).toBe("EM");
    expect(numbered.tagName).toBe("OL");
    expect(screen.getByRole("separator")).toBeTruthy();
    expect(container.querySelector("del")?.textContent).toBe("gone");
  });

  it("keeps a numbered list's own start, and marks lists whose numbers reach two or three digits", () => {
    const { container } = renderDocument(
      ["8. Build", "9. Test:", "", "```", "pnpm test", "```", "", "10. Commit", "11. Push", "", "Then:", "", "98. a", "99. b", "100. c"].join("\n"),
    );

    const lists = [...container.querySelectorAll("ol")];
    expect(lists.map((list) => list.getAttribute("start"))).toEqual(["8", "10", "98"]);
    expect(lists.map((list) => list.dataset.digits)).toEqual([undefined, "2", "3"]);
    expect(renderDocument("1. one\n2. two").container.querySelector("ol")?.dataset.digits).toBeUndefined();
  });

  it("renders quotes and tables", () => {
    renderDocument(["> quoted", "", "| Name | Value |", "| --- | --- |", "| a | 1 |"].join("\n"));

    expect(screen.getByText("quoted").closest("blockquote")).not.toBeNull();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Name", "Value"]);
    expect(within(table).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["a", "1"]);
  });

  it("keeps a fenced block's text and opens links in a new window", () => {
    const { container } = renderDocument(["[docs](https://example.com)", "", "```", "line one", "line two", "```"].join("\n"));

    const link = screen.getByRole("link", { name: "docs" });
    expect(link.getAttribute("href")).toBe("https://example.com");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noreferrer");
    expect(container.querySelector("pre")?.textContent).toContain("line one\nline two");
  });

  it("holds back an image from another site until it is asked for", () => {
    const { container } = renderDocument("Look: ![pixel](https://tracker.example.com/p.gif?note=secret) done");

    expect(container.querySelector("img")).toBeNull();
    const placeholder = container.querySelector("[data-remote-image]");
    expect(placeholder?.getAttribute("data-remote-image")).toBe("tracker.example.com");
    expect(placeholder?.textContent).toContain("Image from tracker.example.com");
    expect(placeholder?.querySelector("[title]")).toBeNull();
    expect(placeholder?.hasAttribute("title")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Load image" }));
    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://tracker.example.com/p.gif?note=secret");
    expect(image?.getAttribute("alt")).toBe("pixel");
    expect(container.querySelector("[data-remote-image]")).toBeNull();
  });

  it("loads an image from a host trusted in Settings without a click, and keeps the author's title off the image", () => {
    trustRemoteImageHost("arxiv.org");
    const { container } = renderDocument('![figure](https://arxiv.org/f.png "Figure 1") ![other](https://example.org/o.png)');

    const image = container.querySelector("img");
    expect(image?.getAttribute("src")).toBe("https://arxiv.org/f.png");
    expect(image?.hasAttribute("title")).toBe(false);
    expect(container.querySelectorAll("[data-remote-image]")).toHaveLength(1);
    act(() => trustRemoteImageHost("example.org"));
    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(container.querySelector("[data-remote-image]")).toBeNull();
  });

  it("shows images from the app itself straight away", () => {
    const { container } = renderDocument(`![plot](assets/plot.png) ![icon](${window.location.origin}/icon.png)`);

    expect(Array.from(container.querySelectorAll("img"), (image) => image.getAttribute("src"))).toEqual([
      "assets/plot.png",
      `${window.location.origin}/icon.png`,
    ]);
    expect(container.querySelector("[data-remote-image]")).toBeNull();
  });

  it("takes a caller's own components, extra rehype passes, link rewriting and cache", () => {
    const markHeadings = () => (tree: { children: Array<{ tagName?: string; properties?: Record<string, unknown> }> }) => {
      for (const node of tree.children) if (node.tagName === "h1") node.properties = { ...node.properties, dataMarked: "yes" };
    };
    const options = {
      namespace: "test-preview",
      rehypePlugins: [markHeadings],
      components: { a: ({ children }: { children?: ReactNode }) => <span data-link>{children}</span> },
      urlTransform: (url: string) => url,
    };
    const source = "# Title $x$\n\n[docs](custom:target) ![i](custom:image)";
    const { container } = render(<div>{renderMarkdownDocument(source, true, options)}</div>);

    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute("data-marked", "yes");
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.querySelector("[data-link]")?.textContent).toBe("docs");
    expect(screen.queryByRole("link")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("src")).toBe("custom:image");
    expect(isMarkdownDocumentCached(source)).toBe(false);
    expect(renderMarkdownDocument(source, true, options)).toBe(renderMarkdownDocument(source, true, options));
  });
});

const PROJECT: Record<string, PathTarget> = {
  "chapters/intro.tex": { path: "chapters/intro.tex", kind: "file" },
  "docs/guide.md": { path: "docs/guide.md", kind: "file" },
  "main.tex": { path: "main.tex", kind: "file" },
  "figures/": { path: "figures", kind: "folder" },
};

function projectResolver(files: Record<string, PathTarget> = PROJECT) {
  return {
    resolve: vi.fn((text: string) => files[text] ?? null),
    open: vi.fn(),
  } satisfies PathResolver;
}

function renderWithPaths(source: string, resolver: PathResolver | null, paths = true) {
  return render(
    <PathResolverProvider resolver={resolver}>
      <MarkdownRenderer paths={paths}>{source}</MarkdownRenderer>
    </PathResolverProvider>,
  );
}

describe("paths in markdown", () => {
  it("turns inline code and links that name project files or folders into chips", () => {
    const resolver = projectResolver();
    const { container } = renderWithPaths(
      "Edit `chapters/intro.tex`, read [the setup guide](docs/guide.md) and look in `figures/` but not `missing.tex`.",
      resolver,
    );

    fireEvent.click(screen.getByRole("button", { name: "intro.tex" }));
    expect(resolver.open).toHaveBeenCalledExactlyOnceWith(PROJECT["chapters/intro.tex"]);
    expect(screen.getByRole("button", { name: "the setup guide" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "figures" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(Array.from(container.querySelectorAll("code"), (code) => code.textContent)).toEqual(["missing.tex"]);
    expect(container).toHaveTextContent("Edit intro.tex, read the setup guide and look in figures but not missing.tex.");
  });

  it("keeps the punctuation right after a chip on the chip's line", () => {
    renderWithPaths("Open `main.tex`. Then [the guide](docs/guide.md)), and stop.", projectResolver());

    const chip = screen.getByRole("button", { name: "main.tex" });
    const glued = chip.parentElement?.parentElement;
    expect(glued).toHaveClass("whitespace-nowrap");
    expect(glued).toHaveTextContent(/^main\.tex\.$/u);
    expect(screen.getByRole("button", { name: "the guide" }).parentElement?.parentElement).toHaveTextContent(
      /^the guide\),$/u,
    );
  });

  it("leaves web links, anchors and unknown paths as they were", () => {
    const resolver = projectResolver();
    renderWithPaths("[site](https://example.com/main.tex), [top](#intro) and [paper](paper.pdf).", resolver);

    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "https://example.com/main.tex",
      "#intro",
      "paper.pdf",
    ]);
    expect(resolver.resolve).toHaveBeenCalledExactlyOnceWith("paper.pdf");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps a file name inside a link that goes elsewhere as code, so the link stays one control", () => {
    const resolver = projectResolver();
    const { container } = renderWithPaths(
      [
        "[`main.tex`](https://github.com/u/r/blob/main/main.tex),",
        "[`main.tex`](#build) and",
        "[`main.tex`](./main.tex:12), but `main.tex` alone.",
      ].join(" "),
      resolver,
    );

    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://github.com/u/r/blob/main/main.tex",
      "#build",
      "./main.tex:12",
    ]);
    for (const link of links) {
      expect(link.querySelector("button")).toBeNull();
      expect(link.querySelector("code")).toHaveTextContent("main.tex");
    }
    expect(container.querySelectorAll("a button")).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: "main.tex" })).toHaveLength(1);
  });

  it("never sees a Windows drive path in a link, because the URL check empties it first", () => {
    const resolver = projectResolver({
      "C:/Users/ana/paper/main.tex": { path: "main.tex", kind: "file" },
      "C:\\Users\\ana\\paper\\main.tex": { path: "main.tex", kind: "file" },
    });
    const { container } = renderWithPaths(
      "[forward](C:/Users/ana/paper/main.tex) and [back](C:\\Users\\ana\\paper\\main.tex).",
      resolver,
    );

    expect(Array.from(container.querySelectorAll("a"), (link) => link.getAttribute("href"))).toEqual(["", ""]);
    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("decodes a link before resolving it and drops its fragment", () => {
    const resolver = projectResolver({ "notes/my draft.md": { path: "notes/my draft.md", kind: "file" } });
    renderWithPaths("See [draft](notes/my%20draft.md#intro).", resolver);

    expect(resolver.resolve).toHaveBeenCalledWith("notes/my draft.md");
    expect(screen.getByRole("button", { name: "draft" })).toBeInTheDocument();
  });

  it("changes nothing with paths off or without a resolver", () => {
    const resolver = projectResolver();
    const source = "Edit `main.tex` and [the guide](docs/guide.md).";
    const view = renderWithPaths(source, resolver, false);
    expect(view.container.querySelector("code")).toHaveTextContent("main.tex");
    expect(screen.getByRole("link", { name: "the guide" })).toHaveAttribute("href", "docs/guide.md");
    view.unmount();

    const bare = renderWithPaths(source, null);
    expect(bare.container.querySelector("code")).toHaveTextContent("main.tex");
    expect(screen.queryByRole("button")).toBeNull();
    bare.unmount();
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it("reads the resolver at render, so a cached document follows the provider it sits under", () => {
    const source = "Open `main.tex` now.";
    const first = renderWithPaths(source, projectResolver());
    expect(screen.getByRole("button", { name: "main.tex" })).toBeInTheDocument();
    first.unmount();
    expect(isMarkdownDocumentCached(source)).toBe(true);
    const cached = renderMarkdownDocument(source);

    const elsewhere = renderWithPaths(source, projectResolver({}));
    expect(screen.queryByRole("button")).toBeNull();
    expect(elsewhere.container.querySelector("code")).toHaveTextContent("main.tex");
    elsewhere.rerender(
      <PathResolverProvider resolver={projectResolver()}>
        <MarkdownRenderer paths>{source}</MarkdownRenderer>
      </PathResolverProvider>,
    );
    expect(screen.getByRole("button", { name: "main.tex" })).toBeInTheDocument();
    expect(renderMarkdownDocument(source)).toBe(cached);
  });

  it("keeps the text after inline code and links when paths are off", () => {
    const { container } = renderDocument("Run `make`, then [docs](https://example.com). Done `x`!");

    expect(container).toHaveTextContent("Run make, then docs. Done x!");
    expect(container.querySelector("p")?.textContent).toBe("Run make, then docs. Done x!");
  });

  it("leaves a caller's own components and their text untouched", () => {
    const options = {
      namespace: "test-own-code",
      components: { code: ({ children }: { children?: ReactNode }) => <code data-own>{children}</code> },
    };
    const { container } = render(<div>{renderMarkdownDocument("Run `make`, now.", false, options)}</div>);

    expect(container.querySelector("[data-own]")).toHaveTextContent("make");
    expect(container).toHaveTextContent("Run make, now.");
  });

  it("names the copy button of every code block with the shared copy words", () => {
    renderDocument(["```ts", "const a = 1;", "```"].join("\n"));

    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });
});

describe("code block actions", () => {
  function Run({ language, source }: Readonly<CodeBlockInfo>) {
    return <button type="button">{`run ${language ?? "plain"}: ${source}`}</button>;
  }

  function offered(children: ReactNode) {
    return render(<CodeBlockActionsProvider actions={Run}>{children}</CodeBlockActionsProvider>);
  }

  it("hands every code block's language and text to the actions a provider offers, beside Copy", () => {
    offered(<div>{renderMarkdownDocument(["```sh", "ls -la", "```", "", "```", "plain text", "```"].join("\n"), false)}</div>);

    expect(screen.getByRole("button", { name: "run sh: ls -la" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "run plain: plain text" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(2);
  });

  it("offers nothing without a provider", () => {
    renderDocument(["```sh", "ls", "```"].join("\n"));
    expect(screen.queryByRole("button", { name: /^run / })).toBeNull();
  });

  it("waits for a block at the streaming end to settle", () => {
    const source = ["Try this:", "", "```sh", "make", "```"].join("\n");
    const view = offered(<MarkdownRenderer streaming>{source}</MarkdownRenderer>);
    expect(screen.queryByRole("button", { name: "run sh: make" })).toBeNull();
    view.rerender(
      <CodeBlockActionsProvider actions={Run}>
        <MarkdownRenderer>{source}</MarkdownRenderer>
      </CodeBlockActionsProvider>,
    );
    expect(screen.getByRole("button", { name: "run sh: make" })).toBeInTheDocument();
  });
});
