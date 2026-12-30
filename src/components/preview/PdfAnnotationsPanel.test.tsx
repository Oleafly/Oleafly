// @vitest-environment jsdom
import { loadNamespace } from "@/i18n";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import type { PdfAnnotation } from "@/lib/tauri";
import { usePdfAnnotationsStore } from "@/store/pdf-annotations";
import { openBySection, PdfAnnotationsPanel, sectionsOf } from "./PdfAnnotationsPanel";

const strings = enAnnotations;
const label = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replace(`{{${key}}}`, String(value)), text);

const mocks = vi.hoisted(() => ({
  confirmAction: vi.fn(async () => true),
  update: vi.fn(),
  remove: vi.fn(),
  add: vi.fn(),
  toastInfo: vi.fn(),
}));
vi.mock("@/store/confirm-dialog", () => ({ confirmAction: mocks.confirmAction }));
vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  pdfAnnotationsUpdate: mocks.update,
  pdfAnnotationsDelete: mocks.remove,
  pdfAnnotationsAdd: mocks.add,
}));
vi.mock("@/lib/toast", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/toast")>();
  return { ...original, toast: { ...original.toast, info: mocks.toastInfo } };
});

function note(patch: Partial<PdfAnnotation> = {}): PdfAnnotation {
  return {
    id: "a",
    number: 1,
    kind: "comment",
    comment: "Say what the bound depends on.",
    quote: { text: "the bound holds", before: "", after: "" },
    page: 2,
    source: { path: "sections/proof.tex", startLine: 40, endLine: 42, excerpt: "" },
    boxes: [],
    build: "current",
    origin: "pdf",
    status: "draft",
    placement: "placed",
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  };
}

function finding(patch: Partial<PdfAnnotation> = {}): PdfAnnotation {
  return note({
    id: "f",
    number: 5,
    origin: "aiReview",
    kind: "replace",
    comment: "the bound is tight",
    rationale: "Says more than the proof shows.",
    category: "unsupportedClaim",
    model: "GLM-5.3",
    ...patch,
  });
}

const heading = (line: number, title: string, level = 2) => ({ line, title, level });
const at = (id: string, path: string, line: number, patch: Partial<PdfAnnotation> = {}) =>
  note({ id, source: { path, startLine: line, endLine: line, excerpt: "" }, ...patch });
const rowsOf = (items: PdfAnnotation[], outlines: Parameters<typeof sectionsOf>[1]) =>
  sectionsOf(items, outlines).map(({ file, title, members }) => [file, title, members.map((item) => item.id)]);

function renderPanel(props: Partial<Parameters<typeof PdfAnnotationsPanel>[0]> = {}) {
  const handlers = {
    onSend: vi.fn(),
    onShow: vi.fn(),
    onPlaceAgain: vi.fn(),
    onClose: vi.fn(),
    onEdit: vi.fn(async () => {}),
  };
  render(<PdfAnnotationsPanel id="annotations" open placingId={null} {...handlers} {...props} />);
  return handlers;
}

function seed(items: PdfAnnotation[], error: string | null = null, notices: { readOnly?: boolean; setAside?: boolean } = {}) {
  usePdfAnnotationsStore.setState({
    projectId: "p",
    items,
    loaded: true,
    readOnly: notices.readOnly ?? false,
    setAside: notices.setAside ?? false,
    activeId: null,
    error,
  });
}

beforeAll(async () => {
  await loadNamespace("annotations");
});

const group = (title: string, count: number) => {
  const region = screen.getByRole("region", { name: title });
  expect(region.querySelector("output")?.textContent).toBe(String(count));
  return region;
};
function press(key: string, init: KeyboardEventInit = {}) {
  const target = document.activeElement && document.activeElement !== document.body ? document.activeElement : (document.querySelector("[data-annotation-list]") as HTMLElement);
  fireEvent.keyDown(target, { key, bubbles: true, ...init });
}

const filterTo = (name: RegExp) => userEvent.click(screen.getByRole("radio", { name }));
const card = (id: string) => document.querySelector<HTMLElement>(`li[data-annotation-id="${id}"]`) as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  seed([]);
  mocks.update.mockImplementation(async () => ({ items: usePdfAnnotationsStore.getState().items, revision: 1 }));
  mocks.remove.mockImplementation(async () => ({ items: [], revision: 1 }));
});

describe("PdfAnnotationsPanel", () => {
  it("explains how to annotate when there is nothing yet, and shows a loading line before the list arrives", () => {
    renderPanel();
    expect(screen.getByText(strings.panel.empty)).toBeTruthy();
    cleanup();
    usePdfAnnotationsStore.setState({ loaded: false });
    renderPanel();
    expect(document.querySelector("output")?.textContent).toContain(strings.panel.loading);
  });

  it("groups AI findings, your notes and notes to place, and keeps finished ones under Done", async () => {
    seed([
      note(),
      note({ id: "b", number: 2, kind: "region", comment: "What is this figure?", source: null, quote: { text: "", before: "", after: "" } }),
      note({ id: "c", number: 3, status: "addressed", comment: "Fixed." }),
      note({ id: "d", number: 4, placement: "needsPlacing", comment: "Lost." }),
      finding(),
    ]);
    renderPanel();
    expect(screen.getByRole("radio", { name: /^All/u })).toHaveAttribute("aria-checked", "true");
    const ai = group(strings.panel.groups.ai, 1);
    expect(within(ai).getByText(strings.category.unsupportedClaim)).toBeTruthy();
    expect(within(ai).getByText(strings.state.proposed)).toBeTruthy();
    expect(within(ai).getByText("Says more than the proof shows.")).toBeTruthy();
    const mine = group(strings.panel.groups.mine, 2);
    expect(within(mine).getByText(strings.kind.comment)).toHaveClass("rounded-full", "bg-annotation-tint", "text-annotation-ink");
    expect(within(mine).getByRole("button", { name: /p\. 2 · proof\.tex:40-42/u })).toBeTruthy();
    expect(within(mine).getByText(label(strings.panel.quoted, { quote: "the bound holds" }))).toBeTruthy();
    expect(within(mine).getByText("Say what the bound depends on.")).toBeTruthy();
    expect(within(mine).getByRole("button", { name: /^Show annotation 2 on the PDF/u })).toHaveTextContent("p. 2");
    expect(group(strings.panel.groups.placing, 1)).toBeTruthy();
    expect(group(strings.panel.groups.done, 1)).toBeTruthy();

    await filterTo(/^Open/u);
    expect(screen.queryByRole("region", { name: strings.panel.groups.done })).toBeNull();
    await filterTo(/^Done/u);
    expect(screen.queryByRole("region", { name: strings.panel.groups.mine })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: strings.panel.groups.done }));
    expect(within(group(strings.panel.groups.done, 1)).queryByText(strings.state.addressed)).toBeNull();
    await filterTo(/^All/u);
    expect(group(strings.panel.groups.mine, 2)).toBeTruthy();
    expect(group(strings.panel.groups.done, 1)).toBeTruthy();
  });

  it("says when a filter has nothing to show", async () => {
    seed([note({ status: "resolved" })]);
    renderPanel();
    await filterTo(/^Open/u);
    expect(screen.getByText(strings.panel.noneOpen)).toBeTruthy();
    await filterTo(/^Done/u);
    expect(screen.queryByText(strings.panel.noneDone)).toBeNull();
    cleanup();
    seed([note()]);
    renderPanel();
    await filterTo(/^Done/u);
    expect(screen.getByText(strings.panel.noneDone)).toBeTruthy();
  });

  it("heads notes by file and section, in source order, with notes without a source last", () => {
    const outlines = { "sections/proof.tex": [heading(1, "Introduction"), heading(30, "Proof")] };
    const items = [
      note({ id: "late", number: 1, source: { path: "sections/proof.tex", startLine: 80, endLine: 80, excerpt: "" } }),
      note({ id: "early", number: 2, source: { path: "sections/proof.tex", startLine: 10, endLine: 10, excerpt: "" } }),
      note({ id: "loose", number: 3, source: null, page: 9 }),
      note({ id: "loose2", number: 4, source: null, page: 1 }),
      note({ id: "main", number: 5, source: { path: "main.tex", startLine: 50, endLine: 50, excerpt: "" } }),
    ];
    expect(rowsOf(items, outlines)).toEqual([
      ["main.tex", null, ["main"]],
      ["proof.tex", "Introduction", ["early"]],
      ["proof.tex", "Proof", ["late"]],
      [null, null, ["loose2", "loose"]],
    ]);
    expect(rowsOf(items.slice(0, 1), {})).toEqual([["proof.tex", null, ["late"]]]);
    seed(items);
    renderPanel({ outlines });
    expect(screen.getByText("proof.tex · Introduction")).toBeTruthy();
  });

  it("keeps two headings with the same name apart, and the same name in two files", () => {
    const outlines = { "a/x.tex": [heading(1, "Proof"), heading(20, "Proof")], "b/x.tex": [heading(1, "Proof")] };
    const items = [at("one", "a/x.tex", 5), at("two", "a/x.tex", 25), at("three", "b/x.tex", 5)];
    expect(rowsOf(items, outlines)).toEqual([
      ["x.tex", "Proof", ["one"]],
      ["x.tex", "Proof", ["two"]],
      ["x.tex", "Proof", ["three"]],
    ]);
    expect(new Set(sectionsOf(items, outlines).map((section) => section.key)).size).toBe(3);
  });

  it("heads a section that has notes only under its subsections, once those are more than one", () => {
    const outlines = {
      "main.tex": [heading(1, "Paper", 1), heading(5, "Methods"), heading(10, "Data", 3), heading(20, "Model", 3), heading(30, "Results")],
    };
    const both = [at("data", "main.tex", 12), at("model", "main.tex", 22)];
    expect(rowsOf(both, outlines)).toEqual([
      ["main.tex", "Methods", []],
      ["main.tex", "Data", ["data"]],
      ["main.tex", "Model", ["model"]],
    ]);
    expect(rowsOf(both.slice(0, 1), outlines)).toEqual([["main.tex", "Data", ["data"]]]);
    expect(rowsOf([...both, at("own", "main.tex", 6), at("results", "main.tex", 31)], outlines)).toEqual([
      ["main.tex", "Paper", []],
      ["main.tex", "Methods", ["own"]],
      ["main.tex", "Data", ["data"]],
      ["main.tex", "Model", ["model"]],
      ["main.tex", "Results", ["results"]],
    ]);
  });

  it("counts a section's open notes with those under its subsections, and leaves finished and unplaced ones out", () => {
    const outlines = { "main.tex": [heading(5, "Methods"), heading(10, "Data", 3)] };
    const items = [
      at("before", "main.tex", 2),
      at("own", "main.tex", 6),
      at("sub", "main.tex", 12, { status: "sent" }),
      at("found", "main.tex", 13, { origin: "aiReview" }),
      at("done", "main.tex", 14, { status: "resolved" }),
      at("rejected", "main.tex", 14, { decision: "rejected" }),
      note({ id: "loose", source: null }),
    ];
    const open = openBySection(items, outlines);
    expect(Object.fromEntries([...open].map(([key, members]) => [key, members.map((item) => item.id)]))).toEqual({
      "main.tex:0": ["before", "own", "sub", "found"],
      "main.tex:5": ["own", "sub", "found"],
      "main.tex:10": ["sub", "found"],
    });
  });

  it("shows what a replace, insert and delete change", () => {
    seed([
      note({ kind: "replace", comment: "the bound is tight" }),
      note({ id: "b", number: 2, kind: "insert", comment: " for every n" }),
      note({ id: "c", number: 3, kind: "delete", comment: "" }),
    ]);
    renderPanel();
    const [replace, insert, remove] = within(group(strings.panel.groups.mine, 3)).getAllByRole("listitem");
    expect(within(replace).getByText("holds")).toHaveClass("line-through");
    expect(within(replace).getByText("is tight")).toHaveClass("underline");
    expect(within(insert).getByText("for every n")).toHaveClass("underline");
    expect(within(remove).getByText("the bound holds")).toHaveClass("line-through");
  });

  it("folds Done until it is opened, and remembers that for each project", async () => {
    seed([note({ status: "resolved", comment: "Done already." })]);
    const { unmount } = render(
      <PdfAnnotationsPanel id="annotations" open placingId={null} onSend={vi.fn()} onShow={vi.fn()} onEdit={vi.fn()} onPlaceAgain={vi.fn()} onClose={vi.fn()} />,
    );
    await filterTo(/^Done/u);
    expect(screen.queryByText("Done already.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: strings.panel.groups.done }));
    expect(screen.getByText("Done already.")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("oleafly.pdfAnnotations.folded") ?? "{}")).toEqual({ p: { done: false } });
    unmount();

    renderPanel();
    await filterTo(/^Done/u);
    expect(screen.getByText("Done already.")).toBeTruthy();
  });

  it("opens the group and the filter of a note that becomes the active one", () => {
    seed([note({ status: "resolved", comment: "Done already." })]);
    renderPanel();
    expect(screen.queryByText("Done already.")).toBeNull();
    act(() => usePdfAnnotationsStore.setState({ activeId: "a" }));
    expect(screen.getByText("Done already.")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /^All/u })).toHaveAttribute("aria-checked", "true");
    expect(card("a")).toHaveAttribute("aria-current", "true");
  });

  it("stays on Open when the active note is finished there, and lets Open be chosen again", async () => {
    seed([note(), note({ id: "b", number: 2, comment: "Still open." })]);
    const { onShow } = renderPanel();
    await filterTo(/^Open/u);
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    act(() => usePdfAnnotationsStore.setState({ activeId: "a" }));
    act(() => seed([note({ status: "resolved", comment: "Done already." }), note({ id: "b", number: 2, comment: "Still open." })]));
    act(() => usePdfAnnotationsStore.setState({ activeId: "a" }));
    expect(screen.getByRole("radio", { name: /^Open/u })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("Done already.")).toBeNull();
    press("j");
    press("k");
    expect(onShow.mock.calls.map(([item]) => item.id)).toEqual(["b", "b"]);
    await filterTo(/^All/u);
    expect(screen.getByText("Done already.")).toBeTruthy();
    await filterTo(/^Open/u);
    expect(screen.getByRole("radio", { name: /^Open/u })).toHaveAttribute("aria-checked", "true");
  });

  it("shows a note when its card is clicked anywhere, but not while text in it is selected", () => {
    seed([note()]);
    const { onShow } = renderPanel();
    fireEvent.click(screen.getByText("Say what the bound depends on."));
    expect(onShow).toHaveBeenCalledTimes(1);

    const selection = vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "bound" } as Selection);
    fireEvent.click(screen.getByText("Say what the bound depends on."));
    expect(onShow).toHaveBeenCalledTimes(1);
    selection.mockRestore();

    const tray = card("a").querySelector<HTMLElement>("[data-tray]") as HTMLElement;
    fireEvent.click(within(tray).getAllByRole("button")[0]);
    expect(tray).toHaveAttribute("data-open");
    fireEvent.pointerLeave(tray);
    expect(tray).not.toHaveAttribute("data-open");
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it("scrolls the active note into its list without scrolling anything around the panel", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.hasAttribute("data-side-panel-body") ? rect(0, 100) : rect(150, 190);
    });
    seed([note(), note({ id: "b", number: 2 })]);
    usePdfAnnotationsStore.setState({ activeId: "b" });
    renderPanel();
    const body = document.querySelector<HTMLElement>("[data-side-panel-body]") as HTMLElement;
    expect(body.scrollTop).toBe(90);
    expect(scrollIntoView).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("picks open notes to send by default and sends the ticked ones", async () => {
    seed([note(), note({ id: "b", number: 2, status: "sent" })]);
    const { onSend } = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.send, { n: 1 }) }));
    expect(onSend).toHaveBeenCalledWith([note()]);
    const include = screen.getByRole("button", { name: label(strings.panel.include, { number: 2 }), pressed: false });
    await userEvent.click(include);
    expect(include).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.send, { n: 2 }) }));
    expect(onSend).toHaveBeenLastCalledWith([note(), note({ id: "b", number: 2, status: "sent" })]);
  });

  describe("a section's row", () => {
    const outlines = { "main.tex": [heading(1, "Methods"), heading(10, "Data", 3), heading(20, "Results")] };
    const items = [
      at("own", "main.tex", 2, { number: 1 }),
      at("sub", "main.tex", 12, { number: 2, status: "sent" }),
      at("found", "main.tex", 13, { number: 3, origin: "aiReview" }),
      at("closed", "main.tex", 14, { number: 4, status: "resolved" }),
      at("results", "main.tex", 21, { number: 5 }),
    ];
    const send = (section: string, n: number) =>
      screen.getAllByRole("button", { name: label(strings.panel.sendSection, { section, n }) })[0];
    const include = (section: string) =>
      screen.getAllByRole("checkbox", { name: label(strings.panel.includeSection, { section }) })[0];
    const total = (n: number) => screen.getByRole("button", { name: label(strings.panel.send, { n }) });

    it("sends every open note in the section and its subsections, whatever is ticked", async () => {
      seed(items);
      const { onSend } = renderPanel({ outlines });
      await userEvent.click(screen.getByRole("button", { name: label(strings.panel.include, { number: 1 }) }));
      await userEvent.click(send("Methods", 3));
      expect(onSend).toHaveBeenCalledExactlyOnceWith(items.slice(0, 3));
      await userEvent.click(send("Data", 2));
      expect(onSend).toHaveBeenLastCalledWith(items.slice(1, 3));
    });

    it("ticks and unticks every open note in the section", async () => {
      seed(items);
      const { onSend } = renderPanel({ outlines });
      expect(include("Methods")).toHaveAttribute("aria-checked", "mixed");
      expect(include("Results")).toHaveAttribute("aria-checked", "true");
      await userEvent.click(include("Methods"));
      expect(include("Methods")).toHaveAttribute("aria-checked", "true");
      expect(include("Data")).toHaveAttribute("aria-checked", "true");
      expect(total(4)).toBeTruthy();
      await userEvent.click(include("Data"));
      expect(include("Data")).toHaveAttribute("aria-checked", "false");
      expect(include("Methods")).toHaveAttribute("aria-checked", "mixed");
      await userEvent.click(include("Results"));
      await userEvent.click(total(1));
      expect(onSend).toHaveBeenCalledExactlyOnceWith([items[0]]);
    });

    it("covers the whole file on the row that names only the file", async () => {
      const early = at("early", "main.tex", 1, { number: 6 });
      const other = at("other", "intro.tex", 1, { number: 7 });
      seed([early, ...items, other]);
      const { onSend } = renderPanel({ outlines: { "main.tex": [heading(2, "Methods"), heading(20, "Results")] } });
      await userEvent.click(send("main.tex", 5));
      expect(onSend).toHaveBeenCalledExactlyOnceWith([early, items[0], items[1], items[2], items[4]]);
      await userEvent.click(send("intro.tex", 1));
      expect(onSend).toHaveBeenLastCalledWith([other]);
    });

    it("offers nothing to send for finished notes, or for notes without a source", async () => {
      seed([items[3], note({ id: "loose", source: null })]);
      renderPanel({ outlines });
      await userEvent.click(screen.getByRole("button", { name: strings.panel.groups.done }));
      expect(screen.getByText("main.tex · Data")).toBeTruthy();
      expect(screen.queryByRole("checkbox")).toBeNull();
    });

    it("sends with Enter on its button instead of opening the active note's source", async () => {
      seed(items);
      usePdfAnnotationsStore.setState({ activeId: "own" });
      const { onSend, onEdit } = renderPanel({ outlines });
      send("Results", 1).focus();
      await userEvent.keyboard("{Enter}");
      expect(onSend).toHaveBeenCalledExactlyOnceWith([items[4]]);
      expect(onEdit).not.toHaveBeenCalled();
    });
  });

  it("resolves, reopens, edits and deletes your note, with a Restore after a delete", async () => {
    seed([note()]);
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.resolve, { number: 1 }) }));
    expect(mocks.update).toHaveBeenCalledWith("p", [{ id: "a", status: "resolved" }]);
    cleanup();

    seed([note({ status: "resolved" })]);
    renderPanel();
    await filterTo(/^Done/u);
    await userEvent.click(screen.getByRole("button", { name: strings.panel.groups.done }));
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.reopen, { number: 1 }) }));
    expect(mocks.update).toHaveBeenLastCalledWith("p", [{ id: "a", status: "draft", decision: null }]);
    cleanup();

    seed([note()]);
    renderPanel();
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.edit, { number: 1 }) }));
    const field = screen.getByRole("textbox", { name: label(strings.panel.editComment, { number: 1 }) });
    await userEvent.clear(field);
    await userEvent.type(field, "New comment");
    await userEvent.click(screen.getByRole("button", { name: strings.composer.save }));
    expect(mocks.update).toHaveBeenLastCalledWith("p", [{ id: "a", comment: "New comment" }]);

    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.delete, { number: 1 }) }));
    expect(mocks.remove).toHaveBeenCalledWith("p", ["a"]);
    expect(mocks.toastInfo).toHaveBeenCalledWith(label(strings.panel.deleted, { number: 1 }), expect.objectContaining({ label: strings.composer.restore }));
    mocks.add.mockResolvedValue({ added: [note()], items: [note()], revision: 3 });
    const [, restore] = mocks.toastInfo.mock.calls[0] as [string, { onClick: () => void }];
    restore.onClick();
    await vi.waitFor(() => expect(mocks.add).toHaveBeenCalledWith("p", [expect.objectContaining({ restore: expect.objectContaining({ id: "a", number: 1 }) })]));
  });

  it("revises your comment and applies your edit, and offers Revert once an edit is applied", async () => {
    const applied = { path: "sections/proof.tex", before: "a", after: "b" };
    seed([note(), note({ id: "r", number: 2, kind: "replace", comment: "x" }), note({ id: "z", number: 3, kind: "replace", status: "addressed", applied })]);
    const { onEdit } = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.reviseOne, { number: 1 }) }));
    expect(onEdit).toHaveBeenCalledWith(note(), "revise");
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.applyOne, { number: 2 }) }));
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "r" }), "apply");
    await filterTo(/^All/u);
    await userEvent.click(screen.getByRole("button", { name: strings.panel.groups.done }));
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.revertOne, { number: 3 }) }));
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "z" }), "revert");
    expect(within(card("z")).queryByRole("button", { name: label(strings.panel.reopen, { number: 3 }) })).toBeNull();
  });

  it("accepts, rejects and revises AI findings, and offers a way back after each", async () => {
    seed([finding(), finding({ id: "g", number: 6, kind: "comment", comment: "Unclear subject.", rationale: undefined })]);
    const { onEdit } = renderPanel();
    expect(screen.getByText(strings.panel.groups.ai)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.action.accept, { number: 5 }) }));
    expect(onEdit).toHaveBeenCalledWith(finding(), "apply");
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.action.reject, { number: 5 }) }));
    expect(mocks.update).toHaveBeenLastCalledWith("p", [{ id: "f", decision: "rejected" }]);
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.reviseOne, { number: 6 }) }));
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "g" }), "revise");
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.action.accept, { number: 6 }) }));
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "g" }), "revise");
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.action.comment, { number: 6 }) }));
    expect(screen.getByRole("textbox", { name: label(strings.panel.editComment, { number: 6 }) })).toHaveValue("Unclear subject.");
    cleanup();

    seed([
      finding({ decision: "accepted", status: "addressed", applied: { path: "a", before: "x", after: "y" } }),
      finding({ id: "h", number: 7, decision: "rejected" }),
    ]);
    renderPanel();
    await filterTo(/^Done/u);
    await userEvent.click(screen.getByRole("button", { name: strings.panel.groups.done }));
    expect(within(card("f")).getByText(strings.state.accepted)).toBeTruthy();
    expect(within(card("f")).getByRole("button", { name: label(strings.panel.revertOne, { number: 5 }) })).toBeTruthy();
    expect(within(card("h")).getByText(strings.state.rejected)).toBeTruthy();
    await userEvent.click(within(card("h")).getByRole("button", { name: label(strings.panel.reopen, { number: 7 }) }));
    expect(mocks.update).toHaveBeenLastCalledWith("p", [{ id: "h", decision: null, status: "draft" }]);
  });

  it("shows a spinner on a note while its edit is being made", () => {
    seed([note()]);
    renderPanel({ revising: ["a"] });
    expect(within(card("a")).getByRole("status")).toHaveTextContent(strings.panel.revising);
    expect(within(card("a")).getByText(strings.state.revising)).toBeTruthy();
  });

  it("shows the passage on the PDF and in the source from a note's place", async () => {
    seed([note()]);
    const { onShow, onEdit } = renderPanel();
    await userEvent.click(screen.getByRole("button", { name: /^Show annotation 1 on the PDF/u }));
    expect(onShow).toHaveBeenCalledWith(note());
    expect(onEdit).toHaveBeenCalledWith(note(), "follow");
  });

  it("keeps a card's actions in a tray beside its kind, opened by the tray button", async () => {
    seed([note()]);
    renderPanel();
    const trigger = within(card("a")).getByRole("button", { name: label(strings.panel.actionsFor, { number: 1 }) });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger.parentElement).toHaveAttribute("data-open", "true");
    expect(within(card("a")).getByRole("button", { name: label(strings.panel.edit, { number: 1 }) })).toBeInTheDocument();
  });

  it("expands a long note on click", async () => {
    const long = "word ".repeat(60).trim();
    seed([note({ comment: long, intent: "cite" })]);
    renderPanel();
    expect(screen.getByText(strings.composer.intent.cite)).toBeTruthy();
    const toggle = within(card("a")).getByRole("button", { expanded: false, name: /word word/ });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    cleanup();
    seed([note({ comment: "", intent: "shorten" })]);
    renderPanel();
    expect(screen.getByText(strings.composer.intent.shorten)).toBeTruthy();
  });

  it("offers Place again for a note that wasn't found", async () => {
    seed([note({ status: "sent", placement: "needsPlacing" })]);
    const { onPlaceAgain } = renderPanel();
    const placing = group(strings.panel.groups.placing, 1);
    expect(within(placing).getByText(strings.panel.notFound)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: strings.panel.placeAgain }));
    expect(onPlaceAgain).toHaveBeenCalledWith(note({ status: "sent", placement: "needsPlacing" }));
    cleanup();
    seed([note({ placement: "needsPlacing" })]);
    renderPanel({ placingId: "a" });
    expect(screen.getByText(strings.panel.placing)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: strings.composer.cancel }));
  });

  it("renders a comment's formatting instead of its markers", () => {
    seed([note({ comment: "Make it **shorter**." })]);
    renderPanel();
    expect(screen.getByText("shorter")).toBeTruthy();
    expect(screen.queryByText(/\*\*/u)).toBeNull();
  });

  it("says when the file is read-only or was set aside, and shows a save failure", () => {
    seed([], null, { readOnly: true, setAside: true });
    renderPanel();
    expect(screen.getByText(strings.panel.readOnly)).toBeTruthy();
    expect(screen.getByText(strings.panel.setAside)).toBeTruthy();
    cleanup();
    seed([note()], "disk full");
    renderPanel();
    expect(screen.getByRole("alert").textContent).toBe(label(strings.panel.failed, { error: "disk full" }));
  });

  it("keeps the header to the title and Close, with the filter, Review with AI and Export on their own row", () => {
    seed([note()]);
    renderPanel({ onAiReview: vi.fn(), onExport: vi.fn() });
    const panel = screen.getByRole("complementary", { name: strings.panel.title });
    expect(panel).toHaveAttribute("data-docked", "true");
    const header = screen.getByRole("heading", { name: strings.panel.title }).parentElement as HTMLElement;
    expect(within(header).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([strings.panel.close]);
    const review = screen.getByRole("button", { name: strings.panel.aiReview });
    expect(header.contains(review)).toBe(false);
    expect(review.closest(".border-y")).toBe(screen.getByRole("button", { name: strings.panel.export }).closest(".border-y"));
    expect(review.closest(".border-y")).toBe(screen.getByRole("radiogroup").closest(".border-y"));
  });

  it("asks before deleting all notes from their own button, and offers to restore them", async () => {
    seed([note(), note({ id: "b", number: 2 })]);
    renderPanel();
    expect(screen.queryByRole("button", { name: strings.panel.more })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: strings.panel.clear }));
    expect(mocks.confirmAction).toHaveBeenCalled();
    expect(mocks.remove).toHaveBeenCalledWith("p", ["a", "b"]);
    expect(mocks.toastInfo).toHaveBeenCalledWith("2 annotations deleted.", expect.anything());
    mocks.confirmAction.mockResolvedValueOnce(false);
    seed([note()]);
    await userEvent.click(screen.getByRole("button", { name: strings.panel.clear }));
    expect(mocks.remove).toHaveBeenCalledTimes(1);
  });
});

describe("the AI review in the list", () => {
  const running = { running: true, model: "GLM-5.3", failure: null, files: 3, findings: 2 };
  const done = { seq: 1, added: 2, dropped: 0, files: 3, total: 3, model: "GLM-5.3" };

  it("runs a review from its row, holds the button while it runs, and stops it", async () => {
    const onAiReview = vi.fn();
    const onAiReviewStop = vi.fn();
    seed([note()]);
    renderPanel({ onAiReview, onExport: vi.fn() });
    await userEvent.click(screen.getByRole("button", { name: strings.panel.aiReview }));
    expect(onAiReview).toHaveBeenCalledOnce();
    cleanup();
    renderPanel({ onAiReview, aiReview: running, onAiReviewStop });
    const busy = screen.getByRole("button", { name: strings.panel.aiReview });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("ai-review-status")).toHaveTextContent("Reviewing 3 files with GLM-5.3. 2 findings so far.");
    await userEvent.click(screen.getByRole("button", { name: strings.panel.ai.stop }));
    expect(onAiReviewStop).toHaveBeenCalledOnce();
    cleanup();
    renderPanel({ aiReview: { ...running, model: null } });
    expect(screen.getByTestId("ai-review-status")).toHaveTextContent("Reviewing 3 files. 2 findings so far.");
    cleanup();
    renderPanel({ aiReview: { ...running, files: 0 } });
    expect(screen.getByTestId("ai-review-status")).toHaveTextContent(strings.panel.aiReviewingPlain);
  });

  it("says what Review with AI does, and shows a failed review with Try again", async () => {
    const onAiReview = vi.fn();
    renderPanel({ onAiReview });
    expect(screen.getByText(strings.panel.empty)).toHaveTextContent("Review with AI");
    await userEvent.hover(screen.getByRole("button", { name: strings.panel.aiReview }));
    expect(await screen.findByRole("tooltip", {}, { timeout: 1500 })).toHaveTextContent(strings.panel.aiReviewHint);
    cleanup();
    renderPanel({ onAiReview, aiReview: { running: false, model: null, failure: strings.panel.aiTimedOut, files: 0, findings: 0 } });
    expect(screen.getByRole("alert")).toHaveTextContent(strings.panel.aiTimedOut);
    await userEvent.click(screen.getByRole("button", { name: strings.panel.ai.retry }));
    expect(onAiReview).toHaveBeenCalledOnce();
  });

  it("sums up a finished review and accepts, reverts or rejects its findings in one go", async () => {
    seed([finding(), finding({ id: "g", number: 6, kind: "comment" }), finding({ id: "h", number: 7, decision: "accepted", status: "addressed", applied: { path: "a", before: "x", after: "y" } })]);
    const { onEdit } = renderPanel({ aiDone: { ...done, dropped: 1, total: 4 } });
    expect(screen.getByTestId("ai-review-status")).toHaveTextContent(
      "2 findings in 3 files. 1 did not match the source and was omitted. Reviewed 3 of 4 files. The rest are over the size limit.",
    );
    await userEvent.click(screen.getByRole("button", { name: label(strings.panel.ai.acceptAll, { n: 1 }) }));
    expect(onEdit).toHaveBeenCalledWith(finding(), "apply");
    await userEvent.click(screen.getByRole("button", { name: strings.panel.ai.revertAll }));
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "h" }), "revert");
    await userEvent.click(screen.getByRole("button", { name: strings.panel.ai.rejectAll }));
    expect(mocks.update).toHaveBeenLastCalledWith("p", [
      { id: "f", decision: "rejected" },
      { id: "g", decision: "rejected" },
    ]);
    cleanup();
    seed([]);
    renderPanel({ aiDone: { ...done, added: 0 } });
    expect(screen.getByTestId("ai-review-status")).toHaveTextContent("No problems found in 3 files.");
    expect(screen.queryByRole("button", { name: strings.panel.ai.rejectAll })).toBeNull();
  });
});

describe("keys in the annotations list", () => {
  it("moves between notes, acts on the active one and takes back the last decision", async () => {
    seed([note(), finding(), note({ id: "c", number: 3, status: "resolved" })]);
    usePdfAnnotationsStore.setState({ activeId: "f" });
    const { onShow, onEdit, onSend } = renderPanel();
    within(card("f")).getAllByRole("button")[0].focus();
    press("j");
    expect(onShow).toHaveBeenLastCalledWith(note());
    press("k");
    expect(onShow).toHaveBeenLastCalledWith(note());
    press("n");
    expect(onShow).toHaveBeenLastCalledWith(note());
    press("a");
    expect(onEdit).toHaveBeenLastCalledWith(finding(), "apply");
    press("r");
    expect(mocks.update).toHaveBeenLastCalledWith("p", [{ id: "f", decision: "rejected" }]);
    press("u");
    expect(mocks.update).toHaveBeenLastCalledWith("p", [{ id: "f", decision: null }]);
    press("u");
    expect(onEdit).toHaveBeenLastCalledWith(expect.objectContaining({ id: "f" }), "revert");
    press("u");
    press("Enter");
    expect(onEdit).toHaveBeenLastCalledWith(finding(), "show");
    press("Enter", { shiftKey: true, metaKey: true });
    expect(onSend).toHaveBeenCalled();
    press("x");
    press("e");
    expect(screen.getByRole("textbox", { name: label(strings.panel.editComment, { number: 5 }) })).toBeTruthy();
    press("j");
    expect(onShow).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    within(card("f")).getAllByRole("button")[0].focus();
    press("Delete");
    expect(mocks.remove).toHaveBeenCalledWith("p", ["f"]);
  });

  it("takes the focus when its list is clicked, and keeps it when the control that had it is gone", () => {
    seed([note(), finding()]);
    renderPanel();
    const list = document.querySelector<HTMLElement>("[data-annotation-list]");
    expect(list).toHaveAttribute("tabindex", "-1");
    const button = within(card("f")).getAllByRole("button")[0];
    act(() => button.focus());
    act(() => usePdfAnnotationsStore.setState({ items: [note()] }));
    expect(button.isConnected).toBe(false);
    expect(document.activeElement).toBe(list);

    const elsewhere = document.body.appendChild(document.createElement("button"));
    act(() => within(card("a")).getAllByRole("button")[0].focus());
    elsewhere.focus();
    act(() => usePdfAnnotationsStore.setState({ items: [finding()] }));
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("does nothing for keys that need an active note when there is none", () => {
    seed([note({ status: "resolved" }), finding({ decision: "rejected" })]);
    const { onEdit, onShow } = renderPanel();
    press("a");
    press("r");
    press("e");
    press("n");
    expect(onEdit).not.toHaveBeenCalled();
    expect(onShow).not.toHaveBeenCalled();
    act(() => usePdfAnnotationsStore.setState({ activeId: "a" }));
    press("a");
    press("r");
    press("c");
    expect(onEdit).not.toHaveBeenCalled();
    cleanup();
    seed([]);
    renderPanel();
    press("j");
  });
});
