// @vitest-environment jsdom
import { programStep } from "@oleafly/actions";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useToastStore } from "@/store/toast";
import { ActionOutput } from "./ActionOutput";
import { sayProgress, sayResult } from "./run-toast";
import { type ActionRun, addRun, patchRun, patchStep, type RunStep, runText, useRunStore } from "./runs";
import { StepLog } from "./step-log";
import { testAction } from "./test-helpers";

const mocks = vi.hoisted(() => ({ columns: 2, open: vi.fn(async (_place: unknown) => true), again: vi.fn(), stop: vi.fn(), copy: vi.fn(async (_text: string) => undefined), ask: vi.fn() }));
vi.mock("@/lib/clipboard", () => ({ writeClipboardText: mocks.copy }));
vi.mock("@/features/assistant-handoff", () => ({ handoffToAssistant: mocks.ask }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.open }));
vi.mock("@/hooks/use-element-columns", () => ({ useElementColumns: () => mocks.columns }));
vi.mock("./runner", () => ({ runAgain: mocks.again, stopRun: mocks.stop }));

const step = (label: string, rest: Partial<RunStep> = {}): RunStep => ({ kind: "program", label, isCommand: true, state: "ok", folder: "", startedAt: 1000, endedAt: 2500, code: 0, note: "", log: new StepLog(), ...rest });
function run(id: string, steps: RunStep[], rest: Partial<ActionRun> = {}): ActionRun {
  return { id, actionId: id, action: { ...testAction(id, []), source: "mine" }, options: {}, projectId: "p", projectFolder: "C:/thesis", trigger: "manual", state: "ok", startedAt: 1000, endedAt: 2500, steps, ...rest };
}

beforeAll(() => loadNamespace("automation"));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.columns = 2;
  global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  useRunStore.setState({ runs: [], shown: null });
  useToastStore.getState().reset();
  useSettingsStore.setState({ terminalOpen: false, dockView: "terminal" });
  useFilesStore.setState({ projectId: "p", tree: [{ path: "sections/intro.tex", is_dir: false }] as never });
});

describe("the output pane", () => {
  it("opens the file and line a message names, wherever the program ran", async () => {
    const log = new StepLog();
    log.append("intro.tex:12:3: Command terminated with space.\nother.tex:4: not here\n", "out");
    addRun(run("Check", [step("chktex intro.tex", { log, folder: "sections" })]));
    render(<ActionOutput />);
    await userEvent.click(screen.getByRole("button", { name: "intro.tex:12:3" }));
    expect(mocks.open).toHaveBeenCalledWith({ path: "sections/intro.tex", line: 12 });
    expect(screen.queryByRole("button", { name: "other.tex:4" })).not.toBeInTheDocument();
  });

  it("follows output as it comes and keeps every run of the session to go back to", async () => {
    const user = userEvent.setup();
    const log = new StepLog();
    addRun(run("First", [step("one")]));
    addRun(run("Second", [step("two", { state: "running", log })], { state: "running" }));
    addRun(run("Elsewhere", [step("x")], { projectId: "other" }));
    render(<ActionOutput />);
    act(() => log.append("working", "out"));
    expect(screen.getByText("working")).toBeInTheDocument();
    act(() => {
      patchStep("Second", 0, { state: "failed", code: 2, note: "Ended with exit code 2." });
      patchRun("Second", () => ({ state: "failed" }));
    });
    const list = within(screen.getByRole("list", { name: english.output.runs }));
    expect(list.getAllByRole("button").map((button) => button.textContent)).toEqual([expect.stringContaining("Second"), expect.stringContaining("First")]);
    expect(screen.getByText("Ended with exit code 2.")).toBeInTheDocument();
    list.getAllByRole("button")[0].focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("region", { name: "First" })).toBeInTheDocument();
  });

  it("is laid out like the terminal, with a header for one run and a list for more", async () => {
    const names = () => within(screen.getByTestId("action-output-actions")).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    const { output, run: words } = english;
    addRun(run("First", [step("one")]));
    render(<ActionOutput />);
    expect(screen.getByTestId("action-output-header")).toHaveTextContent("First");
    expect(names()).toEqual([output.terminal, words.again, output.copy, output.clear, output.hide]);
    act(() => addRun(run("Second", [step("two", { state: "failed" })], { state: "failed" })));
    expect(screen.queryByTestId("action-output-header")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("action-output-list")).getByRole("list", { name: output.runs })).toBeInTheDocument();
    expect(names()).toEqual([output.terminal, words.again, output.ask, output.copy, output.clear, output.hide]);
  });

  it("switches runs from the header where the list has no room", async () => {
    mocks.columns = 1;
    addRun(run("First", [step("one")]));
    addRun(run("Second", [step("two")]));
    render(<ActionOutput />);
    expect(screen.queryByTestId("action-output-list")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: `${english.output.runs}: Second` }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /First/u }));
    expect(screen.getByRole("region", { name: "First" })).toBeInTheDocument();
  });

  it("stops, repeats and clears runs", async () => {
    addRun(run("Go", [step("x", { state: "running" })], { state: "running" }));
    render(<ActionOutput />);
    await userEvent.click(screen.getByRole("button", { name: english.run.stop }));
    await vi.waitFor(() => expect(mocks.stop).toHaveBeenCalledWith("Go"));
    act(() => patchRun("Go", () => ({ state: "stopped" })));
    await userEvent.click(screen.getByRole("button", { name: english.output.clear }));
    expect(screen.getByText(english.output.empty)).toBeInTheDocument();
  });
});

describe("the buttons of the output pane", () => {
  const press = (name: string) => userEvent.click(within(screen.getByTestId("action-output-actions")).getByRole("button", { name }));

  it("copy the output, or say that it didn't work", async () => {
    const log = new StepLog();
    log.append("5 words", "out");
    addRun(run("Count", [step("texcount", { log })]));
    render(<ActionOutput />);
    await press(english.output.copy);
    expect(mocks.copy).toHaveBeenCalledWith("> texcount\n5 words");
    mocks.copy.mockRejectedValueOnce(new Error("no clipboard"));
    await press(english.output.copy);
    await vi.waitFor(() => expect(useToastStore.getState().toasts.map(({ message }) => message)).toEqual([english.result.copied, english.result.copyFailed]));
  });

  it("ask the assistant about a failure, repeat it and lead back to the terminal", async () => {
    useSettingsStore.setState({ terminalOpen: true, dockView: "output" });
    addRun(run("Diff", [step("latexdiff", { state: "failed", note: "Ended with exit code 1." })], { state: "failed" }));
    render(<ActionOutput />);
    await press(english.output.ask);
    expect(mocks.ask.mock.calls[0][0]).toContain("Ended with exit code 1.");
    await press(english.run.again);
    await vi.waitFor(() => expect(mocks.again).toHaveBeenCalled());
    await press(english.output.terminal);
    expect(useSettingsStore.getState()).toMatchObject({ terminalOpen: true, dockView: "terminal" });
    await press(english.output.hide);
    expect(useSettingsStore.getState().terminalOpen).toBe(false);
  });

  it("follow new output until the reader scrolls up", () => {
    let resized = () => {};
    const kept = global.ResizeObserver;
    global.ResizeObserver = class { constructor(call: () => void) { resized = call; } observe() {} unobserve() {} disconnect() {} } as never;
    addRun(run("Go", [step("x", { state: "running" })], { state: "running" }));
    render(<ActionOutput />);
    const body = screen.getByRole("region", { name: "Go" });
    Object.defineProperties(body, { scrollHeight: { value: 900, configurable: true }, clientHeight: { value: 200, configurable: true } });
    resized();
    expect(body.scrollTop).toBe(900);
    body.scrollTop = 100;
    fireEvent.scroll(body);
    resized();
    expect(body.scrollTop).toBe(100);
    global.ResizeObserver = kept;
  });

  it("say what was left out of a very long output and what a step was skipped for", async () => {
    const log = new StepLog();
    log.skip(5 * 1024 * 1024);
    log.append("the end", "out");
    addRun(run("Long", [step("seq", { log }), step("late", { state: "skipped", note: "main.aux hasn't changed since the last run." }), step("cut", { state: "stopped" }), step("slow", { startedAt: 0, endedAt: 125_000 })]));
    render(<ActionOutput />);
    await userEvent.click(screen.getByRole("button", { name: /^seq/u }));
    expect(screen.getByText(/of output left out here/u)).toBeInTheDocument();
    expect(screen.getByText(english.output.skippedStep)).toBeInTheDocument();
    expect(screen.getByText("2 min 5 s")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^seq/u }));
    expect(screen.queryByText("the end")).not.toBeInTheDocument();
  });
});

describe("a run's toast", () => {
  const steps = [programStep("latexdiff")];
  const shown = () => useToastStore.getState().toasts;

  it("ends with the last words of a failed program and leads to the output", () => {
    const log = new StepLog();
    log.append("a\nb\nfatal: no such revision\n", "err");
    const failed = run("Diff", [step("latexdiff", { state: "failed", code: 1, note: "Ended with exit code 1.", log })], { state: "failed" });
    addRun(failed);
    sayResult(failed, steps, true);
    expect(shown()).toMatchObject([{ kind: "error", message: "Diff failed. fatal: no such revision", action: { label: english.output.show } }]);
    shown()[0].action?.onClick();
    expect(useSettingsStore.getState()).toMatchObject({ terminalOpen: true, dockView: "output" });
    expect(runText(failed)).toBe("> latexdiff\na\nb\nfatal: no such revision\nEnded with exit code 1.");
  });

  it("goes from step to step to the result in one place", () => {
    const stop = vi.fn();
    const going = run("Build", [step("one"), step("two", { state: "running" })], { state: "running" });
    sayProgress(run("Build", [step("one", { state: "running" }), step("two", { state: "waiting" })], { state: "running" }), stop);
    expect(shown()).toMatchObject([{ kind: "info", message: "Build: step 1 of 2", sticky: true, action: { label: english.run.stop } }]);
    sayProgress(going, stop);
    expect(shown().map(({ message }) => message)).toEqual(["Build: step 2 of 2"]);
    sayResult({ ...going, state: "ok", steps: [step("one"), step("two", { note: "Saved to diff.tex." })] }, steps, true);
    expect(shown()).toMatchObject([{ kind: "success", message: "Build finished in 1.5 s. Saved to diff.tex.", sticky: undefined }]);
  });

  it("says nothing the user can already see", () => {
    const done = run("Open", [step("x")]);
    sayResult(done, [{ kind: "app", command: "recompile" }], true);
    sayResult(done, [programStep("texcount", { output: "popup" })], true);
    sayResult(done, [programStep("top", { output: "terminal" })], true);
    sayResult(done, steps, false);
    useSettingsStore.setState({ terminalOpen: true, dockView: "output" });
    sayResult(done, steps, true);
    expect(shown()).toEqual([]);
  });

  it("goes away when the run is stopped or the output pane opens", () => {
    const going = run("Build", [step("one", { state: "running" })], { state: "running" });
    sayProgress(going, vi.fn());
    expect(shown().map(({ message }) => message)).toEqual(["Build is running."]);
    sayResult({ ...going, state: "stopped" }, steps, true);
    expect(shown()).toEqual([]);
    sayProgress(going, vi.fn());
    useSettingsStore.setState({ terminalOpen: true, dockView: "output" });
    render(<ActionOutput />);
    expect(shown()).toEqual([]);
  });
});
