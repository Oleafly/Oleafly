import { describe, expect, it } from "vitest";
import { parseSnippetFile, serializeSnippetFile } from "./file";
import { snippetForKeys, snippetsByKeys } from "./keys";
import { buildLibrary } from "./library";
import { environmentsAllow, listMatches } from "./match";
import { sharesDocuments } from "./shares";
import type { LayerId, SnippetRecord } from "./types";

const file = (entries: Record<string, unknown>, layer: LayerId = "user", name: string = layer) => parseSnippetFile(JSON.stringify(entries), name, layer);
const library = (...files: ReturnType<typeof file>[]) =>
  buildLibrary({ files, disabledCollections: new Set(), overrides: [], disabledRegex: new Set() });
const pick = (records: readonly SnippetRecord[], ...rest: [Parameters<typeof snippetForKeys>[1], Parameters<typeof snippetForKeys>[2], string?]) =>
  snippetForKeys(records, rest[0], rest[1], (record) => record.place === "any" || record.place === (rest[2] ?? "text"))?.id;

describe("the keys of a snippet file", () => {
  it("reads and writes them", () => {
    const parsed = file({ hl: { body: "\\hl{$SELECTION}", keys: "Shift-F1", languages: ["latex"] } });
    expect(parsed.problems).toEqual([]);
    expect(parsed.records[0].keys).toBe("Shift-F1");
    expect(JSON.parse(serializeSnippetFile(parsed.records)).hl).toMatchObject({ keys: "Shift-F1", languages: ["latex"] });
  });

  it.each(["Mod-Alt-h", "F5", "Ctrl--", "Mod-Space", "cmd-Shift-ArrowUp"])("accepts %s", (keys) => {
    expect(file({ a: { body: "x", keys } }).records[0].keys).toBe(keys);
  });

  it.each(["Mod-", "Hyper-a", "Mod-k Mod-h", 5])("keeps the snippet and drops %s", (keys) => {
    const parsed = file({ a: { body: "x", keys } });
    expect(parsed.records[0].keys).toBeUndefined();
    expect(parsed.problems).toMatchObject([{ code: "bad-keys", severity: "warning" }]);
  });

  it("changes them for a snippet that came with the app", () => {
    const built = buildLibrary({
      files: [file({ a: { body: "x" } }, "builtin")],
      disabledCollections: new Set(),
      overrides: [{ id: "a", collection: "builtin", patch: { keys: "Shift-F2" } }],
      disabledRegex: new Set(),
    });
    expect([...snippetsByKeys(built).keys()]).toEqual(["Shift-F2"]);
  });
});

describe("Quarto and Calepin", () => {
  it("narrow Markdown and Typst, and lose to the whole language", () => {
    const parsed = file({
      q: { body: "q", languages: ["quarto", "latex"] },
      c: { body: "c", languages: ["calepin"] },
      both: { body: "b", languages: ["markdown", "quarto"] },
    });
    expect(parsed.records.map(({ languages, dialects }) => [languages, dialects])).toEqual([
      [["latex", "markdown"], ["quarto"]],
      [["typst"], ["calepin"]],
      [["markdown"], undefined],
    ]);
    const written = JSON.parse(serializeSnippetFile(parsed.records));
    expect(written.q.languages).toEqual(["latex", "quarto"]);
    expect(written.c.languages).toEqual(["calepin"]);
  });

  it("show their snippets only in their own documents", () => {
    const index = library(file({ note: { prefix: "callout", body: "x", languages: ["quarto"] } })).forLanguage("markdown");
    const found = (dialect: "quarto" | null) => listMatches(index, { language: "markdown", lineBefore: "call", dialect }, "call").length;
    expect(found("quarto")).toBe(1);
    expect(found(null)).toBe(0);
  });
});

describe("snippetForKeys", () => {
  const records = library(
    file({
      any: { body: "any", keys: "Shift-F1" },
      math: { body: "math", keys: "Shift-F1", where: "math", languages: ["latex"] },
      quarto: { body: "quarto", keys: "Shift-F1", languages: ["quarto"] },
      typst: { body: "typst", keys: "Shift-F1", languages: ["typst"], where: "math" },
    }),
    file({ pack: { body: "pack", keys: "Shift-F1" } }, "pack"),
  ).records;

  it("prefers the place, then Quarto, then your own", () => {
    expect(pick(records, "latex", null)).toBe("any");
    expect(pick(records, "latex", null, "math")).toBe("math");
    expect(pick(records, "markdown", "quarto")).toBe("quarto");
    expect(pick(records, "markdown", null)).toBe("any");
  });

  it("runs the only match wherever the cursor is, and nothing in another language", () => {
    const only = records.filter(({ id }) => id === "typst");
    expect(pick(only, "typst", null, "text")).toBe("typst");
    expect(pick(only, "latex", null, "math")).toBeUndefined();
  });
});

describe("snippets limited to environments", () => {
  const { records } = file({
    any: { body: "x", keys: "Shift-F1", languages: ["latex"] },
    math: { body: "x", keys: "Shift-F1", languages: ["latex"], where: "math" },
    align: { body: "x", keys: "Shift-F1", languages: ["latex"], inEnvironments: ["align"] },
    starred: { body: "x", languages: ["latex"], inEnvironments: ["align*"] },
    gather: { body: "x", languages: ["latex"], inEnvironments: ["gather"] },
    both: { body: "x", languages: ["latex"], inEnvironments: ["gather", "align"] },
    elsewhere: { body: "x", languages: ["latex"], notInEnvironments: ["align", "figure"] },
  });
  const record = (id: string) => records.find((candidate) => candidate.id === id) ?? expect.fail(id);
  const inside = (open: string[]) =>
    snippetForKeys(records.filter(({ keys }) => keys), "latex", null, (candidate) => environmentsAllow(candidate, open))?.id;

  it("win a shared shortcut there and leave it alone elsewhere", () => {
    expect(inside(["document", "align"])).toBe("align");
    expect(inside(["document", "align*"])).toBe("align");
    expect(inside(["document"])).toBe("math");
  });

  it.each([
    ["align", "gather", false],
    ["starred", "gather", false],
    ["align", "elsewhere", false],
    ["starred", "elsewhere", false],
    ["align", "starred", true],
    ["both", "align", true],
    ["both", "elsewhere", true],
    ["gather", "elsewhere", true],
    ["align", "any", true],
  ])("%s and %s share documents: %s", (a, b, expected) => {
    expect(sharesDocuments(record(a), record(b))).toBe(expected);
    expect(sharesDocuments(record(b), record(a))).toBe(expected);
  });
});

describe("sharesDocuments", () => {
  const [text, math, display, typst] = file({
    text: { body: "x", where: "text", languages: ["latex"] },
    math: { body: "x", where: "math", languages: ["latex"] },
    display: { body: "x", where: "display-math", languages: ["latex"] },
    typst: { body: "x", languages: ["typst"] },
  }).records;

  it("needs a common language and place", () => {
    expect(sharesDocuments(text, math)).toBe(false);
    expect(sharesDocuments(math, display)).toBe(true);
    expect(sharesDocuments(text, typst)).toBe(false);
    expect(sharesDocuments(text, { ...text, place: "any" })).toBe(true);
  });
});
