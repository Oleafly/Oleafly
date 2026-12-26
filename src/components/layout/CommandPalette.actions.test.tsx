// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { programStep, serializeActionFile } from "@oleafly/actions";
import { registerCommand, registry } from "@oleafly/registry";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { registerActionCommands } from "@/contributions/action-commands";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { type ActionRun, useRunStore } from "@/features/actions/runs";
import { StepLog } from "@/features/actions/step-log";
import { loadActions, useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { loadNamespace } from "@/i18n";
import enAutomation from "@/i18n/locales/en/automation.json" with { type: "json" };
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { ThemeProvider } from "@/lib/theme";
import { useCommandPaletteStore } from "@/store/command-palette";
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { CommandPalette } from "./CommandPalette";
import { firstRows, type PaletteEntry, roomLeft } from "./palette-entry";

const mocks = vi.hoisted(() => ({ text: "", runAction: vi.fn(async () => null), runOnce: vi.fn(async () => null), runAgain: vi.fn(async () => null), stopRun: vi.fn() }));

vi.mock("@/features/actions/ipc", () => ({
  listActionFiles: async () => (mocks.text ? [{ name: "my-actions.json", text: mocks.text, error: null, modifiedMs: 1 }] : []),
  writeActionFile: vi.fn(async (_name: string, text: string) => { mocks.text = text; }),
  actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }),
  locatePrograms: async () => [],
}));
vi.mock("@/features/actions/runner", async (original) => ({ ...(await original<typeof import("@/features/actions/runner")>()), runAction: mocks.runAction, runOnce: mocks.runOnce, runAgain: mocks.runAgain, stopRun: mocks.stopRun }));

function ran(name: string, printed: string, state: ActionRun["state"]): ActionRun {
  const log = new StepLog();
  log.append(printed, "out");
  const action = { ...testAction(name, []), source: "mine" as const };
  return {
    id: `run-${name}`, actionId: name, action, options: {}, projectId: "p", projectFolder: "C:/thesis", trigger: "manual", state, startedAt: Date.now(), endedAt: Date.now(),
    steps: [{ kind: "program", label: `${name} --now`, isCommand: true, state: state === "ok" ? "ok" : "failed", folder: "", startedAt: 0, endedAt: 1, code: 0, note: "", log }],
  };
}

const input = () => screen.getByRole("combobox");
const options = () => screen.getAllByRole("option").map((option) => option.querySelector("[data-command-title]")?.textContent);
const selected = () => screen.getAllByRole("option").find((option) => option.getAttribute("data-selected") === "true")?.querySelector("[data-command-title]")?.textContent;

async function open() {
  render(<ThemeProvider><CommandPalette /></ThemeProvider>);
  // The lists come in once the palette is open.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  return userEvent.setup();
}

beforeAll(async () => {
  await Promise.all([loadNamespace("automation"), import("@/features/actions/palette-source")]);
}, 60_000);

beforeEach(async () => {
  Element.prototype.scrollIntoView = () => {};
  registry.commands.length = 0;
  registerActionCommands();
  registerCommand({ id: "test.compile", surfaces: ["palette"], label: () => "Recompile now", order: 10, run: vi.fn() });
  mocks.text = serializeActionFile([testAction("crop", [programStep("pdfcrop ${MAIN_NAME}.pdf")], { name: "Crop the figure", keys: "Alt-Shift-F3" })]);
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [{ path: "main.tex", is_dir: false }, { path: "figures/crop marks.pdf", is_dir: false }] as never });
  useSettingsStore.setState({ paletteOpen: true });
  useCommandPaletteStore.setState({ favorites: [], recent: [] });
  useRunStore.setState({ runs: [], shown: null });
  useActionStore.setState({ status: "idle", files: [] });
  await loadActions();
});
afterEach(() => vi.clearAllMocks());

describe("actions in the command palette", () => {
  it("finds an action by its name or its command, next to files", async () => {
    const user = await open();
    await user.type(input(), "crop");
    expect(options()).toEqual(expect.arrayContaining(["Crop the figure", "crop marks.pdf"]));
    await user.clear(input());
    await user.type(input(), "pdfcrop");
    expect(options()[0]).toBe("Crop the figure");
    expect(within(screen.getByTestId("command-palette-preview")).getByText("pdfcrop main.pdf")).toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(mocks.runAction).toHaveBeenCalledWith(expect.objectContaining({ id: "crop" })));
    expect(useSettingsStore.getState().paletteOpen).toBe(false);
  });

  it("opens the list of actions with a word and goes back with Backspace", async () => {
    const user = await open();
    await user.type(input(), "/actions{Enter}");
    expect(input()).toHaveValue("");
    expect(options()).toContain("Crop the figure");
    expect(options()).toContain(enAutomation.packs.actions.wordCount);
    expect(options()).not.toContain("Recompile now");
    await user.keyboard("{Backspace}");
    expect(options()).toContain("Recompile now");
  });

  it("keeps the focus in the search field when a click opens a list", async () => {
    const user = await open();
    await user.click(screen.getAllByRole("option").find((option) => option.textContent?.includes(enShell.actions.searchActions)) as HTMLElement);
    await user.keyboard("pdfcrop");
    expect(input()).toHaveValue("pdfcrop");
    expect(options()).toEqual(["Crop the figure"]);
  });

  it("shows the log of what ran, with its output, and runs it again from the row's actions", async () => {
    useRunStore.setState({ runs: [ran("Second", "all good", "ok"), ran("First", "boom", "failed")] });
    const user = await open();
    await user.type(input(), "/log{Enter}");
    expect(options()).toEqual(["Second", "First"]);
    expect(screen.getByTestId("command-palette-preview")).toHaveTextContent("all good");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("command-palette-preview")).toHaveTextContent("boom");
    await user.keyboard("{Control>}k{/Control}");
    const panel = within(screen.getByTestId("command-palette-actions"));
    await user.click(panel.getByText(enAutomation.run.again));
    await waitFor(() => expect(mocks.runAgain).toHaveBeenCalledWith(expect.objectContaining({ id: "run-First" })));
    expect(useSettingsStore.getState().paletteOpen).toBe(false);
  });

  it("runs a typed command once, or starts an action from it", async () => {
    const user = await open();
    await user.type(input(), "> texcount -total main.tex");
    expect(selected()).toBe("Run texcount -total main.tex");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(mocks.runOnce).toHaveBeenCalledWith([programStep("texcount -total main.tex")], "texcount -total main.tex"));
    act(() => useSettingsStore.setState({ paletteOpen: true }));
    await user.type(input(), "> makeglossaries %");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(useAutomationSettings.getState().draft?.start.steps).toMatchObject([{ kind: "program", command: "makeglossaries ${BUILD_NAME}", folder: "build" }]));
  });

  it("treats two words as a search, so Enter can't start a program by accident", async () => {
    const user = await open();
    await user.type(input(), "git push{Enter}");
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(mocks.runOnce).not.toHaveBeenCalled();
  });

  it("keeps commands first and out of the way of files in the recent list", async () => {
    registerCommand({ id: "test.crop", surfaces: ["palette"], label: () => "Crop the figure", keywords: () => "trim edges", order: 11, run: vi.fn() });
    const user = await open();
    await user.type(input(), "crop the figure");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("data-value", "cmd:test.crop");
    await user.clear(input());
    await user.type(input(), "crop marks{Enter}");
    expect(useCommandPaletteStore.getState().recent).toEqual([]);
  });

  it("gives the focus back to where it came from", async () => {
    useSettingsStore.setState({ paletteOpen: false });
    const editor = document.createElement("textarea");
    document.body.append(editor);
    const user = await open();
    editor.focus();
    await user.keyboard("{Control>}k{/Control}");
    expect(input()).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(editor).toHaveFocus());
    editor.remove();
  });

  it("offers no project lists without a project", async () => {
    useFilesStore.setState({ projectId: null });
    const user = await open();
    await user.type(input(), "pdfcrop");
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByText(enShell.commandPalette.empty)).toBeInTheDocument();
  });
});

describe("the first rows", () => {
  it("leave room for the rest, so the list doesn't grow under what is drawn", () => {
    const rows = (count: number) => Array.from({ length: count }, () => ({}) as PaletteEntry);
    const sections: [string, string, PaletteEntry[]][] = [["Actions", "cmd:", rows(12)], ["Tools", "cmd:", rows(30)], ["View", "cmd:", rows(8)]];
    const first = firstRows(sections, 20);
    expect(first.map(([heading, , entries]) => [heading, entries.length])).toEqual([["Actions", 12], ["Tools", 8]]);
    // 22 rows of Tools, and the 8 of View with its heading.
    expect(roomLeft(sections, first)).toBe(30 * 2.5 + 2.375);
    expect(roomLeft(sections, sections)).toBe(0);
  });
});
