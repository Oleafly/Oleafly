// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { getChunks } from "@codemirror/merge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editorColor } from "@oleafly/editor";
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import { useSettingsStore } from "@/store/settings";

const mocks = vi.hoisted(() => ({ scroll: vi.fn() }));

vi.mock("@oleafly/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@oleafly/editor")>()),
  scrollEditorPositionLocally: mocks.scroll,
}));
vi.mock("../cm/theme", () => ({ editorTheme: () => [] }));

import { InlineDiffPreview } from "./InlineDiffPreview";

function previewView(container: HTMLElement): EditorView {
  const content = container.querySelector(".cm-content");
  const view = content ? EditorView.findFromDOM(content as HTMLElement) : null;
  if (!view) throw new Error("the diff preview editor is not mounted");
  return view;
}

beforeEach(() => {
  mocks.scroll.mockReset();
  useSettingsStore.setState({ editorLineWrap: true });
});

function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

afterEach(async () => {
  cleanup();
  for (let frame = 0; frame < 3; frame++) await nextFrame();
});

describe("InlineDiffPreview", () => {
  it("shows the new text with the removed lines inline and opens at the top of the first change", async () => {
    const heights = vi.spyOn(EditorView.prototype, "lineBlockAt").mockReturnValue({ top: 500 } as ReturnType<EditorView["lineBlockAt"]>);
    const { container } = render(
      <InlineDiffPreview path="main.tex" oldText={"a\nb\nc\n"} newText={"a\nB\nc\n"} />,
    );
    const view = previewView(container);
    expect(view.state.doc.toString()).toBe("a\nB\nc\n");
    expect(view.state.readOnly).toBe(true);
    expect(container.querySelector(".cm-deletedChunk")?.textContent).toContain("b");
    await waitFor(() => expect(view.scrollDOM.scrollTop).toBe(view.documentPadding.top + 500 - 36));
    expect(heights).toHaveBeenCalledWith(2);
    expect(mocks.scroll).not.toHaveBeenCalled();
    expect(view.scrollDOM.getAttribute("aria-label")).toBeNull();
    heights.mockRestore();
  });

  it("scrolls on to the changed words when a long line hides them", async () => {
    const bounds = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return { top: 0, bottom: this.classList.contains("cm-deletedText") ? 340 : 100 } as DOMRect;
    });
    const heights = vi.spyOn(EditorView.prototype, "lineBlockAt").mockReturnValue({ top: 0 } as ReturnType<EditorView["lineBlockAt"]>);
    const { container } = render(<InlineDiffPreview path="main.tex" oldText={"one old word here\n"} newText={"one new word here\n"} />);
    const view = previewView(container);
    await waitFor(() => expect(view.scrollDOM.scrollTop).toBe(240 + 36));
    bounds.mockRestore();
    heights.mockRestore();
  });

  it.each([
    ["a\nb\n", "a\nnew line\nb\n", 0],
    ["", "a new file\n", 0],
    ["a\nb\n", "a\n", 0],
    ["one word here\n", "one other word here now\n", 2],
  ])("marks words only when a change replaces some: %j to %j", (oldText, newText, marks) => {
    const { container } = render(<InlineDiffPreview path="main.tex" oldText={oldText} newText={newText} />);
    expect(container.querySelectorAll(".cm-changedText").length > 0).toBe(marks > 0);
  });

  it("keeps unchanged lines out of the change when a large section is written into the file", () => {
    const paragraph = (seed: string) =>
      Array.from({ length: 60 }, (_, index) => `${seed} sentence ${index} reports a number from the run.`).join("\n");
    const oldText = [
      "\\documentclass{article}",
      "\\usepackage{hyperref}",
      "\\begin{document}",
      "\\section{Analysis}",
      "",
      "\\section{Results}",
      "",
      "\\end{document}",
      "",
    ].join("\n");
    const newText = [
      "\\documentclass{article}",
      "\\usepackage{graphicx}",
      "\\usepackage{hyperref}",
      "\\begin{document}",
      "\\section{Analysis}",
      paragraph("Analysis"),
      "",
      "\\section{Results}",
      paragraph("Results"),
      "",
      "\\end{document}",
      "",
    ].join("\n");
    expect(newText.length - oldText.length).toBeGreaterThan(5_000);
    const { container } = render(<InlineDiffPreview path="main.tex" oldText={oldText} newText={newText} />);
    const view = previewView(container);
    const chunks = getChunks(view.state)?.chunks ?? [];
    for (const kept of ["\\usepackage{hyperref}", "\\section{Results}", "\\end{document}"]) {
      const at = newText.indexOf(kept);
      expect(chunks.some((chunk) => chunk.fromB <= at && at < chunk.toB)).toBe(false);
    }
  });

  it("makes the scroller focusable under a name when asked", () => {
    const { container } = render(
      <InlineDiffPreview path="main.tex" oldText="a" newText="b" ariaLabel="Proposed change" />,
    );
    const view = previewView(container);
    expect(view.scrollDOM.tabIndex).toBe(0);
    expect(view.scrollDOM.getAttribute("aria-label")).toBe("Proposed change");
  });

  it("falls back to the requested line when nothing changed, clamped to the document", async () => {
    const text = "one\ntwo\nthree";
    const { container, rerender } = render(
      <InlineDiffPreview path="notes.md" oldText={text} newText={text} scrollToLine={2} />,
    );
    await waitFor(() => expect(mocks.scroll).toHaveBeenCalledWith(previewView(container), 4));

    mocks.scroll.mockReset();
    rerender(<InlineDiffPreview path="notes.md" oldText={text} newText={text} scrollToLine={99} />);
    await waitFor(() => expect(mocks.scroll).toHaveBeenCalledWith(previewView(container), 8));
  });

  it("does not scroll an unchanged preview without a target line", async () => {
    let frames = 0;
    const raf = window.requestAnimationFrame.bind(window);
    const spy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
      raf((time) => {
        frames += 1;
        callback(time);
      }),
    );
    const { container } = render(<InlineDiffPreview path="a.txt" oldText="same" newText="same" scrollToLine={0} />);
    const view = previewView(container);
    await waitFor(() => expect(frames).toBeGreaterThanOrEqual(3));
    expect(mocks.scroll.mock.calls.filter(([target]) => target === view)).toEqual([]);
    spy.mockRestore();
  });

  it("explains instead of diffing very large text", () => {
    const { container } = render(
      <InlineDiffPreview path="big.tex" oldText={"x".repeat(400_001)} newText="y" />,
    );
    expect(screen.getByText(en.diff.previewTooLarge)).toBeInTheDocument();
    expect(container.querySelector(".cm-editor")).toBeNull();
  });

  it("does not scroll a preview that unmounted before its frames ran", () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      const id = nextId++;
      frames.set(id, callback);
      return id;
    });
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      frames.delete(id);
    });
    const runFrame = () => {
      const due = [...frames.values()];
      frames.clear();
      for (const callback of due) callback(0);
    };
    try {
      const { container, unmount } = render(
        <InlineDiffPreview path="main.tex" oldText={"a\nb\n"} newText={"a\nB\n"} />,
      );
      const view = previewView(container);
      runFrame();
      expect(frames.size).toBeGreaterThan(0);
      unmount();
      for (let pass = 0; pass < 10; pass++) runFrame();
      expect(mocks.scroll.mock.calls.some(([target]) => target === view)).toBe(false);
    } finally {
      request.mockRestore();
      cancel.mockRestore();
    }
  });

  it("wraps long lines unless the editor's wrapping is off", () => {
    const line = "word ".repeat(80);
    const { container, unmount } = render(<InlineDiffPreview path="main.tex" oldText={line} newText={`${line}!`} />);
    expect(previewView(container).contentDOM).toHaveClass("cm-lineWrapping");
    unmount();
    useSettingsStore.setState({ editorLineWrap: false });
    const unwrapped = render(<InlineDiffPreview path="main.tex" oldText={line} newText={`${line}!`} />);
    expect(previewView(unwrapped.container).contentDOM).not.toHaveClass("cm-lineWrapping");
  });

  it("gives the line numbers an opaque gutter when long lines scroll sideways", () => {
    const line = "word ".repeat(80);
    const gutterColor = (container: HTMLElement) =>
      getComputedStyle(container.querySelector(".cm-gutters") as HTMLElement).backgroundColor;
    const wrapped = render(<InlineDiffPreview path="main.tex" oldText={line} newText={`${line}!`} />);
    expect(gutterColor(wrapped.container)).not.toBe(editorColor("background"));
    wrapped.unmount();
    useSettingsStore.setState({ editorLineWrap: false });
    const scrolling = render(<InlineDiffPreview path="main.tex" oldText={line} newText={`${line}!`} />);
    expect(gutterColor(scrolling.container)).toBe(editorColor("background"));
  });

  it("folds long unchanged stretches into a band that counts the hidden lines", () => {
    const lines = Array.from({ length: 30 }, (_, index) => `line ${index}`);
    const changed = [...lines];
    changed[15] = "line fifteen";
    const { container } = render(
      <InlineDiffPreview path="main.tex" oldText={lines.join("\n")} newText={changed.join("\n")} />,
    );
    const bands = [...container.querySelectorAll(".cm-collapsedLines")].map((band) => band.textContent);
    expect(bands).toEqual(["12 unchanged lines", "11 unchanged lines"]);
  });

  it("fits its height to the change, within limits, unless the host sets one", () => {
    const { container, rerender } = render(<InlineDiffPreview path="main.tex" oldText="a" newText="b" />);
    const host = container.firstElementChild as HTMLElement;
    expect(host).toHaveClass("flex", "flex-col", "max-h-96", "min-h-24");
    rerender(<InlineDiffPreview path="main.tex" oldText="a" newText="b" className="h-full" />);
    expect(host).toHaveClass("h-full");
    expect(host).not.toHaveClass("max-h-96");
  });

  it("removes the editor when it unmounts", () => {
    const { container, unmount } = render(
      <InlineDiffPreview path="main.tex" oldText="a" newText="b" className="h-10" />,
    );
    const host = container.firstElementChild as HTMLElement;
    expect(host).toHaveClass("h-10");
    expect(host.querySelector(".cm-editor")).not.toBeNull();
    unmount();
    expect(host.innerHTML).toBe("");
  });
});
