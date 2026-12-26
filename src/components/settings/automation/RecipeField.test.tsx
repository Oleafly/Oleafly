// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import type { Step } from "@oleafly/actions";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { useSnippetStore } from "@/features/snippets/store";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { CommandField } from "./CommandField";
import { RecipeField, type RecipeScope } from "./RecipeField";

vi.mock("@/features/actions/ipc", () => ({ actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }), locatePrograms: async () => [] }));

vi.mock("@/lib/tauri", async (original) => ({ ...(await original<typeof import("@/lib/tauri")>()), listSnippetFiles: async () => [] }));

const NAME = "Command";
const changed = vi.fn((_steps: Step[], _problems: number) => {});
const viewOf = (element: HTMLElement) => {
  const view = EditorView.findFromDOM(element);
  if (!view) throw new Error("no editor");
  return view;
};
const write = (view: EditorView, text: string) => act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length } }));
function text(steps: Step[] = [], scope: RecipeScope = { shared: false, language: "latex" }) {
  render(<RecipeField steps={steps} scope={scope} onChange={changed} />);
  return viewOf(screen.getByTestId("action-recipe"));
}
const offered = async (view: EditorView) => {
  act(() => void startCompletion(view));
  await waitFor(() => expect(currentCompletions(view.state).length).toBeGreaterThan(0));
  return currentCompletions(view.state).map(({ label }) => label);
};

beforeAll(async () => {
  await loadNamespace("automation");
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  await useSnippetStore.getState().load();
});
beforeEach(() => {
  changed.mockClear();
  const records = [{ ...testAction("a1", [], { name: "Make" }), source: "mine" as const, changed: false }, { ...testAction("a2", [], { name: "make" }), source: "mine" as const, changed: false }, { ...testAction("project:s", [], { name: "Plots" }), source: "project" as const, changed: false }];
  useActionStore.setState({ status: "ready", records, byId: new Map(records.map((entry) => [entry.id, entry])) });
  useFilesStore.setState({ projectId: "p", projectName: "Thesis", mainDoc: "main.tex", activePath: "main.tex", tree: [{ path: "main.tex", is_dir: false }] as never });
});

describe("steps as text", () => {
  it("writes an action by its name, and by its id when the name leads elsewhere", () => {
    const view = text([{ kind: "action", action: "a1" }, { kind: "action", action: "a2" }]);
    expect(view.state.doc.toString()).toBe("@run Make\n@run a2");
    write(view, "@run make\n@run a2\n@run Plots");
    expect(changed.mock.calls.at(-1)).toEqual([[{ kind: "action", action: "a1" }, { kind: "action", action: "a2" }, { kind: "action", action: "Plots" }], 1]);
    expect(screen.getByRole("alert")).toHaveTextContent("Line 3: No action is called Plots.");
  });

  it("knows a shared action where the action itself is shared", () => {
    const view = text([], { shared: true, language: null });
    write(view, "@run plots\n@run Make");
    expect(changed.mock.calls.at(-1)?.[0][0]).toEqual({ kind: "action", action: "project:s" });
    expect(screen.getByRole("alert")).toHaveTextContent("Line 2: No action is called Make.");
  });

  it("finds a snippet by its name and keeps its id", () => {
    const snippet = useSnippetStore.getState().library.records.find((record) => record.regex === null);
    if (!snippet) throw new Error("no snippet");
    const view = text([{ kind: "snippet", snippet: snippet.id }]);
    write(view, `${view.state.doc.toString()}\n@snippet ${snippet.id}\n@snippet no such one`);
    expect(changed.mock.calls.at(-1)?.[0].slice(0, 2)).toEqual([{ kind: "snippet", snippet: snippet.id }, { kind: "snippet", snippet: snippet.id }]);
    expect(screen.getByRole("alert")).toHaveTextContent("No snippet is called no such one.");
  });

  it("says what is wrong with each line", () => {
    write(text(), " windows: x\n@nope\n# later\n```perl\nx");
    expect(screen.getAllByRole("alert").map((alert) => alert.textContent)).toEqual([
      "Line 1: A line for windows belongs under a command.", "Line 2: Oleafly has no command @nope.", `Line 3: ${english.recipe.problems.comment}`, `Line 4: ${english.recipe.problems.openScript}`,
      "Line 4: perl isn't a script language. Use python, shell, powershell, node or r.",
    ]);
  });

  it("rewrites a TeXstudio line and leaves the others", async () => {
    const view = text();
    write(view, "make x\ntxs:///compile | makeglossaries ?m)");
    await userEvent.click(screen.getByRole("button", { name: english.editor.convert }));
    expect(view.state.doc.toString()).toBe("make x\n@recompile\nin build: makeglossaries ${BUILD_NAME}");
    expect(screen.queryByText(english.recipe.legacy)).not.toBeInTheDocument();
  });

  it("colours commands, words before them, targets, scripts and comments", () => {
    const view = text();
    write(view, "if refs.bib: in build: biber x < selection > popup &\n# note\n```python\nprint(1)\n```\n@recompile");
    const parts = (line: number) => [...view.contentDOM.querySelectorAll(".cm-line")[line].querySelectorAll("span[class]")].map((span) => span.textContent?.trim());
    expect(parts(0)).toEqual(["if refs.bib:", "in build:", "biber", "< selection > popup &"]);
    expect(parts(1)).toEqual(["# note"]);
    expect(parts(2)).toEqual(["```python"]);
    expect(parts(3)).toEqual([]);
    expect(parts(5)).toEqual(["@recompile"]);
  });

  it("completes commands, names, targets, inputs and values", async () => {
    const view = text();
    write(view, "@");
    expect(await offered(view)).toEqual(expect.arrayContaining(["@recompile", "@save-all", "@run", "@snippet", "@assistant"]));
    write(view, "@run M");
    expect(await offered(view)).toEqual(expect.arrayContaining(["Make", "make"]));
    write(view, "@snippet a");
    expect((await offered(view)).length).toBeGreaterThan(1);
    write(view, "biber x > ");
    expect(await offered(view)).toEqual(expect.arrayContaining(["> popup", "> clipboard"]));
    write(view, "biber x < ");
    expect((await offered(view)).sort()).toEqual(["< file", "< selection"]);
    write(view, "biber ${build");
    expect(await offered(view)).toEqual(expect.arrayContaining([english.variables.BUILD_FOLDER, english.variables.BUILD_NAME]));
  });
});

describe("a command field", () => {
  const field = (props: Partial<Parameters<typeof CommandField>[0]> = {}) => {
    const typed = vi.fn();
    const made = render(<CommandField label={NAME} value="" onChange={typed} {...props} />);
    return { typed, view: viewOf(screen.getByRole("textbox", { name: NAME })), again: (value: string) => made.rerender(<CommandField label={NAME} onChange={typed} {...props} value={value} />) };
  };

  it("shows values as chips that say what they are", () => {
    const { view } = field({ value: "x ${MAIN_FILE} ${1:draft} ${2|a,b|} ${3@cite} ${FILES:*.tex} ${NOPE} ${4}" });
    const chips = [...view.contentDOM.querySelectorAll(".truncate")].map((chip) => chip.textContent);
    expect(chips).toEqual(["Main file", "Ask: draft", "Ask: a / b", "Ask for a citation", "Each *.tex", "NOPE", "Ask: 4"]);
  });

  it("keeps a pasted command on one line, and Enter adds none", () => {
    const { view, typed } = field();
    write(view, "gs a \n  b");
    expect(typed).toHaveBeenLastCalledWith("gs a b");
    typed.mockClear();
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Enter" }), "editor");
    expect(typed).not.toHaveBeenCalled();
  });

  it("follows a value that changes outside, and leaves the cursor alone when it doesn't", () => {
    const { view, again } = field({ value: "one" });
    again("two");
    expect(view.state.doc.toString()).toBe("two");
    write(view, "a\nb");
    again("a b");
    expect(view.state.doc.toString()).toBe("a\nb");
  });

  it("offers values after a dollar sign and nothing without one", async () => {
    const { view } = field();
    write(view, "gs $ask");
    expect(await offered(view)).toEqual(expect.arrayContaining([english.insert.text.label, english.insert.choice.label]));
    write(view, "gs ask");
    act(() => void startCompletion(view));
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(currentCompletions(view.state)).toEqual([]);
  });

  it("keeps the lines and the dollar signs of a script", () => {
    const { view, typed } = field({ multiline: true, chips: false });
    write(view, "echo ${LINE}\necho 2");
    expect(typed).toHaveBeenLastCalledWith("echo ${LINE}\necho 2");
    expect(view.contentDOM.querySelector(".truncate")).toBeNull();
  });
});
