// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TerminalDock } from "./TerminalDock";
import { TERMINAL_SWATCHES } from "./TerminalList";
import { splitLimitMessage, useTerminalGroupsStore } from "./terminal-groups";
import { BOOK_COLOR_OPTIONS } from "@/components/library/Book";
import { TERMINAL_LIMIT, terminalLimitMessage, useTerminalsStore } from "@/store/terminals";
import { useFolderAccessStore } from "@/store/folder-access";
import { projectLeaveAllowed } from "@/lib/project-leave-guards";
import { closeTerminalTabs, resetTerminalLifecycleForTest } from "@/lib/terminal-lifecycle";
import { startProjectTerminal } from "@/lib/terminal-open";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import enWorkspace from "@/i18n/locales/en/workspace.json" with { type: "json" };
import { ariaKeyShortcuts } from "@/lib/keyboard";
import { bindingKey, useShortcutStore } from "@/store/shortcuts";
import { PANE_BAR_CLASS } from "@/components/layout/pane-reorder";
import { installContextMenuKey } from "@/lib/context-menu-key";
import { handleTerminalTabShortcut } from "@/lib/dock-shortcuts";
import { Announcer } from "@/components/ui/announcer";
import { useFilesStore } from "@/store/files";

const mocks = vi.hoisted(() => ({
  panes: [] as Array<Record<string, unknown>>,
  mounts: [] as string[],
  unmounts: [] as string[],
  columns: 2,
  withInput: true,
  setOpen: null as ((open: boolean) => void) | null,
  settings: {
    openSettingsAt: vi.fn(),
    setTerminalOpen: vi.fn(),
    setTerminalConfirmClose: vi.fn(),
    terminalBackground: "#1e1e1e",
    terminalStartWithProject: true,
    terminalConfirmClose: false,
    terminalShell: "auto",
    terminalShellPath: "",
  },
}));

const sessions = vi.hoisted(() => ({
  terminalJobs: vi.fn(async (_projectId: string, _tabIds?: readonly string[]) =>
    [] as Array<{ tabId: string; process: string | null }>,
  ),
  terminalSessionFor: vi.fn(
    (_tabId: string) => undefined as { projectId: string; sessionId: string } | undefined,
  ),
}));
vi.mock("@/lib/terminal-sessions", () => sessions);

const ipc = vi.hoisted(() => ({
  termList: vi.fn(async (_projectId: string) => [] as Array<Record<string, unknown>>),
  termKill: vi.fn(async (_projectId: string, _id: string) => {}),
  termSpawn: vi.fn(async (_projectId: string, _options: unknown) => null as unknown),
}));
vi.mock("@/lib/terminal-ipc", () => ipc);

const paneBar = vi.hoisted(() => ({
  onPointerDown: vi.fn(),
  onPointerMove: vi.fn(),
  onPointerLeave: vi.fn(),
}));
vi.mock("@/components/layout/pane-reorder", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/layout/pane-reorder")>()),
  usePaneBar: () => ({ "data-pane-bar": "", ...paneBar }),
}));

vi.mock("@/hooks/use-element-columns", () => ({ useElementColumns: () => mocks.columns }));

vi.mock("@/store/settings", () => ({
  useSettingsStore: Object.assign(
    (selector: (settings: typeof mocks.settings) => unknown) => selector(mocks.settings),
    { getState: () => mocks.settings },
  ),
}));

vi.mock("./terminal-theme", () => ({
  useResolvedTerminalTheme: () => ({ background: mocks.settings.terminalBackground }),
}));

vi.mock("./TerminalPane", async () => {
  const React = await import("react");
  return {
    TerminalPane: (props: {
      projectId: string;
      tabId: string;
      title?: string;
      visible?: boolean;
      active?: boolean;
      slotClassName?: string;
      autoStart?: boolean;
      onExit?: () => void;
      onRestart?: () => void;
      onActivate?: () => void;
      onStarted?: () => void;
      onBell?: () => void;
      onTitle?: (title: string) => void;
    }) => {
      mocks.panes.push(props);
      React.useEffect(() => {
        mocks.mounts.push(props.tabId);
        return () => {
          mocks.unmounts.push(props.tabId);
        };
      }, [props.tabId]);
      return (
        <div
          id={`terminal-pane-${props.tabId}`}
          data-testid={props.active ? "dock-terminal" : "dock-terminal-inactive"}
          data-tab={props.tabId}
          data-title={props.title}
          data-project={props.projectId}
          data-visible={props.visible ? "true" : "false"}
          data-slot={props.slotClassName ?? ""}
          data-auto-start={props.autoStart ? "true" : "false"}
        >
          <button type="button" data-testid="pane-exit" onClick={() => props.onExit?.()}>
            {"exit"}
          </button>
          <button type="button" data-testid="pane-activate" onClick={() => props.onActivate?.()}>
            {"activate"}
          </button>
          {mocks.withInput ? <textarea className="xterm-helper-textarea" data-testid="pane-input" /> : null}
        </div>
      );
    },
  };
});

function tabs() {
  return screen.getAllByTestId("dock-terminal-tab");
}

function newTerminal() {
  fireEvent.click(screen.getByRole("button", { name: "New terminal" }));
}

function action(name: string) {
  return screen.getByRole("button", { name });
}

function lastPaneFor(tabId: string) {
  return [...mocks.panes].reverse().find((props) => props.tabId === tabId) as
    | {
        visible?: boolean;
        slotClassName?: string;
        onBell?: () => void;
        onTitle?: (title: string) => void;
        onRestart?: () => void;
        onActivate?: () => void;
        onStarted?: () => void;
        onExit?: (exit?: { code?: number | null; signal?: string | null }) => void;
        onActivity?: (busy: boolean, program: string | null) => void;
        onTyped?: (seq: number) => void;
        typed?: { text: string; seq: number };
        sessionId?: string;
        slot?: number;
      }
    | undefined;
}

function session(id: string, slot: number, busy = false, program: string | null = null) {
  return {
    id,
    slot,
    shell: "posix",
    shellId: "auto",
    shellName: "zsh",
    cols: 80,
    rows: 24,
    busy,
    program,
    attached: false,
  };
}

function DockHarness({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(true);
  mocks.setOpen = setOpen;
  return <TerminalDock projectId={projectId} visible={open} />;
}

function openCloseMenu(index: number) {
  fireEvent.contextMenu(tabs()[index]);
  fireEvent.click(screen.getByTestId("dock-terminal-menu-close-menu"));
}

function pickColor(index: number, name: string) {
  fireEvent.contextMenu(tabs()[index]);
  fireEvent.click(screen.getByTestId("dock-terminal-menu-color"));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

function exitActivePane() {
  const exit = screen.getByTestId("dock-terminal").querySelector('[data-testid="pane-exit"]');
  if (!exit) throw new Error("active pane has no exit control");
  fireEvent.click(exit);
}

function resetDock() {
  localStorage.clear();
  sessionStorage.clear();
  ipc.termList.mockReset().mockResolvedValue([]);
  ipc.termKill.mockClear();
  sessions.terminalSessionFor.mockReset().mockReturnValue(undefined);
  mocks.panes.length = 0;
  mocks.mounts.length = 0;
  mocks.unmounts.length = 0;
  mocks.columns = 2;
  mocks.withInput = true;
  mocks.setOpen = null;
  mocks.settings.setTerminalOpen.mockReset();
  mocks.settings.setTerminalOpen.mockImplementation((open: boolean) => mocks.setOpen?.(open));
  mocks.settings.terminalStartWithProject = true;
  mocks.settings.terminalConfirmClose = false;
  sessions.terminalJobs.mockReset().mockResolvedValue([]);
  resetTerminalLifecycleForTest();
  paneBar.onPointerDown.mockReset();
  paneBar.onPointerMove.mockReset();
  useShortcutStore.getState().resetAll();
  useTerminalGroupsStore.setState({ groups: [] });
  useTerminalsStore.setState({ projectId: null, tabs: [], activeId: null, counters: {} });
}

describe("TerminalDock", () => {
  beforeEach(resetDock);

  it("opens with one active terminal that starts per the project setting", () => {
    render(<TerminalDock projectId="project-1" visible={false} />);

    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toHaveTextContent("Terminal 1");
    expect(tabs()[0]).toHaveAttribute("data-active", "true");
    expect(tabs()[0]).toHaveAttribute("data-session-index", "1");
    expect(screen.getByTestId("dock-terminal")).toHaveAttribute("data-auto-start", "false");
    expect(action("New terminal")).not.toHaveAttribute("aria-disabled");
  });

  it("shows the title, a blank pane bar and the action group in the single terminal header", () => {
    render(<TerminalDock projectId="project-1" visible />);
    const header = screen.getByTestId("dock-terminal-header");
    const bindings = useShortcutStore.getState().bindings;

    expect(within(header).getByRole("tablist", { name: enWorkspace.terminal.tabs })).toBeInTheDocument();
    expect(within(header).getByRole("tab", { name: "Terminal 1" })).toHaveAttribute("aria-selected", "true");
    const names = within(screen.getByTestId("dock-terminal-actions"))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(names).toEqual([
      enWorkspace.terminal.splitSideBySide,
      enWorkspace.terminal.splitStacked,
      enWorkspace.terminal.newTerminal,
      enWorkspace.terminal.closeActive,
      enWorkspace.terminal.settings,
    ]);
    expect(action(enWorkspace.terminal.splitSideBySide)).toHaveAttribute(
      "aria-keyshortcuts",
      ariaKeyShortcuts(bindingKey(bindings.splitTerminalSideBySide)),
    );
    expect(action(enWorkspace.terminal.closeActive)).toHaveAttribute(
      "aria-keyshortcuts",
      ariaKeyShortcuts(bindingKey(bindings.closeTerminal)),
    );
    expect(screen.queryByTestId("dock-terminal-list")).toBeNull();
    expect(screen.queryByTestId("dock-terminal-hide")).toBeNull();
    expect(screen.queryByRole("button", { name: enShell.dock.terminal.hide })).toBeNull();
  });

  it("names the action in its tooltip and keeps the key beside it", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    const user = userEvent.setup();
    await user.hover(action(enWorkspace.terminal.splitStacked));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(enWorkspace.terminal.splitStacked);
  });

  it("adds, activates, and switches terminals in the list, keeping the inactive pane hidden", () => {
    render(<TerminalDock projectId="project-1" visible />);

    newTerminal();

    expect(screen.getByTestId("dock-terminal-list")).toBeInTheDocument();
    expect(screen.queryByTestId("dock-terminal-header")).toBeNull();
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1]).toHaveTextContent("Terminal 2");
    expect(tabs()[1]).toHaveAttribute("data-active", "true");
    expect(tabs()[0]).toHaveAttribute("data-active", "false");
    expect(screen.getByTestId("dock-terminal")).toHaveAttribute("data-auto-start", "true");
    expect(screen.getByTestId("dock-terminal")).toHaveAttribute("data-visible", "true");
    expect(screen.getByTestId("dock-terminal-inactive")).toHaveAttribute("data-visible", "false");

    fireEvent.click(tabs()[0]);

    expect(tabs()[0]).toHaveAttribute("data-active", "true");
    expect(screen.getByTestId("dock-terminal")).toHaveAttribute("data-auto-start", "false");
  });

  it("keeps the action group without Close in the list header, where rows own closing", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const list = screen.getByTestId("dock-terminal-list");

    expect(within(list).getByRole("button", { name: enWorkspace.terminal.splitSideBySide })).toBeInTheDocument();
    expect(within(list).queryByRole("button", { name: enWorkspace.terminal.closeActive })).toBeNull();
    expect(within(list).getByRole("button", { name: "Close Terminal 2" })).toBeInTheDocument();
    expect(list).toHaveAttribute("data-pane-bar", "");
  });

  it("splits beside the active terminal without remounting it and shows both panes in one grid", () => {
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;

    fireEvent.click(action(enWorkspace.terminal.splitSideBySide));

    const [, second] = useTerminalsStore.getState().tabs;
    expect(useTerminalsStore.getState().activeId).toBe(second.id);
    expect(mocks.mounts.filter((id) => id === first.id)).toHaveLength(1);
    expect(mocks.unmounts).toEqual([]);
    expect(lastPaneFor(first.id)).toMatchObject({ visible: true });
    expect(lastPaneFor(second.id)).toMatchObject({ visible: true });
    expect(lastPaneFor(first.id)?.slotClassName).toContain("col-start-1");
    expect(lastPaneFor(first.id)?.slotClassName).toContain("border-t-transparent");
    expect(lastPaneFor(second.id)?.slotClassName).toContain("col-start-2");
    expect(lastPaneFor(second.id)?.slotClassName).toContain("border-t-primary/60");
    expect(lastPaneFor(second.id)?.slotClassName).toContain("border-l");
    const grid = screen.getByTestId("dock-terminal").parentElement;
    expect(grid?.className).toContain("grid-cols-2");

    fireEvent.click(action(enWorkspace.terminal.splitStacked));
    expect(screen.getByTestId("dock-terminal").parentElement?.className).toContain("grid-rows-3");
    expect(mocks.unmounts).toEqual([]);
  });

  it("activates a split pane from inside it", () => {
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;
    fireEvent.click(action(enWorkspace.terminal.splitStacked));

    act(() => lastPaneFor(first.id)?.onActivate?.());

    expect(useTerminalsStore.getState().activeId).toBe(first.id);
  });

  it("closes the split pane that focus made active, not the one active before", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;
    fireEvent.click(action(enWorkspace.terminal.splitSideBySide));
    const [, second] = useTerminalsStore.getState().tabs;
    expect(useTerminalsStore.getState().activeId).toBe(second.id);

    act(() => lastPaneFor(first.id)?.onActivate?.());
    const input = screen.getByTestId("dock-terminal").querySelector("textarea");
    if (!input) throw new Error("the active pane has no input");
    const close = vi.fn((event: KeyboardEvent) => handleTerminalTabShortcut(event));
    input.addEventListener("keydown", close, { once: true });
    fireEvent.keyDown(input, { key: "W", ctrlKey: true, shiftKey: true });

    expect(close).toHaveReturnedWith(true);
    await waitFor(() => expect(useTerminalsStore.getState().tabs.map((tab) => tab.id)).toEqual([second.id]));
  });

  it("hands pane focus to the active terminal even when an earlier one is parked", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const dock = document.querySelector<HTMLElement>("[data-terminal-dock]");
    const target = dock?.querySelector<HTMLElement>("[data-pane-focus], .xterm-helper-textarea");
    expect(target).toHaveAttribute("data-pane-focus");

    act(() => target?.focus());

    expect(screen.getByTestId("dock-terminal").querySelector("textarea")).toHaveFocus();
  });

  it("holds pane focus on the active terminal's named pane until its input exists, then hands it on", async () => {
    mocks.withInput = false;
    const view = render(<TerminalDock projectId="project-1" visible />);
    const target = document.querySelector<HTMLElement>("[data-terminal-dock] [data-pane-focus]");

    act(() => target?.focus());

    const pane = screen.getByTestId("dock-terminal");
    expect(pane).toHaveAttribute("id", `terminal-pane-${useTerminalsStore.getState().activeId}`);
    expect(pane).toHaveFocus();
    mocks.withInput = true;
    view.rerender(<TerminalDock projectId="project-1" visible />);
    await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    expect(within(pane).getByTestId("pane-input")).toHaveFocus();
    expect(pane).not.toHaveAttribute("tabindex");
  });

  it("holds pane focus on the dock itself while no terminal is active", () => {
    render(<TerminalDock projectId="project-1" visible />);
    act(() => useTerminalsStore.setState({ activeId: null }));
    const dock = document.querySelector<HTMLElement>("[data-terminal-dock]");

    act(() => dock?.querySelector<HTMLElement>("[data-pane-focus]")?.focus());

    expect(dock).toHaveFocus();
    act(() => action("New terminal").focus());
    expect(dock).not.toHaveAttribute("tabindex");
  });

  it("heads only split groups, with the layout and the count", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    expect(screen.queryByTestId("dock-terminal-group")).toBeNull();

    fireEvent.click(within(screen.getByTestId("dock-terminal-list")).getByRole("button", { name: enWorkspace.terminal.splitSideBySide }));

    const heading = screen.getByTestId("dock-terminal-group");
    expect(heading).toHaveTextContent(enWorkspace.terminal.group.sideBySide);
    expect(heading).toHaveTextContent("2");
    expect(tabs()[1]).toHaveAccessibleDescription("Side by side, 2 terminals");
    expect(tabs()[0]).not.toHaveAttribute("aria-describedby");
    expect(tabs().map((tab) => tab.textContent)).toEqual(["Terminal 1", "Terminal 2", "Terminal 3"]);
  });

  it("is a vertical tablist with one tab stop that arrow keys, Home and End move through", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    newTerminal();
    const list = screen.getByRole("tablist", { name: enWorkspace.terminal.tabs });
    expect(list).toHaveAttribute("aria-orientation", "vertical");
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([-1, -1, 0]);
    expect(tabs()[2]).toHaveAttribute("aria-selected", "true");
    expect(tabs()[0]).toHaveAttribute("aria-controls", `terminal-pane-${useTerminalsStore.getState().tabs[0].id}`);

    tabs()[2].focus();
    fireEvent.keyDown(tabs()[2], { key: "ArrowDown" });
    expect(tabs()[0]).toHaveFocus();
    expect(tabs().map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.keyDown(tabs()[0], { key: "ArrowUp" });
    expect(tabs()[2]).toHaveFocus();
    fireEvent.keyDown(tabs()[2], { key: "Home" });
    expect(tabs()[0]).toHaveFocus();
    fireEvent.keyDown(tabs()[0], { key: "End" });
    expect(tabs()[2]).toHaveFocus();
    expect(useTerminalsStore.getState().activeId).toBe(useTerminalsStore.getState().tabs[2].id);

    fireEvent.click(tabs()[1]);
    expect(tabs()[1]).toHaveAttribute("aria-selected", "true");
  });

  it("renames a terminal by double clicking its title and persists it", () => {
    render(<TerminalDock projectId="project-1" visible />);

    fireEvent.doubleClick(screen.getByText("Terminal 1"));
    const input = screen.getByLabelText("Terminal title");
    expect(input).toHaveAttribute("maxlength", "40");
    fireEvent.change(input, { target: { value: "Build" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.queryByLabelText("Terminal title")).toBeNull();
    expect(tabs()[0]).toHaveTextContent("Build");
    expect(localStorage.getItem("oleafly.terminal.titles.project-1")).toContain("Build");
  });

  it("opens the rename input on double click, cancels on Escape, and saves on blur", () => {
    render(<TerminalDock projectId="project-1" visible />);

    fireEvent.doubleClick(tabs()[0]);
    const input = screen.getByLabelText("Terminal title");
    fireEvent.change(input, { target: { value: "Ignored" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(tabs()[0]).toHaveTextContent("Terminal 1");

    fireEvent.doubleClick(tabs()[0]);
    const again = screen.getByLabelText("Terminal title");
    fireEvent.change(again, { target: { value: "Server" } });
    fireEvent.blur(again);
    expect(tabs()[0]).toHaveTextContent("Server");
  });

  it("renames a list row with F2", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    tabs()[1].focus();

    fireEvent.keyDown(tabs()[1], { key: "F2" });
    const input = screen.getByLabelText("Terminal title");
    fireEvent.change(input, { target: { value: "Watch" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(tabs()[1]).toHaveTextContent("Watch");
    expect(screen.getByRole("button", { name: "Close Watch" })).toBeInTheDocument();
  });

  it("closes the dock when the last terminal is closed from the header", () => {
    render(<DockHarness projectId="project-1" />);

    fireEvent.click(action(enWorkspace.terminal.closeActive));

    expect(mocks.settings.setTerminalOpen).toHaveBeenCalledWith(false);
    expect(screen.queryAllByTestId("dock-terminal-tab")).toHaveLength(0);
    expect(screen.queryByTestId("dock-terminal")).toBeNull();
  });

  it("closes a row from its close control and activates the neighbour", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    newTerminal();
    fireEvent.click(tabs()[1]);

    fireEvent.click(screen.getByLabelText("Close Terminal 2"));

    expect(tabs()).toHaveLength(2);
    expect(tabs()[1]).toHaveTextContent("Terminal 3");
    expect(tabs()[1]).toHaveAttribute("data-active", "true");
    expect(mocks.settings.setTerminalOpen).not.toHaveBeenCalled();
  });

  it("moves to the next pane in the group when a split pane closes, and dissolves the group", () => {
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;
    fireEvent.click(action(enWorkspace.terminal.splitSideBySide));
    newTerminal();
    fireEvent.click(tabs()[0]);

    fireEvent.click(screen.getByLabelText("Close Terminal 1"));

    const [split, last] = useTerminalsStore.getState().tabs;
    expect(useTerminalsStore.getState().activeId).toBe(split.id);
    expect(screen.queryByTestId("dock-terminal-group")).toBeNull();
    expect(tabs().map((tab) => tab.textContent)).toEqual(["Terminal 2", "Terminal 3"]);
    expect(last.id).not.toBe(first.id);
  });

  it("closes the dock when the last shell exits and starts fresh on the next show", async () => {
    render(<DockHarness projectId="project-1" />);

    exitActivePane();

    expect(mocks.settings.setTerminalOpen).toHaveBeenCalledWith(false);
    expect(screen.queryAllByTestId("dock-terminal-tab")).toHaveLength(0);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryAllByTestId("dock-terminal-tab")).toHaveLength(0);

    act(() => mocks.setOpen?.(true));
    await waitFor(() => expect(tabs()).toHaveLength(1));
    expect(tabs()[0]).toHaveTextContent("Terminal 2");
    expect(tabs()[0]).toHaveAttribute("data-active", "true");
  });

  it("closes only the exited terminal when others remain and says that it exited", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();

    exitActivePane();

    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toHaveTextContent("Terminal 1");
    expect(tabs()[0]).toHaveAttribute("data-active", "true");
    expect(mocks.settings.setTerminalOpen).not.toHaveBeenCalled();
  });

  it("restarts a pane's session when it asks for a restart", () => {
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;

    act(() => lastPaneFor(first.id)?.onRestart?.());

    expect(mocks.mounts.filter((id) => id === first.id)).toHaveLength(2);
    expect(mocks.unmounts).toEqual([first.id]);
  });

  it("marks New and both splits disabled at the cap and explains why", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    for (let count = 1; count < TERMINAL_LIMIT; count += 1) newTerminal();

    expect(tabs()).toHaveLength(TERMINAL_LIMIT);
    for (const name of [enWorkspace.terminal.newTerminal, enWorkspace.terminal.splitSideBySide, enWorkspace.terminal.splitStacked]) {
      expect(action(name)).toHaveAttribute("aria-disabled", "true");
    }
    newTerminal();
    expect(tabs()).toHaveLength(TERMINAL_LIMIT);
    const user = userEvent.setup();
    await user.hover(action(enWorkspace.terminal.newTerminal));
    expect(await screen.findByRole("tooltip")).toHaveTextContent(terminalLimitMessage());

    fireEvent.click(screen.getByLabelText("Close Terminal 10"));
    expect(action("New terminal")).not.toHaveAttribute("aria-disabled");
  });

  it("refuses a fifth pane in a group with the limit in the tooltip", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    for (let count = 1; count < 4; count += 1) fireEvent.click(action(enWorkspace.terminal.splitSideBySide));

    const split = action(enWorkspace.terminal.splitSideBySide);
    expect(split).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(split);
    expect(useTerminalsStore.getState().tabs).toHaveLength(4);
    const user = userEvent.setup();
    await user.hover(split);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(splitLimitMessage());
  });

  it("keeps a rename on the terminal it began on when another becomes active", async () => {
    mocks.columns = 1;
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const [first, second] = useTerminalsStore.getState().tabs;
    act(() => useTerminalsStore.getState().activateTerminal(first.id));

    fireEvent.contextMenu(screen.getByRole("button", { name: enWorkspace.terminal.switcher }));
    fireEvent.click(screen.getByTestId("dock-terminal-menu-rename"));
    const input = await screen.findByLabelText(enWorkspace.terminal.titleInput);
    fireEvent.change(input, { target: { value: "Build" } });
    act(() => useTerminalsStore.getState().activateTerminal(second.id));
    fireEvent.blur(input);

    expect(useTerminalsStore.getState().tabs.map((tab) => tab.title)).toEqual(["Build", "Terminal 2"]);
  });

  it("drops a rename whose terminal closed while it was open", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;

    fireEvent.doubleClick(tabs()[0]);
    const input = screen.getByLabelText(enWorkspace.terminal.titleInput);
    fireEvent.change(input, { target: { value: "Build" } });
    act(() => {
      useTerminalsStore.getState().addTerminal();
      closeTerminalTabs([first.id]);
    });

    expect(screen.queryByLabelText(enWorkspace.terminal.titleInput)).toBeNull();
    expect(useTerminalsStore.getState().tabs.map((tab) => tab.title)).toEqual(["Terminal 2"]);
  });

  it("shows the program's title as the narrow switcher's tooltip", async () => {
    mocks.columns = 1;
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const second = useTerminalsStore.getState().tabs[1];
    act(() => lastPaneFor(second.id)?.onTitle?.("npm run watch"));

    const user = userEvent.setup();
    await user.hover(screen.getByRole("button", { name: enWorkspace.terminal.switcher }));

    expect(await screen.findByRole("tooltip")).toHaveTextContent("npm run watch");
  });

  it("folds Terminal settings first, then Split stacked and Split side by side, keeping New and Close", async () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    let width = 131;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.testid === "dock-terminal-actions" ? width : 0;
      },
    });
    const shown = () =>
      within(screen.getByTestId("dock-terminal-actions"))
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"));
    const more = enShell.toolbar.moreActions;
    try {
      const view = render(<TerminalDock projectId="project-1" visible />);
      expect(shown()).toEqual([
        enWorkspace.terminal.splitSideBySide,
        enWorkspace.terminal.newTerminal,
        enWorkspace.terminal.closeActive,
        more,
      ]);
      await userEvent.setup().click(screen.getByRole("button", { name: more }));
      const folded = screen.getAllByRole("menuitem");
      expect(folded).toHaveLength(2);
      expect(folded[0]).toHaveTextContent(enWorkspace.terminal.splitStacked);
      expect(folded[1]).toHaveTextContent(enWorkspace.terminal.settings);
      view.unmount();

      width = 104;
      render(<TerminalDock projectId="project-1" visible />);
      expect(shown()).toEqual([enWorkspace.terminal.newTerminal, enWorkspace.terminal.closeActive, more]);
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, "clientWidth", original);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });

  it("switches terminals from the title menu when the dock is narrow", async () => {
    mocks.columns = 1;
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();

    expect(screen.queryByTestId("dock-terminal-list")).toBeNull();
    const switcher = screen.getByRole("button", { name: enWorkspace.terminal.switcher });
    expect(switcher).toHaveTextContent("Terminal 2");
    expect(switcher).toHaveAccessibleDescription("Terminal 2");
    const user = userEvent.setup();
    await user.click(switcher);
    const menu = await screen.findByTestId("dock-terminal-switcher-menu");
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Terminal 2" })).toHaveAttribute("aria-checked", "true");
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Terminal 1" }));

    expect(useTerminalsStore.getState().activeId).toBe(useTerminalsStore.getState().tabs[0].id);
    expect(screen.getByRole("button", { name: enWorkspace.terminal.switcher })).toHaveTextContent("Terminal 1");
  });

  it("heads a split group in the narrow switcher and marks one that rang behind the active one", async () => {
    mocks.columns = 1;
    render(<TerminalDock projectId="project-1" visible />);
    fireEvent.click(action(enWorkspace.terminal.splitStacked));
    newTerminal();
    const [first] = useTerminalsStore.getState().tabs;
    const switcher = screen.getByRole("button", { name: enWorkspace.terminal.switcher });
    expect(within(switcher).queryByTestId("dock-terminal-tab-bell")).toBeNull();

    act(() => lastPaneFor(first.id)?.onBell?.());

    expect(within(switcher).getByTestId("dock-terminal-tab-bell")).toBeInTheDocument();
    await userEvent.setup().click(switcher);
    const menu = await screen.findByTestId("dock-terminal-switcher-menu");
    expect(within(menu).getByText("Stacked, 2 terminals")).toBeInTheDocument();
    expect(within(menu).getAllByRole("menuitemcheckbox").map((item) => item.textContent)).toEqual([
      "Terminal 1",
      "Terminal 2",
      "Terminal 3",
    ]);
  });

  it("keeps the rename open through other keys and drops the draft when Escape closes it", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    fireEvent.doubleClick(tabs()[1]);
    const input = screen.getByLabelText(enWorkspace.terminal.titleInput);
    fireEvent.change(input, { target: { value: "Watch" } });
    fireEvent.keyDown(input, { key: "a" });
    expect(screen.getByLabelText(enWorkspace.terminal.titleInput)).toBe(input);

    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
      fireEvent.blur(input);
    });

    expect(screen.queryByLabelText(enWorkspace.terminal.titleInput)).toBeNull();
    expect(tabs()[1]).toHaveTextContent("Terminal 2");
  });

  it("moves between rows only for unmodified arrows, Home and End", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    tabs()[0].focus();

    fireEvent.keyDown(tabs()[0], { key: "x" });
    fireEvent.keyDown(tabs()[0], { key: "ArrowDown", altKey: true });
    expect(tabs()[0]).toHaveFocus();

    fireEvent.keyDown(tabs()[0], { key: "ArrowDown" });
    expect(tabs()[1]).toHaveFocus();
  });

  it("replaces every terminal when the project changes", () => {
    const view = render(<TerminalDock projectId="project-1" visible={false} />);
    newTerminal();
    expect(tabs()).toHaveLength(2);

    view.rerender(<TerminalDock projectId="project-2" visible={false} />);

    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toHaveTextContent("Terminal 1");
    expect(screen.getByTestId("dock-terminal")).toHaveAttribute("data-project", "project-2");
    expect(screen.queryByTestId("dock-terminal-inactive")).toBeNull();
  });

  it("clears the terminals when the dock unmounts for good", async () => {
    const view = render(<TerminalDock projectId="project-1" visible />);
    newTerminal();

    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });

    expect(useTerminalsStore.getState()).toMatchObject({ projectId: null, tabs: [] });
  });

  it("opens the row menu on right click with every row action", () => {
    render(<TerminalDock projectId="project-1" visible />);

    fireEvent.contextMenu(tabs()[0]);

    expect(screen.getByTestId("dock-terminal-tab-menu")).toBeInTheDocument();
    for (const name of ["Rename", "Color", "Close"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByTestId("dock-terminal-menu-close-menu"));
    for (const name of ["Close current", "Close others", "Close all above", "Close all below"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("menuitem", { name: /left|right/i })).toBeNull();
  });

  it("starts the inline rename from the menu", async () => {
    render(<TerminalDock projectId="project-1" visible />);

    fireEvent.contextMenu(tabs()[0]);
    fireEvent.click(screen.getByTestId("dock-terminal-menu-rename"));

    const input = await screen.findByLabelText("Terminal title");
    fireEvent.change(input, { target: { value: "Build" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(tabs()[0]).toHaveTextContent("Build");
  });

  it("closes a row from the menu", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();

    openCloseMenu(1);
    fireEvent.click(screen.getByTestId("dock-terminal-menu-close"));

    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toHaveTextContent("Terminal 1");
  });

  it("closes the other rows from the menu and keeps the clicked one active", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    newTerminal();

    openCloseMenu(1);
    fireEvent.click(screen.getByTestId("dock-terminal-menu-close-others"));

    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toHaveTextContent("Terminal 2");
    expect(tabs()[0]).toHaveAttribute("data-active", "true");
    expect(mocks.settings.setTerminalOpen).not.toHaveBeenCalled();
  });

  it("closes the rows below the clicked one", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    newTerminal();

    openCloseMenu(1);
    fireEvent.click(screen.getByTestId("dock-terminal-menu-close-below"));

    expect(tabs().map((tab) => tab.textContent)).toEqual(["Terminal 1", "Terminal 2"]);
    expect(tabs()[1]).toHaveAttribute("data-active", "true");
  });

  it("closes the rows above the clicked one", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    newTerminal();

    openCloseMenu(1);
    fireEvent.click(screen.getByTestId("dock-terminal-menu-close-above"));

    expect(tabs().map((tab) => tab.textContent)).toEqual(["Terminal 2", "Terminal 3"]);
    expect(tabs()[1]).toHaveAttribute("data-active", "true");
  });

  it("disables the close variants that have nothing to close", () => {
    render(<TerminalDock projectId="project-1" visible />);

    openCloseMenu(0);
    for (const testId of ["dock-terminal-menu-close-others", "dock-terminal-menu-close-below", "dock-terminal-menu-close-above"]) {
      expect(screen.getByTestId(testId)).toHaveAttribute("aria-disabled", "true");
    }
    expect(screen.getByTestId("dock-terminal-menu-close")).not.toHaveAttribute("aria-disabled");
    fireEvent.keyDown(screen.getByTestId("dock-terminal-tab-menu"), { key: "Escape" });

    newTerminal();
    openCloseMenu(0);
    expect(screen.getByTestId("dock-terminal-menu-close-above")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("dock-terminal-menu-close-below")).not.toHaveAttribute("aria-disabled");
    expect(screen.getByTestId("dock-terminal-menu-close-others")).not.toHaveAttribute("aria-disabled");
    fireEvent.keyDown(screen.getByTestId("dock-terminal-tab-menu"), { key: "Escape" });

    openCloseMenu(1);
    expect(screen.getByTestId("dock-terminal-menu-close-below")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("dock-terminal-menu-close-above")).not.toHaveAttribute("aria-disabled");
  });

  it("colors a terminal from the palette and clears it again", () => {
    render(<TerminalDock projectId="project-1" visible />);

    pickColor(0, "Mint");

    const dot = screen.getByTestId("dock-terminal-tab-color");
    expect(dot).toHaveAttribute("data-color", "mint");
    expect(dot).toHaveStyle({ backgroundColor: "#98f5e1" });
    expect(tabs()[0]).toHaveAttribute("data-color", "mint");
    expect(localStorage.getItem("oleafly.terminal.titles.project-1")).toContain("mint");

    pickColor(0, "None");

    expect(screen.queryByTestId("dock-terminal-tab-color")).toBeNull();
    expect(tabs()[0]).toHaveAttribute("data-color", "none");
    expect(localStorage.getItem("oleafly.terminal.titles.project-1")).toBeNull();
  });

  it("draws a list row's terminal icon in its color", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();

    pickColor(0, "Mint");

    expect(screen.getAllByTestId("dock-terminal-tab-icon")[0]).toHaveStyle({ color: "#98f5e1" });
  });

  it("offers the project cover palette in the color submenu", () => {
    expect(TERMINAL_SWATCHES.map((swatch) => swatch.name)).toEqual(BOOK_COLOR_OPTIONS.map((option) => option.name));
    render(<TerminalDock projectId="project-1" visible />);

    fireEvent.contextMenu(tabs()[0]);
    fireEvent.click(screen.getByTestId("dock-terminal-menu-color"));

    for (const option of BOOK_COLOR_OPTIONS) {
      expect(screen.getByRole("menuitem", { name: option.name })).toBeInTheDocument();
    }
    expect(screen.getByRole("menuitem", { name: "None" })).toBeInTheDocument();
  });

  it("opens the menu from the keyboard and hands focus back to the title", async () => {
    const uninstall = installContextMenuKey(window);
    try {
      render(<TerminalDock projectId="project-1" visible />);
      tabs()[0].focus();

      fireEvent.keyDown(tabs()[0], { key: "F10", shiftKey: true });

      const menu = await screen.findByTestId("dock-terminal-tab-menu");
      fireEvent.keyDown(menu, { key: "ArrowDown" });
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("dock-terminal-menu-rename")));

      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("dock-terminal-tab-menu")).toBeNull());
      expect(document.activeElement).toBe(tabs()[0]);

      fireEvent.keyDown(tabs()[0], { key: "ContextMenu" });
      expect(await screen.findByTestId("dock-terminal-tab-menu")).toBeInTheDocument();
    } finally {
      uninstall();
    }
  });

  it("passes each terminal's id, title, folder, env and launch to its pane", () => {
    render(<TerminalDock projectId="project-1" visible />);
    act(() => {
      useTerminalsStore.getState().addTerminal({
        title: "Sign in",
        cwd: "tools",
        env: { A: "1" },
        launch: { command: "pi", args: ["login"] },
      });
    });

    const activeId = useTerminalsStore.getState().activeId;
    const pane = [...mocks.panes].reverse().find((props) => props.tabId === activeId);
    expect(pane).toMatchObject({
      tabId: activeId,
      title: "Sign in",
      cwd: "tools",
      env: { A: "1" },
      launch: { command: "pi", args: ["login"] },
      visible: true,
    });
    expect(tabs()[1]).toHaveTextContent("Sign in");
  });

  it("shows a dot on a row that rang while hidden and clears it when the row is shown", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const first = useTerminalsStore.getState().tabs[0];

    act(() => lastPaneFor(first.id)?.onBell?.());
    expect(screen.getByTestId("dock-terminal-tab-bell")).toHaveAccessibleName(enWorkspace.terminal.activity);

    fireEvent.click(tabs()[0]);
    expect(screen.queryByTestId("dock-terminal-tab-bell")).toBeNull();
  });

  it("uses the program's title as the title's tooltip", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    const first = useTerminalsStore.getState().tabs[0];
    act(() => lastPaneFor(first.id)?.onTitle?.("vim main.tex"));

    const user = userEvent.setup();
    await user.hover(tabs()[0]);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("vim main.tex");
    expect(tabs()[0]).toHaveTextContent("Terminal 1");
  });

  it("shows the terminal's name as its tooltip after the program clears its title", async () => {
    render(<TerminalDock projectId="project-1" visible />);
    const first = useTerminalsStore.getState().tabs[0];
    act(() => lastPaneFor(first.id)?.onTitle?.("vim main.tex"));
    act(() => lastPaneFor(first.id)?.onTitle?.(""));

    const user = userEvent.setup();
    await user.hover(tabs()[0]);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Terminal 1");
  });

  it("asks before closing a busy terminal and keeps it on cancel", async () => {
    mocks.settings.terminalConfirmClose = true;
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const second = useTerminalsStore.getState().tabs[1];
    sessions.terminalJobs.mockResolvedValue([{ tabId: second.id, process: "python" }]);

    fireEvent.click(screen.getByLabelText("Close Terminal 2"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("python is still running in Terminal 2.");
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel/ }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(tabs()).toHaveLength(2);

    fireEvent.click(screen.getByLabelText("Close Terminal 2"));
    const again = await screen.findByRole("alertdialog");
    fireEvent.click(within(again).getByRole("button", { name: enWorkspace.terminal.stop.closeOne }));
    await waitFor(() => expect(tabs()).toHaveLength(1));
    expect(sessions.terminalJobs).toHaveBeenCalledWith("project-1", [second.id]);
  });

  it("closes a terminal whose shell exited without asking", () => {
    mocks.settings.terminalConfirmClose = true;
    sessions.terminalJobs.mockResolvedValue([{ tabId: "anything", process: "node" }]);
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();

    exitActivePane();

    expect(tabs()).toHaveLength(1);
    expect(sessions.terminalJobs).not.toHaveBeenCalled();
  });

  it("moves focus back outside the dock when it hides", () => {
    const editor = document.createElement("div");
    editor.tabIndex = 0;
    document.body.append(editor);
    render(<DockHarness projectId="project-1" />);
    editor.focus();
    action("Terminal settings").focus();

    act(() => mocks.setOpen?.(false));

    expect(document.activeElement).toBe(editor);
    editor.remove();
  });

  it("marks its root for keyboard routing and lays panes out in a clipping grid", () => {
    const { container } = render(<TerminalDock projectId="project-1" visible />);
    expect(container.querySelector("[data-terminal-dock]")).not.toBeNull();
    const panes = screen.getByTestId("dock-terminal").parentElement;
    expect(panes?.className).toContain("relative");
    expect(panes?.className).toContain("overflow-hidden");
    expect(panes?.className).toContain("grid");
  });

  it("is a pane bar that a press on blank space can drag but a press on the title cannot", () => {
    render(<TerminalDock projectId="project-1" visible />);
    const header = screen.getByTestId("dock-terminal-header");
    expect(header).toHaveAttribute("data-pane-bar", "");
    for (const name of PANE_BAR_CLASS.split(" ")) expect(header).toHaveClass(name);

    fireEvent.pointerDown(header, { button: 0, clientX: 500, clientY: 16 });
    expect(paneBar.onPointerDown).toHaveBeenCalledOnce();
    fireEvent.pointerMove(header, { clientX: 510, clientY: 16 });
    expect(paneBar.onPointerMove).toHaveBeenCalled();
  });

  it("registers a project leave guard while mounted", async () => {
    mocks.settings.terminalConfirmClose = true;
    const view = render(<TerminalDock projectId="project-1" visible />);
    const first = useTerminalsStore.getState().tabs[0];
    sessions.terminalJobs.mockResolvedValue([{ tabId: first.id, process: "node" }]);

    const leaving = projectLeaveAllowed({ projectId: "project-1", reason: "close", targetProjectId: null });
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("button", { name: enWorkspace.terminal.stop.closeProject })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /^Cancel/ }));
    expect(await leaving).toBe(false);

    expect(await projectLeaveAllowed({ projectId: "other", reason: "switch", targetProjectId: "x" })).toBe(true);
    view.unmount();
    expect(await projectLeaveAllowed({ projectId: "project-1", reason: "close", targetProjectId: null })).toBe(true);
  });

  it("asks once about running programs when the project closes and never on a switch", async () => {
    mocks.settings.terminalConfirmClose = true;
    const view = render(<TerminalDock projectId="project-1" visible />);
    sessions.terminalJobs.mockImplementation(async () => [
      { tabId: useTerminalsStore.getState().tabs[0].id, process: "latexmk" },
    ]);
    const leave = (reason: "close" | "switch") =>
      projectLeaveAllowed({ projectId: "project-1", reason, targetProjectId: null });

    expect(await leave("switch")).toBe(true);
    expect(sessions.terminalJobs).not.toHaveBeenCalled();

    const first = leave("close");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: enWorkspace.terminal.stop.closeProject }));
    expect(await first).toBe(true);
    expect(await leave("close")).toBe(true);
    expect(sessions.terminalJobs).toHaveBeenCalledTimes(1);

    view.rerender(<TerminalDock projectId="project-2" visible />);
    view.rerender(<TerminalDock projectId="project-1" visible />);

    const second = leave("close");
    const again = await screen.findByRole("alertdialog");
    fireEvent.click(within(again).getByRole("button", { name: /^Cancel/ }));
    expect(await second).toBe(false);
  });

  it("adopts the shells a reload left running, in their old layout, without starting another", async () => {
    sessionStorage.setItem(
      "oleafly.terminal.layout.project-1",
      JSON.stringify({ groups: [{ direction: "stacked", slots: [2, 1] }], active: 1 }),
    );
    localStorage.setItem("oleafly.terminal.titles.project-1", JSON.stringify({ "1": "Build" }));
    ipc.termList.mockResolvedValue([session("term-a", 1), session("term-b", 2, true, "vim")]);
    render(<TerminalDock projectId="project-1" visible />);

    await waitFor(() => expect(tabs()).toHaveLength(2));
    expect(ipc.termList).toHaveBeenCalledWith("project-1");
    expect(tabs().map((tab) => tab.textContent)).toEqual(["vim", "Build"]);
    expect(tabs()[1]).toHaveAttribute("data-active", "true");
    const [second, first] = useTerminalsStore.getState().tabs;
    expect(lastPaneFor(first.id)).toMatchObject({ sessionId: "term-a", slot: 1 });
    expect(lastPaneFor(second.id)).toMatchObject({ sessionId: "term-b", slot: 2 });
    expect(useTerminalGroupsStore.getState().groups).toEqual([
      { id: second.id, terminalIds: [second.id, first.id], direction: "stacked" },
    ]);

    act(() => newTerminal());
    expect(tabs().map((tab) => tab.textContent)).toContain("Terminal 3");
  });

  it("adopts the shell the project started before the dock was first shown, once that start settles", async () => {
    let finish: (value: unknown) => void = () => {};
    ipc.termSpawn.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    ipc.termList.mockResolvedValue([session("term-auto", 1)]);
    useFilesStore.setState({ projectId: "project-1" });
    startProjectTerminal("project-1");
    render(<TerminalDock projectId="project-1" visible />);
    await act(async () => {});
    expect(ipc.termList).not.toHaveBeenCalled();
    expect(useTerminalsStore.getState().tabs).toHaveLength(0);

    finish({ id: "term-auto" });
    await waitFor(() => expect(tabs()).toHaveLength(1));
    expect(lastPaneFor(useTerminalsStore.getState().tabs[0].id)).toMatchObject({ sessionId: "term-auto", slot: 1 });
  });

  it("leaves the terminals of the project it hands over to alone when it unmounts", async () => {
    const view = render(<TerminalDock projectId="project-1" visible />);
    useTerminalsStore.getState().setProject("project-2", true);
    view.unmount();
    await act(async () => {});
    expect(useTerminalsStore.getState().projectId).toBe("project-2");
  });

  it("starts a fresh shell when the shells it remembered are gone", async () => {
    sessionStorage.setItem("oleafly.terminal.layout.project-1", JSON.stringify({ groups: [], active: 3 }));
    render(<TerminalDock projectId="project-1" visible />);
    await waitFor(() => expect(tabs()).toHaveLength(1));
    expect(tabs()[0]).toHaveTextContent("Terminal 1");
    expect(lastPaneFor(useTerminalsStore.getState().tabs[0].id)?.sessionId).toBeUndefined();
  });

  it("starts a fresh shell when the shells a reload left running cannot be listed", async () => {
    sessionStorage.setItem("oleafly.terminal.layout.project-1", JSON.stringify({ groups: [], active: 1 }));
    ipc.termList.mockRejectedValue(new Error("no window"));
    render(<TerminalDock projectId="project-1" visible />);
    await waitFor(() => expect(tabs()).toHaveLength(1));
    expect(lastPaneFor(useTerminalsStore.getState().tabs[0].id)?.sessionId).toBeUndefined();
  });

  it("stops an adopted shell on restart and gives only that pane a fresh session", async () => {
    sessionStorage.setItem("oleafly.terminal.layout.project-1", JSON.stringify({ groups: [], active: 1 }));
    ipc.termList.mockResolvedValue([session("term-a", 1), session("term-b", 2)]);
    ipc.termKill.mockRejectedValueOnce(new Error("already gone"));
    render(<TerminalDock projectId="project-1" visible />);
    await waitFor(() => expect(tabs()).toHaveLength(2));
    const restarted = useTerminalsStore.getState().tabs.find((tab) => tab.sessionId === "term-a");
    const other = useTerminalsStore.getState().tabs.find((tab) => tab.sessionId === "term-b");
    if (!restarted || !other) throw new Error("the shells were not adopted");

    act(() => lastPaneFor(restarted.id)?.onRestart?.());

    expect(ipc.termKill).toHaveBeenCalledWith("project-1", "term-a");
    expect(lastPaneFor(restarted.id)?.sessionId).toBeUndefined();
    expect(lastPaneFor(other.id)?.sessionId).toBe("term-b");
  });

  it("keeps the shells running on a project switch and stops them when the project closes", async () => {
    const view = render(<TerminalDock projectId="project-1" visible />);
    expect(sessionStorage.getItem("oleafly.terminal.layout.project-1")).not.toBeNull();
    useFilesStore.setState({ projectId: "project-2" });
    view.rerender(<TerminalDock projectId="project-2" visible />);
    await act(async () => {});
    expect(ipc.termKill).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("oleafly.terminal.layout.project-1")).not.toBeNull();

    ipc.termList.mockResolvedValue([session("term-x", 1), session("term-y", 2)]);
    useFilesStore.setState({ projectId: null });
    view.unmount();
    await waitFor(() => expect(ipc.termKill).toHaveBeenCalledTimes(2));
    expect(ipc.termList).toHaveBeenCalledWith("project-2");
    expect(ipc.termKill).toHaveBeenCalledWith("project-2", "term-x");
    expect(sessionStorage.getItem("oleafly.terminal.layout.project-2")).toBeNull();
  });

  it("labels a row with its running program until it goes idle, and a rename wins", () => {
    render(<TerminalDock projectId="project-1" visible />);
    newTerminal();
    const [first] = useTerminalsStore.getState().tabs;
    act(() => lastPaneFor(first.id)?.onActivity?.(true, "npm"));
    expect(tabs()[0]).toHaveTextContent("npm");
    expect(lastPaneFor(first.id)).toMatchObject({ title: "npm" });

    act(() => lastPaneFor(first.id)?.onActivity?.(false, null));
    expect(tabs()[0]).toHaveTextContent("Terminal 1");

    act(() => useTerminalsStore.setState((state) => ({
      tabs: state.tabs.map((tab) => (tab.id === first.id ? { ...tab, title: "Server" } : tab)),
    })));
    act(() => lastPaneFor(first.id)?.onActivity?.(true, "node"));
    expect(tabs()[0]).toHaveTextContent("Server");
  });

  it("says the exit code or signal when a shell ends", async () => {
    render(
      <>
        <Announcer />
        <TerminalDock projectId="project-1" visible />
      </>,
    );
    newTerminal();
    const [first, second] = useTerminalsStore.getState().tabs;
    act(() => lastPaneFor(second.id)?.onExit?.({ code: 2, signal: null }));
    expect(await screen.findByText("Terminal 2 exited with code 2")).toBeInTheDocument();
    act(() => lastPaneFor(first.id)?.onExit?.({ code: null, signal: "SIGKILL" }));
    expect(await screen.findByText("Terminal 1 was stopped by SIGKILL")).toBeInTheDocument();
  });

  it("stops the old shell before a restart opens a new one", () => {
    sessions.terminalSessionFor.mockReturnValue({ projectId: "project-1", sessionId: "term-old" });
    render(<TerminalDock projectId="project-1" visible />);
    const [first] = useTerminalsStore.getState().tabs;
    act(() => lastPaneFor(first.id)?.onRestart?.());
    expect(ipc.termKill).toHaveBeenCalledWith("project-1", "term-old");
  });

  it("hands text to type to a restarted terminal's pane, without its first launch, and clears it once typed", () => {
    render(<TerminalDock projectId="project-1" visible />);
    act(() => {
      useTerminalsStore.getState().addTerminal({ title: "Sign in", env: { A: "1" }, launch: { command: "pi", args: [] } });
    });
    const id = useTerminalsStore.getState().activeId ?? "";
    act(() => lastPaneFor(id)?.onRestart?.());
    act(() => useTerminalsStore.getState().typeInTerminal(id, "npm test"));
    const pane = lastPaneFor(id);
    expect(pane).toMatchObject({ typed: { text: "npm test" }, env: undefined, launch: undefined });
    act(() => pane?.onTyped?.(pane.typed?.seq ?? -1));
    expect(useTerminalsStore.getState().tabs.find((tab) => tab.id === id)?.typed).toBeUndefined();
    expect(lastPaneFor(id)?.typed).toBeUndefined();
  });
});

describe("TerminalDock in a folder that is not trusted yet", () => {
  const trustLabels = enShell.openedFolder.trust;
  const untrusted = { trusted: false, source: null, parent: null, repository: null };
  const trusted = { trusted: true, source: "folder", parent: null, repository: null };

  beforeEach(() => {
    resetDock();
    useFolderAccessStore.getState().reset("linked-a");
    useFolderAccessStore.setState({ loaded: true, trust: untrusted as never });
  });

  afterEach(() => {
    useFolderAccessStore.getState().reset(null);
  });

  function startActivePane() {
    const pane = [...mocks.panes].reverse().find((props) => props.active === true) as
      | { onStarted?: () => void }
      | undefined;
    act(() => pane?.onStarted?.());
  }

  it("marks the terminal as limited and names what is off", () => {
    render(<DockHarness projectId="linked-a" />);
    expect(screen.getByRole("button", { name: trustLabels.terminal })).toBeInTheDocument();
    act(() => useFolderAccessStore.setState({ trust: trusted as never }));
    expect(screen.queryByRole("button", { name: trustLabels.terminal })).not.toBeInTheDocument();
  });

  it("puts the badge at the end of the header, right before the action group", () => {
    render(<DockHarness projectId="linked-a" />);
    const header = screen.getByTestId("dock-terminal-header");
    const badge = within(header).getByRole("button", { name: trustLabels.terminal });
    const split = within(header).getByRole("button", { name: enWorkspace.terminal.splitSideBySide });
    const title = within(header).getByRole("tab", { name: "Terminal 1" });

    expect(title.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(badge.compareDocumentPosition(split) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(screen.getByTestId("dock-terminal-actions")).getByRole("button", { name: trustLabels.terminal })).toBe(badge);
  });

  it("keeps the badge in the list header once there are several terminals", () => {
    render(<DockHarness projectId="linked-a" />);
    newTerminal();
    expect(within(screen.getByTestId("dock-terminal-list")).getByRole("button", { name: trustLabels.terminal })).toBeInTheDocument();
  });

  it("keeps asking to reopen a terminal that started limited, and reopens it", async () => {
    render(<DockHarness projectId="linked-a" />);
    startActivePane();
    act(() => useFolderAccessStore.setState({ trust: trusted as never }));
    const badge = screen.getByRole("button", { name: trustLabels.terminalReopen });
    const opened = mocks.panes.length;
    const user = userEvent.setup();
    await user.click(badge);
    await user.click(
      within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: trustLabels.reopenTerminal,
      }),
    );
    expect(screen.queryByRole("button", { name: trustLabels.terminalReopen })).not.toBeInTheDocument();
    expect(mocks.panes.length).toBeGreaterThan(opened);
    expect(tabs()).toHaveLength(1);
    startActivePane();
    expect(screen.queryByTestId("terminal-restricted")).not.toBeInTheDocument();
  });

  it("opens the terminal appearance settings from the header", () => {
    mocks.settings.openSettingsAt.mockClear();
    render(<DockHarness projectId="project-1" />);

    fireEvent.click(action("Terminal settings"));

    expect(mocks.settings.openSettingsAt).toHaveBeenCalledWith("appearance", "terminal");
  });
});
