// @vitest-environment jsdom

import { fireEvent, getByRole, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import { clearExpansionState } from "@/components/ai/activity/expansion-state";
import { ResearchToolCard } from "@/components/ai/activity/ResearchToolCard";
import { freeFigurePath, ToolPicture } from "@/components/ai/activity/ToolPicture";
import type { ToolEntry } from "@/store/chats";
import { useFilesStore } from "@/store/files";

const tauriMocks = vi.hoisted(() => ({
  writeFileContent: vi.fn(async () => ({ generation: 1 })),
  writeProjectBytes: vi.fn(async () => ({ generation: 1 })),
}));

vi.mock("@/lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tauri")>();
  return {
    ...actual,
    writeFileContent: tauriMocks.writeFileContent,
    writeProjectBytes: tauriMocks.writeProjectBytes,
  };
});

vi.mock("@/components/editor/diff/InlineDiffPreview", () => ({
  InlineDiffPreview: ({ path, oldText, newText, ariaLabel }: { path: string; oldText: string; newText: string; ariaLabel?: string }) => (
    <section data-testid="inline-diff" data-path={path} aria-label={ariaLabel}>{`${oldText} -> ${newText}`}</section>
  ),
}));

import { onHoldChatAnchor } from "@/components/ai/chat-scroll";
import { i18n } from "@/i18n";
import { toolRowModel, type WorklogT } from "./tool-labels";
import { ToolBadge } from "./tool-rows";

const worklogT = i18n.getFixedT("en", "worklog") as WorklogT;
import { TurnWork } from "./TurnWork";

beforeAll(async () => {
  await import("@/components/ui/markdown-renderer");
});

describe("ToolPicture", () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";

  it("shows the rendered figure first and switches to the TikZ source", () => {
    render(
      <ToolPicture
        tc={{
          id: "fig-1",
          name: "preview_figure",
          status: "done",
          image: png,
          code: "\\begin{tikzpicture}\\draw (0,0) circle (1);\\end{tikzpicture}",
        }}
      />,
    );

    expect(screen.getByTestId("tool-image")).toHaveAttribute("src", png);
    expect(screen.queryByTestId("tool-picture-code")).toBeNull();

    fireEvent.click(screen.getByTestId("tool-picture-view-code"));

    expect(screen.getByTestId("tool-picture-code").textContent).toContain("tikzpicture");
    expect(screen.queryByTestId("tool-image")).toBeNull();
    expect(screen.getByTestId("tool-picture-view-code")).toHaveAttribute("aria-pressed", "true");
  });

  it("offers no toggle when the tool produced an image without code", () => {
    render(<ToolPicture tc={{ id: "img-1", name: "load_image", status: "done", image: png }} />);

    expect(screen.getByTestId("tool-image")).toBeInTheDocument();
    expect(screen.queryByTestId("tool-picture-view-code")).toBeNull();
  });

  it("picks a free name under figures/ and skips taken ones regardless of case", () => {
    expect(freeFigurePath([], "tex")).toBe("figures/figure.tex");
    expect(freeFigurePath(["figures/figure.tex"], "tex")).toBe("figures/figure-2.tex");
    expect(freeFigurePath(["figures/Figure.tex", "figures/figure-2.tex"], "tex")).toBe(
      "figures/figure-3.tex",
    );
    expect(freeFigurePath(["figures/figure.tex"], "png")).toBe("figures/figure.png");
  });

  it("saves the TikZ source into the project's figures folder without clobbering", async () => {
    const writeProjectFile = vi.fn(async () => undefined);
    useFilesStore.setState({
      projectId: "proj-save",
      tree: [{ path: "figures", is_dir: true }, { path: "figures/figure.tex", is_dir: false }],
      writeProjectFile,
    });
    tauriMocks.writeFileContent.mockClear();
    render(
      <ToolPicture
        tc={{
          id: "fig-1",
          name: "preview_figure",
          status: "done",
          image: png,
          code: "\\begin{tikzpicture}\\end{tikzpicture}",
        }}
      />,
    );

    fireEvent.click(screen.getByTestId("tool-picture-save"));

    await waitFor(() =>
      expect(writeProjectFile).toHaveBeenCalledWith(
        "proj-save",
        "figures/figure-2.tex",
        "\\begin{tikzpicture}\\end{tikzpicture}\n",
      ),
    );
    expect(tauriMocks.writeFileContent).not.toHaveBeenCalled();
  });

  it("shows only the last finished preview outside the folded steps", () => {
    render(
      <TurnWork
        msg={{
          id: "m2",
          role: "assistant",
          content: "Second try rendered clean.",
          createdAt: 1,
          toolCalls: [
            {
              id: "fig-1",
              name: "preview_figure",
              status: "done",
              output: '{"success": true}',
              image: png,
              code: "first",
            },
            {
              id: "fig-2",
              name: "preview_figure",
              status: "done",
              output: '{"success": true}',
              image: png,
              code: "second",
            },
          ],
        }}
        live={false}
      />,
    );

    expect(screen.getAllByTestId("tool-picture")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("tool-picture-view-code"));
    expect(screen.getByTestId("tool-picture-code").textContent).toBe("second");
  });

  it("keeps a finished card compact until it is opened, but shows the picture while live", () => {
    const tc = {
      id: "fig-1",
      name: "preview_figure",
      status: "done" as const,
      output: '{"success": true}',
      image: png,
      code: "\\begin{tikzpicture}\\end{tikzpicture}",
    };
    const finished = render(<ToolBadge tc={tc} />);
    expect(finished.queryByTestId("tool-image")).toBeNull();
    fireEvent.click(finished.getByRole("button", { name: /Previewed a figure/ }));
    expect(finished.getByTestId("tool-image")).toBeInTheDocument();
    finished.unmount();

    const running = render(<ToolBadge tc={tc} live />);
    expect(running.getByTestId("tool-image")).toBeInTheDocument();
  });

  it("keeps a finished preview visible outside the folded steps", () => {
    render(
      <TurnWork
        msg={{
          id: "m1",
          role: "assistant",
          content: "Here is the stack.",
          createdAt: 1,
          toolCalls: [
            {
              id: "fig-1",
              name: "preview_figure",
              status: "done",
              output: '{"success": true}',
              image: png,
              code: "\\begin{tikzpicture}\\end{tikzpicture}",
            },
          ],
        }}
        live={false}
      />,
    );

    expect(screen.getByTestId("tool-picture")).toBeInTheDocument();
    expect(screen.getByTestId("tool-image")).toHaveAttribute("src", png);
  });
});

describe("ResearchToolCard", () => {
  beforeEach(clearExpansionState);

  it("renders papers and opens a typed source target", () => {
    const openSource = vi.fn();
    render(
      <ResearchToolCard
        expansionKey="chat:search"
        actions={{ openSource }}
        tc={{
          name: "literature_search",
          status: "done",
          input: JSON.stringify({ query: "useful" }),
          output: JSON.stringify({
            results: [{
              id: "https://openalex.org/W1",
              title: "Useful paper",
              doi: "https://doi.org/10.1000/useful",
              publication_year: 2024,
              authorships: [{ author: { display_name: "A. Rivera" } }],
              primary_location: { landing_page_url: "https://example.org/useful" },
            }],
          }),
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Searched papers for useful/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open source: Useful paper" }));
    expect(openSource).toHaveBeenCalledWith({
      sourceId: "https://openalex.org/W1",
      url: "https://example.org/useful",
      doi: "10.1000/useful",
    });
  });

  it("offers no Open source button for a paper without a usable link", () => {
    const openSource = vi.fn();
    render(
      <ResearchToolCard
        expansionKey="chat:search-unlinked"
        actions={{ openSource }}
        tc={{
          name: "literature_search",
          status: "done",
          output: JSON.stringify({
            results: [{ id: "local-42", title: "Unlinked paper", publication_year: 2024 }],
          }),
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Searched papers/ }));
    expect(screen.getByText("Unlinked paper")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open source: Unlinked paper" })).toBeNull();
    expect(openSource).not.toHaveBeenCalled();
  });

  it("bounds long output and keeps expansion after an unmount", () => {
    const output = JSON.stringify({ content: "x".repeat(8_000) });
    const first = render(<ResearchToolCard expansionKey="chat:read" tc={{ name: "read_file", status: "done", output }} />);
    fireEvent.click(screen.getByRole("button", { name: /Read a file/ }));
    expect(screen.getByText(/Show all 8,000 characters/)).toBeInTheDocument();
    first.unmount();

    render(<ResearchToolCard expansionKey="chat:read" tc={{ name: "read_file", status: "done", output }} />);
    expect(screen.getByText(/Show all 8,000 characters/)).toBeInTheDocument();
  });

  it("frames a partial read with line numbers", () => {
    render(
      <ResearchToolCard
        tc={{
          name: "read_file",
          status: "done",
          input: JSON.stringify({ path: "main.tex", offset: 12 }),
          meta: JSON.stringify({ path: "main.tex", offset: 12, lines_returned: 2, total_lines: 90 }),
          output: "\\section{Intro}\nText",
        }}
      />,
    );
    const header = screen.getByRole("button", { name: /Read main.tex/ });
    expect(header).toHaveTextContent("Lines 12 to 13");
    fireEvent.click(header);
    const frame = screen.getByTestId("file-frame");
    expect(within(frame).getByText("Lines 12 to 13")).toBeInTheDocument();
    expect(within(frame).getByText("12")).toBeInTheDocument();
  });

  it("does not call navigation for an unsafe source URL", () => {
    const openSource = vi.fn();
    render(
      <ResearchToolCard
        actions={{ openSource }}
        tc={{
          name: "alphaxiv_paper_content",
          status: "done",
          output: JSON.stringify({ url: "javascript:alert(1)", content: "text" }),
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read a paper/ }));
    expect(screen.queryByRole("button", { name: "Open source" })).toBeNull();
    expect(openSource).not.toHaveBeenCalled();
  });

  it("does not offer manuscript navigation for an unscoped linked result", () => {
    const openArtifact = vi.fn();
    render(
      <ResearchToolCard
        actions={{ openArtifact }}
        tc={{
          name: "Read linked file",
          status: "done",
          output: JSON.stringify({ path: "notes.md", content: "linked notes" }),
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Read notes.md/ }));
    expect(screen.queryByRole("button", { name: "Open file" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Inspect source" })).toBeNull();
    expect(openArtifact).not.toHaveBeenCalled();
  });

  it("previews a linked file through its root-scoped action", async () => {
    const openArtifact = vi.fn().mockResolvedValue({
      relativePath: "notes.md",
      content: "fresh linked content",
      truncated: false,
      isBinary: false,
    });
    render(
      <ResearchToolCard
        actions={{ openArtifact }}
        tc={{
          name: "read_research_root_file",
          status: "done",
          output: JSON.stringify({ rootId: "references", relativePath: "notes.md", content: "saved linked content" }),
        }}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Read notes.md/ }));
    fireEvent.click(screen.getByRole("button", { name: "Inspect source" }));

    expect(openArtifact).toHaveBeenCalledWith({ scope: "linked", rootId: "references", relativePath: "notes.md" });
    expect(await screen.findByText("fresh linked content")).toBeInTheDocument();
  });
});

describe("ResearchToolCard run_command contract", () => {
  beforeEach(clearExpansionState);

  function command(output: Record<string, unknown>, extra: Partial<ToolEntry> = {}): ToolEntry {
    return { name: "run_command", status: "done", output: JSON.stringify(output), ...extra };
  }

  it("shows a failed command's text, its exit code and the failure tint", () => {
    const { container } = render(
      <ResearchToolCard tc={command({ exec: true, command: "pnpm test", output: "one test failed", status: "Failed with exit code 7", exit_code: 7 })} />,
    );
    const card = container.querySelector('[data-testid="exec-card"]');
    expect(card).toHaveAttribute("data-exec-status", "failed");
    expect(card).toHaveAttribute("data-tool-result", "error");
    expect(screen.getByText("pnpm test")).toBeInTheDocument();
    expect(screen.getByText("exit 7")).toBeInTheDocument();
    expect(card?.querySelector(".lucide-circle-x")).toBeNull();
    expect(card?.querySelector(".lucide-terminal")).toHaveClass("text-destructive", "opacity-70");
    const header = getByRole(container, "button", {
      name: new RegExp(`^${enAi.chat.timeline.toolFailed.replace("{{label}}", "pnpm test")}`),
    });
    expect(screen.queryByText("one test failed")).not.toBeInTheDocument();

    fireEvent.click(header);

    expect(screen.getByText("one test failed")).toBeInTheDocument();
    expect(within(screen.getByTestId("command-body")).getAllByText("exit 7")).toHaveLength(1);
  });

  it("marks a clean exit as done without any mark, and still opens to the command", () => {
    const { container } = render(<ResearchToolCard tc={command({ exec: true, command: "touch notes.tex", output: "", status: "Success", exit_code: 0 })} />);
    const card = container.querySelector('[data-testid="exec-card"]');
    expect(card).toHaveAttribute("data-exec-status", "done");
    expect(card).toHaveAttribute("data-tool-result", "success");
    expect(card?.querySelector(".text-destructive, .lucide-circle-check, .lucide-circle-stop")).toBeNull();
    expect(card?.querySelector(".ai-shimmer, .ai-shimmer-overlay")).toBeNull();
    fireEvent.click(getByRole(container, "button"));
    const body = screen.getByTestId("command-body");
    expect(body).toHaveTextContent("touch notes.tex");
    expect(body).toHaveTextContent("No output.");
  });

  it("renders a declined command as declined with the failure tint", () => {
    const { container } = render(
      <ResearchToolCard tc={command({ declined: true, status: "declined", tool: "run_command", command: "rm -rf build" })} />,
    );
    const card = container.querySelector('[data-testid="exec-card"]');
    expect(card).toHaveAttribute("data-exec-status", "declined");
    expect(card).not.toHaveAttribute("data-tool-result");
    expect(screen.getByText("rm -rf build")).toBeInTheDocument();
    expect(screen.getByText("declined")).toBeInTheDocument();
    expect(card?.querySelector(".lucide-terminal")).toHaveClass("text-destructive");
  });

  it("treats a rejected approval as declined and shows no approval badge", () => {
    const { container } = render(
      <ResearchToolCard tc={command({ exec: true, command: "rm -rf build", output: "", exit_code: 0 }, { approval: "rejected" })} />,
    );
    expect(container.querySelector('[data-testid="exec-card"]')).toHaveAttribute("data-exec-status", "declined");
    expect(screen.queryByText("Rejected")).toBeNull();
    expect(screen.queryByText("Approved")).toBeNull();
  });

  it("renders a caught error as failed and opens to the error", () => {
    const { container } = render(<ResearchToolCard tc={command({ error: "Project changed before mutation." })} />);
    expect(container.querySelector('[data-testid="exec-card"]')).toHaveAttribute("data-exec-status", "failed");
    fireEvent.click(getByRole(container, "button"));
    expect(screen.getByText("Project changed before mutation.")).toBeInTheDocument();
  });

  it("treats a timed-out command as a failure", () => {
    const { container } = render(
      <ResearchToolCard tc={command({ exec: true, command: "sleep 999", output: "", status: "Stopped: timed out", exit_code: null, timed_out: true })} />,
    );
    expect(container.querySelector('[data-testid="exec-card"]')).toHaveAttribute("data-exec-status", "failed");
    expect(screen.getByText("timed out")).toBeInTheDocument();
  });

  it("treats a stopped command as stopped, with no failure tint", () => {
    const { container } = render(
      <ResearchToolCard tc={command({ exec: true, command: "pnpm dev", output: "partial output", status: "Stopped", exit_code: null })} />,
    );
    const card = container.querySelector('[data-testid="exec-card"]');
    expect(card).toHaveAttribute("data-exec-status", "stopped");
    expect(screen.getByText("stopped")).toBeInTheDocument();
    expect(card?.querySelector(".text-destructive")).toBeNull();
  });

  it("never shines or spins an entry row, even while it runs", () => {
    const { container } = render(<ResearchToolCard tc={{ name: "run_command", status: "running", input: JSON.stringify({ command: "pnpm build" }) }} />);
    const card = container.querySelector('[data-testid="exec-card"]');
    expect(card).toHaveAttribute("data-exec-status", "running");
    expect(card?.querySelector(".animate-spin, .ai-shimmer, .ai-shimmer-overlay")).toBeNull();
    expect(screen.getByText("pnpm build")).toBeInTheDocument();
  });

  it("shows the waiting state of a gated call in the warning tone, with no buttons", () => {
    const { container } = render(
      <ResearchToolCard tc={{ name: "run_command", status: "running", input: JSON.stringify({ command: "rm -rf build" }) }} waiting />,
    );
    const card = container.querySelector('[data-testid="exec-card"]');
    expect(card).toHaveAttribute("data-tool-waiting", "true");
    expect(screen.getByText(enAi.approvalRow.waiting)).toHaveClass("text-amber-700");
    expect(container.querySelectorAll("button")).toHaveLength(1);
  });
});

describe("ToolBadge", () => {
  afterEach(clearExpansionState);

  it("holds its row in place before it opens", () => {
    const held = vi.fn();
    const stop = onHoldChatAnchor(held);
    render(<ToolBadge tc={{ id: "read", name: "read_file", status: "done", output: "contents" }} expansionKey="chat:read" />);

    const header = screen.getByRole("button", { name: /Read a file/ });
    fireEvent.click(header);
    stop();

    expect(held).toHaveBeenCalledWith(header);
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("contents")).toBeInTheDocument();
  });

  it("names the kind of work with its icon", () => {
    const { container } = render(
      <>
        <ToolBadge tc={{ name: "search_project", status: "done" }} />
        <ToolBadge tc={{ name: "list_files", status: "done" }} />
        <ToolBadge tc={{ name: "read_pdf_text", status: "done" }} />
        <ToolBadge tc={{ name: "spawn_agent", status: "done" }} />
        <ToolBadge tc={{ name: "literature_search", status: "done" }} />
        <ToolBadge tc={{ name: "verify_citation", status: "done" }} />
        <ToolBadge tc={{ name: "compile", status: "done" }} />
        <ToolBadge tc={{ name: "edit_file", status: "done" }} />
        <ToolBadge tc={{ name: "write_file", status: "done" }} />
        <ToolBadge tc={{ name: "web_search", status: "done" }} />
        <ToolBadge tc={{ name: "desktop_apps", status: "done" }} />
      </>,
    );

    const icons = [...container.querySelectorAll("[data-tool-name] svg")].map((svg) => svg.getAttribute("class") ?? "");
    expect(icons.map((name) => name.match(/lucide-([a-z-]+)/)?.[1])).toEqual([
      "search",
      "list",
      "eye",
      "bot",
      "book-open",
      "scroll-text",
      "file-text",
      "wrench",
      "square-pen",
      "globe",
      "app-window",
    ]);
  });

  it("names a failed row for screen readers and keeps the glyph dimmed", () => {
    render(<ToolBadge tc={{ name: "read_file", status: "error", input: JSON.stringify({ path: "a.tex" }) }} />);
    expect(screen.getByRole("button", { name: /Failed to read a.tex, tool call failed/ })).toBeInTheDocument();
  });
});

describe("AI chat overflow surfaces", () => {
  it("wraps expanded tool output without horizontal scrolling", () => {
    const { container } = render(
      <ToolBadge
        tc={{
          name: "verify_citation",
          status: "done",
          output: JSON.stringify({ verified: true, bibtex: "A long citation result" }),
        }}
      />,
    );

    fireEvent.click(getByRole(container, "button"));

    expect(container.querySelector("pre")).toHaveClass("overflow-x-hidden", "overflow-y-auto", "whitespace-pre-wrap", "break-words");
  });
});

describe("tool card diffs", () => {
  it("renders an agent's diff blocks as a collapsed real diff", async () => {
    render(
      <ToolBadge
        tc={{
          id: "edit",
          name: "Edit main.tex",
          kind: "edit",
          status: "done",
          diffs: [
            { path: "main.tex", oldText: "a", newText: "b", truncated: false },
            { path: "big.tex", oldText: null, newText: null, truncated: true },
          ],
        }}
      />,
    );
    const list = screen.getByTestId("tool-diffs");
    expect(within(list).getByText("Large change to big.tex. Review it after the turn.")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "main.tex" }));
    expect(await screen.findByTestId("inline-diff")).toHaveTextContent("a -> b");
  });

  it("opens a finished file change on its diff, not its raw result", async () => {
    const tc: ToolEntry = {
      id: "replace-1",
      name: "replace_in_file",
      status: "done",
      input: JSON.stringify({ path: "main.tex", find: "A stray line.", replace: "" }),
      output: JSON.stringify({ success: true, path: "main.tex", replacements: 1 }),
    };
    render(<ToolBadge tc={tc} model={toolRowModel(tc, { live: false, t: worklogT })} />);

    fireEvent.click(screen.getByRole("button", { name: /Changed main\.tex/ }));
    expect(await screen.findByTestId("inline-diff")).toHaveTextContent("A stray line. ->");
    expect(screen.queryByText(/replacements/)).toBeNull();
  });

  it("moves an agent's finished edit diffs into the row instead of under it", async () => {
    const tc: ToolEntry = {
      id: "edit",
      name: "Edit main.tex",
      kind: "edit",
      status: "done",
      output: JSON.stringify({ stdout: "patched" }),
      diffs: [{ path: "main.tex", oldText: "a", newText: "b", truncated: false }],
    };
    render(<ToolBadge tc={tc} model={toolRowModel(tc, { live: false, t: worklogT })} />);

    expect(screen.queryByTestId("tool-diffs")).toBeNull();
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(await within(screen.getByTestId("tool-diffs")).findByTestId("inline-diff")).toHaveTextContent("a -> b");
    expect(screen.queryByText(/patched/)).toBeNull();
  });
});
