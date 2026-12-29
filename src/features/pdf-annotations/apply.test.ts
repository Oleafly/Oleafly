import { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { byAssistant, localOrigin } from "@oleafly/editor/collaboration";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PdfAnnotation } from "@/lib/tauri";

const mocks = vi.hoisted(() => ({
  openLocation: vi.fn(),
  view: null as unknown,
  path: "main.tex" as string | null,
  inline: vi.fn(() => true),
  reveal: vi.fn(),
  quoteRange: vi.fn(() => ({ from: 0, to: 4 })),
  update: vi.fn(async () => true),
  viewMode: "split",
}));

vi.mock("@/store/settings", () => ({ useSettingsStore: { getState: () => ({ viewMode: mocks.viewMode }) } }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.openLocation }));
vi.mock("@oleafly/editor", () => ({
  getEditorView: () => mocks.view,
  getEditorDocumentPath: () => mocks.path,
  revealEditorRange: mocks.reveal,
  quoteRange: mocks.quoteRange,
}));
vi.mock("@/components/editor/cm/inline-ai/openSession", () => ({ openInlineEditWithInstruction: mocks.inline }));
vi.mock("@/store/pdf-annotations", () => ({
  usePdfAnnotationsStore: { getState: () => ({ update: mocks.update }) },
}));

import { directEdit, type EditDeps, editAnnotation, findOnce, revertEdit } from "./apply";
import { editInstruction, INTENT_TASKS } from "./model";

const SOURCE = "\\section{Intro}\nWe show that the result\nholds for every n.\nIt is fast, and fine.\nThe end.\n";

function note(patch: Partial<PdfAnnotation> = {}): PdfAnnotation {
  return {
    id: "a1",
    number: 1,
    kind: "replace",
    comment: "is true",
    quote: { text: "result holds", before: "", after: "" },
    page: 1,
    source: { path: "main.tex", startLine: 2, endLine: 3, excerpt: "We show that the result\nholds for every n." },
    boxes: [],
    build: null,
    origin: "pdf",
    status: "draft",
    placement: "placed",
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  };
}

function editorOf(doc: string) {
  const view = {
    state: EditorState.create({ doc }),
    origins: [] as ReturnType<typeof localOrigin>[],
    dispatch: vi.fn((spec: Parameters<EditorState["update"]>[0]) => {
      const transaction = view.state.update(spec);
      view.origins.push(localOrigin(transaction));
      view.state = transaction.state;
    }),
  };
  return view as typeof view & EditorView;
}

function deps(view: EditorView | null, patch: Partial<EditDeps> = {}): EditDeps & { [K in keyof EditDeps]: ReturnType<typeof vi.fn> } {
  return {
    open: vi.fn(async () => view),
    inline: vi.fn(() => true),
    select: vi.fn(),
    rangeOf: vi.fn(() => ({ from: 3, to: 9 })),
    update: vi.fn(async () => true),
    byAssistant: vi.fn(byAssistant),
    ...patch,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.viewMode = "split";
});

describe("finding the passage to edit", () => {
  const doc = Text.of(SOURCE.split("\n"));

  it("finds the passage once near its lines, across a line break", () => {
    const found = findOnce(doc, 2, 3, "result holds");
    expect(found && doc.sliceString(found.from, found.to)).toBe("result\nholds");
    expect(findOnce(doc, 2, 2, "missing words")).toBeNull();
    expect(findOnce(doc, 2, 2, "   ")).toBeNull();
    expect(findOnce(Text.of(["a b", "a b"]), 1, 1, "a b")).toBeNull();
    expect(findOnce(doc, 9, 12, "The end.")).not.toBeNull();
    expect(findOnce(doc, 40, 90, "The end.")).toBeNull();
    expect(findOnce(doc, 2, 2, "fast (x)")).toBeNull();
  });

  it("builds deletions without leftover spaces, replacements and insertions, with context for a revert", () => {
    const deleted = directEdit(note({ kind: "delete", quote: { text: "the result", before: "", after: "" } }), doc, 2, 3, "main.tex");
    expect(deleted?.change).toMatchObject({ insert: "" });
    expect(doc.sliceString(deleted?.change.from ?? 0, deleted?.change.to ?? 0)).toBe("the result");
    const comma = directEdit(note({ kind: "delete", quote: { text: "fast", before: "", after: "" } }), doc, 4, 4, "main.tex");
    expect(doc.sliceString(comma?.change.from ?? 0, comma?.change.to ?? 0)).toBe(" fast");
    const spaced = directEdit(note({ kind: "delete", quote: { text: "show", before: "", after: "" } }), doc, 2, 2, "main.tex");
    expect(doc.sliceString(spaced?.change.from ?? 0, spaced?.change.to ?? 0)).toBe("show ");
    const edge = directEdit(note({ kind: "delete", quote: { text: "We", before: "", after: "" } }), doc, 2, 2, "main.tex");
    expect(doc.sliceString(edge?.change.from ?? 0, edge?.change.to ?? 0)).toBe("We");

    const replaced = directEdit(note(), doc, 2, 3, "main.tex");
    expect(replaced?.change.insert).toBe("is true");
    expect(replaced?.applied.path).toBe("main.tex");
    expect(replaced?.applied.before).toContain("result\nholds");
    expect(replaced?.applied.after).toContain("the is true for");

    const inserted = directEdit(note({ kind: "insert", comment: " always" }), doc, 2, 3, "main.tex");
    expect(inserted?.change.from).toBe(inserted?.change.to);
    expect(inserted?.applied.after).toContain("holds always for");

    expect(directEdit(note({ kind: "comment" }), doc, 2, 3, "main.tex")).toBeNull();
    expect(directEdit(note({ kind: "region" }), doc, 2, 3, "main.tex")).toBeNull();
    expect(directEdit(note({ quote: { text: "nowhere", before: "", after: "" } }), doc, 2, 3, "main.tex")).toBeNull();
  });

  it("leaves a look-alike alone when the passage itself is written differently in the source", () => {
    const deep = { text: "deep model", before: "We use a ", after: " for parsing." };
    const marked = Text.of(["We use a \\emph{deep} model for parsing.", "", "The deep model is slow."]);
    const removal = (quote: PdfAnnotation["quote"], source: Text, start = 1, end = start) =>
      directEdit(note({ kind: "delete", quote }), source, start, end, "main.tex");
    expect(removal(deep, marked)).toBeNull();
    expect(removal({ ...deep, before: "", after: "" }, marked)).toBeNull();
    expect(removal({ ...deep, after: "" }, Text.of(["We use a \\emph{deep} model, and the deep model is slow."]))).toBeNull();

    const near = Text.of(["\\section{Intro}", "", "", "We use a deep model for parsing."]);
    expect(removal(deep, near)?.applied.after).toContain("We use a for parsing.");
    expect(removal({ ...deep, before: "We use a ", after: "\u200b" }, near)).not.toBeNull();
    expect(removal({ ...deep, before: "", after: " for pars-\nting." }, near)).not.toBeNull();
    const cited = Text.of(["\\item deep model~\\cite{a} wins."]);
    expect(removal({ ...deep, before: "Earlier words ", after: " [1] wins." }, cited)).not.toBeNull();
    expect(removal({ ...deep, before: "the last line", after: " is slow" }, Text.of(["The deep model is slow."]))).toBeNull();
  });

  it("puts a space before inserted words, but not before punctuation or where words run together", () => {
    const inserted = (comment: string, source = "We show that the result holds here.", text = "result holds") =>
      directEdit(note({ kind: "insert", comment, quote: { text, before: "", after: "" } }), Text.of([source]), 1, 1, "main.tex")?.change.insert;
    expect(inserted("always")).toBe(" always");
    expect(inserted(" always")).toBe(" always");
    expect(inserted(", as before")).toBe(", as before");
    expect(inserted("总是", "结果成立。", "结果")).toBe("总是");
  });

  it("reverts an edit only when the edited text is still there once", () => {
    const applied = { path: "main.tex", before: "the result holds", after: "the claim" };
    const change = revertEdit(applied, Text.of(["We show the claim here."]));
    expect(change).toEqual({ from: 8, to: 17, insert: "the result holds" });
    expect(revertEdit(applied, Text.of(["nothing"]))).toBeNull();
    expect(revertEdit(applied, Text.of(["the claim and the claim"]))).toBeNull();
    expect(revertEdit({ ...applied, after: "" }, Text.of(["x"]))).toBeNull();
  });
});

describe("editing the source from an annotation", () => {
  it("applies a replacement as one edit and marks the annotation addressed", async () => {
    const view = editorOf(SOURCE);
    const use = deps(view);
    await expect(editAnnotation(note(), "apply", use)).resolves.toBe("applied");
    expect(use.open).toHaveBeenCalledWith("main.tex", 2, "behind");
    expect(view.state.doc.toString()).toContain("the is true for every n.");
    expect(view.dispatch.mock.calls[0][0]).toMatchObject({ userEvent: "input.annotation" });
    expect(use.update).toHaveBeenCalledWith([
      expect.objectContaining({ id: "a1", status: "addressed", applied: expect.objectContaining({ path: "main.tex" }) }),
    ]);
    expect(use.update.mock.calls[0][0][0]).not.toHaveProperty("decision");

    expect(view.origins).toEqual([undefined]);

    const reviewed = editorOf(SOURCE);
    const finding = deps(reviewed);
    await editAnnotation(note({ origin: "aiReview" }), "apply", finding);
    expect(finding.update.mock.calls[0][0][0]).toMatchObject({ decision: "accepted", applied: { byAssistant: true } });
    expect(reviewed.origins).toEqual(["assistant"]);
  });

  it("takes the edit back out when the annotation cannot record it", async () => {
    const view = editorOf(SOURCE);
    await expect(editAnnotation(note(), "apply", deps(view, { update: vi.fn(async () => false) }))).rejects.toThrow();
    expect(view.state.doc.toString()).toBe(SOURCE);
    expect(view.origins).toEqual([undefined, undefined]);
    const finding = editorOf(SOURCE);
    const unsaved = deps(finding, { update: vi.fn(async () => false) });
    await expect(editAnnotation(note({ origin: "aiReview" }), "apply", unsaved)).rejects.toThrow();
    expect(finding.origins).toEqual(["assistant", "undo"]);

    const moved = editorOf(SOURCE);
    const typed = async () => {
      moved.dispatch({ changes: { from: 0, insert: "x" } });
      return false;
    };
    await expect(editAnnotation(note({ kind: "delete" }), "apply", deps(moved, { update: vi.fn(typed) }))).rejects.toThrow();
    expect(moved.state.doc.toString()).toBe(`x${SOURCE.replace(" result\nholds", "")}`);
  });

  it("hands an edit it cannot place exactly to the inline AI edit, and records it once accepted", async () => {
    const view = editorOf(SOURCE);
    const use = deps(view);
    const annotation = note({ quote: { text: "a passage the PDF spells differently", before: "", after: "" } });
    await expect(editAnnotation(annotation, "apply", use)).resolves.toBe("inline");
    expect(use.select).toHaveBeenCalledWith(view, 3, 9);
    expect(use.inline).toHaveBeenCalledWith(view, editInstruction(annotation), expect.any(Function));
    const settle = use.inline.mock.calls[0][2] as (settled: { accepted: boolean; original: string; proposed: string }) => void;
    settle({ accepted: false, original: "a", proposed: "b" });
    expect(use.update).not.toHaveBeenCalled();
    settle({ accepted: true, original: "a", proposed: "b" });
    expect(use.update).toHaveBeenCalledWith([
      { id: "a1", status: "addressed", applied: { path: "main.tex", before: "a", after: "b", byAssistant: true } },
    ]);

    const busy = deps(editorOf(SOURCE), { inline: vi.fn(() => false) });
    await expect(editAnnotation(annotation, "apply", busy)).resolves.toBe("busy");
  });

  it("revises a comment with its requested revision in the inline edit, with the editor focused", async () => {
    const view = editorOf(SOURCE);
    const use = deps(view);
    await expect(editAnnotation(note({ kind: "comment", intent: "shorten", comment: "" }), "revise", use)).resolves.toBe("inline");
    expect(use.open).toHaveBeenCalledWith("main.tex", 2, "focused");
    expect(use.inline).toHaveBeenCalledWith(view, INTENT_TASKS.shorten, expect.any(Function));
  });

  it("shows the passage in the source without editing it", async () => {
    const view = editorOf(SOURCE);
    const use = deps(view);
    await expect(editAnnotation(note(), "show", use)).resolves.toBe("applied");
    expect(use.select).toHaveBeenCalledWith(view, 3, 9);
    expect(view.dispatch).not.toHaveBeenCalled();
    await expect(editAnnotation(note(), "show", deps(null))).resolves.toBe("noSource");
  });

  it("says when the source cannot be opened", async () => {
    await expect(editAnnotation(note({ source: null }), "apply", deps(editorOf(SOURCE)))).resolves.toBe("noSource");
    await expect(editAnnotation(note(), "revise", deps(null))).resolves.toBe("noSource");
  });

  it("reverts an applied edit and reopens the annotation", async () => {
    const view = editorOf("We show that the is true for every n.");
    const use = deps(view);
    const applied = { path: "main.tex", before: "the result holds for", after: "the is true for" };
    await expect(editAnnotation(note({ applied, status: "addressed" }), "revert", use)).resolves.toBe("applied");
    expect(view.state.doc.toString()).toBe("We show that the result holds for every n.");
    expect(use.update).toHaveBeenCalledWith([{ id: "a1", status: "draft", applied: null, decision: null }]);
    expect(view.origins).toEqual([undefined]);
    const revised = editorOf("We show that the is true for every n.");
    await editAnnotation(note({ applied: { ...applied, byAssistant: true } }), "revert", deps(revised));
    expect(revised.origins).toEqual(["undo"]);

    await expect(editAnnotation(note(), "revert", use)).resolves.toBe("changed");
    await expect(editAnnotation(note({ applied, source: null }), "revert", deps(null))).resolves.toBe("noSource");
    await expect(editAnnotation(note({ applied }), "revert", deps(editorOf("rewritten since")))).resolves.toBe("changed");
  });

  it("opens the file through the app and edits the editor's view by default", async () => {
    const view = editorOf(SOURCE);
    mocks.view = view;
    mocks.path = "main.tex";
    mocks.openLocation.mockResolvedValue(true);
    await expect(editAnnotation(note(), "apply")).resolves.toBe("applied");
    expect(mocks.openLocation).toHaveBeenCalledExactlyOnceWith({ path: "main.tex", line: 2 }, { keepFocus: true, showEditor: true });
    expect(mocks.update).toHaveBeenCalled();

    await expect(editAnnotation(note({ kind: "comment" }), "revise")).resolves.toBe("inline");
    expect(mocks.openLocation).toHaveBeenLastCalledWith({ path: "main.tex", line: 2 }, { keepFocus: false, showEditor: true });
    expect(mocks.reveal).toHaveBeenCalledWith(view, 0, 4);
    expect(mocks.inline).toHaveBeenCalled();

    mocks.path = "other.tex";
    await expect(editAnnotation(note(), "apply")).resolves.toBe("noSource");
    mocks.path = "main.tex";
    mocks.openLocation.mockResolvedValue(false);
    await expect(editAnnotation(note(), "apply")).resolves.toBe("noSource");
  });

  it("keeps the PDF view unless an edit needs the editor", async () => {
    const asked = () => mocks.openLocation.mock.calls.map(([, options]) => options.showEditor);
    mocks.viewMode = "pdf";
    mocks.path = "main.tex";
    mocks.view = editorOf(SOURCE);
    mocks.openLocation.mockResolvedValue(true);
    await expect(editAnnotation(note(), "follow")).resolves.toBe("applied");
    expect(mocks.reveal).toHaveBeenCalledWith(mocks.view, 0, 4);
    await expect(editAnnotation(note(), "apply")).resolves.toBe("applied");
    expect(asked()).toEqual([false, false]);

    mocks.openLocation.mockClear();
    mocks.view = editorOf("Nothing to match.");
    await expect(editAnnotation(note(), "apply")).resolves.toBe("inline");
    expect(asked()).toEqual([false, true]);
  });

  it("opens the editor for an edit, but not for a look, when there is none yet", async () => {
    mocks.viewMode = "pdf";
    mocks.path = "main.tex";
    mocks.view = null;
    mocks.openLocation.mockImplementation(async (_target, options: { showEditor: boolean }) => {
      if (options.showEditor) mocks.view = editorOf(SOURCE);
      return options.showEditor;
    });
    await expect(editAnnotation(note(), "follow")).resolves.toBe("applied");
    expect(mocks.openLocation).not.toHaveBeenCalled();
    await expect(editAnnotation(note(), "apply")).resolves.toBe("applied");
    expect(mocks.openLocation).toHaveBeenCalledExactlyOnceWith({ path: "main.tex", line: 2 }, { keepFocus: true, showEditor: true });
  });
});
