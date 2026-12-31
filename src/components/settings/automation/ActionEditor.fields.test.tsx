// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { type Action, type ActionRecord, programStep } from "@oleafly/actions";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutomationSettings } from "@/features/actions/open-settings";
import { type ActionRun, addRun, useRunStore } from "@/features/actions/runs";
import { StepLog } from "@/features/actions/step-log";
import { type SaveOptions, useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { loadNamespace } from "@/i18n";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { confirmWord } from "@/lib/test-utils";
import { useFilesStore } from "@/store/files";
import { useToastStore } from "@/store/toast";
import { ActionEditor } from "./ActionEditor";
import { ActionLibrary } from "./ActionLibrary";

const mocks = vi.hoisted(() => ({
  save: vi.fn(async (_action: unknown, _options?: unknown) => undefined), remove: vi.fn(async (_id: string) => undefined), restore: vi.fn(async (_id: string) => undefined),
  group: vi.fn(async (_key: string, _on: boolean) => undefined), always: vi.fn(async (_on: boolean) => undefined), run: vi.fn(async (_action: unknown) => null), again: vi.fn(),
}));
vi.mock("@/features/actions/store", async (original) => ({
  ...(await original<typeof import("@/features/actions/store")>()), saveAction: mocks.save, deleteAction: mocks.remove, restoreAction: mocks.restore, setGroupEnabled: mocks.group, setAskAlways: mocks.always,
}));
vi.mock("@/features/actions/runner", async (original) => ({ ...(await original<typeof import("@/features/actions/runner")>()), runAction: mocks.run, runAgain: mocks.again }));
vi.mock("@/features/actions/ipc", () => ({ actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }), locatePrograms: async () => [] }));

const { editor, settings, triggers } = english;
type Source = ActionRecord["source"];
const record = (action: Action, source: Source = "mine", changed = false): ActionRecord => ({ ...action, source, changed });
const known = (...records: ActionRecord[]) => useActionStore.setState({ records, byId: new Map(records.map((entry) => [entry.id, entry])) });
const saved = () => mocks.save.mock.calls.at(-1) as [Action, SaveOptions];
const isOpen = () => useAutomationSettings.getState().draft !== null;
const toasts = () => useToastStore.getState().toasts;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
function open(from: ActionRecord | null, start: Partial<Action> = {}) {
  const draft = { record: from, start, serial: 1 };
  useAutomationSettings.setState({ draft, unsaved: false, leaving: null });
  render(<ActionEditor from={draft} />);
  return userEvent.setup();
}
type User = ReturnType<typeof userEvent.setup>;
const choose = async (user: User, label: string, option: string) => {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
};
const save = (user: User) => user.click(button(enCommon.actions.save));

beforeAll(async () => {
  await loadNamespace("automation");
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});
beforeEach(() => {
  vi.clearAllMocks();
  known();
  useActionStore.setState((state) => ({ status: "ready", files: [], projectFile: null, state: { ...state.state, offGroups: [], askAlways: false } }));
  useRunStore.setState({ runs: [], shown: null });
  useToastStore.getState().reset();
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [{ path: "main.tex", is_dir: false }] as never });
});

describe("what an action has", () => {
  it("takes an icon, project kinds, a word for the slash menu, a trigger and a pin", async () => {
    const user = open(record(testAction("a", [programStep("make")], { name: "Make" })));
    await user.click(button(editor.changeIcon));
    await user.click(await screen.findByRole("button", { name: "Icon 3" }));
    await user.click(button("LaTeX"));
    await user.click(button("Typst"));
    await user.click(button("LaTeX"));
    expect(screen.getByRole("textbox", { name: editor.slash })).toHaveAttribute("autocorrect", "off");
    await user.type(screen.getByRole("textbox", { name: editor.slash }), "ma ke!");
    await choose(user, editor.runs, triggers.onSave.label);
    await user.click(screen.getByRole("switch", { name: settings.pin }));
    await user.click(screen.getByRole("switch", { name: editor.confirm }));
    await save(user);
    expect(saved()[0]).toMatchObject({ languages: ["typst"], slash: "make", runs: "onSave", pinned: true, confirm: true });
    expect(saved()[0].icon).not.toBe("play");
  }, 20_000);

  it("fits every project again once no kind is left", async () => {
    const user = open(record(testAction("a", [programStep("make")], { name: "Make", languages: ["typst"] })));
    await user.click(button("Typst"));
    expect(button(editor.everyProject)).toHaveAttribute("aria-pressed", "true");
    await user.click(button("Quarto"));
    await user.click(button(editor.everyProject));
    await save(user);
    expect(saved()[0].languages).toBe("any");
  });

  it("goes into a group, a new one or the project", async () => {
    known(record(testAction("x", [], { group: "Figures" })));
    const user = open(record(testAction("a", [programStep("make")], { name: "Make" })));
    await choose(user, editor.group, "Figures");
    await choose(user, editor.group, editor.newGroup);
    const group = screen.getByPlaceholderText(editor.newGroupName);
    await user.type(group, "Thesis");
    confirmWord(group);
    expect(group).toHaveFocus();
    await user.type(group, "{Enter}");
    expect(screen.getByRole("combobox", { name: editor.group })).toHaveTextContent("Thesis");
    await choose(user, editor.group, editor.inProject);
    expect(screen.getByText(editor.sharedAbout)).toBeInTheDocument();
    await save(user);
    expect(saved()).toMatchObject([{ group: "" }, { target: "project" }]);
  });

  it("names its questions, and says that a run that asks can't start by itself", async () => {
    const user = open(record(testAction("a", [programStep("gs ${1|ebook,printer|} ${2:out} ${3@file}")], { name: "Shrink", runs: "onSave" })));
    expect(screen.getByText(editor.asksFirst)).toBeInTheDocument();
    expect(screen.getByText("ebook, printer")).toBeInTheDocument();
    expect(screen.getByText("Starts as out")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Label of question 1" }), "Quality");
    await save(user);
    expect(saved()[0].labels).toEqual({ "1": "Quality" });
  });

  it("shows a pack's name instead of a group", () => {
    open(record(testAction("pack.x", [], { name: "Count", group: "pack:check" }), "pack"));
    expect(screen.getByText(english.packs.check.name)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: editor.group })).not.toBeInTheDocument();
  });
});

describe("what can be done with it", () => {
  it("makes a copy that shares no keys, word or pin", async () => {
    const user = open(record(testAction("a", [programStep("make")], { name: "Make", keys: "Alt-Shift-F3", slash: "make", pinned: true, group: "Figures" })));
    await user.click(button(editor.duplicate));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(saved()[0]).toMatchObject({ name: "Make copy", keys: "", slash: "", pinned: false, group: "Figures", steps: [{ command: "make" }] });
    expect(saved()[0].id).not.toBe("a");
  });

  it("deletes after a question and brings it back with Undo", async () => {
    const mine = record(testAction("a", [], { name: "Make" }));
    const user = open(mine);
    await user.click(button(enCommon.actions.delete));
    await user.click(button(enCommon.actions.cancel));
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(button(enCommon.actions.delete));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: enCommon.actions.delete }));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(mocks.remove).toHaveBeenCalledWith("a");
    expect(toasts()[0]).toMatchObject({ message: "Deleted Make", action: { label: editor.undo } });
    toasts()[0].action?.onClick();
    await waitFor(() => expect(saved()).toEqual([mine, { target: "mine" }]));
  });

  it("brings a changed pack action back as it was changed", async () => {
    const user = open(record(testAction("pack.x", [], { name: "Count", group: "pack:check" }), "pack", true));
    await user.click(button(enCommon.actions.delete));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: enCommon.actions.delete }));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    toasts()[0].action?.onClick();
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.restore).toHaveBeenCalledWith("pack.x");
  });

  it("restores a pack action to how it came", async () => {
    const user = open(record(testAction("pack.x", [], { name: "Count", group: "pack:check" }), "pack", true));
    await user.click(button(editor.restore));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(mocks.restore).toHaveBeenCalledWith("pack.x");
  });

  it.each([
    ["save", mocks.save, async (user: User) => save(user)],
    ["duplicate", mocks.save, async (user: User) => user.click(button(editor.duplicate))],
    ["restore", mocks.restore, async (user: User) => user.click(button(editor.restore))],
    ["delete", mocks.remove, async (user: User) => { await user.click(button(enCommon.actions.delete)); await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: enCommon.actions.delete })); }],
  ])("stays open with the reason when it can't %s", async (_what, work, go) => {
    const user = open(record(testAction("pack.x", [], { name: "Count", group: "pack:check" }), "pack", true));
    work.mockRejectedValueOnce(new Error("disk full"));
    await go(user);
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(isOpen()).toBe(true);
  });

  it("shows the last run below, once there is one", () => {
    open(record(testAction("a", [programStep("make")], { name: "Make" })));
    expect(screen.queryByTestId("action-last-run")).not.toBeInTheDocument();
    const log = new StepLog();
    log.append("all done", "out");
    const run: ActionRun = {
      id: "r", actionId: "a", action: record(testAction("a", [])), options: {}, projectId: "p", projectFolder: "C:/thesis", trigger: "manual", state: "ok", startedAt: 0, endedAt: 1200,
      steps: [{ kind: "program", label: "make", isCommand: true, state: "ok", folder: "", startedAt: 0, endedAt: 1200, code: 0, note: "", log }],
    };
    act(() => addRun(run));
    expect(screen.getByTestId("action-last-run")).toHaveTextContent(/Finished in 1\.2 s.*make.*all done/u);
  });
});

describe("the library around it", () => {
  const all = [
    record(testAction("a", [programStep("make")], { name: "Make", runs: "onSave" })), record(testAction("f", [], { name: "Crop", group: "Figures" })),
    record(testAction("pack.x", [programStep("texcount")], { name: "Count", group: "pack:check", keys: "Alt-Shift-F3" }), "pack", true), record(testAction("project:p", [], { name: "Plots" }), "project"),
  ];
  const names = () => screen.getAllByRole("row").slice(1).map((row) => within(row).queryAllByRole("button")[0]?.getAttribute("aria-label"));
  beforeEach(() => known(...all));

  it("shows one group at a time and turns a group off", async () => {
    const user = userEvent.setup();
    render(<ActionLibrary />);
    await user.click(button(/^Figures/u));
    expect(names()).toEqual(["Edit Crop"]);
    await user.click(button(/^Check/u));
    expect(names()).toEqual(["Edit Count"]);
    await user.click(screen.getByRole("switch", { name: "Use Check" }));
    expect(mocks.group).toHaveBeenCalledWith("pack:check", false);
    await user.click(button(new RegExp(`^${settings.all}`, "u")));
    expect(names()).toHaveLength(4);
  });

  it("runs, restores and says when an action runs by itself", async () => {
    const user = userEvent.setup();
    render(<ActionLibrary />);
    await user.click(button("Run Make"));
    expect(mocks.run).toHaveBeenCalledWith(all[0]);
    await user.click(button("Restore Count"));
    expect(mocks.restore).toHaveBeenCalledWith("pack.x");
    expect(screen.getByLabelText(triggers.onSave.label)).toBeInTheDocument();
    expect(screen.getByText(settings.changed)).toBeInTheDocument();
  });

  it("starts a new action in the open group, and opens the import", async () => {
    const user = userEvent.setup();
    render(<ActionLibrary />);
    await user.click(button(/^Figures/u));
    await user.click(button(english.menu.create));
    expect(useAutomationSettings.getState().draft).toMatchObject({ record: null, start: { group: "Figures" } });
    await user.click(button(settings.import));
    expect(useAutomationSettings.getState().importing).toBe(true);
  });

  it("filters by language, asks every time and says when a list is empty", async () => {
    const user = userEvent.setup();
    known(record(testAction("t", [], { name: "Pages", languages: ["typst"] })));
    render(<ActionLibrary />);
    expect(screen.getByText(settings.none)).toBeInTheDocument();
    await choose(user, settings.language, settings.everyLanguage);
    expect(names()).toEqual(["Edit Pages"]);
    fireEvent.click(screen.getByRole("radio", { name: settings.askAlways }));
    expect(mocks.always).toHaveBeenCalledWith(true);
  });
});
