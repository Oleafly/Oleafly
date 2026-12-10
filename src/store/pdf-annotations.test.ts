import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PdfAnnotation, PdfAnnotationList } from "@/lib/tauri";

const ipc = vi.hoisted(() => ({
  pdfAnnotationsList: vi.fn(),
  pdfAnnotationsAdd: vi.fn(),
  pdfAnnotationsUpdate: vi.fn(),
  pdfAnnotationsDelete: vi.fn(),
}));
const toasts = vi.hoisted(() => ({ errorUnique: vi.fn() }));
const events = vi.hoisted(() => ({
  changed: null as ((event: { payload: { projectId?: string; revision?: number } }) => void) | null,
  listen: vi.fn(async (_event: string, handler: (event: { payload: { projectId?: string; revision?: number } }) => void) => {
    events.changed = handler;
    return () => {};
  }),
}));

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen: events.listen }));
vi.mock("@/lib/tauri", () => ipc);
vi.mock("@/lib/log", () => ({ logError: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: toasts }));

import { usePdfAnnotationsStore } from "./pdf-annotations";

function note(id: string, number: number): PdfAnnotation {
  return {
    id,
    number,
    kind: "comment",
    comment: "",
    quote: { text: "", before: "", after: "" },
    page: 1,
    source: null,
    boxes: [],
    build: null,
    origin: "pdf",
    status: "draft",
    placement: "placed",
    createdAt: 0,
    updatedAt: 0,
  };
}

function listed(items: PdfAnnotation[], patch: Partial<PdfAnnotationList> = {}): PdfAnnotationList {
  return { items, readOnly: false, setAside: false, revision: 0, ...patch };
}

const draft = {
  kind: "comment" as const,
  comment: "x",
  quote: { text: "", before: "", after: "" },
  page: 1,
  source: null,
  boxes: [],
  build: null,
  origin: "pdf" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  usePdfAnnotationsStore.setState({
    projectId: null,
    items: [],
    loaded: false,
    readOnly: false,
    setAside: false,
    activeId: null,
    error: null,
  });
});

describe("usePdfAnnotationsStore", () => {
  it("reloads when another window changes this project's annotations, and keeps only the newest answer", async () => {
    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("a", 1)]));
    await usePdfAnnotationsStore.getState().load("p");
    usePdfAnnotationsStore.getState().setActive("a");
    expect(events.listen).toHaveBeenCalledWith("pdf-annotations-changed", expect.any(Function));
    let late: (list: PdfAnnotationList) => void = () => {};
    ipc.pdfAnnotationsList.mockImplementationOnce(() => new Promise<PdfAnnotationList>((resolve) => (late = resolve)));
    events.changed?.({ payload: { projectId: "p" } });
    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("a", 1), note("b", 2)]));
    events.changed?.({ payload: { projectId: "p" } });
    await vi.waitFor(() => expect(usePdfAnnotationsStore.getState().items.map((item) => item.id)).toEqual(["a", "b"]));
    late(listed([]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(usePdfAnnotationsStore.getState()).toMatchObject({ activeId: "a" });
    expect(usePdfAnnotationsStore.getState().items).toHaveLength(2);
    events.changed?.({ payload: { projectId: "other" } });
    expect(ipc.pdfAnnotationsList).toHaveBeenCalledTimes(3);
  });

  it("keeps what it has when a reload fails", async () => {
    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("a", 1)]));
    await usePdfAnnotationsStore.getState().load("p");
    ipc.pdfAnnotationsList.mockRejectedValueOnce(new Error("gone"));
    events.changed?.({ payload: { projectId: "p" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(usePdfAnnotationsStore.getState().items).toEqual([note("a", 1)]);
  });

  it("loads a project's annotations from the app", async () => {
    ipc.pdfAnnotationsList.mockResolvedValue(listed([note("a", 1)], { setAside: true }));
    await usePdfAnnotationsStore.getState().load("p1");
    expect(ipc.pdfAnnotationsList).toHaveBeenCalledWith("p1");
    expect(usePdfAnnotationsStore.getState()).toMatchObject({
      projectId: "p1",
      loaded: true,
      setAside: true,
      items: [note("a", 1)],
    });
  });

  it("keeps the error when loading fails, refuses changes, and tries again on the next load", async () => {
    ipc.pdfAnnotationsList.mockRejectedValueOnce(new Error("unreadable"));
    await usePdfAnnotationsStore.getState().load("p1");
    expect(usePdfAnnotationsStore.getState()).toMatchObject({ loaded: false, error: "unreadable" });
    expect(toasts.errorUnique).not.toHaveBeenCalled();
    expect(await usePdfAnnotationsStore.getState().add(draft)).toBeNull();
    expect(ipc.pdfAnnotationsAdd).not.toHaveBeenCalled();

    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("a", 1)]));
    await usePdfAnnotationsStore.getState().load("p1");
    expect(usePdfAnnotationsStore.getState()).toMatchObject({ loaded: true, error: null, items: [note("a", 1)] });
  });

  it("ignores a load that finishes after switching projects", async () => {
    let finish: (value: PdfAnnotationList) => void = () => {};
    ipc.pdfAnnotationsList.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("b", 1)]));
    const first = usePdfAnnotationsStore.getState().load("p1");
    await usePdfAnnotationsStore.getState().load("p2");
    finish(listed([note("a", 1)]));
    await first;
    expect(usePdfAnnotationsStore.getState().items).toEqual([note("b", 1)]);
  });

  it("refuses changes to a file saved by a newer version", async () => {
    ipc.pdfAnnotationsList.mockResolvedValue(listed([note("a", 1)], { readOnly: true }));
    await usePdfAnnotationsStore.getState().load("p1");
    expect(await usePdfAnnotationsStore.getState().update([{ id: "a", status: "sent" }])).toBe(false);
    expect(ipc.pdfAnnotationsUpdate).not.toHaveBeenCalled();
  });

  it("adds, updates and removes through the app and reports failures", async () => {
    ipc.pdfAnnotationsList.mockResolvedValue(listed([]));
    await usePdfAnnotationsStore.getState().load("p1");
    ipc.pdfAnnotationsAdd.mockResolvedValue({ added: [note("a", 7)], items: [note("a", 7)], revision: 1 });
    const added = await usePdfAnnotationsStore.getState().add(draft);
    expect(ipc.pdfAnnotationsAdd).toHaveBeenCalledWith("p1", [draft]);
    expect(added?.number).toBe(7);
    expect(usePdfAnnotationsStore.getState().activeId).toBe("a");

    ipc.pdfAnnotationsUpdate.mockResolvedValue({ items: [{ ...note("a", 7), status: "sent" }], revision: 2 });
    expect(await usePdfAnnotationsStore.getState().update([{ id: "a", status: "sent" }])).toBe(true);
    expect(usePdfAnnotationsStore.getState().items[0]?.status).toBe("sent");

    ipc.pdfAnnotationsUpdate.mockRejectedValueOnce(new Error("busy"));
    expect(await usePdfAnnotationsStore.getState().update([{ id: "a", page: 2 }], { quiet: true })).toBe(false);
    expect(toasts.errorUnique).not.toHaveBeenCalled();

    ipc.pdfAnnotationsDelete.mockRejectedValue(new Error("disk full"));
    expect(await usePdfAnnotationsStore.getState().remove(["a"])).toBe(false);
    expect(usePdfAnnotationsStore.getState().error).toBe("disk full");
    expect(toasts.errorUnique).toHaveBeenCalledWith("pdf-annotations", "disk full");

    ipc.pdfAnnotationsDelete.mockResolvedValue({ items: [], revision: 3 });
    expect(await usePdfAnnotationsStore.getState().remove(["a"])).toBe(true);
    expect(usePdfAnnotationsStore.getState()).toMatchObject({ items: [], activeId: null, error: null });
    expect(await usePdfAnnotationsStore.getState().remove([])).toBe(false);
    expect(await usePdfAnnotationsStore.getState().update([])).toBe(false);
  });

  it("adds many in one write without moving the active annotation, and reports a failed batch", async () => {
    ipc.pdfAnnotationsList.mockResolvedValue(listed([note("a", 1)]));
    await usePdfAnnotationsStore.getState().load("p1");
    usePdfAnnotationsStore.getState().setActive("a");
    ipc.pdfAnnotationsAdd.mockResolvedValueOnce({
      added: [note("b", 2), note("c", 3)],
      items: [note("a", 1), note("b", 2), note("c", 3)],
      revision: 4,
    });
    const added = await usePdfAnnotationsStore.getState().addMany([draft, draft], { activate: false });
    expect(ipc.pdfAnnotationsAdd).toHaveBeenCalledTimes(1);
    expect(added?.map((item) => item.id)).toEqual(["b", "c"]);
    expect(usePdfAnnotationsStore.getState()).toMatchObject({ activeId: "a" });
    expect(usePdfAnnotationsStore.getState().items).toHaveLength(3);
    expect(await usePdfAnnotationsStore.getState().addMany([])).toBeNull();

    ipc.pdfAnnotationsAdd.mockRejectedValueOnce(new Error("too many"));
    expect(await usePdfAnnotationsStore.getState().addMany([draft])).toBeNull();
    expect(toasts.errorUnique).toHaveBeenCalledWith("pdf-annotations", "too many");
  });

  it("puts deleted annotations back with their ids and numbers", async () => {
    ipc.pdfAnnotationsList.mockResolvedValue(listed([]));
    await usePdfAnnotationsStore.getState().load("p1");
    const gone = { ...note("a", 4), status: "resolved" as const, intent: "shorten" as const, updatedAt: 9 };
    ipc.pdfAnnotationsAdd.mockResolvedValueOnce({ added: [gone], items: [gone], revision: 2 });
    expect(await usePdfAnnotationsStore.getState().restore([gone])).toBe(true);
    const [, [sent]] = ipc.pdfAnnotationsAdd.mock.calls[0] as [string, Record<string, unknown>[]];
    expect(sent).toMatchObject({
      kind: "comment",
      intent: "shorten",
      restore: { id: "a", number: 4, status: "resolved", placement: "placed", createdAt: 0 },
    });
    expect(sent).not.toHaveProperty("updatedAt");
    expect(sent).not.toHaveProperty("id");
    expect(usePdfAnnotationsStore.getState().activeId).toBeNull();
  });

  it("skips reloading for its own writes and for older news, and catches up on a write it missed", async () => {
    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("a", 1)], { revision: 5 }));
    await usePdfAnnotationsStore.getState().load("p");
    events.changed?.({ payload: { projectId: "p", revision: 5 } });
    expect(ipc.pdfAnnotationsList).toHaveBeenCalledTimes(1);

    let finish: (value: unknown) => void = () => {};
    ipc.pdfAnnotationsUpdate.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const writing = usePdfAnnotationsStore.getState().update([{ id: "a", status: "sent" }]);
    events.changed?.({ payload: { projectId: "p", revision: 6 } });
    events.changed?.({ payload: { projectId: "p", revision: 7 } });
    expect(ipc.pdfAnnotationsList).toHaveBeenCalledTimes(1);
    ipc.pdfAnnotationsList.mockResolvedValueOnce(listed([note("a", 1), note("b", 2)], { revision: 7 }));
    finish({ items: [{ ...note("a", 1), status: "sent" }], revision: 6 });
    await writing;
    await vi.waitFor(() => expect(usePdfAnnotationsStore.getState().items).toHaveLength(2));
    expect(ipc.pdfAnnotationsList).toHaveBeenCalledTimes(2);

    ipc.pdfAnnotationsUpdate.mockResolvedValueOnce({ items: [], revision: 3 });
    await usePdfAnnotationsStore.getState().update([{ id: "a", status: "draft" }]);
    expect(usePdfAnnotationsStore.getState().items).toHaveLength(2);

    ipc.pdfAnnotationsUpdate.mockResolvedValueOnce({ items: [note("z", 9)], revision: 8 });
    await usePdfAnnotationsStore.getState().update([{ id: "z", status: "draft" }]);
    expect(usePdfAnnotationsStore.getState().items.map((item) => item.id)).toEqual(["z"]);
    events.changed?.({ payload: { projectId: "p", revision: 8 } });
    expect(ipc.pdfAnnotationsList).toHaveBeenCalledTimes(2);
  });
});
