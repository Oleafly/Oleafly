// @vitest-environment jsdom
import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { bibCiteGutter, bibEntryKey, bibEntryRangeAt, bibEntryRemovalAt } from "./bib-cite-gutter";

const BIB = [
  "@string{nips = {NeurIPS}}",
  "",
  "@book{knuth,",
  "  title = {The TeXbook},",
  "  year = {1984}",
  "}",
  "",
  "@article{shannon,",
  "  title = {Communication}",
  "}",
  "",
].join("\n");

function citation(name: string, at: number) {
  return { id: `${name}${at}`, kind: "citation", name, location: { file: "main.tex", range: { from: at, to: at + 1 } } };
}

function seed(projectId: string | null, names: readonly string[]) {
  useFilesStore.setState({ projectId } as never);
  useIndexStore.setState({
    intelligenceState: {
      status: "success",
      identity: null,
      stale: false,
      data: { identity: { projectId: "p" }, uses: names.map((name, index) => citation(name, index)), diagnostics: [] },
    },
  } as never);
}

const views: EditorView[] = [];

function editor(head: number): EditorView {
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({ doc: BIB, selection: EditorSelection.cursor(head), extensions: bibCiteGutter() }),
  });
  views.push(view);
  return view;
}

function badges(view: EditorView): string[] {
  return [...view.dom.querySelectorAll<HTMLElement>(".cm-gutterElement")]
    .filter((cell) => cell.style.visibility !== "hidden")
    .flatMap((cell) => [...cell.querySelectorAll("span")].map((badge) => badge.textContent ?? ""));
}

function bandLines(view: EditorView): string[] {
  return [...view.contentDOM.querySelectorAll(".cm-line.bg-primary\\/5")].map((line) => line.textContent ?? "");
}

beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  useFilesStore.setState({ projectId: null } as never);
  useIndexStore.setState({ intelligenceState: { status: "idle", identity: null, data: null, stale: false } } as never);
});

describe("bibEntryKey", () => {
  it("reads the key of a reference head and skips strings, comments and other lines", () => {
    expect(bibEntryKey("@book{knuth,")).toBe("knuth");
    expect(bibEntryKey("  @InProceedings ( vaswani2017 ,")).toBe("vaswani2017");
    expect(bibEntryKey("@string{nips = {NeurIPS}}")).toBeNull();
    expect(bibEntryKey("@comment{x,")).toBeNull();
    expect(bibEntryKey("  title = {The TeXbook},")).toBeNull();
  });
});

describe("bibEntryRangeAt", () => {
  const doc = Text.of(BIB.split("\n"));

  it("bands the entry under a position from its head line to its last text line", () => {
    expect(bibEntryRangeAt(doc, BIB.indexOf("1984"))).toEqual({ first: 3, last: 6 });
  });

  it("ends the last entry's band before the blank lines at the end of the file", () => {
    expect(bibEntryRangeAt(doc, BIB.indexOf("Communication"))).toEqual({ first: 8, last: 10 });
  });

  it("finds nothing on a string definition or before the first entry", () => {
    expect(bibEntryRangeAt(doc, 3)).toBeNull();
    expect(bibEntryRangeAt(doc, BIB.indexOf("\n\n@book") + 1)).toBeNull();
  });
});

describe("bibEntryRemovalAt", () => {
  const THREE = "@book{a,\n  x={1}\n}\n\n@book{b,\n  x={2}\n}\n\n@book{c,\n  x={3}\n}\n";
  const WIDE = "@book{a,\n}\n\n\n@book{b,\n}\n\n\n@book{c,\n}\n";

  function removed(text: string, at: number, key: string): string | null {
    const doc = Text.of(text.split("\n"));
    const removal = bibEntryRemovalAt(doc, at, key);
    return removal ? doc.replace(removal.from, removal.to, Text.empty).toString() : null;
  }

  it("takes the blank line after a first or middle entry and keeps the one before it", () => {
    expect(removed(BIB, BIB.indexOf("@book"), "knuth")).toBe(
      "@string{nips = {NeurIPS}}\n\n@article{shannon,\n  title = {Communication}\n}\n",
    );
    expect(removed(THREE, THREE.indexOf("@book{b"), "b")).toBe("@book{a,\n  x={1}\n}\n\n@book{c,\n  x={3}\n}\n");
    expect(removed(WIDE, WIDE.indexOf("@book{b"), "b")).toBe("@book{a,\n}\n\n\n@book{c,\n}\n");
  });

  it("takes the blank lines before the last entry so the file ends with one line break", () => {
    expect(removed(BIB, BIB.indexOf("@article"), "shannon")).toBe(BIB.slice(0, BIB.indexOf("\n\n@article") + 1));
    expect(removed(WIDE, WIDE.indexOf("@book{c"), "c")).toBe("@book{a,\n}\n\n\n@book{b,\n}\n");
    for (const text of ["@book{a,\n}\n\n@book{b,\n}", "@book{a,\n}\n\n@book{b,\n}\n\n\n"]) {
      expect(removed(text, text.indexOf("@book{b"), "b")).toBe("@book{a,\n}\n");
    }
    const strings = '@string{x = {y}}\n\n@preamble{"\\foo"}\n\n@book{a,\n}\n';
    expect(removed(strings, strings.indexOf("@book"), "a")).toBe('@string{x = {y}}\n\n@preamble{"\\foo"}\n');
  });

  it("empties a file whose only entry is removed", () => {
    expect(removed("@book{a,\n  x={1}\n}\n", 0, "a")).toBe("");
    expect(removed("\n\n@book{a,\n  x={1}\n}\n", 2, "a")).toBe("");
    expect(removed("@book{a,\n  x={1}\n}", 0, "a")).toBe("");
  });

  it("keeps comments between entries and after the last one", () => {
    const header = "% header\n\n@book{a,\n}\n\n% Chapter 3\n@book{b,\n}\n";
    expect(removed(header, header.indexOf("@book{a"), "a")).toBe("% header\n\n% Chapter 3\n@book{b,\n}\n");
    const trailer = "@book{a,\n}\n\n@book{b,\n}\n\n% end\n";
    expect(removed(trailer, trailer.indexOf("@book{b"), "b")).toBe("@book{a,\n}\n\n% end\n");
  });

  it("removes an entry whole when a body line starts with @ or its key sits on the next line", () => {
    expect(removed("@misc{a,\n  note = {Contact\n@someone}\n}\n\n@book{b,\n}\n", 0, "a")).toBe("@book{b,\n}\n");
    const split = "@book{a,\n}\n\n@article{\n  b,\n  x={1}\n}\n\n@book{c,\n}\n";
    expect(removed(split, split.indexOf("@article"), "b")).toBe("@book{a,\n}\n\n@book{c,\n}\n");
  });

  it("keeps the next entry when it starts on the removed entry's closing line", () => {
    expect(removed("@book{a,\n  x={1}\n}@book{b,\n  x={2}\n}\n", 0, "a")).toBe("@book{b,\n  x={2}\n}\n");
    const shared = "@book{a, x={1}} @book{b, x={2}}\n";
    expect(removed(shared, 0, "a")).toBe(" @book{b, x={2}}\n");
    expect(removed(shared, shared.indexOf("@book{b"), "b")).toBeNull();
  });

  it("removes nothing away from an entry head, on another entry, or on an unclosed entry", () => {
    expect(removed(BIB, 3, "nips")).toBeNull();
    expect(removed(BIB, BIB.indexOf("\n\n@book") + 1, "knuth")).toBeNull();
    expect(removed(BIB, BIB.indexOf("1984"), "knuth")).toBeNull();
    expect(removed("@book{a,\n  x={1}\n}\n\n@misc{stub}\n", 0, "stub")).toBeNull();
    expect(removed(THREE, 0, "b")).toBeNull();
    const commented = "@book{z,\n}\n\n% @book{k, x={old}}\n\n@book{k,\n}\n";
    expect(removed(commented, commented.indexOf("@book{k"), "k")).toBeNull();
    expect(removed("@book{a,\n  title = {x\n\n@book{b,\n  x={2}\n}\n", 0, "a")).toBeNull();
  });

  it("keeps carriage returns in a document that holds them", () => {
    const crlf = "@book{a,\r\n}\r\n\r\n@book{b,\r\n}\r\n";
    expect(removed(crlf, crlf.indexOf("@book{b"), "b")).toBe("@book{a,\r\n}\r\n");
  });
});

describe("bibCiteGutter", () => {
  it("puts each entry's cite count beside its head and tints the entry under the cursor", () => {
    seed("p", ["shannon", "shannon", "other"]);
    const view = editor(BIB.indexOf("1984"));
    expect(badges(view)).toEqual(["0", "2"]);
    expect(view.dom.querySelector("[title='Not cited']")).toHaveTextContent("0");
    expect(bandLines(view)).toEqual(["@book{knuth,", "  title = {The TeXbook},", "  year = {1984}", "}"]);
  });

  it("shows no counts without an analysis of the open project", () => {
    seed("other", ["knuth"]);
    expect(badges(editor(0))).toEqual([]);
  });

  it("moves the tint with the cursor and drops it outside an entry", () => {
    seed("p", []);
    const view = editor(BIB.indexOf("Communication"));
    expect(bandLines(view)[0]).toBe("@article{shannon,");
    view.dispatch({ selection: EditorSelection.cursor(2) });
    expect(bandLines(view)).toEqual([]);
  });

  it("refreshes the counts when a new analysis arrives", async () => {
    seed("p", []);
    const view = editor(0);
    expect(badges(view)).toEqual(["0", "0"]);
    seed("p", ["knuth"]);
    await Promise.resolve();
    expect(badges(view)).toEqual(["1", "0"]);
    view.destroy();
    seed("p", ["knuth", "knuth"]);
    await Promise.resolve();
  });
});
