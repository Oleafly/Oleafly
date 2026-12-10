// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { loadNamespace } from "@/i18n";
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import type { PdfAnnotation } from "@/lib/tauri";
import { AnnotationBubble, annotationState, annotationTip, NumberPill, StateBadge } from "./annotation-parts";
import { WordChanges, WordDiff } from "./word-diff";

const strings = enAnnotations;

function note(patch: Partial<PdfAnnotation> = {}): PdfAnnotation {
  return {
    id: "a",
    number: 4,
    kind: "comment",
    comment: "Say why.",
    quote: { text: "the bound holds", before: "", after: "" },
    page: 2,
    source: null,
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

beforeAll(async () => {
  await loadNamespace("annotations");
});

describe("annotation card parts", () => {
  it("names the state of an annotation, preferring a running edit and then a decision", () => {
    expect(annotationState(note())).toBe("open");
    expect(annotationState(note(), true)).toBe("revising");
    expect(annotationState(note({ decision: "rejected", status: "addressed" }))).toBe("rejected");
    expect(annotationState(note({ status: "resolved" }))).toBe("resolved");
    expect(annotationState(note({ origin: "aiReview", kind: "replace" }))).toBe("proposed");
    expect(annotationState(note({ origin: "aiReview" }))).toBe("open");
    const { container } = render(<StateBadge state="open" />);
    expect(container.textContent).toBe("");
  });

  it("colours the number by who made the annotation and whether it is done", () => {
    render(
      <>
        <NumberPill item={note()} />
        <NumberPill item={note({ number: 5, origin: "aiReview" })} />
        <NumberPill item={note({ number: 6, status: "addressed" })} />
      </>,
    );
    expect(screen.getByText("4")).toHaveClass("bg-annotation-pin");
    expect(screen.getByText("5")).toHaveClass("bg-annotation-finding-pin");
    expect(screen.getByText("6")).toHaveClass("bg-annotation-done-pin");
  });

  it("sums an annotation up in one line for screen readers", () => {
    expect(annotationTip(note())).toBe(`4 · ${strings.bubble.you} · ${strings.kind.comment}\nSay why.`);
    expect(annotationTip(note({ kind: "replace", comment: "", origin: "aiReview" }))).toBe(
      `4 · ${strings.bubble.aiPlain} · ${strings.kind.replace}\nthe bound holds`,
    );
    expect(annotationTip(note({ comment: "", rationale: "Too long." }))).toContain("Too long.");
    expect(annotationTip(note({ comment: "" }))).toBe(`4 · ${strings.bubble.you} · ${strings.kind.comment}`);
  });

  it("shows who, when, what kind and the note or the change in the hover bubble", () => {
    const { rerender } = render(<AnnotationBubble item={note({ createdAt: 0 })} now={3 * 60 * 60 * 1000} />);
    expect(screen.getByText(strings.bubble.you)).toBeTruthy();
    expect(screen.getByText("3 hours ago")).toBeTruthy();
    expect(screen.getByText("Say why.")).toBeTruthy();
    rerender(<AnnotationBubble item={note({ origin: "aiReview", model: "GLM-5.3", kind: "replace", comment: "it holds" })} now={0} />);
    expect(screen.getByText("AI review · GLM-5.3")).toBeTruthy();
    expect(document.querySelector(".line-through")?.textContent?.trim()).toBe("the bound");
    rerender(<AnnotationBubble item={note({ comment: "", intent: "cite" })} now={0} />);
    expect(screen.getByText(strings.composer.intent.cite)).toBeTruthy();
    rerender(<AnnotationBubble item={note({ comment: "", kind: "region", quote: { text: "", before: "", after: "" } })} now={0} />);
    expect(screen.getByText(strings.kind.region)).toBeTruthy();
  });

  it("marks removed and added words", () => {
    render(
      <>
        <WordDiff removed="old" added="new" />
        <WordDiff removed="" added="" className="empty" />
        <WordChanges before="the bound holds" after="the bound is tight" />
      </>,
    );
    expect(screen.getByText("old")).toHaveClass("line-through");
    expect(screen.getByText("new")).toHaveClass("underline");
    expect(document.querySelector(".empty")?.childElementCount).toBe(0);
    expect(screen.getByText("holds")).toHaveClass("line-through");
  });
});
