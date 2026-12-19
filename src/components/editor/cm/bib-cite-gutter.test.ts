// @vitest-environment jsdom
import { EditorSelection, EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { useFilesStore } from "@/store/files";
import { useIndexStore } from "@/store/project-index";
import { bibCiteGutter, bibEntryKey, bibEntryRangeAt } from "./bib-cite-gutter";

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

  it("spans the entry under a position, from its head to the next entry, and ends the band at its last text line", () => {
    const range = bibEntryRangeAt(doc, BIB.indexOf("1984"));
    expect(range).toEqual({ from: BIB.indexOf("@book"), to: BIB.indexOf("@article"), first: 3, last: 6 });
  });

  it("runs the last entry to the end of the file", () => {
    expect(bibEntryRangeAt(doc, BIB.indexOf("Communication"))).toMatchObject({
      from: BIB.indexOf("@article"),
      to: BIB.length,
      first: 8,
      last: 10,
    });
  });

  it("finds nothing on a string definition or before the first entry", () => {
    expect(bibEntryRangeAt(doc, 3)).toBeNull();
    expect(bibEntryRangeAt(doc, BIB.indexOf("\n\n@book") + 1)).toBeNull();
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
