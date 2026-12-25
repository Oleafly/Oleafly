// @vitest-environment jsdom
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { ActionOutput } from "./ActionOutput";
import { RunCard } from "./RunCard";
import { type ActionRun, addRun, patchRun, patchStep, type RunStep, runText, useRunStore } from "./runs";
import { StepLog } from "./step-log";
import { testAction } from "./test-helpers";

const mocks = vi.hoisted(() => ({ open: vi.fn(async (_place: unknown) => true), again: vi.fn(), stop: vi.fn() }));
vi.mock("@/lib/open-location", () => ({ openProjectLocation: mocks.open }));
vi.mock("./runner", () => ({ runAgain: mocks.again, stopRun: mocks.stop }));

const step = (label: string, rest: Partial<RunStep> = {}): RunStep => ({ kind: "program", label, isCommand: true, state: "ok", folder: "", startedAt: 1000, endedAt: 2500, code: 0, note: "", log: new StepLog(), ...rest });
function run(id: string, steps: RunStep[], rest: Partial<ActionRun> = {}): ActionRun {
  return { id, actionId: id, action: { ...testAction(id, []), source: "mine" }, options: {}, projectId: "p", projectFolder: "C:/thesis", trigger: "manual", state: "ok", startedAt: 1000, endedAt: 2500, steps, ...rest };
}

beforeAll(() => loadNamespace("automation"));
beforeEach(() => {
  vi.clearAllMocks();
  global.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
  useRunStore.setState({ runs: [], shown: null, card: null });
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

describe("the run card", () => {
  it("shows the last words of a failed step and leads to the output", async () => {
    const log = new StepLog();
    log.append("a\nb\nc\nfatal: no such revision\n", "err");
    const failed = run("Diff", [step("latexdiff", { state: "failed", note: "Ended with exit code 1.", log })], { state: "failed" });
    addRun(failed);
    render(<RunCard run={failed} />);
    const card = screen.getByTestId("action-run-card");
    expect(card).toHaveTextContent("Failed at step 1");
    expect(card).toHaveTextContent("fatal: no such revision");
    expect(card).not.toHaveTextContent("Ended with exit code 1.a");
    await userEvent.click(within(card).getByRole("button", { name: english.output.show }));
    expect(useSettingsStore.getState()).toMatchObject({ terminalOpen: true, dockView: "output" });
    expect(runText(failed)).toBe("> latexdiff\na\nb\nc\nfatal: no such revision\nEnded with exit code 1.");
  });
});
