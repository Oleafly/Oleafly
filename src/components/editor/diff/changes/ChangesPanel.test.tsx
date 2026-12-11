// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView, runScopeHandlers } from "@codemirror/view";

vi.mock("../../cm/languages", () => ({ languageForPath: () => null }));
vi.mock("@/lib/agent-turns", async (original) => ({
  ...(await original<typeof import("@/lib/agent-turns")>()),
  agentTurnPreview: vi.fn(),
  agentTurnStatus: vi.fn(),
}));

import { initTestI18n } from "@/components/ai/acp/tests/ui-fixtures";
import { useTurnReviewStore } from "@/components/ai/turns/turn-review-store";
import { installIntersectionObserverStub, type IntersectionObserverStub } from "@/components/ui/test-intersection-observer";
import { loadNamespace } from "@/i18n";
import annotations from "@/i18n/locales/en/annotations.json" with { type: "json" };
import editor from "@/i18n/locales/en/editor.json" with { type: "json" };
import { agentTurnPreview, agentTurnStatus, type TurnChange, type TurnFilePreview } from "@/lib/agent-turns";
import { formatTime } from "@/lib/intl";
import { type ChatMessage, type ChatTurnChanges, useChatsStore } from "@/store/chats";
import { useDiffStore } from "@/store/diff";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { ChangesPanel } from "./ChangesPanel";
import { type ChangesTarget, forgetScroll, rememberScroll, useChangesSession } from "./changes-session";
import { resetPreviewCache } from "./preview-cache";
import { useDiffViewPrefs } from "./view-prefs";

const copy = annotations.diff;
const preview = vi.mocked(agentTurnPreview);
let observer: IntersectionObserverStub | null = null;

function file(index: number, path: string, overrides: Partial<TurnChange> = {}): TurnChange {
  return { index, path, change: "modified", beforeSize: 1, afterSize: 1, added: 1, removed: 1, alsoEditedHere: false, build: false, ...overrides };
}

function turn(snapshotId: string, files: TurnChange[]): ChatTurnChanges {
  return { snapshotId, files, moreFiles: 0, skipped: [], overlapped: false, unavailable: null };
}

const FIRST = turn("s1", [file(0, "notes.md")]);
const SECOND = turn("s2", [
  file(0, "main.tex", { added: 1, removed: 0 }),
  file(1, "sections/intro.tex", { change: "added", added: 3, removed: 0 }),
  file(2, "old.tex", { change: "deleted", added: 0, removed: 2 }),
  file(3, "main.aux", { build: true }),
]);

function filePreview(index: number, path: string, overrides: Partial<TurnFilePreview> = {}): TurnFilePreview {
  return {
    index,
    path,
    change: "modified",
    before: "alpha\nbeta\ngamma\n",
    after: "alpha\nBETA\ngamma\n",
    binary: false,
    tooLarge: false,
    state: "applied",
    units: [],
    ...overrides,
  };
}

function chat(messages: ChatMessage[]) {
  useChatsStore.setState({
    chats: [{ id: "c1", projectId: "paper", title: "Edit", createdAt: 1, updatedAt: 1, messages, headOid: null }],
  });
}

const CHAT: ChangesTarget = { projectId: "paper", conversation: { kind: "chat", chatId: "c1" } };
const KEY = "changes:chat:c1";

function showChat() {
  chat([
    { role: "user", content: "one" },
    { role: "assistant", content: "done", turnChanges: FIRST, createdAt: Date.UTC(2026, 11, 6, 9, 5) },
    { role: "user", content: "two" },
    { role: "assistant", content: "done", turnChanges: SECOND, createdAt: Date.UTC(2026, 11, 6, 9, 30) },
  ]);
  return render(<ChangesPanel target={CHAT} tabKey={KEY} />);
}

function section(path: string) {
  return screen.getByRole("region", { name: path });
}

beforeAll(async () => {
  await initTestI18n();
  await loadNamespace("annotations");
});

beforeEach(() => {
  localStorage.clear();
  resetPreviewCache();
  observer = installIntersectionObserverStub(() => true);
  preview.mockImplementation(async (_project, _snapshot, index) => filePreview(index, `file-${index}`));
  vi.mocked(agentTurnStatus).mockResolvedValue({ expired: false, files: [] });
  useTurnReviewStore.getState().reset();
  useChangesSession.setState({ sessions: {} });
  useDiffStore.setState({ diffs: [], activeKey: null, mode: "unified", maximized: null });
  useDiffViewPrefs.setState({ wrap: true, hideWhitespace: false, tree: false });
  useSettingsStore.setState({ pdfReview: false });
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  observer?.restore();
  observer = null;
  useChatsStore.setState({ chats: [], live: {} });
  vi.clearAllMocks();
});

describe("ChangesPanel", () => {
  it("says so when no turn of the conversation changed files", () => {
    chat([{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }]);
    render(<ChangesPanel target={CHAT} tabKey={KEY} />);
    expect(screen.getByTestId("diff-panel-empty")).toHaveTextContent(copy.noTurns);
  });

  it("shows the latest turn as one section per file with sticky headers, totals and footer lines", async () => {
    showChat();
    expect(screen.getByRole("button", { name: "Turn shown: Latest turn" })).toBeInTheDocument();
    expect(screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual([
      "main.tex",
      "sections/intro.tex",
      "old.tex",
    ]);
    const toolbar = screen.getByTestId("diff-toolbar");
    expect(toolbar).toHaveTextContent("Lines added: 4. Lines removed: 2.");
    const header = within(section("main.tex"));
    expect(header.getByRole("button", { name: "Collapse main.tex" })).toHaveAttribute("aria-expanded", "true");
    expect(header.getByRole("img", { name: "Modified" })).toBeInTheDocument();
    expect(header.getByRole("button", { name: "Open main.tex" })).toBeInTheDocument();
    expect(header.getByRole("button", { name: "Copy path" })).toBeInTheDocument();
    expect(header.getByText("+1")).toBeInTheDocument();
    expect(section("main.tex").querySelector('[data-diff-stat="removed"]')).toBeNull();
    expect(within(section("sections/intro.tex")).getByRole("img", { name: "Added" })).toBeInTheDocument();
    expect(within(section("old.tex")).getByRole("img", { name: "Deleted" })).toBeInTheDocument();
    expect(within(section("old.tex")).queryByRole("button", { name: "Open old.tex" })).toBeNull();
    expect(screen.getByText(annotations.turn.buildFiles)).toBeInTheDocument();
    await waitFor(() => expect(section("main.tex").querySelector(".cm-editor")).not.toBeNull());
    expect(preview).toHaveBeenCalledWith("paper", "s2", 0);
  });

  it("folds one file, then collapses and expands every shown file", async () => {
    showChat();
    fireEvent.click(within(section("main.tex")).getByRole("button", { name: "Collapse main.tex" }));
    expect(within(section("main.tex")).getByRole("button", { name: "Expand main.tex" })).toHaveAttribute("aria-expanded", "false");
    expect(section("main.tex").querySelector("[data-diff-body]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: copy.collapseAll }));
    for (const path of ["main.tex", "sections/intro.tex", "old.tex"]) {
      expect(within(section(path)).getByRole("button", { name: `Expand ${path}` })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("button", { name: copy.expandAll }));
    expect(within(section("old.tex")).getByRole("button", { name: "Collapse old.tex" })).toBeInTheDocument();
  });

  it("keeps the wrap, whitespace and tree toggles and the layout, naming each toggle's next action", () => {
    showChat();
    const wrap = screen.getByRole("button", { name: copy.wrapOff });
    expect(wrap).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(wrap);
    expect(screen.getByRole("button", { name: copy.wrapOn })).toHaveAttribute("aria-pressed", "false");
    expect(useDiffViewPrefs.getState().wrap).toBe(false);
    expect(localStorage.getItem("oleafly.diff.wrap")).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: copy.hideWhitespace }));
    expect(screen.getByRole("button", { name: copy.showWhitespace })).toHaveAttribute("aria-pressed", "true");
    expect(useDiffViewPrefs.getState().hideWhitespace).toBe(true);

    const layout = screen.getByRole("radiogroup", { name: editor.diff.layout });
    expect(within(layout).getByRole("radio", { name: editor.diff.unifiedView })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(layout).getByRole("radio", { name: editor.diff.splitView }));
    expect(useDiffStore.getState().mode).toBe("split");

    fireEvent.click(screen.getByRole("button", { name: copy.showTree }));
    expect(useDiffViewPrefs.getState().tree).toBe(true);
    expect(screen.getByRole("complementary", { name: "Files changed in Latest turn" })).toBeInTheDocument();
  });

  it("lists the turns newest first with their times and pins the one picked", async () => {
    showChat();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Turn shown: Latest turn" }), { button: 0, ctrlKey: false });
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitemcheckbox");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(copy.latestTurn);
    expect(items[1]).toHaveTextContent(`Turn 2${formatTime(Date.UTC(2026, 11, 6, 9, 30))}`);
    expect(items[2]).toHaveTextContent(`Turn 1${formatTime(Date.UTC(2026, 11, 6, 9, 5))}`);
    expect(items[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.click(items[2]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Turn shown: Turn 1" })).toBeInTheDocument());
    expect(screen.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual(["notes.md"]);
  });

  it("opens on the turn and file a card asked for and scrolls that file's header to the top", async () => {
    useChangesSession.getState().request(KEY, "s1", "notes.md");
    showChat();
    await waitFor(() => expect(screen.getByRole("button", { name: "Turn shown: Turn 1" })).toBeInTheDocument());
    await waitFor(() => expect(HTMLElement.prototype.scrollTo).toHaveBeenCalled());
    expect(useChangesSession.getState().sessions[KEY].request).toBeNull();
  });

  it("drops a request for a file the turn doesn't list, instead of jumping to it in a later turn", async () => {
    rememberScroll(KEY, "s1", 240);
    useChangesSession.getState().request(KEY, "s1", "main.tex");
    showChat();
    await screen.findByRole("button", { name: "Turn shown: Turn 1" });
    expect(screen.getByTestId("diff-file-list").scrollTop).toBe(240);
    act(() => useChangesSession.getState().select(KEY, { mode: "latest" }));
    await screen.findByRole("button", { name: "Turn shown: Latest turn" });
    expect(section("main.tex")).toBeInTheDocument();
    expect(HTMLElement.prototype.scrollTo).not.toHaveBeenCalled();
    forgetScroll(KEY, "s1");
  });

  it("comes back to where the reader left a turn", () => {
    const first = showChat();
    const list = screen.getByTestId("diff-file-list");
    list.scrollTop = 240;
    fireEvent.scroll(list);
    first.unmount();
    showChat();
    expect(screen.getByTestId("diff-file-list").scrollTop).toBe(240);
  });

  it("reveals a file picked in the tree", async () => {
    useDiffViewPrefs.setState({ tree: true });
    showChat();
    const tree = screen.getByRole("complementary", { name: "Files changed in Latest turn" });
    fireEvent.click(within(tree).getByRole("button", { name: "old.tex" }));
    await waitFor(() => expect(HTMLElement.prototype.scrollTo).toHaveBeenCalled());
    expect(within(tree).getByRole("button", { name: "old.tex" })).toHaveAttribute("aria-current", "location");
  });

  it("opens a file from its Open button inside the open project only", () => {
    const openFile = vi.fn(async () => {});
    useFilesStore.setState({ projectId: "paper", openFile });
    showChat();
    fireEvent.click(screen.getByRole("button", { name: "Open main.tex" }));
    expect(openFile).toHaveBeenCalledWith("main.tex");
    useFilesStore.setState({ projectId: "other" });
    fireEvent.click(screen.getByRole("button", { name: "Open main.tex" }));
    expect(openFile).toHaveBeenCalledTimes(1);
  });

  it("says Copied for a moment after copying a path", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    showChat();
    fireEvent.click(within(section("old.tex")).getByRole("button", { name: "Copy path" }));
    expect(await within(section("old.tex")).findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("old.tex");
  });

  it("shows a failed preview with Retry, and binary and too large files as notes", async () => {
    preview.mockImplementation(async (_project, _snapshot, index) => {
      if (index === 0) throw new Error("gone");
      return filePreview(index, "x", index === 1 ? { binary: true } : { tooLarge: true });
    });
    showChat();
    const failed = within(section("main.tex"));
    expect(await failed.findByText(annotations.turn.previewFailed)).toBeInTheDocument();
    expect(await within(section("sections/intro.tex")).findByText(editor.diff.binaryNotice)).toBeInTheDocument();
    expect(await within(section("old.tex")).findByText(editor.diff.tooLarge)).toBeInTheDocument();
    preview.mockResolvedValue(filePreview(0, "main.tex"));
    fireEvent.click(failed.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(section("main.tex").querySelector(".cm-editor")).not.toBeNull());
  });

  it("keeps headers and counts of a turn whose saved copy expired and says why in each body", async () => {
    vi.mocked(agentTurnStatus).mockResolvedValue({ expired: true, files: [] });
    showChat();
    expect(await within(section("main.tex")).findByText(copy.expired)).toBeInTheDocument();
    expect(within(section("main.tex")).getByText("+1")).toBeInTheDocument();
    expect(section("main.tex").querySelector(".cm-editor")).toBeNull();
  });

  it("says when only whitespace changed while whitespace is hidden", async () => {
    useDiffViewPrefs.setState({ hideWhitespace: true });
    preview.mockResolvedValue(filePreview(0, "main.tex", { before: "a  b\n", after: "a b\n" }));
    showChat();
    expect(await within(section("main.tex")).findByText(copy.whitespaceOnly)).toBeInTheDocument();
  });

  it("maximizes to the assistant alone and restores the panes", () => {
    useSettingsStore.setState({ showTree: true, assistantOpen: true, terminalOpen: false, workspaceHidden: false, viewMode: "split" });
    showChat();
    fireEvent.click(screen.getByRole("button", { name: copy.maximize }));
    expect(useSettingsStore.getState()).toMatchObject({ showTree: false, assistantOpen: true, workspaceHidden: true });
    fireEvent.click(screen.getByRole("button", { name: copy.restore }));
    expect(useSettingsStore.getState()).toMatchObject({ showTree: true, assistantOpen: true, workspaceHidden: false });
  });

  it("shows a loading state, not the empty state, while a listed chat's body loads", () => {
    useChatsStore.setState({
      chats: [{ id: "c1", projectId: "paper", title: "", createdAt: 1, updatedAt: 1, messages: [], headOid: null, stub: true }],
      loadChatBody: vi.fn(async () => null),
    });
    render(<ChangesPanel target={CHAT} tabKey={KEY} />);
    expect(screen.queryByTestId("diff-panel-empty")).toBeNull();
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("says there are no changes yet for a tab with no project", async () => {
    render(<ChangesPanel target={{ projectId: null, conversation: null }} tabKey="changes:none" />);
    expect(await screen.findByTestId("diff-panel-empty")).toBeInTheDocument();
  });
});

describe("ChangesPanel's J and K", () => {
  const TWO_CHANGES = { before: "a\nb\nc\nd\ne\nf\ng\n", after: "a\nB\nc\nd\ne\nF\ng\n" };

  async function editorOf(path: string): Promise<EditorView> {
    const content = await waitFor(() => {
      const found = section(path).querySelector<HTMLElement>(".cm-content");
      if (!found) throw new Error(`${path} has no view yet`);
      return found;
    });
    const view = EditorView.findFromDOM(content);
    if (!view) throw new Error(`${path} has no editor`);
    return view;
  }

  function press(view: EditorView, key: string) {
    act(() => {
      runScopeHandlers(view, new KeyboardEvent("keydown", { key }), "editor");
    });
  }

  it("goes on past a file's last change to the next file's first change and focuses it", async () => {
    preview.mockImplementation(async (_project, _snapshot, index) =>
      filePreview(index, `file-${index}`, index === 0 ? TWO_CHANGES : {}),
    );
    showChat();
    const first = await editorOf("main.tex");
    const second = await editorOf("sections/intro.tex");
    first.focus();
    press(first, "j");
    press(first, "j");
    expect(first.state.selection.main.head).toBe(10);
    press(first, "j");
    await waitFor(() => expect(second.state.selection.main.head).toBe(6));
    expect(document.activeElement).toBe(second.contentDOM);
  });

  it("forgets the hand-over when K moves inside the file before the next file shows", async () => {
    let release: () => void = () => {};
    preview.mockImplementation((_project, _snapshot, index) => {
      if (index !== 1) return Promise.resolve(filePreview(index, `file-${index}`, index === 0 ? TWO_CHANGES : {}));
      return new Promise((resolve) => {
        release = () => resolve(filePreview(index, `file-${index}`));
      });
    });
    showChat();
    const first = await editorOf("main.tex");
    first.focus();
    press(first, "j");
    press(first, "j");
    press(first, "j");
    press(first, "k");
    expect(first.state.selection.main.head).toBe(2);
    await act(async () => release());
    const second = await editorOf("sections/intro.tex");
    await act(async () => {});
    expect(second.state.selection.main.head).toBe(0);
    expect(first.state.selection.main.head).toBe(2);
    expect(document.activeElement).toBe(first.contentDOM);
  });
});

describe("ChangesPanel with many files", () => {
  it("mounts views only for sections near the viewport and keeps at most four previews in flight", async () => {
    observer?.restore();
    observer = installIntersectionObserverStub((target) => {
      const index = Number((target as HTMLElement).dataset.diffFile?.replace("chapter-", "").replace(".tex", ""));
      return index < 3;
    });
    const files = Array.from({ length: 60 }, (_, index) => file(index, `chapter-${index}.tex`, { added: 200, removed: 200 }));
    const big = Array.from({ length: 400 }, (_, line) => `line ${line}`).join("\n");
    const waiting: (() => void)[] = [];
    let inFlight = 0;
    let most = 0;
    preview.mockImplementation(
      (_project, _snapshot, index) =>
        new Promise((resolve) => {
          inFlight += 1;
          most = Math.max(most, inFlight);
          waiting.push(() => {
            inFlight -= 1;
            resolve(filePreview(index, `chapter-${index}.tex`, { before: big, after: big.replace("line 7", "line seven") }));
          });
        }),
    );
    chat([{ role: "user", content: "rewrite" }, { role: "assistant", content: "done", turnChanges: turn("big", files) }]);
    render(<ChangesPanel target={CHAT} tabKey={KEY} />);
    expect(screen.getAllByRole("region")).toHaveLength(60);
    while (waiting.length > 0) {
      await act(async () => waiting.shift()?.());
    }
    await waitFor(() => expect(document.querySelectorAll(".cm-editor").length).toBe(3));
    expect(most).toBeLessThanOrEqual(4);
    expect(preview).toHaveBeenCalledTimes(3);
  });
});
