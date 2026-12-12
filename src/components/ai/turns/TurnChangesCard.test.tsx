// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnStatus: vi.fn(),
  agentTurnRevert: vi.fn(),
  agentTurnRedo: vi.fn(),
}));
const openPdfReview = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/features/pdf-review/open", () => ({ openPdfReview }));

import {
  agentTurnRedo,
  agentTurnRevert,
  agentTurnStatus,
  type TurnChange,
  type TurnChanges,
  type TurnRevertResult,
} from "@/lib/agent-turns";
import { loadNamespace } from "@/i18n";
import type { ProjectStateChanged } from "@/lib/tauri";
import { useChangesSession } from "@/components/editor/diff/changes/changes-session";
import { useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import { useFilesStore } from "@/store/files";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useSettingsStore } from "@/store/settings";
import { beginChatRun, endChatRun } from "@/components/ai/chat-run-registry";
import { deferred, initTestI18n, session } from "@/components/ai/acp/tests/ui-fixtures";
import { useTurnReviewStore } from "./turn-review-store";
import { TurnChangesCard } from "./TurnChangesCard";

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

const PROJECT_STATE = { projectId: "paper" } as unknown as ProjectStateChanged;
const WAIT = "You can revert once the agent finishes.";
const mutation = vi.fn();
const CHAT = { kind: "chat", chatId: "c1" } as const;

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

function many(count: number): TurnChange[] {
  return Array.from({ length: count }, (_, index) => file(index, `sections/part-${index}.tex`));
}

function result(reverted: number[], skipped: TurnRevertResult["skipped"] = []): TurnRevertResult {
  return { reverted, skipped, projectState: PROJECT_STATE };
}

beforeEach(() => {
  vi.resetAllMocks();
  useTurnReviewStore.getState().reset();
  useAcpSessionsStore.setState({ sessions: {} });
  localStorage.clear();
  useSettingsStore.setState({ pdfReview: false, assistantOpen: false, chatFloating: false });
  useAgentTabs.setState({ layouts: {} });
  useChangesSession.setState({ sessions: {} });
  vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
  mutation.mockImplementation(async (_projectId: string, action: (generation: number) => Promise<unknown>) => action(7));
  useFilesStore.setState({ runExternalProjectMutation: mutation as never });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

function card() {
  return screen.getByTestId("turn-changes");
}

function opened() {
  const asked = Object.entries(useChangesSession.getState().sessions).find(([, entry]) => entry.request);
  return asked ? { key: asked[0], path: asked[1].request?.path } : null;
}

function narrowActions() {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.dataset.testid === "turn-changes-actions" ? 40 : 0;
    },
  });
}

function rows() {
  return within(card()).getAllByRole("listitem");
}

function disclosure(name: RegExp = /^\d+ changed files?/) {
  return within(card()).getByRole("button", { name });
}

function status() {
  return within(card()).getByRole("status");
}

describe("TurnChangesCard", () => {
  it("renders nothing when the turn changed no files", () => {
    const { container } = render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [] })} />);
    expect(container).toBeEmptyDOMElement();
    expect(agentTurnStatus).not.toHaveBeenCalled();
  });

  it("shows one header line with the count, totals and Revert all, and lists a short turn open", async () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(card()).toHaveAttribute("data-tour", "ai-turn-changes");
    expect(card()).toHaveAccessibleName("Files changed in this turn");
    const header = disclosure();
    expect(header).toHaveTextContent("2 changed files");
    expect(header).toHaveTextContent("Lines added: 5. Lines removed: 1.");
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(header).toHaveAttribute("aria-controls");
    expect(within(card()).getByRole("button", { name: "Revert all" })).toBeEnabled();
    expect(rows()).toHaveLength(2);
    expect(within(rows()[0]).getByRole("button", { name: "main.tex" })).toBeInTheDocument();
    expect(within(rows()[0]).getByRole("img", { name: "Modified" })).toBeInTheDocument();
    expect(within(rows()[1]).getByRole("img", { name: "Added" })).toBeInTheDocument();
    expect(card()).not.toHaveTextContent(/Undo|Redo|Undone/);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalledWith("paper", "snap-1"));
  });

  it("keeps a long turn closed and re-reads the file states each time the list opens", async () => {
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: many(6) })} />);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalledTimes(1));
    expect(disclosure()).toHaveAttribute("aria-expanded", "false");
    expect(within(card()).queryByRole("list")).toBeNull();

    fireEvent.click(disclosure());

    expect(disclosure()).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Edited after this turn"));
    expect(agentTurnStatus).toHaveBeenCalledTimes(2);
    expect(useTurnReviewStore.getState().reviews["snap-1"].listOpen).toBe(true);
  });

  it("reverts one file through the project transaction and offers Reapply in place", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    vi.mocked(agentTurnRedo).mockResolvedValue(result([0]));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    const revert = within(card()).getByRole("button", { name: "Revert main.tex" });
    expect(revert).toHaveTextContent("Revert");
    revert.focus();
    fireEvent.click(revert);
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [0], 7));
    expect(mutation).toHaveBeenCalledWith("paper", expect.any(Function));
    const reapply = await within(card()).findByRole("button", { name: "Reapply main.tex" });
    expect(reapply).toBe(revert);
    expect(reapply).toHaveTextContent("Reapply");
    expect(document.activeElement).toBe(reapply);
    expect(rows()[0]).toHaveTextContent("Reverted");
    expect(status()).toHaveTextContent("Reverted 1 file.");
    expect(status()).toHaveClass("sr-only");
    expect(card()).not.toHaveTextContent(/Undid|Undo|Redo/);

    fireEvent.click(reapply);
    await waitFor(() => expect(agentTurnRedo).toHaveBeenCalledWith("paper", "snap-1", [0], 7));
    await waitFor(() => expect(status()).toHaveTextContent("Reapplied 1 file."));
    expect(within(card()).getByRole("button", { name: "Revert main.tex" })).toBe(revert);
  });

  it("marks the pending action busy with a spinner and holds every other action", async () => {
    const pending = deferred<TurnRevertResult>();
    vi.mocked(agentTurnRevert).mockReturnValue(pending.promise);
    useSettingsStore.setState({ pdfReview: true });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} onCommit={vi.fn(async () => {})} />);
    const revert = within(card()).getByRole("button", { name: "Revert main.tex" });
    revert.focus();
    fireEvent.click(revert);
    await waitFor(() => expect(revert).toHaveAttribute("aria-busy", "true"));
    expect(revert.querySelector(".animate-spin")).not.toBeNull();
    expect(document.activeElement).toBe(revert);
    expect(within(card()).getByRole("button", { name: "Revert all" })).toBeDisabled();
    expect(within(card()).getByRole("button", { name: "Revert refs.bib" })).toBeDisabled();
    expect(within(card()).getByRole("button", { name: "Review on PDF" })).toBeDisabled();
    expect(within(card()).getByTestId("turn-changes-commit")).toBeDisabled();
    fireEvent.click(revert);
    await act(async () => pending.resolve(result([0])));
    expect(agentTurnRevert).toHaveBeenCalledTimes(1);
  });

  it("reverts everything with one call and keeps the skips visible", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0], [{ index: 1, reason: "edited" }]));
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "undone" }, { index: 1, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    await waitFor(() => expect(status()).toHaveTextContent("Reverted 1 file."));
    expect(within(card()).getByRole("alert")).toHaveTextContent(
      "Some files were edited after this turn, so Oleafly left them alone.",
    );
    expect(rows()[0]).toHaveTextContent("Reverted");
    expect(rows()[1]).toHaveTextContent("Edited after this turn");
    expect(within(rows()[1]).queryByRole("button", { name: /Revert|Reapply/ })).toBeNull();
    expect(within(card()).getByRole("button", { name: "Reapply all" })).toBeInTheDocument();
  });

  it("shows the card error copy when the revert fails", async () => {
    mutation.mockRejectedValue(new Error("The task could not be applied."));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "Couldn't revert the changes. Save your work and try again.",
    );
    expect(card()).not.toHaveTextContent("task");
  });

  it("says Revert is gone once the copy expired but still opens the diff", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: true, files: [] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(await within(card()).findByText("Revert is no longer available for this turn.")).toBeInTheDocument();
    expect(within(card()).queryByRole("button", { name: "Revert all" })).toBeNull();
    expect(within(card()).queryByRole("button", { name: /^Revert / })).toBeNull();
    fireEvent.click(within(card()).getByRole("button", { name: "main.tex" }));
    expect(opened()).toEqual({ key: "changes:chat:c1", path: "main.tex" });
  });

  it("hides Revert all when another turn overlapped", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ overlapped: true })} />);
    expect(within(card()).queryByRole("button", { name: "Revert all" })).toBeNull();
    expect(card()).toHaveTextContent("Another agent changed files at the same time. Revert files one at a time.");
    expect(within(card()).getByRole("button", { name: "Revert main.tex" })).toBeEnabled();
  });

  it("flags files the person also edited without announcing it again and leaves them out of Revert all", () => {
    const turn = changes({
      files: [file(0, "main.tex", { alsoEditedHere: true }), file(1, "refs.bib", { alsoEditedHere: true })],
    });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={turn} />);
    expect(within(card()).queryByRole("button", { name: "Revert all" })).toBeNull();
    const warnings = within(card()).getAllByText("You also edited this file during the turn");
    expect(warnings).toHaveLength(2);
    expect(within(card()).queryByRole("alert")).toBeNull();
    expect(within(rows()[0]).getByRole("button", { name: "Revert main.tex" })).toBeEnabled();
  });

  it("groups build files under their own row without Revert and does not count them", () => {
    const turn = changes({
      files: [
        file(0, "main.tex"),
        file(1, "refs.bib"),
        file(2, "main.aux", { build: true }),
        file(3, "main.pdf", { build: true, added: null, removed: null }),
      ],
    });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={turn} />);
    expect(disclosure()).toHaveTextContent("2 changed files");
    expect(rows()).toHaveLength(2);
    const group = within(card()).getByRole("button", { name: "Build files updated" });
    expect(group).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(group);
    expect(card()).toHaveTextContent("main.aux");
    expect(within(card()).queryByRole("button", { name: "Revert main.aux" })).toBeNull();
  });

  it("names a turn that only rebuilt output files", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "main.log", { build: true })] })} />);
    const header = disclosure(/^Build files updated/);
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(within(card()).queryByRole("button", { name: /Revert/ })).toBeNull();
    fireEvent.click(header);
    expect(card()).toHaveTextContent("main.log");
  });

  it("keeps Revert reachable but inert while any turn in the project is running and says why", async () => {
    useAcpSessionsStore.setState({ sessions: { live: session("live", { projectId: "paper", status: "running" }) } });
    const { rerender } = render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    const revertAll = within(card()).getByRole("button", { name: "Revert all" });
    const revertMain = within(card()).getByRole("button", { name: "Revert main.tex" });
    for (const button of [revertAll, revertMain]) {
      expect(button).toBeEnabled();
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription(WAIT);
    }
    revertMain.focus();
    expect(document.activeElement).toBe(revertMain);
    fireEvent.click(revertAll);
    fireEvent.click(revertMain);
    expect(agentTurnRevert).not.toHaveBeenCalled();
    fireEvent.pointerOver(revertAll);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(WAIT);
    act(() => useAcpSessionsStore.setState({ sessions: { task: session("task", { projectId: "paper", status: "running", taskId: "task-1" }) } }));
    rerender(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(within(card()).getByRole("button", { name: "Revert all" })).not.toHaveAttribute("aria-disabled");
    expect(within(card()).getByRole("button", { name: "Revert all" })).not.toHaveAttribute("aria-describedby");
    const run = beginChatRun(new AbortController(), "paper");
    await waitFor(() =>
      expect(within(card()).getByRole("button", { name: "Revert all" })).toHaveAttribute("aria-disabled", "true"),
    );
    act(() => endChatRun(run));
    await waitFor(() =>
      expect(within(card()).getByRole("button", { name: "Revert all" })).not.toHaveAttribute("aria-disabled"),
    );
  });

  it("keeps focus on Revert while an agent starts and stops running, and says why once", async () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    const revertMain = within(card()).getByRole("button", { name: "Revert main.tex" });
    const revertAll = within(card()).getByRole("button", { name: "Revert all" });
    revertMain.focus();

    let run: ReturnType<typeof beginChatRun> | undefined;
    act(() => {
      run = beginChatRun(new AbortController(), "paper");
    });
    onTestFinished(() => {
      if (run) endChatRun(run);
    });
    await waitFor(() => expect(revertMain).toHaveAttribute("aria-disabled", "true"));
    expect(revertMain).toHaveFocus();
    expect(revertMain).toHaveAccessibleDescription(WAIT);
    expect(document.getElementById(revertMain.getAttribute("aria-describedby") ?? "")).not.toBeVisible();

    revertAll.focus();
    act(() => {
      if (run) endChatRun(run);
    });
    await waitFor(() => expect(revertAll).not.toHaveAttribute("aria-disabled"));
    expect(revertAll).toHaveFocus();
    expect(revertAll).not.toHaveAttribute("data-tooltip");
    expect(revertAll).not.toHaveAttribute("aria-describedby");
    expect(within(card()).getByRole("button", { name: "Revert main.tex" })).toBe(revertMain);
  });

  it("shows committed files without Revert and leaves them out of Revert all", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([1]));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={{ ...changes(), committed: { "main.tex": "abc1234def" } }} />);
    expect(rows()[0]).toHaveTextContent("Committed in abc1234");
    expect(within(rows()[0]).queryByRole("button", { name: /Revert|Reapply/ })).toBeNull();
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [1], 7));
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "main.tex" }));
    expect(opened()).toEqual({ key: "changes:chat:c1", path: "main.tex" });
  });

  it("shows the unavailable line only where the host asks for it", () => {
    const turn = changes({ files: [], snapshotId: null, unavailable: "too_large" });
    const { rerender, container } = render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={turn} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<TurnChangesCard projectId="paper" conversation={CHAT} changes={turn} showUnavailable />);
    expect(container).toHaveTextContent("Revert isn't available for this turn. The project is too large to copy.");
  });

  it("keeps its state when the row scrolls away and comes back", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    const first = render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert main.tex" }));
    await within(card()).findByRole("button", { name: "Reapply main.tex" });
    fireEvent.click(disclosure());
    first.unmount();
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(disclosure()).toHaveAttribute("aria-expanded", "false");
    expect(disclosure()).toHaveTextContent("Partly reverted");
    fireEvent.click(disclosure());
    expect(within(card()).getByRole("button", { name: "Reapply main.tex" })).toBeInTheDocument();
  });

  it("reaches the files beyond the list with Revert all and then Reapply all", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0, 1, 2, 3]));
    vi.mocked(agentTurnRedo).mockResolvedValue(result([0, 1, 2, 3]));
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValueOnce({ expired: false, files: [{ index: 0, state: "undone" }, { index: 1, state: "undone" }] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "applied" }, { index: 1, state: "applied" }] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ moreFiles: 2 })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    const reapplyAll = await within(card()).findByRole("button", { name: "Reapply all" });
    fireEvent.click(reapplyAll);
    await waitFor(() => expect(agentTurnRedo).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    expect(await within(card()).findByRole("button", { name: "Revert all" })).toBeInTheDocument();
  });

  it("keeps Reapply all while only unlisted files are reverted", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([2, 3], [{ index: 0, reason: "edited" }, { index: 1, reason: "edited" }]));
    vi.mocked(agentTurnStatus)
      .mockResolvedValueOnce({ expired: false, files: [] })
      .mockResolvedValue({ expired: false, files: [{ index: 0, state: "edited" }, { index: 1, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ moreFiles: 2 })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", null, 7));
    expect(await within(card()).findByRole("button", { name: "Reapply all" })).toBeInTheDocument();
  });

  it("still reverts the unlisted files after one listed file was reverted", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValueOnce(result([0])).mockResolvedValue(result([0, 1, 2]));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ moreFiles: 1 })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert main.tex" }));
    await within(card()).findByRole("button", { name: "Reapply main.tex" });
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledTimes(2));
    expect(agentTurnRevert).toHaveBeenLastCalledWith("paper", "snap-1", null, 7);
  });

  it("lists only the uncommitted files for Revert all when unlisted files exist", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([1]));
    render(
      <TurnChangesCard
        projectId="paper" conversation={CHAT}
        changes={{ ...changes({ moreFiles: 3 }), committed: { "main.tex": "abc1234def" } }}
      />,
    );
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [1], 7));
  });

  it("never sends null while a committed file exists, even an unlisted one", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0, 1]));
    render(
      <TurnChangesCard
        projectId="paper" conversation={CHAT}
        changes={{ ...changes({ moreFiles: 3 }), committed: { "chapters/late.tex": "abc1234def" } }}
      />,
    );
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [0, 1], 7));
  });

  it("totals only the sides that were measured", () => {
    render(
      <TurnChangesCard
        projectId="paper" conversation={CHAT}
        changes={changes({
          files: [file(0, "main.tex", { added: null, removed: 4 }), file(1, "refs.bib", { added: null, removed: 2 })],
        })}
      />,
    );
    expect(disclosure()).toHaveTextContent("Lines removed: 6.");
    expect(disclosure()).not.toHaveTextContent("Lines added");
    expect(disclosure().querySelector('[data-diff-stat="added"]')).toBeNull();
  });

  it("mentions files beyond the list and files that could not be copied", () => {
    render(
      <TurnChangesCard
        projectId="paper" conversation={CHAT}
        changes={changes({ moreFiles: 4, skipped: [{ path: "data/huge.csv", reason: "too_large" }] })}
      />,
    );
    expect(disclosure()).toHaveTextContent("6 changed files");
    expect(card()).toHaveTextContent("1 file couldn't be copied before the turn, so Revert can't put it back.");
    expect(card()).not.toHaveTextContent("4 more files aren't listed.");
    fireEvent.click(disclosure());
    expect(card()).toHaveTextContent("4 more files aren't listed.");
  });
});

describe("TurnChangesCard with one file", () => {
  it("lists the one file like any other turn, with its Revert on its row only", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "sections/main.tex", { added: 9, removed: 9 })] })} />);
    expect(disclosure()).toHaveTextContent("1 changed file");
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByRole("button", { name: "sections/main.tex" })).toHaveTextContent("sections");
    expect(within(card()).getAllByRole("button", { name: /Revert/ })).toHaveLength(1);
    expect(within(rows()[0]).getByRole("button", { name: "Revert sections/main.tex" })).toHaveTextContent("Revert");
    expect(within(card()).getByRole("img", { name: "Modified" })).toBeInTheDocument();
    expect(disclosure()).toHaveTextContent("Lines added: 9. Lines removed: 9.");
  });

  it("turns the chat's tab to its Diff on the turn from Open diff and at the file from its row", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "sections/main.tex")] })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Open diff" }));
    expect(opened()).toEqual({ key: "changes:chat:c1", path: null });
    fireEvent.click(within(card()).getByRole("button", { name: "sections/main.tex" }));
    expect(opened()).toEqual({ key: "changes:chat:c1", path: "sections/main.tex" });
    const shows = useAgentTabs.getState().tabForConversation("paper", { kind: "builtin", chatId: "c1" });
    expect(shows).toMatchObject({ view: "diff" });
    expect(useAgentTabs.getState().activeTabId("paper")).toBe(shows?.id);
    expect(useAgentTabs.getState().tabs("paper")).toHaveLength(2);
    expect(useSettingsStore.getState().assistantOpen).toBe(true);
  });

  it("opens a CLI session's Diff in the tab that shows it", () => {
    useAcpSessionsStore.setState({ sessions: { "session-1": session("session-1") } });
    render(
      <TurnChangesCard projectId="paper" changes={changes()} conversation={{ kind: "acp", sessionId: "session-1" }} />,
    );
    fireEvent.click(within(rows()[1]).getByRole("button", { name: "refs.bib" }));
    expect(opened()).toEqual({ key: "changes:acp:session-1", path: "refs.bib" });
    expect(useAgentTabs.getState().tabForConversation("paper", { kind: "acp", sessionId: "session-1", agentId: "fixture" })).toMatchObject({
      view: "diff",
    });
  });

  it("offers no Diff for a card that belongs to no conversation", () => {
    render(<TurnChangesCard projectId="paper" conversation={null} changes={changes()} />);
    expect(within(card()).queryByRole("button", { name: "Open diff" })).toBeNull();
    expect(within(rows()[0]).queryByRole("button", { name: "main.tex" })).toBeNull();
  });

  it("puts the file's Reapply in the header slot once it is reverted", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "main.tex")] })} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert main.tex" }));
    await waitFor(() => expect(agentTurnRevert).toHaveBeenCalledWith("paper", "snap-1", [0], 7));
    expect(await within(card()).findByRole("button", { name: "Reapply main.tex" })).toBeInTheDocument();
    expect(card()).toHaveTextContent("Reverted");
  });

  it("labels a deleted file and leaves out line counts nobody measured", () => {
    render(
      <TurnChangesCard
        projectId="paper" conversation={CHAT}
        changes={changes({ files: [file(0, "old.tex", { change: "deleted", added: null, removed: null })] })}
      />,
    );
    expect(within(card()).getByRole("button", { name: "old.tex" })).toBeInTheDocument();
    expect(within(card()).getByRole("img", { name: "Deleted" })).toBeInTheDocument();
    expect(card()).not.toHaveTextContent("+");
  });

  it("counts only the side that was measured", () => {
    render(
      <TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "a.tex", { added: null, removed: 4 })] })} />,
    );
    expect(card()).toHaveTextContent("Lines removed: 4.");
    expect(card()).not.toHaveTextContent("Lines added");
    expect(card().querySelector('[data-diff-stat="added"]')).toBeNull();
    expect(card().querySelector('[data-diff-stat="removed"]')).toHaveTextContent("-4");
  });

  it("warns when the person also edited the file, as a note rather than an alert", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "main.tex", { alsoEditedHere: true })] })} />);
    expect(within(card()).getByText("You also edited this file during the turn")).toBeInTheDocument();
    expect(within(card()).queryByRole("alert")).toBeNull();
    expect(within(card()).getByRole("button", { name: "Revert main.tex" })).toBeEnabled();
  });

  it("re-reads the file states when it comes back into view", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
    const first = render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "main.tex")] })} />);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalledTimes(1));
    first.unmount();
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [{ index: 0, state: "edited" }] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "main.tex")] })} />);
    expect(await within(card()).findByText("Edited after this turn")).toBeInTheDocument();
    expect(agentTurnStatus).toHaveBeenCalledTimes(2);
    expect(within(card()).queryByRole("button", { name: /^(Revert|Reapply) / })).toBeNull();
  });
});

describe("TurnChangesCard states", () => {
  it.each([
    ["too_many_files", "Revert isn't available for this turn. The project has too many files."],
    ["timeout", "Revert isn't available for this turn. Copying the project took too long."],
    ["error", "Revert isn't available for this turn. The project couldn't be copied."],
  ] as const)("explains a turn that could not be copied because of %s", (unavailable, text) => {
    const { container } = render(
      <TurnChangesCard projectId="paper" conversation={CHAT} showUnavailable changes={changes({ files: [], snapshotId: null, unavailable })} />,
    );
    expect(container).toHaveTextContent(text);
  });

  it("lists files of a turn that could not be copied without opening or reverting them", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} showUnavailable changes={changes({ snapshotId: null, unavailable: "timeout" })} />);
    expect(card()).toHaveTextContent("Revert isn't available for this turn. Copying the project took too long.");
    expect(within(rows()[0]).queryByRole("button")).toBeNull();
    expect(within(card()).queryByRole("button", { name: /Revert/ })).toBeNull();
  });

  it("reports files that could not be written back", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([], [{ index: 0, reason: "write_failed" }]));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent("Some files couldn't be written.");
    expect(status()).toHaveTextContent("");
  });

  it("shows the reapply error copy when putting a file back fails", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0]));
    vi.mocked(agentTurnRedo).mockRejectedValue(new Error("disk"));
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert main.tex" }));
    fireEvent.click(await within(card()).findByRole("button", { name: "Reapply main.tex" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "Couldn't reapply the changes. Save your work and try again.",
    );
  });

  it("asks the person to wait on each file while the agent is still running", async () => {
    useAcpSessionsStore.setState({ sessions: { live: session("live", { projectId: "paper", status: "running" }) } });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    const revert = within(card()).getByRole("button", { name: "Revert main.tex" });
    expect(revert).toHaveAttribute("aria-disabled", "true");
    expect(revert).toHaveClass("opacity-50");
    fireEvent.pointerOver(revert);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(WAIT);
  });

  it("keeps the skip warning quiet when the card comes back into view", async () => {
    vi.mocked(agentTurnRevert).mockResolvedValue(result([0], [{ index: 1, reason: "edited" }]));
    const first = render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Revert all" }));
    expect(await within(card()).findByRole("alert")).toHaveTextContent(
      "Some files were edited after this turn, so Oleafly left them alone.",
    );
    first.unmount();
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(within(card()).getByText("Some files were edited after this turn, so Oleafly left them alone.")).toBeInTheDocument();
    expect(within(card()).queryByRole("alert")).toBeNull();
  });

  it("shows the aggregate state on the header only while the list is closed", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({
      expired: false,
      files: [
        { index: 0, state: "undone" },
        { index: 1, state: "undone" },
      ],
    });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    await waitFor(() => expect(rows()[1]).toHaveTextContent("Reverted"));
    expect(disclosure()).not.toHaveTextContent("Reverted");
    fireEvent.click(disclosure());
    expect(disclosure()).toHaveTextContent("Reverted");
    expect(within(card()).getByRole("button", { name: "Reapply all" })).toBeInTheDocument();
  });

  it("tags a file whose every change was accepted in Review on PDF", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({
      expired: false,
      files: [
        { index: 0, state: "applied", accepted: true },
        { index: 1, state: "applied", accepted: true },
      ],
    });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Accepted"));
    expect(within(rows()[0]).getByRole("button", { name: "Revert main.tex" })).toBeEnabled();
    fireEvent.click(disclosure());
    expect(disclosure()).toHaveTextContent("Accepted");
  });

  it("folds the header actions into More when the card is narrow", async () => {
    useSettingsStore.setState({ pdfReview: true });
    narrowActions();
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(within(card()).queryByRole("button", { name: "Revert all" })).toBeNull();
    fireEvent.click(within(card()).getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("menuitem", { name: "Revert all" })).not.toHaveAttribute("aria-disabled");
    fireEvent.click(screen.getByRole("menuitem", { name: "Review on PDF" }));
    expect(openPdfReview).toHaveBeenCalledOnce();
  });

  it("keeps a folded Revert all in the menu but inert while an agent runs", () => {
    useAcpSessionsStore.setState({ sessions: { live: session("live", { projectId: "paper", status: "running" }) } });
    narrowActions();
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    fireEvent.click(within(card()).getByRole("button", { name: "More actions" }));
    const item = screen.getByRole("menuitem", { name: "Revert all" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).not.toHaveAttribute("data-disabled");
    expect(item).toHaveAccessibleDescription(WAIT);
    fireEvent.click(item);
    expect(agentTurnRevert).not.toHaveBeenCalled();
    expect(screen.getByRole("menuitem", { name: "Revert all" })).toBeInTheDocument();
  });
});

describe("Review on PDF", () => {
  it("opens the turn's review on the compiled PDF while PDF review is on", () => {
    useSettingsStore.setState({ pdfReview: true });
    const conversation = { kind: "chat", chatId: "c1" } as const;
    const turn = changes();
    render(<TurnChangesCard projectId="paper" changes={turn} conversation={conversation} />);
    fireEvent.click(within(card()).getByRole("button", { name: "Review on PDF" }));
    expect(openPdfReview).toHaveBeenCalledWith({ kind: "turn", projectId: "paper", snapshotId: "snap-1", files: turn.files, conversation });
  });

  it("leaves the button out while PDF review is off, when nothing typeset changed, or once the copy expired", async () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(within(card()).queryByRole("button", { name: "Review on PDF" })).toBeNull();
    cleanup();
    useSettingsStore.setState({ pdfReview: true });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes({ files: [file(0, "data.csv")] })} />);
    expect(within(card()).queryByRole("button", { name: "Review on PDF" })).toBeNull();
    cleanup();
    useTurnReviewStore.getState().reset();
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: true, files: [] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(await within(card()).findByText("Revert is no longer available for this turn.")).toBeInTheDocument();
    expect(within(card()).queryByRole("button", { name: "Review on PDF" })).toBeNull();
  });
});

describe("Commit this turn", () => {
  it("commits the chosen files of a turn with an edited message", async () => {
    const onCommit = vi.fn(async () => {});
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} onCommit={onCommit} commitDefaultMessage="Changes from Codex" />);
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
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} onCommit={onCommit} commitDefaultMessage="Changes" />);
    fireEvent.click(within(card()).getByTestId("turn-changes-commit"));
    const form = within(card()).getByTestId("turn-changes-commit-form");
    fireEvent.click(within(form).getByRole("button", { name: "Commit files" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Nothing to commit.");
    const plain = vi.fn(async () => { throw "plain failure"; });
    cleanup();
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} onCommit={plain} commitDefaultMessage="Changes" />);
    fireEvent.click(within(card()).getByTestId("turn-changes-commit"));
    fireEvent.submit(within(card()).getByTestId("turn-changes-commit-form"));
    expect(await within(card()).findByRole("alert")).toHaveTextContent("plain failure");
  });

  it("needs a message and at least one file, and cancels", () => {
    const onCommit = vi.fn(async () => {});
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} onCommit={onCommit} />);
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

  it("hides Commit when every file is committed or reverted", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [{ index: 1, state: "undone" }] });
    const value = { ...changes(), committed: { "main.tex": "abc1234" } };
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={value} onCommit={vi.fn(async () => {})} />);
    await waitFor(() => expect(agentTurnStatus).toHaveBeenCalled());
    await waitFor(() => expect(within(card()).queryByTestId("turn-changes-commit")).toBeNull());
  });

  it("hides Commit when a file changed after the turn, since committing it would take the later edits too", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [{ index: 0, state: "edited" }, { index: 1, state: "undone" }] });
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} onCommit={vi.fn(async () => {})} />);
    await waitFor(() => expect(within(card()).getAllByText("Edited after this turn").length).toBeGreaterThan(0));
    expect(within(card()).queryByTestId("turn-changes-commit")).toBeNull();
  });

  it("does not offer Commit without onCommit", () => {
    render(<TurnChangesCard projectId="paper" conversation={CHAT} changes={changes()} />);
    expect(within(card()).queryByTestId("turn-changes-commit")).toBeNull();
  });
});
