import { beforeAll, describe, expect, it, vi } from "vitest";

const onDisk = vi.hoisted(() => ({ pdf: new Uint8Array([37, 80, 68, 70]), id: "" }));
const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: { expectedOutputId?: string }) => {
    if (command !== "read_compiled_pdf") return undefined;
    if (args?.expectedOutputId !== onDisk.id) throw "compiled PDF changed: a newer build replaced it";
    return onDisk.pdf.buffer;
  }),
);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { loadNamespace } from "@/i18n";
import { createCompileSuccessCheckpoint, fingerprintCompileOutput } from "@/lib/compile-checkpoint";
import type { PdfAnnotation } from "@/lib/tauri";
import { exportAnnotatedPdf, exportedAnnotations, exportFileName, exportText } from "./export";

function annotation(overrides: Partial<PdfAnnotation>): PdfAnnotation {
  return {
    id: "a",
    number: 2,
    kind: "comment",
    comment: "Clarify",
    quote: { text: "the result", before: "", after: "" },
    page: 3,
    source: { path: "main.tex", startLine: 4, endLine: 5, excerpt: "" },
    boxes: [{ page: 3, x: 1, y: 2, width: 3, height: 4 }],
    build: "b1",
    origin: "pdf",
    status: "draft",
    placement: "placed",
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

beforeAll(async () => {
  onDisk.id = fingerprintCompileOutput(onDisk.pdf);
  await loadNamespace("annotations");
});

describe("annotated export", () => {
  it("names the file after the project", () => {
    expect(exportFileName("My Thesis")).toBe("My_Thesis-annotated.pdf");
    expect(exportFileName("")).toBe("document-annotated.pdf");
  });

  it("writes what each annotation asks for, with its number and source", () => {
    expect(exportText(annotation({}))).toBe("2. Clarify (main.tex:4-5)");
    expect(exportText(annotation({ kind: "delete", comment: "" }))).toBe("2. Delete “the result”. (main.tex:4-5)");
    expect(exportText(annotation({ kind: "replace", comment: "the outcome", source: null }))).toBe(
      "2. Replace “the result” with: the outcome",
    );
    expect(exportText(annotation({ kind: "insert", comment: "here" }))).toContain("insert: here");
  });

  it("keeps boxes only for notes placed on the shown build and skips resolved ones", () => {
    const entries = exportedAnnotations(
      [
        annotation({ id: "on-build" }),
        annotation({ id: "old-build", build: "b0" }),
        annotation({ id: "lost", placement: "needsPlacing" }),
        annotation({ id: "done", status: "resolved" }),
      ],
      "b1",
    );
    expect(entries.map((entry) => entry.boxes.length)).toEqual([1, 0, 0]);
    expect(entries[0]).toMatchObject({ number: 2, kind: "comment", page: 3 });
  });

  const shown = (bytes: Uint8Array) =>
    createCompileSuccessCheckpoint({
      projectId: "p",
      mainDocument: "main.tex",
      outputKind: "standard",
      producerId: "test",
      outputRevision: 1,
      outputId: fingerprintCompileOutput(bytes),
      previousCompletedAt: null,
    });

  it("refuses to put the notes of the shown PDF on one compiled after it", async () => {
    invoke.mockClear();
    expect(await exportAnnotatedPdf(shown(new Uint8Array([1, 2, 3])), "/tmp/out.pdf", [annotation({})], "b1")).toBe(false);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("read_compiled_pdf", {
      projectId: "p",
      expectedOutputId: fingerprintCompileOutput(new Uint8Array([1, 2, 3])),
    });
  });

  it("sends the export to Rust", async () => {
    expect(await exportAnnotatedPdf(shown(onDisk.pdf), "/tmp/out.pdf", [annotation({})], "b1")).toBe(true);
    expect(invoke).toHaveBeenCalledWith("pdf_annotations_export", {
      projectId: "p",
      mainDocument: "main.tex",
      dest: "/tmp/out.pdf",
      annotations: [expect.objectContaining({ number: 2, text: "2. Clarify (main.tex:4-5)" })],
    });
  });
});
