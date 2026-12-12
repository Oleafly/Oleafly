// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";

vi.mock("../../cm/languages", () => ({ languageForPath: () => null }));
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnPreview: vi.fn(),
}));

import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { EMPTY_TURN_REVIEW, useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { loadNamespace } from "@/i18n";
import { useFilesStore } from "@/store/files";
import { agentTurnPreview, type TurnChange, type TurnFilePreview, type TurnUnit } from "@/lib/agent-turns";
import { DiffFileHeader, projectRelative } from "./DiffFileHeader";
import { FileSection } from "./FileSection";
import { resetPreviewCache } from "./preview-cache";

const preview = vi.mocked(agentTurnPreview);
const realRun = useTurnReviewStore.getState().run;
let observer: IntersectionObserverStub | null = null;

const FILE: TurnChange = {
  index: 0,
  path: "main.tex",
  change: "modified",
  beforeSize: 1,
  afterSize: 1,
  added: 2,
  removed: 2,
  alsoEditedHere: false,
  build: false,
};

function unit(id: string, fromA: number, toA: number, fromB: number, toB: number, line: number): TurnUnit {
  return { id, kind: "text", fromA, toA, fromB, toB, line, beforeLines: [line, line], afterLines: [line, line], currentLines: null, state: "applied" };
}

const BEFORE = "a  b\nold\n";
const AFTER = "a b\nnew\n";
const PREVIEW: TurnFilePreview = {
  index: 0,
  path: "main.tex",
  change: "modified",
  before: BEFORE,
  after: AFTER,
  binary: false,
  tooLarge: false,
  state: "applied",
  units: [unit("space", 0, 4, 0, 3, 1), unit("word", 5, 8, 4, 7, 2)],
};

function show(overrides: Partial<Parameters<typeof FileSection>[0]> = {}) {
  return render(
    <FileSection
      projectId="paper"
      snapshotId="s1"
      file={FILE}
      review={EMPTY_TURN_REVIEW}
      commit={undefined}
      undoable
      collapsed={false}
      onToggle={() => {}}
      look={{ mode: "unified", wrap: true, hideWhitespace: false }}
      root={null}
      controllable={false}
      waitId={null}
      {...overrides}
    />,
  );
}

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

beforeEach(() => {
  resetPreviewCache();
  preview.mockReset();
  preview.mockResolvedValue(PREVIEW);
});

afterEach(() => {
  cleanup();
  useTurnReviewStore.setState({ run: realRun });
  observer?.restore();
  observer = null;
  vi.useRealTimers();
});

describe("FileSection", () => {
  it("fetches and mounts its view only once it comes near the viewport, reserving room before that", async () => {
    observer = installIntersectionObserverStub(() => false);
    show();
    const body = document.querySelector<HTMLElement>("[data-diff-body]");
    expect(body?.style.minHeight).toBe("16.5rem");
    expect(preview).not.toHaveBeenCalled();
    act(() => observer?.setVisible(() => true));
    await waitFor(() => expect(document.querySelector(".cm-editor")).not.toBeNull());
    expect(body?.style.minHeight).toBe("");
  });

  it("numbers per-change controls over every unit and hides whitespace-only ones while asked to", async () => {
    observer = installIntersectionObserverStub(() => true);
    show({ controllable: true, look: { mode: "unified", wrap: true, hideWhitespace: true } });
    expect(await screen.findByRole("button", { name: "Revert change 2, on line 2 of main.tex" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Revert change 1,/ })).toBeNull();
  });

  it("shows no per-change controls for a committed file", async () => {
    observer = installIntersectionObserverStub(() => true);
    show({ controllable: true, commit: "abc1234" });
    await waitFor(() => expect(document.querySelector(".cm-editor")).not.toBeNull());
    expect(screen.queryByRole("button", { name: /Revert change/ })).toBeNull();
  });

  it("says Copied for a moment and then offers Copy path again", async () => {
    observer = installIntersectionObserverStub(() => false);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.useFakeTimers();
    show();
    const header = within(screen.getByRole("region", { name: "main.tex" }));
    await act(async () => {
      fireEvent.click(header.getByRole("button", { name: "Copy path" }));
    });
    expect(header.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1500));
    expect(header.getByRole("button", { name: "Copy path" })).toBeInTheDocument();
  });

  it("shows a diff-shaped skeleton in a status region until the view mounts", async () => {
    observer = installIntersectionObserverStub(() => false);
    show();
    const loading = screen.getByTestId("diff-body-loading");
    expect(loading.tagName).toBe("OUTPUT");
    expect(loading).toHaveTextContent("Loading diff");
    act(() => observer?.setVisible(() => true));
    await waitFor(() => expect(screen.queryByTestId("diff-body-loading")).toBeNull());
  });

  it("reverts and reapplies the whole file from its header with the card's wording", () => {
    const run = vi.fn(async () => {});
    useTurnReviewStore.setState({ run });
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: "Revert main.tex" }));
    expect(run).toHaveBeenCalledWith({ projectId: "paper", snapshotId: "s1", action: "undo", origin: "diff" }, [0], 0);
    view.rerender(
      <FileSection
        projectId="paper"
        snapshotId="s1"
        file={FILE}
        review={{ ...EMPTY_TURN_REVIEW, states: { 0: "undone" } }}
        commit={undefined}
        undoable
        collapsed={false}
        onToggle={() => {}}
        look={{ mode: "unified", wrap: true, hideWhitespace: false }}
        root={null}
        controllable={false}
        waitId={null}
      />,
    );
    expect(screen.getByText("Reverted")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reapply main.tex" }));
    expect(run).toHaveBeenLastCalledWith({ projectId: "paper", snapshotId: "s1", action: "redo", origin: "diff" }, [0], 0);
  });

  it("offers no whole-file action for a committed, edited or expired file", () => {
    const committed = show({ commit: "abc1234" });
    expect(screen.queryByRole("button", { name: /^(Revert|Reapply) main.tex$/ })).toBeNull();
    committed.unmount();
    const edited = show({ review: { ...EMPTY_TURN_REVIEW, states: { 0: "edited" } } });
    expect(screen.queryByRole("button", { name: "Revert main.tex" })).toBeNull();
    edited.unmount();
    show({ undoable: false });
    expect(screen.queryByRole("button", { name: "Revert main.tex" })).toBeNull();
  });

  it("holds the header action while the agent runs and while another change is pending", () => {
    const busy = show({ waitId: "wait" });
    expect(screen.getByRole("button", { name: "Revert main.tex" })).toHaveAttribute("aria-disabled", "true");
    busy.unmount();
    show({ review: { ...EMPTY_TURN_REVIEW, pending: 3 } });
    expect(screen.getByRole("button", { name: "Revert main.tex" })).toBeDisabled();
  });

  it("offers Open and the path actions on the title's context menu", async () => {
    show();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Collapse main.tex" }));
    const menu = await screen.findByTestId("diff-file-menu");
    const items = within(menu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items[0]).toBe("Open");
    expect(items).toEqual(expect.arrayContaining([expect.stringContaining("Copy path"), expect.stringContaining("Copy relative path")]));
  });

  it("lands on its first change when the previous file hands over and passes on when it has none to show", async () => {
    observer = installIntersectionObserverStub(() => true);
    const onArrived = vi.fn();
    const onLeave = vi.fn();
    const base = { onLeave, onArrived };
    const view = show({ ...base, arrival: { dir: "next", id: 1, hops: 0, focus: null } });
    await waitFor(() => expect(onArrived).toHaveBeenCalledWith(1));
    expect(onLeave).not.toHaveBeenCalled();
    expect(document.activeElement?.classList.contains("cm-content")).toBe(true);
    view.unmount();
    resetPreviewCache();
    preview.mockResolvedValue({ ...PREVIEW, binary: true });
    show({ ...base, arrival: { dir: "prev", id: 2, hops: 1, focus: null } });
    await waitFor(() => expect(onArrived).toHaveBeenCalledWith(2));
    expect(onLeave).toHaveBeenCalledWith("prev", 2);
  });

  it("drops a hand-over whose reader moved focus elsewhere while it waited, without landing or passing it on", async () => {
    observer = installIntersectionObserverStub(() => true);
    const onArrived = vi.fn();
    const onLeave = vi.fn();
    const composer = document.body.appendChild(document.createElement("textarea"));
    composer.focus();
    try {
      show({ onLeave, onArrived, arrival: { dir: "next", id: 3, hops: 0, focus: document.createElement("div") } });
      await waitFor(() => expect(onArrived).toHaveBeenCalledWith(3));
      expect(onLeave).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(composer);
      const content = document.querySelector<HTMLElement>(".cm-content");
      expect(content && EditorView.findFromDOM(content)?.state.selection.main.head).toBe(0);
    } finally {
      composer.remove();
    }
  });

  describe("header", () => {
    const header = () => screen.getByRole("region", { name: "main.tex" }).firstElementChild as HTMLElement;

    it("is one toggle button over the chevron, the status glyph and the name, with no button inside another", () => {
      show();
      const toggle = screen.getByTestId("diff-file-toggle");

      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle).toHaveAccessibleName("Collapse main.tex");
      expect(toggle.getAttribute("aria-controls")).toBeTruthy();
      expect(document.getElementById(toggle.getAttribute("aria-controls") ?? "")).not.toBeNull();
      expect(toggle.querySelector("[data-git-status='modified']")).not.toBeNull();
      expect(toggle).toHaveTextContent("main.tex");
      expect(toggle.querySelector("button")).toBeNull();
      expect(toggle.querySelector("svg.lucide-chevron-down")).not.toBeNull();
      expect(header().querySelectorAll("button button")).toHaveLength(0);
    });

    it("folds and unfolds from the name, and says Expand while folded", () => {
      const onToggle = vi.fn();
      const view = show({ onToggle });

      fireEvent.click(screen.getByText("main.tex"));
      expect(onToggle).toHaveBeenCalledOnce();

      view.unmount();
      show({ onToggle, collapsed: true });
      const toggle = screen.getByTestId("diff-file-toggle");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveAccessibleName("Expand main.tex");
      expect(toggle.querySelector("svg.lucide-chevron-right")).not.toBeNull();
    });

    it("stretches the toggle over the whole row, under the row's own controls", () => {
      render(
        <DiffFileHeader
          projectId="paper"
          file={FILE}
          openable
          leading={<input type="checkbox" />}
          collapsed
          bodyId="body"
          onToggle={() => {}}
        />,
      );
      const toggle = screen.getByTestId("diff-file-toggle");

      expect(toggle).toHaveClass("after:absolute", "after:inset-0");
      expect(toggle).not.toHaveClass("relative");
      expect(toggle.parentElement).toHaveClass("sticky");
      expect(screen.getByRole("checkbox").parentElement).toHaveClass("relative", "z-[1]");
      expect(screen.getByTestId("diff-file-actions")).toHaveClass("[&_button]:relative");
    });

    it("leaves its own buttons to do their own job without folding the file", async () => {
      const run = vi.fn(async () => {});
      useTurnReviewStore.setState({ run });
      const openFile = vi.fn(async () => {});
      useFilesStore.setState({ projectId: "paper", openFile });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => {}) } });
      const onToggle = vi.fn();
      show({ onToggle });

      fireEvent.click(screen.getByRole("button", { name: "Open main.tex" }));
      expect(openFile).toHaveBeenCalledWith("main.tex");
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Copy path" }));
      });
      fireEvent.click(screen.getByRole("button", { name: "Revert main.tex" }));
      expect(run).toHaveBeenCalledOnce();
      expect(onToggle).not.toHaveBeenCalled();
    });

    it("offers the Open button only for a file that can open", () => {
      const view = show();
      expect(screen.getByTestId("diff-file-open")).toBeInTheDocument();
      view.unmount();
      show({ file: { ...FILE, change: "deleted" } });
      expect(screen.queryByTestId("diff-file-open")).toBeNull();
    });

    it("keeps the name on a row of its own when the column is too narrow for the name and the buttons together", () => {
      show();
      const toggle = screen.getByTestId("diff-file-toggle");
      const actions = screen.getByTestId("diff-file-actions");

      expect(header()).toHaveClass("flex-wrap", "min-h-8");
      expect(toggle).toHaveClass("min-w-0", "flex-[1_1_8rem]");
      expect(actions).toHaveClass("ml-auto", "max-w-full", "flex-wrap", "justify-end");
      expect(actions).not.toContainElement(toggle);
    });
  });

  it("renders only the header while folded", () => {
    const onToggle = vi.fn();
    show({ collapsed: true, onToggle });
    expect(document.querySelector("[data-diff-body]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand main.tex" }));
    expect(onToggle).toHaveBeenCalledOnce();
    expect(preview).not.toHaveBeenCalled();
  });
});

describe("projectRelative", () => {
  it("refuses absolute paths and paths that climb out of the project", () => {
    expect(projectRelative("sections/intro.tex")).toBe(true);
    expect(projectRelative("/etc/passwd")).toBe(false);
    expect(projectRelative("C:\\Users\\me\\x.tex")).toBe(false);
    expect(projectRelative("../outside.tex")).toBe(false);
    expect(projectRelative("a/../../b.tex")).toBe(false);
  });
});
