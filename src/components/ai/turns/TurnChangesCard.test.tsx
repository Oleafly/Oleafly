// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnStatus: vi.fn(),
  agentTurnPreview: vi.fn(),
  agentTurnRevert: vi.fn(),
  agentTurnRedo: vi.fn(),
  agentTurnRevertUnits: vi.fn(),
  agentTurnRedoUnits: vi.fn(),
}));
vi.mock("@/components/editor/cm/theme", () => ({ editorTheme: () => [] }));
const openPdfReview = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/features/pdf-review/open", () => ({ openPdfReview }));
vi.mock("@/components/editor/diff/InlineDiffPreview", async (original) => {
  const actual = await original<typeof import("@/components/editor/diff/InlineDiffPreview")>();
  return {
    InlineDiffPreview: (props: ComponentProps<typeof actual.InlineDiffPreview>) =>
      props.setup ? (
        <actual.InlineDiffPreview {...props} />
      ) : (
        <section data-testid="inline-diff" data-path={props.path} aria-label={props.ariaLabel}>
          {`${props.oldText} -> ${props.newText}`}
        </section>
      ),
  };
});

import {
  agentTurnPreview,
  agentTurnRedo,
  agentTurnRedoUnits,
  agentTurnRevert,
  agentTurnRevertUnits,
  agentTurnStatus,
  type TurnChange,
  type TurnChanges,
  type TurnFilePreview,
  type TurnRevertResult,
  type TurnUnit,
  type TurnUnitsResult,
} from "@/lib/agent-turns";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useSettingsStore } from "@/store/settings";
import { beginChatRun, endChatRun } from "@/components/ai/chat-run-registry";
import { deferred, initTestI18n, session } from "@/components/ai/acp/tests/ui-fixtures";
import { useTurnReviewStore } from "./turn-review-store";
import { TurnChangesCard } from "./TurnChangesCard";

beforeAll(async () => {
  await initTestI18n();
});

const PROJECT_STATE = { projectId: "paper" } as unknown as ProjectStateChanged;
const mutation = vi.fn();

function file(index: number, path: string, overrides: Partial<TurnChange> = {}): TurnChange {
  return {
    index, path, change: "modified", beforeSize: 10, afterSize: 12, added: 2, removed: 1,
    alsoEditedHere: false, build: false, ...overrides,
  };
}

function changes(overrides: Partial<TurnChanges> = {}): TurnChanges {
  return {
    snapshotId: "snap-1",
    files: [file(0, "main.tex", { added: 3, removed: 1 }), file(1, "refs.bib", { change: "added", added: 2, removed: 0 })],
    moreFiles: 0,
    skipped: [],
    overlapped: false,
    unavailable: null,
    ...overrides,
  };
}

function preview(index: number, path: string, overrides: Partial<TurnFilePreview> = {}): TurnFilePreview {
  return {
    index,
    path,
    change: "modified",
    before: "old text",
    after: "new text",
    binary: false,
    tooLarge: false,
    state: "applied",
    units: [],
    ...overrides,
  };
}

function result(reverted: number[], skipped: TurnRevertResult["skipped"] = []): TurnRevertResult {
  return { reverted, skipped, projectState: PROJECT_STATE };
}

beforeEach(() => {
  vi.resetAllMocks();
  useTurnReviewStore.getState().reset();
  useAcpSessionsStore.setState({ sessions: {} });
  useSettingsStore.setState({ pdfReview: false });
  vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
  mutation.mockImplementation(async (_projectId: string, action: (generation: number) => Promise<unknown>) => action(7));
  useFilesStore.setState({ runExternalProjectMutation: mutation as never });
});
afterEach(() => cleanup());

function card() {
  return screen.getByTestId("turn-changes");
}

async function expand() {
  const review = within(card()).getByRole("button", { name: "Review" });
  fireEvent.click(review);
  await waitFor(() => expect(review).toHaveAttribute("aria-expanded", "true"));
}

describe("TurnChangesCard", () => {
  it("renders nothing when the turn changed no files", () => {
    const { container } = render(<TurnChangesCard projectId="paper" changes={changes({ files: [] })} />);
    expect(container).toBeEmptyDOMElement();
    expect(agentTurnStatus).not.toHaveBeenCalled();
  });

  it("shows one line with the count, line totals, Review and Undo all", async () => {
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(card()).toHaveAttribute("data-tour", "ai-turn-changes");
    expect(card()).toHaveTextContent("Changed 2 files");
    expect(card()).toHaveTextContent("+5");
    expect(card()).toHaveTextContent("-1");
    const review = within(card()).getByRole("button", { name: "Review" });
    expect(review).toHaveAttribute("aria-expanded", "false");
    expect(review).toHaveAttribute("aria-controls");
    expect(within(card()).getByRole("button", { name: "Undo all" })).toBeEnabled();
    expect(within(card()).queryByText("main.tex")).toBeNull();
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalledWith("paper", "snap-1"));
  });

  it("re-reads file states from disk each time Review opens", async () => {
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalledTimes(1));
    await expand();
    await waitFor(() => expect(within(card()).getAllByRole("listitem")[0]).toHaveTextContent("Changed after this turn"));
    expect(agentTurnStatus).toHaveBeenCalledTimes(2);
  });

  it("lists the files, loads one diff at a time, and shows loading and errors", async () => {
    const first = deferred<TurnFilePreview>();
    vi.mocked(agentTurnPreview).mockImplementation(async (_project, _snapshot, index) =>
      index === 0 ? first.promise : Promise.reject(new Error("blob missing")),
    );
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();
    const rows = within(card()).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("main.tex");
    expect(rows[0]).toHaveTextContent("Modified");
    expect(rows[1]).toHaveTextContent("Added");

    const mainToggle = within(rows[0]).getByRole("button", { name: "main.tex" });
    fireEvent.click(mainToggle);
    expect(mainToggle).toHaveAttribute("aria-expanded", "true");
    expect(await within(card()).findByText("Loading the change…")).toBeInTheDocument();
    await act(async () => first.resolve(preview(0, "main.tex")));
    const diff = await within(card()).findByTestId("inline-diff");
    expect(diff).toHaveTextContent("old text -> new text");
    expect(diff).toHaveAttribute("aria-label", "Change to main.tex");
    expect(agentTurnPreview).toHaveBeenCalledWith("paper", "snap-1", 0);

    fireEvent.click(within(rows[1]).getByRole("button", { name: "refs.bib" }));
    expect(mainToggle).toHaveAttribute("aria-expanded", "false");
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Couldn't load this change.");
    expect(within(card()).queryByTestId("inline-diff")).toBeNull();
  });

  it("undoes one file through the project transaction and offers Redo in place", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    vi.mocked(agentTurnRedo).mockResolvedValue(result([0]));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();
    const undo = within(card()).getByRole("button", { name: "Undo main.tex" });
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [0], 7));
    expect(mutation).toHaveBeenCalledWith("paper", expect.any(Function));
    const redo = await within(card()).findByRole("button", { name: "Redo main.tex" });
    expect(redo).toBe(undo);
    expect(document.activeElement).toBe(redo);
    expect(within(card()).getAllByRole("listitem")[0]).toHaveTextContent("Undone");
    expect(within(card()).getByRole("status")).toHaveTextContent("Undid 1 file.");

    fireEvent.click(redo);
    await waitFor(() => expect(agentTurnRedo).toHaveBeenCalledWith("paper", "snap-1", [0], 7));
    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Redid 1 file."));
    expect(within(card()).getByRole("button", { name: "Undo main.tex" })).toBe(undo);
  });

  it("marks the pending action busy without moving focus", async () => {
    const pending = deferred<TurnRevertResult>();
    vi.mocked(agentTurnRevert).mockReturnValue(pending.promise);
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();
    const undo = within(card()).getByRole("button", { name: "Undo main.tex" });
    undo.focus();
    fireEvent.click(undo);
    await waitFor(() => expect(undo).toHaveAttribute("aria-busy", "true"));
    expect(document.activeElement).toBe(undo);
    expect(within(card()).getByRole("button", { name: "Undo all" })).toBeDisabled();
    fireEvent.click(undo);
    await act(async () => pending.resolve(result([0])));
    expect(agentTurnRevert).toHaveBeenCalledTimes(1);
  });

  it("undoes everything with one call, then reports a partly undone turn", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0], [{ index: 1, reason: "edited" }]));
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "undone" }, { index: 1, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    await waitFor(() =>
      expect(within(card()).getByRole("status")).toHaveTextContent(
        "Undid 1 file. Some files changed after this turn, so Oleafly left them alone.",
      ),
    );
    await expand();
    const rows = within(card()).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Undone");
    expect(rows[1]).toHaveTextContent("Changed after this turn");
    expect(within(rows[1]).queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
    expect(within(card()).getByRole("button", { name: "Redo all" })).toBeInTheDocument();
  });

  it("shows the card error copy when the undo fails", async () => {
    mutation.mockRejectedValue(new Error("The task could not be applied."));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "Couldn't undo the changes. Save your work and try again.",
    );
    expect(card()).not.toHaveTextContent("task");
  });

  it("says Undo is gone once the copy expired", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: true, files: [] });
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(await within(card()).findByText("Undo is no longer available for this turn.")).toBeInTheDocument();
    expect(within(card()).queryByRole("button", { name: "Undo all" })).toBeNull();
    await expand();
    expect(within(card()).queryByRole("button", { name: /^Undo / })).toBeNull();
    expect(within(card()).getByText("main.tex")).toBeInTheDocument();
  });

  it("hides Undo all when another turn overlapped", async () => {
    render(<TurnChangesCard projectId="paper" changes={changes({ overlapped: true })} />);
    expect(within(card()).queryByRole("button", { name: "Undo all" })).toBeNull();
    expect(card()).toHaveTextContent("Another agent changed files at the same time. Undo files one by one.");
    await expand();
    expect(within(card()).getByRole("button", { name: "Undo main.tex" })).toBeEnabled();
  });

  it("flags files the user also edited and leaves them out of Undo all", async () => {
    const turn = changes({ files: [file(0, "main.tex", { alsoEditedHere: true })] });
    render(<TurnChangesCard projectId="paper" changes={turn} />);
    expect(within(card()).queryByRole("button", { name: "Undo all" })).toBeNull();
    await expand();
    expect(card()).toHaveTextContent("You also edited this file during the turn");
    expect(within(card()).getByRole("button", { name: "Undo main.tex" })).toBeEnabled();
  });

  it("groups build files without Undo and does not count them", async () => {
    const turn = changes({
      files: [file(0, "main.tex"), file(1, "main.aux", { build: true }), file(2, "main.pdf", { build: true, added: null, removed: null })],
    });
    render(<TurnChangesCard projectId="paper" changes={turn} />);
    expect(card()).toHaveTextContent("Changed 1 file");
    await expand();
    expect(within(card()).getAllByRole("listitem")).toHaveLength(1);
    const group = within(card()).getByRole("button", { name: "Build files updated" });
    expect(group).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(group);
    expect(card()).toHaveTextContent("main.aux");
    expect(within(card()).queryByRole("button", { name: "Undo main.aux" })).toBeNull();
  });

  it("names a turn that only rebuilt output files", () => {
    render(<TurnChangesCard projectId="paper" changes={changes({ files: [file(0, "main.log", { build: true })] })} />);
    expect(card()).toHaveTextContent("Build files updated");
    expect(within(card()).queryByRole("button", { name: "Undo all" })).toBeNull();
  });

  it("keeps Undo disabled while any turn in the project is running", async () => {
    useAcpSessionsStore.setState({ sessions: { live: session("live", { projectId: "paper", status: "running" }) } });
    const { rerender } = render(<TurnChangesCard projectId="paper" changes={changes()} />);
    const undoAll = within(card()).getByRole("button", { name: "Undo all" });
    expect(undoAll).toBeDisabled();
    expect(undoAll).toHaveAttribute("title", "Undo is available when the agent finishes.");
    act(() => useAcpSessionsStore.setState({ sessions: { task: session("task", { projectId: "paper", status: "running", taskId: "task-1" }) } }));
    rerender(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(undoAll).toBeEnabled();
    const run = beginChatRun(new AbortController(), "paper");
    await waitFor(() => expect(undoAll).toBeDisabled());
    act(() => endChatRun(run));
    await waitFor(() => expect(undoAll).toBeEnabled());
  });

  it("shows committed files without Undo and leaves them out of Undo all", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([1]));
    render(<TurnChangesCard projectId="paper" changes={{ ...changes(), committed: { "main.tex": "abc1234def" } }} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [1], 7));
    await expand();
    const rows = within(card()).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Committed in abc1234");
    expect(within(rows[0]).queryByRole("button", { name: /Undo|Redo/ })).toBeNull();
  });

  it("shows the unavailable line only where the host asks for it", () => {
    const turn = changes({ files: [], snapshotId: null, unavailable: "too_large" });
    const { rerender, container } = render(<TurnChangesCard projectId="paper" changes={turn} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<TurnChangesCard projectId="paper" changes={turn} showUnavailable />);
    expect(container).toHaveTextContent("Undo isn't available for this turn: the project is too large to copy.");
  });

  it("keeps its state when the row scrolls away and comes back", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    const first = render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();
    fireEvent.click(within(card()).getByRole("button", { name: "Undo main.tex" }));
    await within(card()).findByRole("button", { name: "Redo main.tex" });
    first.unmount();
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(within(card()).getByRole("button", { name: "Review" })).toHaveAttribute("aria-expanded", "true");
    expect(within(card()).getByRole("button", { name: "Redo main.tex" })).toBeInTheDocument();
  });

  it("reaches the files beyond the list with Undo all and then Redo all", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0, 1, 2, 3]));
    vi.mocked(agentTurnRedo).mockResolvedValue(result([0, 1, 2, 3]));
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValueOnce({ expired: false, files: [{ index: 0, state: "undone" }, { index: 1, state: "undone" }] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "applied" }, { index: 1, state: "applied" }] });
    render(<TurnChangesCard projectId="paper" changes={changes({ moreFiles: 2 })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    const redoAll = await within(card()).findByRole("button", { name: "Redo all" });
    fireEvent.click(redoAll);
    await waitFor(() => expect(agentTurnRedo).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    expect(await within(card()).findByRole("button", { name: "Undo all" })).toBeInTheDocument();
  });

  it("keeps Redo all while only unlisted files are undone", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([2, 3], [{ index: 0, reason: "edited" }, { index: 1, reason: "edited" }]));
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "edited" }, { index: 1, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" changes={changes({ moreFiles: 2 })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    expect(await within(card()).findByRole("button", { name: "Redo all" })).toBeInTheDocument();
  });

  it("still undoes the unlisted files after one listed file was undone", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValueOnce(result([0])).mockResolvedValue(result([0, 1, 2]));
    render(<TurnChangesCard projectId="paper" changes={changes({ moreFiles: 1 })} />);
    await expand();
    fireEvent.click(within(card()).getByRole("button", { name: "Undo main.tex" }));
    await within(card()).findByRole("button", { name: "Redo main.tex" });
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledTimes(2));
    expect(agentTurnRevert).toHaveBeenLastCalledWith("paper", "snap-1", null, 7);
  });

  it("lists only the uncommitted files for Undo all when unlisted files exist", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([1]));
    render(
      <TurnChangesCard
        projectId="paper"
        changes={{ ...changes({ moreFiles: 3 }), committed: { "main.tex": "abc1234def" } }}
      />,
    );
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [1], 7));
  });

  it("never sends null while a committed file exists, even an unlisted one", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0, 1]));
    render(
      <TurnChangesCard
        projectId="paper"
        changes={{ ...changes({ moreFiles: 3 }), committed: { "chapters/late.tex": "abc1234def" } }}
      />,
    );
    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [0, 1], 7));
  });

  it("mentions files beyond the list and files that could not be copied", async () => {
    render(
      <TurnChangesCard
        projectId="paper"
        changes={changes({ moreFiles: 4, skipped: [{ path: "data/huge.csv", reason: "too_large" }] })}
      />,
    );
    expect(card()).toHaveTextContent("Changed 6 files");
    await expand();
    expect(card()).toHaveTextContent("4 more files aren't listed");
    expect(card()).toHaveTextContent("1 file couldn't be copied before the turn, so Undo can't put it back.");
  });
});

describe("TurnChangesCard edge states", () => {
  it.each([
    ["too_many_files", "Undo isn't available for this turn: the project has too many files."],
    ["timeout", "Undo isn't available for this turn: copying the project took too long."],
    ["error", "Undo isn't available for this turn: the project couldn't be copied."],
  ] as const)("explains a turn that could not be copied because of %s", (unavailable, text) => {
    const { container } = render(
      <TurnChangesCard projectId="paper" showUnavailable changes={changes({ files: [], snapshotId: null, unavailable })} />,
    );

    expect(container).toHaveTextContent(text);
  });

  it("labels a deleted file and leaves out line counts nobody measured", async () => {
    render(
      <TurnChangesCard
        projectId="paper"
        changes={changes({ files: [file(0, "old.tex", { change: "deleted", added: null, removed: null })] })}
      />,
    );

    expect(card()).toHaveTextContent("Changed 1 file");
    expect(card()).not.toHaveTextContent("+0");
    await expand();
    const row = within(card()).getByRole("listitem");
    expect(row).toHaveTextContent("Deleted");
    expect(row).not.toHaveTextContent("+");
  });

  it("counts a file with only removed lines measured", () => {
    render(
      <TurnChangesCard projectId="paper" changes={changes({ files: [file(0, "a.tex", { added: null, removed: 4 })] })} />,
    );

    expect(card()).toHaveTextContent("+0 -4");
  });

  it.each([
    ["a binary file", { binary: true }, "This file isn't text, so the change can't be shown."],
    ["a change too large to show", { tooLarge: true }, "This change is too large to show here."],
  ])("explains why %s has no diff", async (_label, overrides, text) => {
    vi.mocked(agentTurnPreview).mockResolvedValue(preview(0, "main.tex", overrides));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();

    fireEvent.click(within(card()).getByRole("button", { name: "main.tex" }));

    expect(await within(card()).findByText(text)).toBeInTheDocument();
    expect(within(card()).queryByTestId("inline-diff")).toBeNull();
  });

  it("diffs an added file against empty text", async () => {
    vi.mocked(agentTurnPreview).mockResolvedValue(preview(1, "refs.bib", { change: "added", before: null, after: "@book{x}" }));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();

    fireEvent.click(within(card()).getByRole("button", { name: "refs.bib" }));

    expect((await within(card()).findByTestId("inline-diff")).textContent).toBe(" -> @book{x}");
  });

  it("shows the redo error copy when putting a file back fails", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    vi.mocked(agentTurnRedo).mockRejectedValue(new Error("disk"));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();
    fireEvent.click(within(card()).getByRole("button", { name: "Undo main.tex" }));
    const redo = await within(card()).findByRole("button", { name: "Redo main.tex" });

    fireEvent.click(redo);

    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "Couldn't redo the changes. Save your work and try again.",
    );
  });

  it("reports files that could not be written back", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([], [{ index: 0, reason: "write_failed" }]));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);

    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));

    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Some files couldn't be written."));
    expect(within(card()).getByRole("status")).not.toHaveTextContent("Undid");
  });

  it("asks the user to wait on each file while the agent is still running", async () => {
    useAcpSessionsStore.setState({ sessions: { live: session("live", { projectId: "paper", status: "running" }) } });
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();

    const undo = within(card()).getByRole("button", { name: "Undo main.tex" });
    expect(undo).toBeDisabled();
    expect(undo).toHaveAttribute("title", "Undo is available when the agent finishes.");
  });
});

describe("Changes inside a file", () => {
  const BEFORE = "alpha beta gamma delta\n";
  const AFTER = "ALPHA beta GAMMA DELTA\n";
  const UNITS: TurnUnit[] = [
    { id: "u1", kind: "text", fromA: 0, toA: 5, fromB: 0, toB: 5, line: 1, beforeLines: [1, 1], afterLines: [1, 1], currentLines: [1, 1], state: "applied" },
    { id: "u2", kind: "text", fromA: 11, toA: 16, fromB: 11, toB: 16, line: 1, beforeLines: [1, 1], afterLines: [1, 1], currentLines: [1, 1], state: "undone" },
    { id: "u3", kind: "text", fromA: 17, toA: 22, fromB: 17, toB: 22, line: 1, beforeLines: [1, 1], afterLines: [1, 1], currentLines: null, state: "edited" },
  ];
  const withUnits = (overrides: Partial<TurnFilePreview> = {}) =>
    preview(0, "main.tex", { before: BEFORE, after: AFTER, units: UNITS, ...overrides });
  const unitResult = (done: string[], skipped: TurnUnitsResult["skipped"] = []): TurnUnitsResult => ({
    done,
    skipped,
    projectState: PROJECT_STATE,
  });
  const UNDO_FIRST = "Undo change 1, on line 1 of main.tex";
  const REDO_SECOND = "Redo change 2, on line 1 of main.tex";

  async function openMain() {
    await expand();
    fireEvent.click(within(card()).getByRole("button", { name: "main.tex" }));
  }

  it("gives each change its own Undo or Redo while PDF review is on", async () => {
    useSettingsStore.setState({ pdfReview: true });
    vi.mocked(agentTurnPreview).mockResolvedValue(withUnits());
    vi.mocked(agentTurnRevertUnits).mockResolvedValue(unitResult(["u1"]));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();

    const undo = await within(card()).findByRole("button", { name: UNDO_FIRST });
    expect(undo).toHaveTextContent("Undo");
    expect(within(card()).getByRole("button", { name: REDO_SECOND })).toHaveTextContent("Redo");
    expect(card().querySelector(".cm-change-undone")?.textContent).toBe("GAMMA");
    const edited = within(card()).getByText("Change 3, on line 1 of main.tex, was edited after this turn").parentElement;
    expect(edited).toHaveTextContent("Edited");
    expect(edited).toHaveAttribute("title", "Changed after this turn");

    fireEvent.click(undo);
    await waitFor(() => expect(agentTurnRevertUnits).toHaveBeenCalledWith("paper", "snap-1", 0, ["u1"], 7));
    expect(mutation).toHaveBeenCalledWith("paper", expect.any(Function));
    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Undid 1 change."));
    expect(agentTurnPreview).toHaveBeenCalledTimes(2);
  });

  it("marks the right text in a file with Windows line endings", async () => {
    useSettingsStore.setState({ pdfReview: true });
    vi.mocked(agentTurnPreview).mockResolvedValue(
      withUnits({
        before: "alpha\r\nbeta gamma\r\n",
        after: "alpha\r\nbeta GAMMA\r\n",
        units: [{ id: "u1", kind: "text", fromA: 12, toA: 17, fromB: 12, toB: 17, line: 2, beforeLines: [2, 2], afterLines: [2, 2], currentLines: [2, 2], state: "undone" }],
      }),
    );
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();

    await within(card()).findByRole("button", { name: "Redo change 1, on line 2 of main.tex" });
    expect(card().querySelector(".cm-change-undone")?.textContent).toBe("GAMMA");
  });

  it("redoes a change and says when it was edited in the meantime", async () => {
    useSettingsStore.setState({ pdfReview: true });
    vi.mocked(agentTurnPreview).mockResolvedValue(withUnits());
    vi.mocked(agentTurnRedoUnits)
      .mockResolvedValueOnce(unitResult(["u2"]))
      .mockResolvedValueOnce(unitResult([], [{ id: "u2", reason: "edited" }]));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();

    fireEvent.click(await within(card()).findByRole("button", { name: REDO_SECOND }));
    await waitFor(() => expect(agentTurnRedoUnits).toHaveBeenCalledWith("paper", "snap-1", 0, ["u2"], 7));
    await waitFor(() => expect(within(card()).getByRole("status")).toHaveTextContent("Redid 1 change."));
    await waitFor(() => expect(within(card()).getByRole("button", { name: REDO_SECOND })).toBeEnabled());
    fireEvent.click(within(card()).getByRole("button", { name: REDO_SECOND }));
    await waitFor(() =>
      expect(within(card()).getByRole("status")).toHaveTextContent(
        "That change was edited after this turn, so Oleafly left it alone.",
      ),
    );
  });

  it("marks the change being undone busy and holds every other action", async () => {
    useSettingsStore.setState({ pdfReview: true });
    const pending = deferred<TurnUnitsResult>();
    vi.mocked(agentTurnPreview).mockResolvedValue(withUnits());
    vi.mocked(agentTurnRevertUnits).mockReturnValue(pending.promise);
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();
    const undo = await within(card()).findByRole("button", { name: UNDO_FIRST });

    fireEvent.click(undo);
    await waitFor(() => expect(within(card()).getByRole("button", { name: UNDO_FIRST })).toHaveAttribute("aria-busy", "true"));
    expect(within(card()).getByRole("button", { name: UNDO_FIRST })).toBeEnabled();
    expect(within(card()).getByRole("button", { name: REDO_SECOND })).toBeDisabled();
    expect(within(card()).getByRole("button", { name: "Undo all" })).toBeDisabled();
    expect(within(card()).getByRole("button", { name: "Undo main.tex" })).toBeDisabled();
    fireEvent.click(within(card()).getByRole("button", { name: UNDO_FIRST }));
    pending.resolve(unitResult(["u1"]));
    await waitFor(() => expect(within(card()).getByRole("button", { name: UNDO_FIRST })).not.toHaveAttribute("aria-busy"));
    expect(agentTurnRevertUnits).toHaveBeenCalledTimes(1);
  });

  it("keeps the plain diff while PDF review is off, for committed files and for files without changes listed", async () => {
    vi.mocked(agentTurnPreview).mockResolvedValue(withUnits());
    const { unmount } = render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();
    expect(await within(card()).findByTestId("inline-diff")).toHaveTextContent(`${BEFORE.trim()} -> ${AFTER.trim()}`);
    unmount();
    useTurnReviewStore.getState().reset();

    useSettingsStore.setState({ pdfReview: true });
    const second = render(
      <TurnChangesCard projectId="paper" changes={{ ...changes(), committed: { "main.tex": "abc1234def" } }} />,
    );
    await openMain();
    expect(await within(card()).findByTestId("inline-diff")).toBeInTheDocument();
    second.unmount();
    useTurnReviewStore.getState().reset();

    vi.mocked(agentTurnPreview).mockResolvedValue(withUnits({ units: [] }));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();
    expect(await within(card()).findByTestId("inline-diff")).toBeInTheDocument();
  });

  it("asks the user to wait on each change while the agent is still running", async () => {
    useSettingsStore.setState({ pdfReview: true });
    useAcpSessionsStore.setState({ sessions: { live: session("live", { projectId: "paper", status: "running" }) } });
    vi.mocked(agentTurnPreview).mockResolvedValue(withUnits());
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await openMain();

    const undo = await within(card()).findByRole("button", { name: UNDO_FIRST });
    expect(undo).toBeDisabled();
    expect(undo).toHaveAttribute("title", "Undo is available when the agent finishes.");
  });

  it("shows a partly undone file with Undo, and Undo all takes the rest", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({
      expired: false,
      files: [
        { index: 0, state: "partial" },
        { index: 1, state: "applied" },
      ],
    });
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0, 1]));
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    await expand();
    const row = within(card()).getAllByRole("listitem")[0];
    await waitFor(() => expect(row).toHaveTextContent("Partly undone"));
    expect(within(row).getByRole("button", { name: "Undo main.tex" })).toBeEnabled();

    fireEvent.click(within(card()).getByRole("button", { name: "Undo all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
  });
});

describe("Review on PDF", () => {
  it("opens the turn's review on the compiled PDF while PDF review is on", () => {
    useSettingsStore.setState({ pdfReview: true });
    const conversation = { kind: "chat", chatId: "c1" } as const;
    const turn = changes();
    render(<TurnChangesCard projectId="paper" changes={turn} conversation={conversation} />);
    const button = within(card()).getByRole("button", { name: "Review on PDF" });
    fireEvent.click(button);
    expect(openPdfReview).toHaveBeenCalledWith({ kind: "turn", projectId: "paper", snapshotId: "snap-1", files: turn.files, conversation });
  });

  it("leaves the button out while PDF review is off, when nothing typeset changed, or once the copy expired", async () => {
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(within(card()).queryByRole("button", { name: "Review on PDF" })).toBeNull();
    cleanup();
    useSettingsStore.setState({ pdfReview: true });
    render(<TurnChangesCard projectId="paper" changes={changes({ files: [file(0, "data.csv")] })} />);
    expect(within(card()).queryByRole("button", { name: "Review on PDF" })).toBeNull();
    cleanup();
    useTurnReviewStore.getState().reset();
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: true, files: [] });
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(await within(card()).findByText("Undo is no longer available for this turn.")).toBeInTheDocument();
    expect(within(card()).queryByRole("button", { name: "Review on PDF" })).toBeNull();
  });
});

describe("Commit this turn", () => {
  it("commits the chosen files of a turn with an edited message", async () => {
    const onCommit = vi.fn(async () => {});
    render(<TurnChangesCard projectId="paper" changes={changes()} onCommit={onCommit} commitDefaultMessage="Changes from Codex" />);
    fireEvent.click(within(card()).getByTestId("turn-changes-commit"));
    const form = within(card()).getByTestId("turn-changes-commit-form");
    expect(form).toHaveAttribute("aria-label", "Commit this turn");
    const message = within(form).getByRole("textbox");
    expect(message).toHaveValue("Changes from Codex");
    fireEvent.change(message, { target: { value: "  Fix intro  " } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "refs.bib" }));
    fireEvent.click(within(form).getByRole("button", { name: "Commit files" }));
    await waitFor(() => expect(onCommit).toHaveBeenCalledWith(["main.tex"], "Fix intro"));
    await waitFor(() => expect(within(card()).queryByTestId("turn-changes-commit-form")).toBeNull());
  });

  it("keeps the form open and shows why a commit failed", async () => {
    const onCommit = vi.fn(async () => { throw new Error("Nothing to commit."); });
    render(<TurnChangesCard projectId="paper" changes={changes()} onCommit={onCommit} commitDefaultMessage="Changes" />);
    fireEvent.click(within(card()).getByTestId("turn-changes-commit"));
    const form = within(card()).getByTestId("turn-changes-commit-form");
    fireEvent.click(within(form).getByRole("button", { name: "Commit files" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Nothing to commit.");
    const plain = vi.fn(async () => { throw "plain failure"; });
    cleanup();
    render(<TurnChangesCard projectId="paper" changes={changes()} onCommit={plain} commitDefaultMessage="Changes" />);
    fireEvent.click(within(card()).getByTestId("turn-changes-commit"));
    fireEvent.submit(within(card()).getByTestId("turn-changes-commit-form"));
    expect(await within(card()).findByRole("alert")).toHaveTextContent("plain failure");
  });

  it("needs a message and at least one file, and cancels", () => {
    const onCommit = vi.fn(async () => {});
    render(<TurnChangesCard projectId="paper" changes={changes()} onCommit={onCommit} />);
    fireEvent.click(within(card()).getByTestId("turn-changes-commit"));
    const form = within(card()).getByTestId("turn-changes-commit-form");
    const submit = within(form).getByRole("button", { name: "Commit files" });
    expect(submit).toBeDisabled();
    fireEvent.change(within(form).getByRole("textbox"), { target: { value: "Fix" } });
    expect(submit).toBeEnabled();
    fireEvent.click(within(form).getByRole("checkbox", { name: "main.tex" }));
    fireEvent.click(within(form).getByRole("checkbox", { name: "refs.bib" }));
    expect(submit).toBeDisabled();
    fireEvent.submit(form);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(within(card()).queryByTestId("turn-changes-commit-form")).toBeNull();
    expect(within(card()).getByTestId("turn-changes-commit")).toBeInTheDocument();
  });

  it("hides Commit when every file is committed or undone", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [{ index: 1, state: "undone" }] });
    const value = { ...changes(), committed: { "main.tex": "abc1234" } };
    render(<TurnChangesCard projectId="paper" changes={value} onCommit={vi.fn(async () => {})} />);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalled());
    await waitFor(() => expect(within(card()).queryByTestId("turn-changes-commit")).toBeNull());
  });

  it("does not offer Commit without onCommit", () => {
    render(<TurnChangesCard projectId="paper" changes={changes()} />);
    expect(within(card()).queryByTestId("turn-changes-commit")).toBeNull();
  });
});
