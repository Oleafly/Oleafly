// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { programStep, questionsOf, type Step } from "@oleafly/actions";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { useToastStore } from "@/store/toast";
import { ActionDialogs, resultRows } from "./ActionDialogs";
import { type ApprovalReason, askForTrust, askToRun, closeAllAsks, showResult } from "./ask";
import type { RunContext } from "./context";

const mocks = vi.hoisted(() => ({ copy: vi.fn(async (_text: string) => undefined) }));
vi.mock("./ipc", () => ({}));
vi.mock("@/lib/clipboard", () => ({ writeClipboardText: mocks.copy }));

const context: RunContext = {
  projectId: "p", projectName: "Thesis", mainDoc: "main.tex", files: ["main.tex", "figures/a b.pdf"],
  folders: { project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" },
  spot: { path: "my chapter.tex", text: "", from: 0, to: 0, line: 1, column: 1, word: "", visual: false },
};

function ask(steps: Step[], reason: ApprovalReason | null = null, labels: Record<string, string> = {}) {
  const questions = questionsOf(steps, "linux");
  const answers = Object.fromEntries(questions.map((question) => [question.number, question.fallback]));
  let answer!: ReturnType<typeof askToRun>;
  act(() => {
    answer = askToRun({ action: { name: "Crop", icon: "image", labels, source: "mine" }, steps, questions, context, answers, reason });
  });
  return answer;
}

beforeAll(() => loadNamespace("automation"));
beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  useFilesStore.setState({ projectId: "p", tree: [{ path: "main.tex", is_dir: false }, { path: "figures/a b.pdf", is_dir: false }] as never });
  act(closeAllAsks);
  render(<ActionDialogs />);
});

describe("the question before a run", () => {
  it("fills answers into the exact command and runs with Enter", async () => {
    const user = userEvent.setup();
    const answer = ask([programStep("gs -o ${1:out put}.pdf ${2|ebook,printer|} ${OPEN_FILE}")], null, { "1": "Name" });
    const field = screen.getByLabelText("Name");
    expect(field).toHaveAttribute("autocorrect", "off");
    await waitFor(() => expect(field).toHaveFocus());
    await user.clear(field);
    await user.type(field, 'x "y"');
    expect(screen.getByTestId("action-commands")).toHaveTextContent('gs -o "x \\"y\\".pdf" ebook "my chapter.tex"');
    await user.keyboard("{Enter}");
    expect(await answer).toEqual({ answers: { "1": 'x "y"', "2": "ebook" }, remember: true });
  });

  it("chooses with the arrow keys and runs with Enter when it only asks for a choice", async () => {
    const user = userEvent.setup();
    const answer = ask([programStep("typst compile ${1|draft,review,final|}")]);
    await user.keyboard("{ArrowRight}");
    expect(screen.getByTestId("action-commands")).toHaveTextContent("typst compile review");
    await user.keyboard("{Enter}");
    expect(await answer).toMatchObject({ answers: { "1": "review" } });
  });

  it("runs with Enter from a long list of choices, which Space opens", async () => {
    const user = userEvent.setup();
    Element.prototype.hasPointerCapture = () => false;
    const answer = ask([programStep("texindy -L ${1|english,german-din,french,italian,polish|}")]);
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByTestId("action-commands")).toHaveTextContent("texindy -L german-din");
    await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(await answer).toMatchObject({ answers: { "1": "german-din" } });
  });

  it("searches the project's files and won't run without one", async () => {
    const user = userEvent.setup();
    const answer = ask([programStep("pdfcrop ${1@file}")]);
    await user.click(screen.getByRole("button", { name: english.ask.run }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose something for File.");
    await user.type(screen.getByRole("combobox"), "a b{Enter}");
    expect(screen.getByTestId("action-commands")).toHaveTextContent('pdfcrop "figures/a b.pdf"');
    await user.click(screen.getByRole("button", { name: english.ask.run }));
    expect(await answer).toMatchObject({ answers: { "1": "figures/a b.pdf" } });
  });

  it("shows a project's script in full and runs only when asked to", async () => {
    const user = userEvent.setup();
    const answer = ask([{ kind: "script", language: "python", code: "import os\nos.remove('x')", args: "", folder: "build", input: "none", output: "log", keepGoing: false }], "project");
    expect(screen.getByTestId("action-ask")).toHaveTextContent(english.ask.whyProject);
    expect(screen.getByTestId("action-commands")).toHaveTextContent("os.remove('x')");
    expect(screen.getByTestId("action-commands")).toHaveTextContent("Python, in .oleafly/build");
    await user.keyboard("{Escape}");
    expect(await answer).toBeNull();
  });

  it("ignores an Enter that comes too soon to have read a project's commands", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    const answered = vi.fn();
    const answer = ask([programStep("make")], "project");
    void answer.then(answered);
    const run = screen.getByRole("button", { name: english.ask.run });
    fireEvent.click(run);
    now.mockReturnValue(1500);
    fireEvent.click(run);
    await act(async () => {});
    expect(answered).not.toHaveBeenCalled();
    now.mockReturnValue(1700);
    fireEvent.click(run);
    expect(await answer).toMatchObject({ remember: true });
    now.mockRestore();
  });

  it("takes the focus back from whatever takes it, so Enter never reaches the document", async () => {
    const user = userEvent.setup();
    const outside = document.createElement("textarea");
    document.body.append(outside);
    const answer = ask([programStep("make")], "changed");
    const run = screen.getByRole("button", { name: english.ask.run });
    // Not a frame later.
    expect(run).toHaveFocus();
    act(() => outside.focus());
    expect(run).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await answer).toMatchObject({ remember: true });
    expect(outside.value).toBe("");
    outside.remove();
  });

  it("never offers to remember a run that must always ask", () => {
    void ask([programStep("quarto publish")], "confirm");
    expect(screen.queryByText(english.ask.remember)).not.toBeInTheDocument();
  });

  it("drops an older question when a new one comes", async () => {
    const first = ask([programStep("a ${1:x}")]);
    void ask([programStep("b ${1:y}")]);
    expect(await first).toBeNull();
    expect(screen.getByTestId("action-commands")).toHaveTextContent("b y");
  });
});

describe("other windows", () => {
  it("starts nothing when a folder isn't trusted", async () => {
    const user = userEvent.setup();
    let trusted!: Promise<boolean>;
    act(() => { trusted = askForTrust("Crop"); });
    expect(screen.getByTestId("action-trust")).toHaveTextContent("Crop needs a trusted folder");
    await user.keyboard("{Escape}");
    expect(await trusted).toBe(false);
  });

  it("shows counts as a table and anything else as it was printed", () => {
    act(() => showResult({ name: "Word count", icon: "hash", text: "Words in text: 512\nNumber of headers: 6", note: "" }));
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(["Words in text", "Number of headers"]);
    expect(resultRows("Words in text: 512\nplain line")).toEqual([]);
    expect(resultRows("a: b")).toEqual([]);
  });
});

describe("what the windows say", () => {
  it.each([
    ["file", english.ask.file], ["image", english.ask.image], ["label", english.ask.label], ["cite", english.ask.cite],
  ])("names a question for a %s and won't run without an answer", async (kind, label) => {
    ask([programStep("tool ${1@KIND}".replace("KIND", kind))]);
    fireEvent.submit(screen.getByTestId("action-ask").querySelector("form") as HTMLFormElement);
    expect(await screen.findByRole("alert")).toHaveTextContent(`Choose something for ${label}.`);
  });

  it.each([
    ["changed", english.ask.whyChanged], ["always", english.ask.whyAlways], ["confirm", english.ask.whyConfirm], ["values", english.ask.whyValues],
  ] as const)("gives the reason: %s", (reason, text) => {
    ask([programStep("make", { folder: "build", input: "selection", output: "file", outputFile: "${MAIN_NAME}.txt" })], reason);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByTestId("action-commands")).toHaveTextContent("in .oleafly/build");
    expect(screen.getByTestId("action-commands")).toHaveTextContent("main.txt");
  });

  it("says what is wrong with a command, and Cancel or an unticked box is respected", async () => {
    const user = userEvent.setup();
    const first = ask([programStep('gs "a')], "changed");
    expect(screen.getByTestId("action-commands")).toHaveTextContent(english.problems.quote);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await first).toBeNull();
    const second = ask([programStep("make")], "changed");
    await user.click(screen.getByRole("checkbox", { name: english.ask.remember }));
    await user.click(screen.getByRole("button", { name: english.ask.run }));
    expect(await second).toMatchObject({ remember: false });
  });

  it("copies a result, or says that it couldn't", async () => {
    const user = userEvent.setup();
    act(() => showResult({ name: "Count", icon: "hash", text: "Words: 5", note: "From main.tex" }));
    expect(screen.getByText("From main.tex")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: english.result.copy }));
    expect(mocks.copy).toHaveBeenCalledWith("Words: 5");
    mocks.copy.mockRejectedValueOnce(new Error("no clipboard"));
    await user.click(screen.getByRole("button", { name: english.result.copy }));
    await waitFor(() => expect(useToastStore.getState().toasts.map(({ message }) => message)).toEqual([english.result.copied, english.result.copyFailed]));
    act(() => showResult({ name: "Count", icon: "hash", text: "", note: "" }));
    expect(screen.getByText(english.run.printedNothing)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: english.result.copy })).toBeDisabled();
  });

  it("trusts the folder when asked to, and starts nothing otherwise", async () => {
    const user = userEvent.setup();
    const grant = vi.fn(async () => true);
    useFolderAccessStore.setState({ trusting: null, grant: grant as never });
    let answer!: Promise<boolean>;
    act(() => { answer = askForTrust("Crop"); });
    await user.click(screen.getByRole("button", { name: /^Trust/u }));
    expect(await answer).toBe(true);
    expect(grant).toHaveBeenCalledWith("folder");
    act(() => { answer = askForTrust("Crop"); });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await answer).toBe(false);
  });
});
