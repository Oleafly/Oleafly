// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { type Action, type ActionRecord, programStep } from "@oleafly/actions";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaletteEntry } from "@/components/layout/palette-entry";
import { useSnippetStore } from "@/features/snippets/store";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useToastStore } from "@/store/toast";
import { useAutomationSettings } from "./open-settings";
import { actionEntries, preparePalette, runEntries, snippetEntries } from "./palette-source";
import { type ActionRun, useRunStore } from "./runs";
import { StepLog } from "./step-log";
import { useActionStore } from "./store";
import { testAction } from "./test-helpers";

const mocks = vi.hoisted(() => ({ run: vi.fn(async (_action: unknown) => null), again: vi.fn(async (_run: unknown) => null), stop: vi.fn(), prepare: vi.fn(async () => ({})), save: vi.fn(async (_action: unknown) => undefined), remove: vi.fn(async (_id: string) => undefined), copy: vi.fn(async (_text: string) => undefined), insert: vi.fn((_id: string) => true) }));
vi.mock("./runner", () => ({ runAction: mocks.run, runAgain: mocks.again, stopRun: mocks.stop, prepareRuns: mocks.prepare, runOnce: vi.fn() }));
vi.mock("./store", async (original) => ({ ...(await original<typeof import("./store")>()), saveAction: mocks.save, deleteAction: mocks.remove }));
vi.mock("./ipc", () => ({ actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }), locatePrograms: async () => [] }));
vi.mock("@/lib/clipboard", () => ({ writeClipboardText: mocks.copy }));
vi.mock("@/features/snippets/insert-at-cursor", () => ({ insertSnippetAtCursor: mocks.insert }));
vi.mock("@/lib/tauri", async (original) => ({ ...(await original<typeof import("@/lib/tauri")>()), listSnippetFiles: async () => [] }));

const { palette, settings, output, result, run: words } = english;
const record = (action: Action, source: ActionRecord["source"] = "mine"): ActionRecord => ({ ...action, source, changed: false });
const crop = record(testAction("crop", [{ kind: "app", command: "save-all" }, programStep("pdfcrop ${MAIN_NAME}.pdf"), { kind: "script", language: "shell", code: "echo hi", args: "", folder: "project", input: "none", output: "log", keepGoing: false }], { name: "Crop" }));
const plots = record(testAction("project:p", [], { name: "Plots" }), "project");
const log = new StepLog();
log.append("cut 1 page", "out");
const run = (state: ActionRun["state"]): ActionRun => ({
  id: "r1", actionId: "crop", action: crop, options: {}, projectId: "p", projectFolder: "C:/thesis", trigger: "manual", state, startedAt: 0, endedAt: 1000,
  steps: [{ kind: "program", label: "pdfcrop main.pdf", isCommand: true, state: state === "running" ? "running" : "ok", folder: "", startedAt: 0, endedAt: 1000, code: 0, note: "Saved to x.pdf.", log }],
});
const entries = (records: ActionRecord[], runs: ActionRun[] = [], useCounts: Record<string, number> = {}) => actionEntries({ records, useCounts, state: { ...useActionStore.getState().state, offGroups: [], offActions: [] } }, "latex", runs);
const labels = (entry: PaletteEntry) => entry.actions?.().map(({ label }) => label);
const act = (entry: PaletteEntry, label: string) => entry.actions?.().find((action) => action.label === label)?.run();
const toasts = () => useToastStore.getState().toasts.map(({ message }) => message);

beforeEach(async () => {
  await loadNamespace("automation");
  vi.clearAllMocks();
  useFilesStore.setState({ projectId: "p", projectName: "Thesis", mainDoc: "main.tex", activePath: "main.tex", tree: [{ path: "main.tex", is_dir: false }] as never });
  useRunStore.setState({ runs: [], shown: null });
  useSettingsStore.setState({ terminalOpen: false, dockView: "terminal" });
  useAutomationSettings.setState({ draft: null });
  useToastStore.getState().reset();
});

describe("an action's row", () => {
  it("runs it, or stops it while it runs", async () => {
    const [idle] = entries([crop]);
    idle.command.run({} as never);
    await waitFor(() => expect(mocks.run).toHaveBeenCalledWith(crop));
    const [busy] = entries([crop], [run("running")]);
    expect(busy.hint).toBe(words.stop);
    busy.command.run({} as never);
    await waitFor(() => expect(mocks.stop).toHaveBeenCalledWith("r1"));
  });

  it("offers what fits where it comes from, and puts what is used most first", () => {
    const [first, second] = entries([crop, plots], [run("ok")], { "project:p": 3 });
    expect([first.label, second.label]).toEqual(["Plots", "Crop"]);
    expect(labels(first)).toEqual([palette.edit, palette.copyCommands]);
    expect(labels(second)).toEqual([palette.edit, palette.lastOutput, palette.copyCommands, settings.pin, palette.delete]);
    expect(labels(entries([{ ...crop, pinned: true }])[0])).toContain(settings.unpin);
  });

  it("edits, pins, deletes, copies and shows the last output", async () => {
    const [entry] = entries([crop], [run("ok")]);
    act(entry, palette.edit);
    await waitFor(() => expect(useAutomationSettings.getState().draft?.record?.id).toBe("crop"));
    act(entry, palette.lastOutput);
    await waitFor(() => expect(useRunStore.getState().shown).toBe("r1"));
    expect(useSettingsStore.getState()).toMatchObject({ terminalOpen: true, dockView: "output" });
    act(entry, palette.copyCommands);
    expect(mocks.copy).toHaveBeenCalledWith("Save all files\npdfcrop ${MAIN_NAME}.pdf\nBash script");
    await waitFor(() => expect(toasts()).toEqual([result.copied]));
    act(entry, settings.pin);
    expect(mocks.save).toHaveBeenCalledWith({ ...crop, pinned: true });
    mocks.remove.mockRejectedValueOnce(new Error("disk full"));
    act(entry, palette.delete);
    await waitFor(() => expect(toasts()).toContain("disk full"));
  });

  it("says when it couldn't copy", async () => {
    mocks.copy.mockRejectedValueOnce(new Error("no clipboard"));
    act(entries([crop])[0], palette.copyCommands);
    await waitFor(() => expect(toasts()).toEqual([result.copyFailed]));
  });

  it("shows the commands with today's values once they are known", async () => {
    preparePalette("p");
    expect(mocks.prepare).toHaveBeenCalledWith("p");
    render(<div>{entries([crop])[0].preview?.()}</div>);
    expect(await screen.findByText("pdfcrop main.pdf")).toBeInTheDocument();
    expect(screen.getByText("echo hi")).toBeInTheDocument();
  });
});

describe("a run's row", () => {
  it("opens its output, and runs again, stops or copies", async () => {
    const [done] = runEntries([run("ok"), { ...run("ok"), projectId: "other" }], "p");
    expect(done.hint).toContain(palette.worked);
    render(<div>{done.preview?.()}</div>);
    expect(screen.getByText("cut 1 page")).toBeInTheDocument();
    expect(screen.getByText("Saved to x.pdf.")).toBeInTheDocument();
    done.command.run({} as never);
    await waitFor(() => expect(useSettingsStore.getState().dockView).toBe("output"));
    act(done, words.again);
    await waitFor(() => expect(mocks.again).toHaveBeenCalled());
    act(done, output.copy);
    expect(mocks.copy).toHaveBeenCalledWith("> pdfcrop main.pdf\ncut 1 page\nSaved to x.pdf.");
    const [busy, failed, stopped] = (["running", "failed", "stopped"] as const).map((state) => runEntries([run(state)], "p")[0]);
    act(busy, words.stop);
    expect(mocks.stop).toHaveBeenCalledWith("r1");
    expect([failed.hint, stopped.hint].map((hint) => hint?.split(",")[0])).toEqual([palette.failed, output.stopped]);
  });
});

it("a snippet's row inserts it, copies its text and leads to its settings", async () => {
  await useSnippetStore.getState().load();
  const rows = snippetEntries(useSnippetStore.getState(), "main.tex");
  expect(rows.length).toBeGreaterThan(20);
  rows[0].command.run({} as never);
  await waitFor(() => expect(mocks.insert).toHaveBeenCalledTimes(1));
  act(rows[0], palette.copyText);
  expect(mocks.copy).toHaveBeenCalledTimes(1);
  render(<div>{rows[0].preview?.()}</div>);
  act(rows[0], palette.edit);
  await waitFor(() => expect(useSettingsStore.getState().settingsOpen).toBe(true));
});
