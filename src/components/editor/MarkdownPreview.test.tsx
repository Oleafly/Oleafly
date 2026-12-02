// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useFilesStore } from "@/store/files";
import { MarkdownPreview } from "./MarkdownPreview";

const openProjectLocation = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/open-location", () => ({ openProjectLocation }));

const loadAssetThumbnail = vi.hoisted(() => vi.fn<(project: string, path: string) => Promise<string | null>>());
vi.mock("./cm/hover-asset", () => ({ loadAssetThumbnail }));

function openContent(content: string, projectId = "first") {
  useFilesStore.setState({
    projectId,
    activePath: "chapters/notes.md",
    files: { "chapters/notes.md": { content, dirty: true } },
  });
}

beforeEach(() => {
  loadAssetThumbnail.mockReset().mockResolvedValue(null);
  openProjectLocation.mockClear();
});

it("renders the unsaved Markdown buffer and follows edits and file changes", async () => {
  openContent("# Research notes\n\n| Sample | Result |\n| --- | --- |\n| A | 42 |\n\n$x^2$");
  const { container } = render(<MarkdownPreview />);
  expect(screen.getByRole("heading", { name: "Research notes" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "42" })).toBeVisible();
  expect(container.querySelector(".katex")).not.toBeNull();

  act(() => openContent("# Revised notes\n\n**Unsaved** changes."));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Revised notes" })).toBeVisible());
  expect(screen.queryByRole("heading", { name: "Research notes" })).not.toBeInTheDocument();
  expect(screen.getByText("Unsaved").tagName).toBe("STRONG");

  act(() => useFilesStore.setState({ activePath: "empty.md", files: {} }));
  await waitFor(() => expect(screen.queryByRole("heading")).not.toBeInTheDocument());
});

it("leaves YAML front matter out of the preview", () => {
  openContent("---\ntitle: Soil carbon\nformat:\n  pdf: default\n---\n\n# Results\n");
  render(<MarkdownPreview />);
  expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toEqual(["Results"]);
  expect(screen.queryByText(/Soil carbon/u)).not.toBeInTheDocument();
});

it("resolves relative images and ignores an old project response", async () => {
  let resolveFirst!: (url: string) => void;
  const first = new Promise<string>((resolve) => { resolveFirst = resolve; });
  loadAssetThumbnail.mockReturnValueOnce(first).mockResolvedValueOnce("data:image/png;base64,current");
  openContent("![Plot](../figures/my%20plot.png)");
  render(<MarkdownPreview />);
  await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith("first", "figures/my plot.png"));

  act(() => openContent("![Plot](../figures/my%20plot.png)", "second"));
  await waitFor(() => expect(screen.getByRole("img", { name: "Plot" })).toHaveAttribute("src", "data:image/png;base64,current"));
  await act(async () => resolveFirst("data:image/png;base64,stale"));
  expect(screen.getByRole("img", { name: "Plot" })).toHaveAttribute("src", "data:image/png;base64,current");
});

it("shows a web image directly without asking the project", () => {
  openContent('![Logo](https://example.com/logo.png "Brand")');
  render(<MarkdownPreview />);
  const image = screen.getByRole("img", { name: "Logo" });
  expect(image).toHaveAttribute("src", "https://example.com/logo.png");
  expect(image).toHaveAttribute("title", "Brand");
  expect(loadAssetThumbnail).not.toHaveBeenCalled();
});

it("falls back to the alt text for images it cannot load", async () => {
  openContent("![Broken %E0%A4%A](bad%E0%A4%A.png)\n\n![Outside](../../../escape.png)\n\n![Missing](missing.png)\n\n![]()");
  render(<MarkdownPreview />);
  await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith("first", "chapters/missing.png"));
  expect(loadAssetThumbnail).toHaveBeenCalledOnce();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.getByText("Missing")).toBeInTheDocument();
  expect(screen.getByText("Outside")).toBeInTheDocument();
});

it("shows alt text for project images while no project is open", () => {
  openContent("![Plot](plot.png)", "");
  useFilesStore.setState({ projectId: null });
  render(<MarkdownPreview />);
  expect(screen.getByText("Plot")).toBeInTheDocument();
  expect(loadAssetThumbnail).not.toHaveBeenCalled();
});

it("links notes by their project path so a copied link names the right file", () => {
  openContent("[Land](<../Сведения о земельном участке.md#план>) and [site](https://example.com/a)");
  useFilesStore.setState({ tree: [{ path: "Сведения о земельном участке.md", is_dir: false }] });
  render(<MarkdownPreview />);
  const note = screen.getByRole("link", { name: "Land" });
  expect(note.getAttribute("href")).toBe(
    "/%D0%A1%D0%B2%D0%B5%D0%B4%D0%B5%D0%BD%D0%B8%D1%8F%20%D0%BE%20%D0%B7%D0%B5%D0%BC%D0%B5%D0%BB%D1%8C%D0%BD%D0%BE%D0%BC%20%D1%83%D1%87%D0%B0%D1%81%D1%82%D0%BA%D0%B5.md#%D0%BF%D0%BB%D0%B0%D0%BD",
  );
  expect(screen.getByRole("link", { name: "site" })).toHaveAttribute("href", "https://example.com/a");
});

it("opens a linked note in Oleafly and ignores a link to a missing file", () => {
  openContent("[Plan](plan.md) and [Gone](gone.md)");
  useFilesStore.setState({ tree: [{ path: "chapters/plan.md", is_dir: false }] });
  render(<MarkdownPreview />);
  const plan = new MouseEvent("click", { bubbles: true, cancelable: true });
  screen.getByRole("link", { name: "Plan" }).dispatchEvent(plan);
  expect(plan.defaultPrevented).toBe(true);
  expect(openProjectLocation).toHaveBeenCalledWith({ path: "chapters/plan.md" });
  const gone = new MouseEvent("click", { bubbles: true, cancelable: true });
  screen.getByRole("link", { name: "Gone" }).dispatchEvent(gone);
  expect(gone.defaultPrevented).toBe(true);
  expect(openProjectLocation).toHaveBeenCalledTimes(1);
});

it("opens a note whose link was saved with the app's own address, as 0.4.7 did", () => {
  openContent(
    "[Land](http://tauri.localhost/%D0%A1%D0%B2%D0%B5%D0%B4%D0%B5%D0%BD%D0%B8%D1%8F.md) and [Plan](tauri://localhost/chapters/plan.md)",
  );
  useFilesStore.setState({ tree: [{ path: "Сведения.md", is_dir: false }, { path: "chapters/plan.md", is_dir: false }] });
  render(<MarkdownPreview />);
  const land = screen.getByRole("link", { name: "Land" });
  // No target="_blank": the shell plugin would send it to the system browser.
  expect(land).not.toHaveAttribute("target");
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  land.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  expect(openProjectLocation).toHaveBeenCalledWith({ path: "Сведения.md" });
  screen.getByRole("link", { name: "Plan" }).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(openProjectLocation).toHaveBeenLastCalledWith({ path: "chapters/plan.md" });
});

it("loads a project image whose path was saved with the app's own address", async () => {
  openContent("![plot](http://tauri.localhost/figures/plot%201.png)");
  loadAssetThumbnail.mockResolvedValue("blob:plot");
  render(<MarkdownPreview />);
  await waitFor(() => expect(screen.getByRole("img", { name: "plot" })).toHaveAttribute("src", "blob:plot"));
  expect(loadAssetThumbnail).toHaveBeenCalledWith("first", "figures/plot 1.png");
});

it("renders the toolbar's underline, highlight, scripts, text colour and alignment", () => {
  openContent([
    'A <u>under</u>, <mark>marked</mark>, x<sup>2</sup>, H<sub>2</sub>O and <span data-text-color="red!85!black" style="color: rgb(217, 0, 0);">red **bold**</span>.',
    "",
    "::: {.center}",
    "Centred line.",
    ":::",
    "",
    "::: {.right}",
    "# Right heading",
    ":::",
    "",
    "::: justify",
    "",
    "First justified.",
    "",
    "Second justified.",
    "",
    ":::",
  ].join("\n"));
  const { container } = render(<MarkdownPreview />);
  const preview = screen.getByTestId("markdown-preview");
  expect(preview.textContent).not.toMatch(/<\/?(?:u|mark|sup|sub|span)\b|:::/u);
  expect(container.querySelector("u")).toHaveTextContent("under");
  expect(container.querySelector("mark")).toHaveTextContent("marked");
  expect(container.querySelector("sup")).toHaveTextContent("2");
  expect(container.querySelector("sub")).toHaveTextContent("2");
  const red = container.querySelector("span[style]") as HTMLElement;
  expect(red).toHaveTextContent("red bold");
  expect(red).toHaveStyle({ color: "rgb(217, 0, 0)" });
  expect(red.querySelector("strong")).toHaveTextContent("bold");
  expect(screen.getByText("Centred line.").closest(".text-center")).not.toBeNull();
  expect(screen.getByRole("heading", { name: "Right heading" }).closest(".text-right")).not.toBeNull();
  expect(screen.getByText("First justified.").closest(".text-justify")).not.toBeNull();
  expect(screen.getByText("Second justified.").closest(".text-justify")).not.toBeNull();
});

it("renders the bold, italic and strike tags the toolbar writes where delimiters cannot go", () => {
  openContent("A <strong>strong <u>word</u></strong>s end, a<strong>.</strong>b, <em>x.</em>y and <del>z.</del>w.");
  const { container } = render(<MarkdownPreview />);
  expect(screen.getByTestId("markdown-preview").textContent).toBe("A strong words end, a.b, x.y and z.w.");
  expect([...container.querySelectorAll("strong")].map((node) => node.textContent)).toEqual(["strong word", "."]);
  expect(container.querySelector("strong u")).toHaveTextContent("word");
  expect(container.querySelector("em")).toHaveTextContent("x.");
  expect(container.querySelector("del")).toHaveTextContent("z.");
});

it("keeps every other piece of raw HTML as text and leaves code alone", () => {
  openContent([
    '<u onclick="steal()">a</u> <span style="color: red">b</span> <span data-text-color="x" style="color: red; background: url(https://e.x/t)">c</span> <img src=x onerror="steal()"> <script>steal()</script> <u>open',
    "",
    "`<u>code</u>`",
    "",
    "```",
    "::: {.center}",
    "<mark>kept</mark>",
    ":::",
    "```",
    "",
    "::: {.center}",
    "- a list is not aligned",
    ":::",
  ].join("\n"));
  const { container } = render(<MarkdownPreview />);
  expect(container.querySelector("u, img, script, mark, .text-center")).toBeNull();
  expect(container.querySelectorAll("span[style]")).toHaveLength(0);
  const text = screen.getByTestId("markdown-preview").textContent ?? "";
  for (const raw of ['<u onclick="steal()">', '<span style="color: red">', "<img src=x", "<script>", "<u>open", "<u>code</u>", "<mark>kept</mark>", "::: {.center}"]) {
    expect(text).toContain(raw);
  }
});
