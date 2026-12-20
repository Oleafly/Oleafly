// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import collab from "@/i18n/locales/en/collab.json" with { type: "json" };
import en from "@/i18n/locales/en/editor.json" with { type: "json" };

interface Box {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

const controller = vi.hoisted(() => ({ getEditorView: vi.fn<() => unknown>(() => null) }));
const snippets = vi.hoisted(() => ({ fieldSelected: false }));
const collabState = vi.hoisted(() => ({ ready: false }));
const comments = vi.hoisted(() => ({ requestComment: vi.fn((_view: unknown) => true) }));

vi.mock("@oleafly/editor", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@oleafly/editor")>()),
  snippetFieldSelected: () => snippets.fieldSelected,
}));
vi.mock("@/components/editor/cm/controller", () => controller);
vi.mock("@/components/collab/CollabSlots", () => ({ useCollabReady: () => collabState.ready }));
vi.mock("@/components/collab/comments-rail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/collab/comments-rail")>()),
  ...comments,
}));

import { useCommentsRail } from "@/components/collab/comments-rail";
import { loadNamespace } from "@/i18n";
import { useInlineEditStore } from "@/store/inlineEdit";
import { SelectionActionMenu } from "./SelectionActionMenu";

const askAi = en.selectionActions.askAi;
const addComment = collab.comments.add;
const SELECTED: Box = { top: 120, left: 40, bottom: 136, right: 90 };

function editorView({
  doc = "a selected text",
  anchor = 2,
  head = 10,
  readOnly = false,
  hasFocus = true,
  coordsAtPos = (_pos: number): Box | null => SELECTED,
}: Partial<{
  doc: string;
  anchor: number;
  head: number;
  readOnly: boolean;
  hasFocus: boolean;
  coordsAtPos: (pos: number) => Box | null;
}> = {}) {
  const view = {
    hasFocus,
    focus: vi.fn(),
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: EditorState.readOnly.of(readOnly) }),
    dispatch(spec: TransactionSpec) {
      view.state = view.state.update(spec).state;
    },
    coordsAtPos,
    scrollDOM: { getBoundingClientRect: () => ({ top: 30, bottom: 600, left: 0, right: 800 }) },
  };
  return view;
}

function sized(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(height);
}

function select() {
  act(() => {
    window.dispatchEvent(new Event("mouseup"));
  });
}

function showPill() {
  const view = render(<SelectionActionMenu />);
  select();
  return view.container.firstElementChild as HTMLElement | null;
}

function pillNames(): string[] {
  return screen.queryAllByRole("button").map((button) => button.textContent ?? "");
}

describe("SelectionActionMenu", () => {
  beforeAll(async () => {
    await loadNamespace("collab");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    act(() => useInlineEditStore.getState().reset());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    snippets.fieldSelected = false;
    collabState.ready = false;
    useCommentsRail.setState({ canCompose: false });
    useInlineEditStore.setState({ session: null });
    controller.getEditorView.mockReturnValue(editorView());
  });

  it("stays hidden until the focused editor has a selection with text in it", () => {
    controller.getEditorView.mockReturnValue(null);
    const { container } = render(<SelectionActionMenu />);
    select();
    expect(container).toBeEmptyDOMElement();

    for (const view of [
      editorView({ anchor: 2, head: 2 }),
      editorView({ doc: "a    b", anchor: 1, head: 5 }),
      editorView({ coordsAtPos: () => null }),
      editorView({ hasFocus: false }),
    ]) {
      controller.getEditorView.mockReturnValue(view);
      select();
      expect(container).toBeEmptyDOMElement();
    }

    controller.getEditorView.mockReturnValue(editorView());
    select();
    expect(pillNames()).toEqual([askAi]);
  });

  it("stays out of the way while an AI edit is open", () => {
    const pill = showPill();
    expect(pill).toBeInTheDocument();
    act(() => useInlineEditStore.getState().open({ from: 0, to: 5, original: "hello" }));
    expect(pill).not.toBeInTheDocument();
  });

  it("stays hidden while the selection is a snippet field waiting to be typed over", () => {
    snippets.fieldSelected = true;
    expect(showPill()).toBeNull();
    snippets.fieldSelected = false;
    select();
    expect(screen.getByText(askAi)).toBeInTheDocument();
  });

  it("places the pill above the selection, or below it on the editor's first line", () => {
    sized(90, 24);
    expect(showPill()).toHaveStyle({ top: "84px", left: "40px" });
    cleanup();

    controller.getEditorView.mockReturnValue(editorView({ coordsAtPos: () => ({ top: 34, left: 40, bottom: 50, right: 90 }) }));
    expect(showPill()).toHaveStyle({ top: "62px", left: "40px" });
  });

  it("keeps the pill off every selected line, not only the line the selection ends on", () => {
    sized(90, 24);
    const lines: Record<number, Box> = {
      2: SELECTED,
      10: { top: 200, left: 300, bottom: 216, right: 340 },
    };
    controller.getEditorView.mockReturnValue(editorView({ coordsAtPos: (pos) => lines[pos] ?? null }));
    expect(showPill()).toHaveStyle({ top: "84px", left: "40px" });
    cleanup();

    lines[2] = { top: 34, left: 40, bottom: 50, right: 90 };
    expect(showPill()).toHaveStyle({ top: "228px", left: "40px" });
  });

  it("opens the inline composer on the selection without running anything", () => {
    showPill();
    const pill = screen.getByRole("button", { name: askAi });
    expect(fireEvent.mouseDown(pill)).toBe(false);

    fireEvent.click(pill);

    expect(useInlineEditStore.getState().session).toMatchObject({
      phase: "prompting",
      from: 2,
      to: 10,
      original: "selected",
      instruction: "",
      proposed: "",
      autoRun: false,
    });
    expect(screen.queryByRole("button", { name: askAi })).not.toBeInTheDocument();
  });

  it("opens nothing once the view turned read-only, and closes", () => {
    showPill();
    controller.getEditorView.mockReturnValue(editorView({ readOnly: true }));

    fireEvent.click(screen.getByRole("button", { name: askAi }));

    expect(useInlineEditStore.getState().session).toBeNull();
    expect(screen.queryByRole("button", { name: askAi })).not.toBeInTheDocument();
  });

  it("offers nothing on a read-only view that takes no comments", () => {
    controller.getEditorView.mockReturnValue(editorView({ readOnly: true }));
    expect(showPill()).toBeNull();
  });

  it("stays while one of its pills holds focus", () => {
    showPill();
    const pill = screen.getByRole("button", { name: askAi });
    controller.getEditorView.mockReturnValue(editorView({ hasFocus: false }));

    act(() => {
      pill.focus();
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(pill).toBeInTheDocument();

    act(() => {
      pill.blur();
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(screen.queryByRole("button", { name: askAi })).not.toBeInTheDocument();
  });

  describe("comments", () => {
    beforeEach(() => {
      collabState.ready = true;
      useCommentsRail.setState({ canCompose: true });
    });

    it("offers a comment beside Ask AI and asks for one on the selection", () => {
      const view = editorView();
      controller.getEditorView.mockReturnValue(view);
      showPill();
      expect(pillNames()).toEqual([askAi, addComment]);
      const pill = screen.getByRole("button", { name: addComment });
      expect(fireEvent.mouseDown(pill)).toBe(false);

      fireEvent.click(pill);

      expect(comments.requestComment).toHaveBeenCalledWith(view);
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("offers only the comment on a read-only view", () => {
      controller.getEditorView.mockReturnValue(editorView({ readOnly: true }));
      showPill();
      expect(pillNames()).toEqual([addComment]);
    });

    it.each([
      ["collaboration is not ready", () => {
        collabState.ready = false;
      }],
      ["the comments rail cannot compose", () => {
        useCommentsRail.setState({ canCompose: false });
      }],
    ])("offers no comment while %s", (_reason, turnOff) => {
      turnOff();
      showPill();
      expect(pillNames()).toEqual([askAi]);
    });
  });
});
