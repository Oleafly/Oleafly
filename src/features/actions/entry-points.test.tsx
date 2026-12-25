// @vitest-environment jsdom
import { type Action, type ActionRecord, programStep } from "@oleafly/actions";
import { type AppContext, commandLabel, registry } from "@oleafly/registry";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { registerActionCommands } from "@/contributions/action-commands";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { ActionsSubmenu } from "./ActionsSubmenu";
import { useAutomationSettings } from "./open-settings";
import { usePinnedActions } from "./pinned";
import { type ActionRun, useRunStore } from "./runs";
import { slashActions } from "./slash";
import { useActionStore } from "./store";
import { testAction } from "./test-helpers";

const mocks = vi.hoisted(() => ({ run: vi.fn(async (_action: unknown) => null), stop: vi.fn(), last: vi.fn(async () => null), logError: vi.fn(async () => undefined) }));
vi.mock("./runner", () => ({ runAction: mocks.run, stopRun: mocks.stop, runLastAgain: mocks.last }));
vi.mock("@/lib/log", async (original) => ({ ...(await original<typeof import("@/lib/log")>()), logError: mocks.logError }));

const record = (action: Action, source: ActionRecord["source"] = "mine"): ActionRecord => ({ ...action, source, changed: false });
const RECORDS = [
  record(testAction("crop", [programStep("pdfcrop x")], { name: "Crop", pinned: true, slash: "crop", keys: "Alt-Shift-F3" })),
  record(testAction("off", [], { name: "Off", pinned: true, slash: "off", group: "Sleeping" })),
  record(testAction("typ", [], { name: "Pages", pinned: true, slash: "pages", languages: ["typst"] })),
  record(testAction("project:p", [], { name: "Plots", slash: "plots" }), "project"),
];

beforeEach(async () => {
  await loadNamespace("automation");
  vi.clearAllMocks();
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [] });
  useActionStore.setState((state) => ({ status: "ready", records: RECORDS, byId: new Map(RECORDS.map((entry) => [entry.id, entry])), state: { ...state.state, offGroups: ["Sleeping"], offActions: [] } }));
  useRunStore.setState({ runs: [], shown: null });
});

function Pinned() {
  const controls = usePinnedActions();
  return (
    <>
      {controls.map((control) => <div key={control.id}>{control.render()}</div>)}
      <DropdownMenu>
        <DropdownMenuTrigger>{"More"}</DropdownMenuTrigger>
        <DropdownMenuContent>{controls.map((control) => control.renderMenu?.())}</DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

describe("pinned actions", () => {
  it("run from the toolbar and its menu, and leave the editor's selection alone", async () => {
    const user = userEvent.setup();
    render(<Pinned />);
    const buttons = screen.getAllByTestId("pinned-action");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Crop"]);
    expect(fireEvent.mouseDown(buttons[0])).toBe(false);
    await user.click(buttons[0]);
    await waitFor(() => expect(mocks.run).toHaveBeenCalledWith(RECORDS[0]));
    await user.click(screen.getByText("More"));
    await user.click(await screen.findByRole("menuitem", { name: /Crop/u }));
    await waitFor(() => expect(mocks.run).toHaveBeenCalledTimes(2));
  });

  it("stop while they run", async () => {
    render(<Pinned />);
    act(() => useRunStore.setState({ runs: [{ id: "r1", actionId: "crop", state: "running" } as ActionRun] }));
    await userEvent.click(screen.getByRole("button", { name: "Stop Crop" }));
    await waitFor(() => expect(mocks.stop).toHaveBeenCalledWith("r1"));
  });

  it("aren't there without one, and log what goes wrong", async () => {
    render(<Pinned />);
    mocks.run.mockRejectedValueOnce(new Error("gone"));
    await userEvent.click(screen.getByTestId("pinned-action"));
    await waitFor(() => expect(mocks.logError).toHaveBeenCalled());
    act(() => useActionStore.setState({ records: [] }));
    expect(screen.queryByTestId("pinned-action")).not.toBeInTheDocument();
  });
});

it("the slash menu offers your own actions that fit and are on", async () => {
  const words = slashActions();
  expect(words.map(({ word, name }) => [word, name])).toEqual([["crop", "Crop"]]);
  words[0].run();
  await waitFor(() => expect(mocks.run).toHaveBeenCalledWith(RECORDS[0]));
  mocks.run.mockRejectedValueOnce(new Error("gone"));
  words[0].run();
  await waitFor(() => expect(mocks.logError).toHaveBeenCalled());
});

it("the editor's menu runs an action once it has closed, and leads to all of them", async () => {
  const user = userEvent.setup();
  render(
    <ContextMenu>
      <ContextMenuTrigger>{"Text"}</ContextMenuTrigger>
      <ContextMenuContent><ActionsSubmenu /></ContextMenuContent>
    </ContextMenu>,
  );
  const open = async () => {
    fireEvent.contextMenu(screen.getByText("Text"));
    await user.click(await screen.findByTestId("context-actions"));
  };
  await open();
  expect(screen.queryByRole("menuitem", { name: "Pages" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole("menuitem", { name: /Crop/u }));
  await waitFor(() => expect(mocks.run).toHaveBeenCalledWith(RECORDS[0]));
  await open();
  fireEvent.click(await screen.findByRole("menuitem", { name: english.actions.manage }));
  expect(useAutomationSettings.getState().tab).toBe("actions");
});

describe("the palette's own commands", () => {
  const ctx = { projectId: "p" } as AppContext;
  const commands = () => new Map(registry.commands.map((command) => [command.id, command]));
  beforeEach(() => {
    registry.commands.length = 0;
    registerActionCommands();
  });

  it("have a name and an icon, and those for a project need one", () => {
    const labels = [...commands().values()].map((command) => commandLabel(command, ctx));
    expect(labels).toEqual(expect.arrayContaining([english.actions.searchActions, english.actions.searchSnippets, english.actions.log, english.actions.files, english.actions.runLast, english.actions.newAction, english.actions.importActions, english.actions.manage]));
    for (const command of commands().values()) render(<div>{command.icon?.(ctx)}</div>);
    expect(document.querySelectorAll("svg")).toHaveLength(8);
    const without = { projectId: null } as AppContext;
    expect([...commands().values()].filter((command) => command.when?.(without) !== false).map(({ id }) => id)).toEqual(["actions.new", "actions.import", "actions.manage"]);
  });

  it("lead to the last run, the output and the settings", async () => {
    const run = (id: string) => commands().get(id)?.run(ctx);
    for (const id of ["actions.search", "actions.snippets", "actions.files"]) run(id);
    expect(mocks.last).not.toHaveBeenCalled();
    run("actions.again");
    await waitFor(() => expect(mocks.last).toHaveBeenCalled());
    mocks.last.mockRejectedValueOnce(new Error("gone"));
    run("actions.again");
    await waitFor(() => expect(mocks.logError).toHaveBeenCalled());
    run("actions.log");
    expect(useSettingsStore.getState()).toMatchObject({ terminalOpen: true, dockView: "output" });
    run("actions.new");
    expect(useAutomationSettings.getState().draft).toMatchObject({ record: null });
    run("actions.import");
    expect(useAutomationSettings.getState().importing).toBe(true);
    run("actions.manage");
    expect(useAutomationSettings.getState()).toMatchObject({ importing: false, draft: null });
  });
});
