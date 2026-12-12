// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enWorklog from "@/i18n/locales/en/worklog.json" with { type: "json" };
import { clearExpansionState } from "./expansion-state";
import { ResearchToolCard } from "./ResearchToolCard";

beforeEach(clearExpansionState);

function header() {
  return screen.getAllByRole("button")[0];
}

describe("ResearchToolCard literature rows", () => {
  it("lists source, DOI and abstract, and skips the open button without a link", () => {
    render(
      <ResearchToolCard
        actions={{ openSource: vi.fn() }}
        tc={{
          name: "literature_search",
          status: "done",
          output: JSON.stringify({
            results: [
              { title: "Untitled lead", source: "Preprint server", abstract: "We study diffusion." },
              { title: "With DOI", doi: "10.1000/xyz" },
              { title: "Bare title" },
            ],
          }),
        }}
      />,
    );

    fireEvent.click(header());

    expect(screen.getByText("Preprint server")).toBeInTheDocument();
    expect(screen.getByText("We study diffusion.")).toBeInTheDocument();
    expect(screen.getByText(enAi.toolCard.doi.replace("{{doi}}", "10.1000/xyz"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open source: Untitled lead" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open source: With DOI" })).toBeInTheDocument();
    expect(screen.getByText("Bare title")).toBeInTheDocument();
  });

  it("lists the records of a merged search with their venue and opens one", () => {
    const openSource = vi.fn();
    render(
      <ResearchToolCard
        actions={{ openSource }}
        tc={{
          name: "literature_search",
          status: "done",
          output: JSON.stringify({
            records: [
              {
                id: "openalex:W7",
                title: "Measured diffusion",
                authors: ["R. Chen"],
                year: 2024,
                venue: "Physical Review E",
                doi: "10.1103/example",
                url: "https://doi.org/10.1103/example",
                abstract: "We measure diffusion.",
                sources: ["openalex"],
              },
            ],
            failures: [{ source: "crossref", message: "Crossref returned HTTP 503." }],
            cached: [],
          }),
        }}
      />,
    );

    expect(header()).toHaveTextContent(enCore.toolActivity.summary.papers_one.replace("{{count}}", "1"));
    fireEvent.click(header());

    expect(screen.getByText("Measured diffusion")).toBeInTheDocument();
    expect(screen.getByText("R. Chen · 2024")).toBeInTheDocument();
    expect(
      screen.getByText(`Physical Review E · ${enAi.toolCard.doi.replace("{{doi}}", "10.1103/example")}`),
    ).toBeInTheDocument();
    expect(screen.getByText("We measure diffusion.")).toBeInTheDocument();
    expect(screen.getByText("Crossref returned HTTP 503.").closest("ul")).toHaveClass("text-destructive");
    fireEvent.click(screen.getByRole("button", { name: "Open source: Measured diffusion" }));
    expect(openSource).toHaveBeenCalledWith({
      sourceId: "openalex:W7",
      url: "https://doi.org/10.1103/example",
      doi: "10.1103/example",
    });
  });

  it("marks a search no index answered as failed and says why", () => {
    const { container } = render(
      <ResearchToolCard
        tc={{
          name: "literature_search",
          status: "done",
          output: JSON.stringify({
            records: [],
            failures: [
              { source: "openalex", message: "openalex took longer than 25 seconds." },
              { source: "semantic-scholar", message: "error sending request" },
            ],
            cached: [],
          }),
        }}
      />,
    );

    const card = container.querySelector("[data-research-status]");
    expect(card).toHaveAttribute("data-research-status", "failed");
    expect(header()).toHaveTextContent(enCore.toolActivity.summary.sourcesFailed_other.replace("{{count}}", "2"));
    expect(header()).toHaveTextContent(enWorklog.bare.literatureSearch.failed);
    fireEvent.click(header());

    const reasons = [...document.querySelectorAll("ul li")].map((node) => node.textContent);
    expect(reasons).toEqual(["openalex took longer than 25 seconds.", "Semantic Scholar: error sending request"]);
  });
});

describe("ResearchToolCard header", () => {
  it("carries no approval badge: an approved call reads as done and a rejected one as declined", () => {
    const { container, rerender } = render(<ResearchToolCard tc={{ name: "edit_file", status: "done", approval: "approved" }} />);
    expect(screen.queryByText("Approved")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("data-research-status", "done");

    rerender(<ResearchToolCard tc={{ name: "edit_file", status: "done", approval: "rejected" }} />);
    expect(screen.queryByText("Rejected")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("data-research-status", "declined");
    expect(header()).toHaveAccessibleName(
      enAi.chat.timeline.toolFailed.replace("{{label}}", "Declined to use edit file"),
    );
    expect(container.querySelector(".lucide-wrench")).toHaveClass("text-destructive");
  });

  it("shows the agent's own title when it opens and the label says something else", () => {
    render(
      <ResearchToolCard
        tc={{ name: "Read the evidence file", kind: "read", status: "done", input: JSON.stringify({ path: "/p/e.md" }), output: "x" }}
      />,
    );
    expect(header()).toHaveTextContent("Read /p/e.md");
    fireEvent.click(header());
    expect(screen.getByText("Read the evidence file")).toBeInTheDocument();
  });

  it("keeps a word break between the label and the text trailing it", () => {
    render(
      <ResearchToolCard
        tc={{ name: "web_fetch", status: "done", input: JSON.stringify({ url: "https://europepmc.org/" }), output: JSON.stringify({ title: "Europe PMC" }) }}
      />,
    );
    expect(header()).toHaveAccessibleName("Opened europepmc.org Europe PMC");
  });

  it("marks an unverified citation summary as a problem", () => {
    render(
      <ResearchToolCard
        tc={{ name: "verify_citation", status: "done", output: JSON.stringify({ verified: false }) }}
      />,
    );

    expect(screen.getByText(enCore.toolActivity.summary.citationUnverified)).toHaveClass("text-destructive");
  });

  it("lists each distinct compile diagnostic once", () => {
    render(
      <ResearchToolCard
        tc={{
          name: "compile",
          status: "error",
          output: JSON.stringify({
            errors: ["Undefined control sequence", { message: "Missing $ inserted" }],
            diagnostics: [{ text: "Undefined control sequence" }],
          }),
        }}
      />,
    );

    fireEvent.click(header());

    const items = [...document.querySelectorAll("ul li")].map((node) => node.textContent);
    expect(items).toEqual(["Undefined control sequence", "Missing $ inserted"]);
  });
});

describe("ResearchToolCard actions", () => {
  it("opens a web search result through the chat's source action", () => {
    const openSource = vi.fn();
    render(
      <ResearchToolCard
        actions={{ openSource }}
        tc={{
          name: "web_search",
          status: "done",
          input: JSON.stringify({ query: "lensing" }),
          output: JSON.stringify({ results: [{ url: "https://example.org/lensing", title: "Lensing review" }] }),
        }}
      />,
    );

    fireEvent.click(header());
    fireEvent.click(screen.getByRole("button", { name: "Lensing review" }));

    expect(openSource).toHaveBeenCalledWith({ url: "https://example.org/lensing" });
  });

  it("opens the cited source and the delegated task", () => {
    const openSource = vi.fn();
    const openSession = vi.fn();
    render(
      <ResearchToolCard
        actions={{ openSource, openSession }}
        tc={{
          name: "spawn_agent",
          status: "done",
          output: JSON.stringify({ url: "https://example.org/paper", doi: "10.1/abc", page: 4, threadId: "thread-9", note: "done" }),
        }}
      />,
    );

    fireEvent.click(header());
    fireEvent.click(screen.getByRole("button", { name: enAi.toolCard.openSource }));
    fireEvent.click(screen.getByRole("button", { name: enAi.toolCard.openTask }));

    expect(openSource).toHaveBeenCalledWith({ url: "https://example.org/paper", doi: "10.1/abc", page: 4 });
    expect(openSession).toHaveBeenCalledWith({ threadId: "thread-9" });
  });

  it("opens a project file without showing a preview", async () => {
    const openArtifact = vi.fn().mockResolvedValue(undefined);
    render(
      <ResearchToolCard
        actions={{ openArtifact }}
        tc={{ name: "read_file", status: "done", output: JSON.stringify({ path: "sections/intro.tex", line: 12, content: "Intro" }) }}
      />,
    );

    fireEvent.click(header());
    fireEvent.click(screen.getByRole("button", { name: enAi.toolCard.openFile }));

    expect(openArtifact).toHaveBeenCalledWith({ scope: "project", path: "sections/intro.tex", line: 12, page: undefined });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: enAi.toolCard.openFile })).toBeEnabled());
    expect(screen.queryByText(enAi.toolCard.previewFailed)).toBeNull();
  });

  it("says a linked binary preview cannot be shown and that a long one was cut", async () => {
    const openArtifact = vi.fn().mockResolvedValue({
      relativePath: "data/scan.pdf",
      content: "",
      truncated: true,
      isBinary: true,
    });
    render(
      <ResearchToolCard
        actions={{ openArtifact }}
        tc={{
          name: "read_linked_file",
          status: "done",
          output: JSON.stringify({ root_id: "refs", relative_path: "data/scan.pdf", content: "x" }),
        }}
      />,
    );

    fireEvent.click(header());
    fireEvent.click(screen.getByRole("button", { name: enAi.toolCard.inspectSource }));

    expect(screen.getByRole("button", { name: enAi.toolCard.loadingSource })).toBeDisabled();
    expect(await screen.findByText(enAi.toolCard.binaryPreview)).toBeInTheDocument();
    expect(screen.getByText(enAi.toolCard.previewTruncated)).toBeInTheDocument();
  });

  it("says when a linked preview fails", async () => {
    const openArtifact = vi.fn().mockRejectedValue(new Error("gone"));
    render(
      <ResearchToolCard
        actions={{ openArtifact }}
        tc={{
          name: "read_linked_file",
          status: "done",
          output: JSON.stringify({ rootId: "refs", relativePath: "notes.md", content: "x" }),
        }}
      />,
    );

    fireEvent.click(header());
    fireEvent.click(screen.getByRole("button", { name: enAi.toolCard.inspectSource }));

    expect(await screen.findByText(enAi.toolCard.previewFailed)).toBeInTheDocument();
  });
});

describe("ResearchToolCard output", () => {
  it("shows the whole output on request and folds it back", () => {
    const output = JSON.stringify({ content: `${"x".repeat(4_000)}TAIL` });
    render(<ResearchToolCard tc={{ name: "read_file", status: "done", output }} />);

    fireEvent.click(header());
    expect(screen.queryByText(/TAIL/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: enAi.toolCard.showAll.replace("{{characters}}", "4,004") }));

    expect(screen.getByText(/TAIL/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.queryByText(/TAIL/)).toBeNull();
  });

  it("tells its host before it opens, so the chat can keep the row in place", () => {
    const onToggle = vi.fn();
    render(<ResearchToolCard onToggle={onToggle} tc={{ name: "read_file", status: "done", output: "contents" }} />);

    fireEvent.click(header());

    expect(onToggle).toHaveBeenCalledWith(header());
    expect(header()).toHaveAttribute("aria-expanded", "true");
  });

  it("ignores clicks on a row with nothing to show", () => {
    const onToggle = vi.fn();
    render(<ResearchToolCard onToggle={onToggle} tc={{ name: "edit_file", status: "done" }} />);

    fireEvent.click(header());

    expect(onToggle).not.toHaveBeenCalled();
    expect(header()).not.toHaveAttribute("aria-expanded");
  });
});
