// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { EditorView } from "@codemirror/view";
import { programStep, type Step } from "@oleafly/actions";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useKnownPrograms } from "@/features/actions/current-values";
import { useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { type EditedStep, edited, StepCards } from "./StepCards";

vi.mock("@/features/actions/ipc", () => ({ actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }), locatePrograms: async () => [] }));

const { editor, kinds, insert, outputs, inputs, folders } = english as typeof english & { outputs: Record<string, string>; inputs: Record<string, string> };
let steps: Step[] = [];
function Cards({ start }: Readonly<{ start: Step[] }>) {
  const [value, setValue] = useState<EditedStep[]>(() => start.map(edited));
  steps = value.map(({ step }) => step);
  return <StepCards steps={value} self="self" shared={false} onChange={setValue} />;
}
const show = (...start: Step[]) => {
  render(<Cards start={start} />);
  return userEvent.setup();
};
type User = ReturnType<typeof userEvent.setup>;
const card = (index: number) => screen.getAllByTestId("action-step")[index];
const options = async (user: User, index: number, item: string, role = "menuitem") => {
  await user.click(within(card(index)).getByRole("button", { name: editor.stepOptions }));
  await user.click(await screen.findByRole(role, { name: item }));
};
const choose = async (user: User, label: string, option: string | RegExp) => {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(await screen.findByRole("option", { name: option }));
};
const write = (label: string, text: string) => {
  const view = EditorView.findFromDOM(screen.getByRole("textbox", { name: label }));
  if (!view) throw new Error(`no field ${label}`);
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }));
  return view;
};

beforeAll(async () => {
  await loadNamespace("automation");
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture ??= () => false;
});
beforeEach(() => {
  const own = { ...testAction("b", [], { name: "Build all" }), source: "mine" as const, changed: false };
  useActionStore.setState({ status: "ready", records: [own], byId: new Map([["b", own]]) });
  useFilesStore.setState({ projectId: "p", projectName: "Thesis", mainDoc: "main.tex", activePath: "main.tex", tree: [{ path: "main.tex", is_dir: false }] as never });
  useKnownPrograms.setState({ programs: {}, projectId: "p", folders: { project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" } } as never);
});

describe("the step cards", () => {
  it.each([
    [kinds.program.label, { kind: "program", command: "" }],
    [kinds.script.label, { kind: "script", language: "python" }],
    [kinds.app.label, { kind: "app", command: "recompile" }],
    [kinds.snippet.label, { kind: "snippet", snippet: "" }],
    [kinds.action.label, { kind: "action", action: "" }],
    [kinds.assistant.label, { kind: "assistant", prompt: "" }],
  ])("adds a step of the kind %s", async (label, step) => {
    const user = show();
    await user.click(screen.getByTestId("add-step"));
    await user.click(await screen.findByRole("menuitem", { name: new RegExp(`^${label}`, "u") }));
    expect(steps).toMatchObject([step]);
  });

  it("moves, copies and deletes steps from their menu", async () => {
    const user = show(programStep("one"), programStep("two"));
    const commands = () => steps.map((step) => (step.kind === "program" ? step.command : ""));
    await options(user, 0, editor.moveDown);
    expect(commands()).toEqual(["two", "one"]);
    await options(user, 1, editor.moveUp);
    expect(commands()).toEqual(["one", "two"]);
    await options(user, 0, editor.duplicate);
    expect(commands()).toEqual(["one", "one", "two"]);
    await options(user, 0, editor.deleteStep);
    expect(commands()).toEqual(["one", "two"]);
  });

  it("moves a step that is dragged over another", () => {
    show(programStep("one"), programStep("two"));
    const handle = card(0).querySelector('[draggable="true"]') as HTMLElement;
    fireEvent.dragOver(card(1));
    expect(steps).toMatchObject([{ command: "one" }, { command: "two" }]);
    fireEvent.dragStart(handle, { dataTransfer: { effectAllowed: "", setData: vi.fn() } });
    fireEvent.dragOver(card(1));
    fireEvent.dragEnd(handle);
    expect(steps).toMatchObject([{ command: "two" }, { command: "one" }]);
  });

  it("sets where a program runs, whether it may fail and whether to wait", async () => {
    const user = show(programStep("make"));
    await options(user, 0, folders.build, "menuitemradio");
    await options(user, 0, editor.keepGoing, "menuitemcheckbox");
    await options(user, 0, editor.detached, "menuitemcheckbox");
    expect(steps).toMatchObject([{ folder: "build", keepGoing: true, detached: true }]);
    expect(card(0)).toHaveTextContent(`${folders.build}${editor.keepsGoing}${editor.doesNotWait}`);
  });

  it("runs only after a file changed, and stops asking for it", async () => {
    const user = show(programStep("makeglossaries x"));
    await options(user, 0, editor.onlyIf, "menuitemcheckbox");
    expect(steps[0].onlyIf).toBe("${BUILD_FOLDER}/${BUILD_NAME}.aux");
    write(editor.onlyIf, "refs.bib");
    expect(steps[0].onlyIf).toBe("refs.bib");
    await options(user, 0, editor.onlyIf, "menuitemcheckbox");
    expect(steps[0]).not.toHaveProperty("onlyIf");
  });

  it("takes another command for another system", async () => {
    const user = show(programStep("gs x"));
    await options(user, 0, editor.perSystem, "menuitemcheckbox");
    write("Command on Windows", "rungs x");
    write("Command on Linux", "gs-linux x");
    expect(steps).toMatchObject([{ command: "gs x", other: { windows: "rungs x", linux: "gs-linux x" } }]);
    write("Command on Linux", " ");
    expect(steps).toMatchObject([{ other: { windows: "rungs x" } }]);
    await options(user, 0, editor.perSystem, "menuitemcheckbox");
    expect(steps[0]).not.toHaveProperty("other");
  });

  it("sets what a program reads and where its output goes, with a name for a file", async () => {
    const user = show(programStep("sort"));
    await choose(user, editor.reads, inputs.selection);
    await choose(user, editor.output, outputs.file);
    expect(screen.getByRole("textbox", { name: editor.fileName })).toHaveAttribute("autocorrect", "off");
    await user.type(screen.getByRole("textbox", { name: editor.fileName }), "out.txt");
    expect(steps).toMatchObject([{ input: "selection", output: "file", outputFile: "out.txt" }]);
  });

  it("edits a script, its language and its arguments", async () => {
    const user = show({ kind: "script", language: "python", code: "", args: "", folder: "project", input: "none", output: "log", keepGoing: false });
    write("Script of step 1", "print(1)\nprint(2)");
    write(editor.arguments, "${MAIN_FILE}");
    await choose(user, editor.scriptLanguage, "Bash");
    expect(steps).toMatchObject([{ language: "shell", code: "print(1)\nprint(2)", args: "${MAIN_FILE}" }]);
  });

  it("chooses a command of Oleafly's and another action, but not itself", async () => {
    const self = { ...testAction("self", [], { name: "This one" }), source: "mine" as const, changed: false };
    useActionStore.setState((state) => ({ records: [...state.records, self] }));
    const user = show({ kind: "app", command: "recompile" }, { kind: "action", action: "" });
    await choose(user, kinds.app.label, "Save all files");
    await user.click(screen.getByRole("combobox", { name: kinds.action.label }));
    expect(screen.queryByRole("option", { name: "This one" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Build all" }));
    expect(steps).toEqual([{ kind: "app", command: "save-all" }, { kind: "action", action: "b" }]);
  });

  it("puts a value at the cursor from the Insert menu", async () => {
    const user = show({ kind: "assistant", prompt: "Shorten " });
    const view = EditorView.findFromDOM(screen.getByRole("textbox", { name: "Prompt of step 1" }));
    act(() => view?.dispatch({ selection: { anchor: 8 } }));
    await user.click(screen.getByRole("button", { name: insert.button }));
    await user.click(await screen.findByRole("menuitem", { name: /^Selected text/u }));
    await waitFor(() => expect(steps).toEqual([{ kind: "assistant", prompt: "Shorten ${SELECTION}" }]));
    await user.click(screen.getByRole("button", { name: insert.button }));
    await user.click(await screen.findByRole("menuitem", { name: new RegExp(insert.choice.label, "u") }));
    await waitFor(() => expect(steps).toEqual([{ kind: "assistant", prompt: "Shorten ${SELECTION}${1|first,second|}" }]));
  });
});

describe("help with a pasted command", () => {
  it("saves to a file instead of a redirect", async () => {
    const user = show(programStep("latexdiff a.tex b.tex > diff.tex"));
    await user.click(screen.getByRole("button", { name: "Save to diff.tex" }));
    expect(steps).toMatchObject([{ command: "latexdiff a.tex b.tex", output: "file", outputFile: "diff.tex" }]);
  });

  it("splits a chain into steps", async () => {
    const user = show(programStep("makeindex a && makeindex b", { folder: "build" }));
    await user.click(screen.getByRole("button", { name: "Split into 2 steps" }));
    expect(steps).toMatchObject([{ command: "makeindex a", folder: "build" }, { command: "makeindex b", folder: "build" }]);
  });

  it("warns when a value becomes code, and says what is wrong with a command", async () => {
    show(programStep('python -c "print(${LINE})"'), programStep('gs "a.pdf'), programStep("tool ${NO_SUCH}"));
    await waitFor(() => expect(card(0)).toHaveTextContent(editor.valueAsCode));
    expect(card(1)).toHaveTextContent(english.problems.quote);
    expect(card(2)).toHaveTextContent("NO_SUCH");
  });
});
