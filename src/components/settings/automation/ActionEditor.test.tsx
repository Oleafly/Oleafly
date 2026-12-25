// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { type Action, programStep } from "@oleafly/actions";
import { EditorView } from "@codemirror/view";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leaveActionEditor, useAutomationSettings } from "@/features/actions/open-settings";
import { type SaveOptions, useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { loadNamespace } from "@/i18n";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { ActionEditor } from "./ActionEditor";
import { ActionLibrary } from "./ActionLibrary";

const mocks = vi.hoisted(() => ({ save: vi.fn(async (_action: unknown, _options?: unknown) => undefined), remove: vi.fn(async () => undefined), run: vi.fn(async () => null), asText: null as null | ((text: string) => void) }));
vi.mock("@/features/actions/store", async (original) => ({ ...(await original<typeof import("@/features/actions/store")>()), saveAction: mocks.save, deleteAction: mocks.remove }));
vi.mock("@/features/actions/runner", async (original) => ({ ...(await original<typeof import("@/features/actions/runner")>()), runAction: mocks.run }));
vi.mock("@/features/actions/ipc", () => ({ actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }), locatePrograms: async (_id: string, names: string[]) => names.map((name) => ({ name, path: name === "texcount" ? "C:/tex/texcount.exe" : null })) }));

const record = (action: Action, source: "mine" | "pack" | "project" = "mine") => ({ ...action, source, changed: false });
const saved = () => mocks.save.mock.calls.at(-1) as [Action, SaveOptions];
const isOpen = () => useAutomationSettings.getState().draft !== null;
const open = (action: Action | null, source?: "mine" | "pack" | "project", start: Partial<Action> = {}) => {
  const from = { record: action ? record(action, source) : null, start, serial: 1 };
  useAutomationSettings.setState({ draft: from, unsaved: false, leaving: null });
  render(<ActionEditor from={from} />);
  return userEvent.setup();
};

beforeAll(async () => {
  await loadNamespace("automation");
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture ??= () => false;
});
beforeEach(() => {
  vi.clearAllMocks();
  useActionStore.setState({ status: "ready", records: [], byId: new Map(), files: [], projectFile: null });
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [{ path: "main.tex", is_dir: false }] as never });
});

describe("the action editor", () => {
  it("makes a new action for this kind of project and drops steps left empty", async () => {
    const user = open(null, undefined, { name: "Count" });
    expect(screen.getByLabelText(english.editor.name)).toHaveValue("Count");
    await user.click(screen.getByRole("button", { name: enCommon.actions.save }));
    await waitFor(() => expect(isOpen()).toBe(false));
    expect(saved()[0]).toMatchObject({ name: "Count", languages: ["latex"], steps: [] });
    expect(saved()[1]).toEqual({ target: "mine", seen: true });
  });

  it("asks for a name before it saves", async () => {
    const user = open(null);
    await user.keyboard("{Control>}s{/Control}");
    expect(screen.getByRole("alert")).toHaveTextContent(english.editor.nameMissing);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("runs what is on screen while it has changes, and the saved action while it has none", async () => {
    const action = testAction("a", [programStep("texcount ${MAIN_FILE}")], { name: "Count" });
    const user = open(action);
    await user.click(screen.getByRole("button", { name: english.editor.runNow }));
    expect(mocks.run).toHaveBeenLastCalledWith(expect.objectContaining({ id: "a" }));
    await user.type(screen.getByLabelText(english.editor.name), "!");
    await user.click(screen.getByRole("button", { name: english.editor.runNow }));
    expect(mocks.run).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Count!" }), { draft: true });
  });

  it("shows what a command becomes and whether its program is here", async () => {
    open(testAction("a", [programStep("texcount ${MAIN_FILE}"), programStep("nothere x")]));
    expect(await screen.findByText("texcount main.tex")).toBeInTheDocument();
    expect(await screen.findByText("nothere isn't on this computer.")).toBeInTheDocument();
  });

  it("converts a TeXstudio command into steps", async () => {
    const user = open(testAction("a", [programStep("txs:///compile | makeglossaries ?m)")]));
    await user.click(screen.getByRole("button", { name: english.editor.convert }));
    expect(screen.getAllByTestId("action-step")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: enCommon.actions.save }));
    expect(saved()[0].steps).toMatchObject([{ kind: "app", command: "recompile" }, { kind: "program", command: "makeglossaries ${BUILD_NAME}", folder: "build" }]);
  });

  it("turns a pipe into a script that reads values as variables", async () => {
    const user = open(testAction("a", [programStep("cat ${MAIN_FILE} | wc -l")]));
    await user.click(screen.getByRole("button", { name: english.editor.makeScript }));
    await user.click(screen.getByRole("button", { name: enCommon.actions.save }));
    const [step] = saved()[0].steps;
    expect(step).toMatchObject({ kind: "script" });
    expect("code" in step ? step.code : "").toContain("OLEAFLY_MAIN_FILE");
  });

  it("asks before it drops changes", async () => {
    const user = open(testAction("a", [], { name: "Count" }));
    await user.type(screen.getByLabelText(english.editor.name), "x");
    await user.click(screen.getByRole("button", { name: english.settings.actionsTab }));
    expect(isOpen()).toBe(true);
    await user.click(screen.getByRole("button", { name: english.editor.discard }));
    expect(isOpen()).toBe(false);
  });

  it("asks the same when Settings closes or another action opens", async () => {
    const user = open(testAction("a", [], { name: "Count" }));
    const close = vi.fn();
    act(() => leaveActionEditor(close));
    expect(close).toHaveBeenCalledTimes(1);
    act(() => useAutomationSettings.setState({ draft: { record: null, start: {}, serial: 1 } }));
    await user.type(screen.getByLabelText(english.editor.name), "x");
    act(() => leaveActionEditor(close));
    await user.click(screen.getByRole("button", { name: enCommon.actions.cancel }));
    expect([close.mock.calls.length, isOpen()]).toEqual([1, true]);
    act(() => leaveActionEditor(close));
    await user.click(screen.getByRole("button", { name: english.editor.discard }));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("keeps the text view open until its mistakes are fixed", async () => {
    const user = open(testAction("a", [programStep("# note"), programStep("make")], { name: "Count" }));
    const asText = screen.getByLabelText(english.editor.asText);
    await user.click(asText);
    const view = EditorView.findFromDOM(screen.getByTestId("action-recipe"));
    act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "@recompil\n# later\nmake" } }));
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual(["Line 1: Oleafly has no command @recompil.", "Line 2: Steps can't keep comments. Take this line out."]);
    await user.click(asText);
    expect(asText).toBeChecked();
    act(() => view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "@recompile\nmake" } }));
    await user.click(asText);
    expect(screen.getAllByTestId("action-step")).toHaveLength(2);
  });

  it("doesn't share an action that runs one of your own", async () => {
    const own = record(testAction("own", [], { name: "Own" }));
    useActionStore.setState({ records: [own], byId: new Map([["own", own]]) });
    const user = open(testAction("project:a", [{ kind: "action", action: "own" }], { name: "Plots" }), "project");
    await user.click(screen.getByRole("button", { name: enCommon.actions.save }));
    expect(screen.getByRole("alert")).toHaveTextContent(english.editor.otherHome);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("gives a shared action no keys and saves it to the project", async () => {
    const user = open(testAction("project:a", [programStep("make")], { name: "Plots" }), "project");
    expect(screen.getByText(english.editor.sharedKeys)).toBeInTheDocument();
    expect(screen.queryByText(english.editor.slash)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: enCommon.actions.save }));
    expect(saved()[1]).toEqual({ target: "project", seen: true });
  });
});

describe("the action library", () => {
  const records = [record(testAction("a", [programStep("make all")], { name: "Make" })), record(testAction("pack.x", [programStep("texcount")], { name: "Count", group: "pack:check", languages: ["typst"] }), "pack"), record(testAction("project:p", [], { name: "Plots" }), "project")];
  beforeEach(() => useActionStore.setState({ records, byId: new Map(records.map((entry) => [entry.id, entry])) }));

  it("shows this kind of project's actions and searches their commands", async () => {
    const user = userEvent.setup();
    render(<ActionLibrary />);
    const names = () => screen.getAllByRole("row").slice(1).map((row) => within(row).getAllByRole("button")[0].getAttribute("aria-label"));
    expect(names()).toEqual(["Edit Make", "Edit Plots"]);
    await user.type(screen.getByRole("searchbox"), "make all");
    expect(names()).toEqual(["Edit Make"]);
    await user.click(screen.getByRole("button", { name: "Edit Make" }));
    expect(useAutomationSettings.getState().draft?.record?.id).toBe("a");
  });

  it("keeps a long command inside its column, clear of the run button", () => {
    render(<ActionLibrary />);
    const command = screen.getByText(/make all/u);
    expect(command).toHaveClass("truncate");
    expect(command.parentElement).toHaveClass("max-w-full");
  });

  it("pins without counting as a look at the commands", async () => {
    render(<ActionLibrary />);
    await userEvent.click(screen.getByRole("button", { name: english.settings.pin }));
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ id: "a", pinned: true }));
  });

  it("names a file that has a problem", () => {
    useActionStore.setState({ files: [{ name: "my-actions.json", modifiedMs: 1, text: "{", actions: [], problems: [{ code: "json" }], broken: true }] });
    render(<ActionLibrary />);
    expect(screen.getByRole("alert")).toHaveTextContent("my-actions.json isn't valid JSON");
  });
});
