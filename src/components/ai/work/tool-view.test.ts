import { beforeAll, describe, expect, it } from "vitest";
import { applyLocale } from "@/i18n";
import { loadLocaleResources } from "@/i18n/resources";
import type { ToolEntry } from "@/store/chats";
import { normalizedToolName, stripAnsi, toolView } from "./tool-view";

beforeAll(() => loadLocaleResources("de"), 30_000);

function view(entry: ToolEntry, live = false) {
  return toolView(entry, live);
}

describe("toolView literature", () => {
  it("reads the records of a merged search, with the venue as the source", () => {
    const search = view({
      name: "literature_search",
      status: "done",
      output: JSON.stringify({
        records: [
          {
            id: "openalex:W1",
            title: "Diffusion in porous media",
            authors: ["R. Chen", "A. Okafor"],
            year: 2024,
            venue: "Physical Review E",
            doi: "10.1103/example",
            url: "https://doi.org/10.1103/example",
            abstract: "We measure diffusion.",
          },
        ],
        failures: [],
      }),
    });
    expect(search.status).toBe("done");
    expect(search.diagnostics).toEqual([]);
    expect(search.results[0]).toEqual({
      id: "openalex:W1",
      title: "Diffusion in porous media",
      authors: ["R. Chen", "A. Okafor"],
      year: 2024,
      doi: "10.1103/example",
      url: "https://doi.org/10.1103/example",
      source: "Physical Review E",
      abstract: "We measure diffusion.",
    });
  });

  it("reads OpenAlex works with authorships, a landing page and an inverted abstract", () => {
    const works = view({
      name: "literature_search",
      status: "done",
      output: JSON.stringify({
        works: [
          {
            display_name: "An older work",
            publication_year: 2019,
            doi: "https://doi.org/10.1000/example",
            authorships: [{ author: { display_name: "R. Chen" } }],
            primary_location: { landing_page_url: "https://example.org/paper", source: { display_name: "Notes" } },
            abstract_inverted_index: { second: [1], first: [0] },
          },
        ],
      }),
    });
    expect(works.results[0]).toMatchObject({
      title: "An older work",
      year: 2019,
      doi: "10.1000/example",
      authors: ["R. Chen"],
      url: "https://example.org/paper",
      source: "Notes",
      abstract: "first second",
    });
  });

  it("fails a search no index answered and lists each reason", () => {
    const failed = view({
      name: "literature_search",
      status: "done",
      output: JSON.stringify({
        records: [],
        failures: [
          { source: "openalex", message: "openalex took longer than 25 seconds." },
          { source: "crossref", message: "error decoding response body" },
          { source: "alphaxiv" },
          { message: "The index sent an empty page." },
          {},
        ],
      }),
    });
    expect(failed.status).toBe("failed");
    expect(failed.diagnostics).toEqual([
      "openalex took longer than 25 seconds.",
      "Crossref: error decoding response body",
      "alphaXiv failed.",
      "The index sent an empty page.",
    ]);
    expect(
      view({ name: "custom_tool", status: "done", output: JSON.stringify({ failures: [{ source: "openalex", message: "x" }] }) })
        .diagnostics,
    ).toEqual([]);
  });
});

describe("toolView fields", () => {
  it("prefers the most specific readable output", () => {
    const outputOf = (output: string) => view({ name: "run_command", status: "done", output }).output;
    expect(outputOf("plain text")).toBe("plain text");
    expect(outputOf(JSON.stringify({ output: "from output" }))).toBe("from output");
    expect(outputOf(JSON.stringify({ content: "from content" }))).toBe("from content");
    expect(outputOf(JSON.stringify({ log: "from log" }))).toBe("from log");
    expect(outputOf(JSON.stringify({ log_tail: "from tail" }))).toBe("from tail");
    expect(outputOf(JSON.stringify({ error: "from error" }))).toBe("from error");
    expect(outputOf(JSON.stringify({ other: 1 }))).toContain("other");
    expect(view({ name: "run_command", status: "done" }).output).toBe("");
  });

  it("reads a command, its exit code and strips terminal colours", () => {
    const command = view({
      name: "run_command",
      status: "done",
      input: JSON.stringify({ command: "pnpm test" }),
      output: JSON.stringify({ exec: true, command: "pnpm test", output: "\u001b[31mfailed\u001b[0m", exit_code: 1 }),
    });
    expect(command).toMatchObject({ status: "failed", command: "pnpm test", exitCode: 1, output: "failed" });
    expect(stripAnsi("\u001b[32mok\u001b[0m")).toBe("ok");
    const stopped = view({ name: "run_command", status: "done", output: JSON.stringify({ exec: true, status: "Stopped", exit_code: null }) });
    expect(stopped).toMatchObject({ status: "stopped", exitCode: null });
  });

  it("requires a linked root identity before offering a linked file action", () => {
    const scoped = view({
      name: "read_linked_file",
      status: "done",
      output: JSON.stringify({ root_id: "references", relative_path: "notes.md", path: "notes.md", content: "notes" }),
    });
    expect(scoped.artifactTarget).toEqual({ scope: "linked", rootId: "references", relativePath: "notes.md" });
    expect(view({ name: "Read notes.md", status: "done", output: JSON.stringify({ path: "notes.md" }) }).artifactTarget).toBeUndefined();
    expect(view({ name: "read_file", status: "done", meta: JSON.stringify({ path: "main.tex", offset: 4 }) }).artifactTarget).toEqual({
      scope: "project",
      path: "main.tex",
      line: 4,
      page: undefined,
    });
  });

  it("only exposes a session when the output names one", () => {
    expect(view({ name: "spawn_agent", status: "done", output: JSON.stringify({ id: "a", taskPath: "/r" }) }).threadId).toBeUndefined();
    expect(view({ name: "wait_agent", status: "done", output: JSON.stringify({ sessionId: "thread-1" }) }).threadId).toBe("thread-1");
  });

  it("names tools by a normalised name and leaves CLI agent titles alone", () => {
    expect(normalizedToolName(" Read-File ")).toBe("read_file");
    expect(view({ name: "Read main.tex", status: "done", kind: "read" })).toMatchObject({ name: "", acpKind: "read", title: "Read main.tex" });
  });

  it("builds a view once per entry and again after a language switch", async () => {
    const entry: ToolEntry = { id: "t1", name: "read_file", status: "done", output: JSON.stringify({ content: "x" }) };
    const first = view(entry);
    expect(view(entry)).toBe(first);
    expect(view({ ...entry })).not.toBe(first);
    try {
      await applyLocale("de");
      expect(view(entry)).not.toBe(first);
    } finally {
      await applyLocale("en");
    }
  });
});
