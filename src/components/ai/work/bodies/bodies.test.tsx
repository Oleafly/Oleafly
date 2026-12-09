// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import enWorklog from "@/i18n/locales/en/worklog.json" with { type: "json" };
import { ArgumentList } from "./ArgumentList";
import { CommandBody } from "./CommandBody";
import { FileFrame } from "./FileFrame";
import { searchHits, SearchResults } from "./SearchResults";
import { webResults, WebResults } from "./WebResults";

describe("FileFrame", () => {
  it("numbers the lines and names the range of a partial read", () => {
    render(<FileFrame path="sections/intro.tex" content={"one\ntwo\nthree\n"} start={12} partial />);
    const frame = screen.getByTestId("file-frame");
    expect(within(frame).getByText(enWorklog.body.lines.replace("{{start}}", "12").replace("{{end}}", "14"))).toBeInTheDocument();
    expect(within(frame).getByText("12")).toHaveAttribute("aria-hidden", "true");
    expect(within(frame).getByText("intro.tex")).toBeInTheDocument();
    expect(within(frame).getByText("sections/")).toBeInTheDocument();
    expect(within(frame).getByRole("region", { name: enWorklog.body.fileContents })).toHaveAttribute("tabindex", "0");
  });

  it("shows a whole file without numbers or a range", () => {
    render(<FileFrame path="main.tex" content={"one\ntwo"} partial={false} />);
    const frame = screen.getByTestId("file-frame");
    expect(frame).not.toHaveTextContent("Lines");
    expect(within(frame).queryByText("1")).toBeNull();
    expect(frame).toHaveTextContent("one");
  });

  it("frames nothing past 2,000 lines", () => {
    const { container } = render(<FileFrame path="big.tex" content={"x\n".repeat(2_001)} partial={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the height of blank lines and adds a note under the lines", () => {
    const { rerender } = render(<FileFrame path="a.tex" content={"one\n\nthree"} start={4} partial note="Read on" />);
    const region = screen.getByRole("region", { name: enWorklog.body.fileContents });
    expect(region.textContent).toBe("4one5 6three");
    expect(screen.getByText("Read on")).toBeInTheDocument();

    rerender(<FileFrame path="a.tex" content={"one\n\nthree"} partial={false} />);
    const lines = [...screen.getByRole("region", { name: enWorklog.body.fileContents }).children];
    expect(lines.map((line) => line.textContent)).toEqual(["one", " ", "three"]);
    expect(screen.queryByText("Read on")).toBeNull();
  });
});

describe("CommandBody", () => {
  it("shows the command, the exit code and no output", () => {
    render(<CommandBody command="pnpm test" output="" status="failed" exitCode={2} />);
    const body = screen.getByTestId("command-body");
    expect(body).toHaveTextContent("pnpm test");
    expect(body).toHaveTextContent(enWorklog.body.noOutput);
    expect(screen.getByText("exit 2")).toHaveClass("text-destructive");
  });

  it("says nothing about output while the command still runs", () => {
    render(<CommandBody command="pnpm dev" output="" status="running" />);
    expect(screen.getByTestId("command-body")).not.toHaveTextContent(enWorklog.body.noOutput);
  });

  it("shows the output and that it was cut", () => {
    render(<CommandBody command="ls" output={"a\nb"} status="done" exitCode={0} truncated />);
    expect(screen.getByTestId("command-body")).toHaveTextContent(enWorklog.body.outputCut);
    expect(screen.queryByText("exit 0")).toBeNull();
  });

  it("says a command timed out or was stopped", () => {
    const { rerender } = render(<CommandBody command="sleep 99" output="" status="failed" timedOut />);
    expect(screen.getByText(enCore.toolActivity.status.timedOut)).toHaveClass("text-destructive");
    expect(screen.queryByText(enCore.toolActivity.status.cancelled)).toBeNull();

    rerender(<CommandBody command="" output="partial" status="stopped" />);
    expect(screen.getByText(enCore.toolActivity.status.cancelled)).toBeInTheDocument();
    expect(screen.queryByText(enCore.toolActivity.status.timedOut)).toBeNull();
    expect(screen.getByTestId("command-body")).not.toHaveTextContent("sleep");
  });
});

describe("SearchResults", () => {
  it("groups matches by file in the order they were found", () => {
    const hits = searchHits(
      { results: [{ path: "a.tex", line: 3, preview: "first" }, { path: "b.tex", line: 9, preview: "other" }, { path: "a.tex", line: 7, preview: "second" }] },
      "",
    );
    render(<SearchResults hits={hits} />);
    const results = screen.getByTestId("search-results");
    expect(results).toHaveTextContent(/a\.tex.*2 matches.*first.*second.*b\.tex.*other/);
  });

  it("reads grep-style output and gives up on anything else", () => {
    expect(searchHits(null, "a.tex:3:\\cite{x}\nb.tex:4:more")).toEqual([
      { path: "a.tex", line: 3, preview: "\\cite{x}" },
      { path: "b.tex", line: 4, preview: "more" },
    ]);
    expect(searchHits(null, "Found 2 files\na.tex")).toEqual([]);
  });

  it("skips blank lines and the separators between grep groups", () => {
    expect(searchHits(null, "a.tex:3:one\n--\n\nb.tex:4:two\n")).toEqual([
      { path: "a.tex", line: 3, preview: "one" },
      { path: "b.tex", line: 4, preview: "two" },
    ]);
  });

  it("reads hits listed under other names and skips one without a path", () => {
    expect(
      searchHits(
        { results: "none", matches: [{ file: "a.tex", line: 2, text: "one" }, { relativePath: "b.tex", snippet: "two" }, { line: 9 }, "junk"] },
        "",
      ),
    ).toEqual([
      { path: "a.tex", line: 2, preview: "one" },
      { path: "b.tex", preview: "two" },
    ]);
    expect(searchHits({ hits: [{ path: "c.tex" }] }, "d.tex:1:grep")).toEqual([{ path: "c.tex" }]);
  });

  it("leaves the number and preview of a hit blank when it has none", () => {
    render(<SearchResults hits={[{ path: "a.tex", line: 3, preview: "first" }, { path: "a.tex" }, { path: "a.tex" }, { path: "b.tex" }]} />);
    const [first, second] = [...screen.getByTestId("search-results").children];

    expect(first.textContent).toBe(`a.tex${enWorklog.body.matches_other.replace("{{count}}", "3")}3first`);
    expect(second.textContent).toBe("b.tex");
  });
});

describe("WebResults", () => {
  it("lists results as links that open through the host", () => {
    const onOpen = vi.fn();
    const results = webResults({ results: [{ title: "Paper", url: "https://example.org/p", snippet: "About it" }, { url: "javascript:x" }] }, "");
    render(<WebResults query="lensing" results={results} onOpen={onOpen} />);
    expect(screen.getByText("lensing")).toBeInTheDocument();
    expect(screen.getByText("example.org/p")).toBeInTheDocument();
    expect(screen.getByText("About it")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Paper" }));
    expect(onOpen).toHaveBeenCalledWith("https://example.org/p");
  });

  it("finds addresses in plain output", () => {
    expect(webResults(null, "See https://a.org/x and https://a.org/x then http://b.org.")).toEqual([
      { url: "https://a.org/x" },
      { url: "http://b.org./" },
    ]);
  });

  it("reads results listed under other names and falls back to the output when none is safe", () => {
    expect(
      webResults(
        { results: [{ url: "file:///etc/passwd" }], sources: [{ link: "https://a.org/p", description: "About a" }, { title: "No link" }] },
        "",
      ),
    ).toEqual([{ url: "https://a.org/p", snippet: "About a" }]);
    expect(webResults({ items: [{ url: "https://c.org/", content: "From c" }] }, "")).toEqual([{ url: "https://c.org/", snippet: "From c" }]);
    expect(webResults({ results: [{ url: "javascript:x" }] }, "Seen at https://d.org/q")).toEqual([{ url: "https://d.org/q" }]);
    expect(webResults(null, "Nothing here, nor at https://[::1")).toEqual([]);
    expect(webResults(null, "No links at all")).toEqual([]);
  });

  it("shows untitled results by their address and plain text without a way to open them", () => {
    const { rerender } = render(<WebResults results={[{ url: "https://example.org/p" }]} onOpen={vi.fn()} />);
    expect(screen.getByRole("button", { name: "example.org/p" })).toBeInTheDocument();

    rerender(
      <WebResults
        results={[{ url: "https://example.org/p", title: "Paper" }, { url: "https://example.org/q", snippet: "Snippet" }]}
      />,
    );
    const results = screen.getByTestId("web-results");
    expect(within(results).queryByRole("button")).toBeNull();
    expect(screen.getByText("Paper").tagName).toBe("P");
    expect(screen.getByText("example.org/p")).toBeInTheDocument();
    expect(screen.getByText("example.org/q")).toBeInTheDocument();
    expect(screen.getByText("Snippet")).toBeInTheDocument();
  });
});

describe("ArgumentList", () => {
  it("lists each argument as key and value, then the output", () => {
    render(<ArgumentList args={{ query: "issues", limit: 5, labels: ["bug", "ui"], mcp: { server: "GitHub" } }} output={'{"count":2}'} />);
    const list = screen.getByTestId("argument-list");
    expect(list).toHaveTextContent("queryissues");
    expect(list).toHaveTextContent("limit5");
    expect(list).toHaveTextContent("labelsbug, ui");
    expect(list).not.toHaveTextContent("GitHub");
    expect(list).toHaveTextContent('"count": 2');
  });

  it("writes nested values as JSON and shows output that is not a JSON object as it came", () => {
    const { rerender } = render(<ArgumentList args={{ filters: [{ label: "bug" }], skip: undefined }} output="plain text" />);
    const list = screen.getByTestId("argument-list");
    expect(list).toHaveTextContent('filters[{"label":"bug"}]');
    expect(list).not.toHaveTextContent("skip");
    expect(list).toHaveTextContent("plain text");

    rerender(<ArgumentList args={null} output="42" />);
    expect(screen.getByTestId("argument-list").textContent).toBe("42");

    rerender(<ArgumentList args={null} output="" />);
    expect(screen.getByTestId("argument-list")).toBeEmptyDOMElement();
  });
});
