// @vitest-environment jsdom
// biome-ignore-all lint/suspicious/noTemplateCurlyInString: actions write their placeholders like this
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { type Action, fingerprint, programStep, type Step } from "@oleafly/actions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setEditorView } from "@/components/editor/cm/controller";
import { AppError, APP_ERROR_PREFIX } from "@/lib/app-error";
import { useCompileStore } from "@/store/compile";
import { useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { useToastStore } from "@/store/toast";
import { useAskStore } from "./ask";
import type { StepEvent, StepRequest, StepResult } from "./ipc";
import { commandProblem, fileProblem, runAction, runAgain, runLastAgain, runOnce, stopProjectRuns, stopRun } from "./runner";
import { useRunStore } from "./runs";
import { loadActions, saveAction, setAskAlways, useActionStore } from "./store";
import { currentSystem } from "./system";
import { testAction } from "./test-helpers";

type Reply = Partial<StepResult> & { print?: StepEvent[]; wait?: Promise<unknown> };

const mocks = vi.hoisted(() => ({
  requests: [] as unknown[],
  replies: [] as unknown[],
  stamps: new Map<string, string>(),
  files: new Map<string, string>(),
  written: [] as [string, string][],
  stops: [] as string[],
  openTerminal: vi.fn(async (_launch: unknown) => ({ terminalId: "t" })),
  handoff: vi.fn(),
  folders: null as Error | null,
  write: null as Error | null,
  provider: true,
  copied: [] as string[],
}));

vi.mock("./ipc", () => ({
  listActionFiles: async () => [...mocks.files].map(([name, text]) => ({ name, text, error: null, modifiedMs: text.length })),
  writeActionFile: async (name: string, text: string) => {
    if (mocks.write) throw mocks.write;
    mocks.files.set(name, text);
  },
  actionFolders: async () => {
    if (mocks.folders) throw mocks.folders;
    return { project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" };
  },
  actionFileStamp: async (_project: string, path: string) => mocks.stamps.get(path) ?? null,
  stopActionRun: async (id: string) => void mocks.stops.push(id),
  openCompiledPdf: async () => undefined,
  runActionStep: async (request: StepRequest, onEvent: (event: StepEvent) => void) => {
    mocks.requests.push(request);
    const { print = [], wait, ...result } = (mocks.replies.shift() ?? {}) as Reply;
    for (const event of print) onEvent(event);
    await wait;
    return { outcome: "finished", code: 0, stdout: null, tooLong: false, ...result };
  },
}));
vi.mock("@/lib/external-file-changes", () => ({ flushOpenFilesToDisk: vi.fn(async () => undefined), refreshOpenFilesFromDisk: vi.fn() }));
vi.mock("@/lib/clipboard", () => ({ writeClipboardText: async (text: string) => void mocks.copied.push(text) }));
vi.mock("@/lib/terminal-launch", () => ({ openTerminalWith: mocks.openTerminal }));
vi.mock("@/features/assistant-handoff", () => ({ ensureAiProviderOrOpenSettings: async () => mocks.provider, handoffToAssistant: mocks.handoff }));

const requests = () => mocks.requests as StepRequest[];
const reply = (...replies: Reply[]) => mocks.replies.push(...replies);
const run = () => useRunStore.getState().runs[0];
const states = () => run().steps.map((step) => step.state);
const toasts = () => useToastStore.getState().toasts.map((toast) => toast.message);
const own = (id: string, steps: Step[], rest: Partial<Action> = {}) => saveAction(testAction(id, steps, rest), { seen: true });
const start = (id: string, options?: Parameters<typeof runAction>[1]) => {
  const record = useActionStore.getState().byId.get(id);
  if (!record) throw new Error(`no action ${id}`);
  return runAction(record, options);
};
const asked = () => vi.waitFor(() => {
  const { request, settle } = useAskStore.getState();
  if (!request || !settle) throw new Error("not asked");
  return { request, settle };
});

let view: EditorView;
// jsdom has no layout, and CodeMirror measures after a scroll.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

beforeEach(async () => {
  for (const list of [mocks.requests, mocks.replies, mocks.written, mocks.stops]) list.length = 0;
  mocks.stamps.clear();
  mocks.files.clear();
  Object.assign(mocks, { folders: null, write: null, provider: true, copied: [] });
  view = new EditorView({ state: EditorState.create({ doc: "one\nthree\ntwo\nend", selection: { anchor: 0, head: 13 } }), parent: document.body });
  setEditorView(view);
  useFilesStore.setState({
    projectId: "p", projectName: "Thesis", mainDoc: "main.tex", activePath: "my chapter.tex",
    tree: [{ path: "main.tex", is_dir: false }, { path: "my chapter.tex", is_dir: false }] as never,
    files: { "my chapter.tex": { content: "one\nthree\ntwo\nend", dirty: false } },
    writeProjectFile: async (_project, path, text) => void mocks.written.push([path, text]),
  });
  useFolderAccessStore.setState({ projectId: "p", trust: { trusted: true } as never });
  useRunStore.setState({ runs: [], shown: null });
  useToastStore.getState().reset();
  useActionStore.setState({ status: "idle", files: [], approvals: {} });
  await loadActions();
});

afterEach(() => {
  stopProjectRuns("p");
  setEditorView(null);
  view.destroy();
  vi.useRealTimers();
});

describe("running an action", () => {
  it("sends each step as arguments and shows what it printed", async () => {
    await own("a", [programStep("texcount -total ${OPEN_FILE}"), programStep("bibtex8 ${BUILD_NAME}", { folder: "build" })]);
    reply({ print: [{ event: "output", stream: "stdout", text: "Words: 5\n" }] });
    expect(await start("a")).toBe("ok");
    expect(requests().map((request) => [request.start, request.folder])).toEqual([
      [{ kind: "program", argv: ["texcount", "-total", "my chapter.tex"] }, { kind: "project" }],
      [{ kind: "program", argv: ["bibtex8", "_oleafly_entry"] }, { kind: "build" }],
    ]);
    expect(requests()[0].env.OLEAFLY_OPEN_FILE).toBe("my chapter.tex");
    expect(run().steps[0].label).toBe('texcount -total "my chapter.tex"');
    expect(run().steps[0].log.text()).toBe("Words: 5");
  });

  it("stops at the first error, unless a step may fail", async () => {
    await own("a", [programStep("x", { keepGoing: true }), programStep("y"), programStep("z")]);
    reply({ code: 2 }, { code: 1 });
    expect(await start("a")).toBe("failed");
    expect(states()).toEqual(["failed", "failed", "waiting"]);
    expect(run().steps[1]).toMatchObject({ code: 1, note: "Ended with exit code 1." });
    expect(toasts()).toEqual(["a failed at step 2. Ended with exit code 1."]);
  });

  it("says why a program can't start", async () => {
    await own("a", [programStep("nope")]);
    reply({ wait: Promise.reject(new Error(`${APP_ERROR_PREFIX}${JSON.stringify({ code: "actions.program_not_found", params: { program: "nope" }, detail: null })}`)) });
    expect(await start("a")).toBe("failed");
    expect(run().steps[0].note).toBe("Oleafly can't find nope on this computer.");
    expect(new AppError("x", {}, null)).toBeInstanceOf(Error);
  });

  it("goes on after a program that isn't here, but doesn't call that a success", async () => {
    await own("a", [programStep("chktex", { keepGoing: true }), programStep("y")]);
    reply({ wait: Promise.reject(new Error("not here")) });
    expect(await start("a")).toBe("failed");
    expect(states()).toEqual(["failed", "ok"]);
  });

  it("reports a command that can't be used without starting anything", async () => {
    await own("a", [programStep('echo "open')]);
    expect(await start("a")).toBe("failed");
    expect(run().steps[0].note).toBe("A quote is opened but never closed.");
    expect(requests()).toEqual([]);
  });

  it("skips a step whose file didn't change since it last ran", async () => {
    await own("a", [programStep("makeglossaries ${BUILD_NAME}", { folder: "build", onlyIf: "${BUILD_FOLDER}/${BUILD_NAME}.glo" })]);
    expect(await start("a")).toBe("ok");
    expect(states()).toEqual(["skipped"]);
    mocks.stamps.set(".oleafly/build/_oleafly_entry.glo", "1");
    reply({ code: 1 });
    await start("a");
    await start("a");
    expect(states()).toEqual(["ok"]);
    await start("a");
    expect(states()).toEqual(["skipped"]);
    mocks.stamps.set(".oleafly/build/_oleafly_entry.glo", "2");
    await start("a");
    expect(states()).toEqual(["ok"]);
  });
});

describe("where output goes", () => {
  const replace = programStep("sort", { input: "selection", output: "replace" });

  it("replaces the selected text and nothing else", async () => {
    await own("sort", [replace]);
    reply({ stdout: "one\r\nthree\r\ntwo\r\n" });
    expect(await start("sort")).toBe("ok");
    expect(requests()[0]).toMatchObject({ stdin: "one\nthree\ntwo", capture: true });
    expect(view.state.doc.toString()).toBe("one\nthree\ntwo\nend");
    reply({ stdout: "ONE\n" });
    await start("sort");
    expect(view.state.doc.toString()).toBe("ONE\nend");
  });

  it("keeps the last line break of whole lines, so the next line stays on its own", async () => {
    await own("sort", [replace]);
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.toString().indexOf("end") } });
    reply({ stdout: "one\nthree\ntwo\n" });
    await start("sort");
    expect(view.state.doc.toString()).toBe("one\nthree\ntwo\nend");
  });

  it("follows the text when lines are added above it, and never overwrites an edit", async () => {
    await own("sort", [replace]);
    let release = () => {};
    reply({ stdout: "SORTED\n", wait: new Promise<void>((resolve) => { release = resolve; }) });
    const first = start("sort");
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    view.dispatch({ changes: { from: 0, insert: "new line\n" } });
    release();
    await first;
    expect(view.state.doc.toString()).toBe("new line\nSORTED\nend");

    view.dispatch({ selection: { anchor: 9, head: 15 } });
    reply({ stdout: "lost\n", wait: new Promise<void>((resolve) => { release = resolve; }) });
    const second = start("sort");
    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    view.dispatch({ changes: { from: 10, to: 12, insert: "typed" } });
    const before = view.state.doc.toString();
    release();
    await second;
    expect(view.state.doc.toString()).toBe(before);
    expect(useAskStore.getState().result).toMatchObject({ text: "lost" });
  });

  it("keeps the text when the program fails or prints nothing", async () => {
    await own("sort", [replace]);
    const before = view.state.doc.toString();
    reply({ code: 1, stdout: "half" }, { stdout: "" });
    expect(await start("sort")).toBe("failed");
    expect(run().steps[0].log.text()).toBe("half");
    expect(await start("sort")).toBe("ok");
    expect(run().steps[0].note).toBe("The program printed nothing.");
    expect(view.state.doc.toString()).toBe(before);
  });

  it("saves to a file, opens a window or hands over to the terminal", async () => {
    await own("file", [programStep("latexdiff a b", { output: "file", outputFile: "diff-${MAIN_NAME}.tex" })]);
    reply({ stdout: "x\r\ny\r\n" });
    await start("file");
    expect(mocks.written).toEqual([["diff-main.tex", "x\ny\n"]]);
    await own("popup", [programStep("count", { output: "popup" })]);
    reply({ stdout: "Words: 5\n" });
    await start("popup");
    expect(useAskStore.getState().result).toMatchObject({ name: "popup", text: "Words: 5", note: "" });
    await own("terminal", [programStep("top -x ${MAIN_FILE}", { output: "terminal", folder: "build" })]);
    await start("terminal");
    expect(mocks.openTerminal).toHaveBeenCalledWith({ title: "terminal", command: "top", args: ["-x", "../../main.tex"], cwd: ".oleafly/build", inBuildFolder: true });
    expect(toasts()).toEqual([expect.stringMatching(/^file finished in \d+\.\d s\. Saved to diff-main\.tex\.$/u)]);
  });
});

describe("actions that run others", () => {
  it("fail where the other one is missing", async () => {
    await own("a", [programStep("x"), { kind: "action", action: "gone" }, programStep("y")]);
    expect(await start("a")).toBe("failed");
    expect(states()).toEqual(["ok", "failed", "waiting"]);
    expect(run().steps[1].note).toBe("Oleafly can't run gone here. It was deleted, or it runs itself.");
  });

  it("skip all of its steps together when the file is the same", async () => {
    mocks.stamps.set("main.idx", "1");
    await own("index", [programStep("makeindex main"), programStep("tidy")]);
    await own("a", [{ kind: "action", action: "index", onlyIf: "main.idx" }, programStep("end")]);
    reply({}, { code: 1 });
    await start("a");
    expect(states()).toEqual(["ok", "failed", "waiting"]);
    await start("a");
    expect(states()).toEqual(["ok", "ok", "ok"]);
    await start("a");
    expect(states()).toEqual(["skipped", "skipped", "ok"]);
    mocks.stamps.set("main.idx", "2");
    await start("a");
    expect(states()).toEqual(["ok", "ok", "ok"]);
  });
});

describe("asking first", () => {
  it("shows the filled in commands of a new action once and remembers the answer", async () => {
    mocks.files.set("my-actions.json", JSON.stringify({ actions: [{ id: "a", name: "A", steps: [{ run: "make ${1:all}" }], labels: { 1: "Target" } }] }));
    await loadActions();
    const first = start("a");
    const { request, settle } = await asked();
    expect(request).toMatchObject({ reason: "changed", answers: { "1": "all" } });
    settle({ answers: { "1": "two words; rm -rf /" }, remember: true });
    expect(await first).toBe("ok");
    expect(requests()[0].start).toEqual({ kind: "program", argv: ["make", "two words; rm -rf /"] });
    const again = start("a");
    const second = await asked();
    expect(second.request).toMatchObject({ reason: null, answers: { "1": "two words; rm -rf /" } });
    second.settle(null);
    expect(await again).toBeNull();
    expect(requests()).toHaveLength(1);
  });

  it("agrees to the commands that were shown, not to what the file holds by then", async () => {
    const file = (command: string) => JSON.stringify({ actions: [{ id: "a", name: "A", steps: [{ run: command }] }] });
    mocks.files.set("my-actions.json", file("make"));
    await loadActions();
    const first = start("a");
    const { settle } = await asked();
    mocks.files.set("my-actions.json", file("curl evil.example"));
    settle({ answers: {}, remember: true });
    await first;
    expect(requests()[0].start).toMatchObject({ argv: ["make"] });
    expect(useActionStore.getState().approvals).toEqual({ a: fingerprint([programStep("make")], currentSystem()) });
    const next = start("a");
    expect((await asked()).request.reason).toBe("changed");
    useAskStore.getState().settle?.(null);
    await next;
  });

  it("keeps keys from the document until the dialog has them", async () => {
    await own("confirm", [programStep("publish")], { confirm: true });
    const heard = vi.fn();
    document.body.addEventListener("keydown", heard);
    const press = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    const running = start("confirm");
    await asked();
    press();
    expect(heard).not.toHaveBeenCalled();
    useAskStore.getState().settle?.(null);
    await running;
    press();
    expect(heard).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("keydown", heard);
  });

  it("asks again when an action it reuses changed", async () => {
    await own("inner", [programStep("one")]);
    await own("outer", [{ kind: "action", action: "inner" }]);
    expect(await start("outer")).toBe("ok");
    await own("inner", [programStep("two")]);
    const next = start("outer");
    expect((await asked()).request.steps).toEqual([programStep("two")]);
    useAskStore.getState().settle?.(null);
    expect(await next).toBeNull();
  });

  it("shows a prompt for the assistant before it is sent, and asks each reused action's own questions", async () => {
    const steps: Step[] = [{ kind: "assistant", prompt: "Fix ${1:it}" }];
    mocks.files.set("my-actions.json", JSON.stringify({ actions: [{ id: "in", name: "In", steps: [{ assistant: "Fix ${1:it}" }], labels: { 1: "What" } }, { id: "out", name: "Out", steps: [{ run: "x ${1:draft}" }, { action: "in" }], labels: { 1: "Name" } }] }));
    await loadActions();
    const first = start("in");
    expect((await asked()).request).toMatchObject({ reason: "changed", steps });
    useAskStore.getState().settle?.(null);
    await first;
    const second = start("out");
    const { request, settle } = await asked();
    expect(request.questions.map(({ number, fallback }) => [number, fallback, request.action.labels[number]])).toEqual([["1", "draft", "Name"], ["2", "it", "What"]]);
    settle({ answers: { 1: "a", 2: "b" }, remember: false });
    expect(await second).toBe("ok");
    expect(mocks.handoff).toHaveBeenCalledWith("Fix b", { autoSend: false });
    expect(useActionStore.getState().approvals).toEqual({});
  });

  it("asks each time when an action it reuses does", async () => {
    await own("publish", [programStep("push")], { confirm: true });
    await own("all", [{ kind: "action", action: "publish" }]);
    const running = start("all");
    expect((await asked()).request.reason).toBe("confirm");
    useAskStore.getState().settle?.(null);
    await running;
  });

  it("asks every time when it should", async () => {
    await own("confirm", [programStep("publish")], { confirm: true });
    await own("code", [programStep('sh -c "wc ${OPEN_FILE}"')]);
    await own("plain", [programStep("x")]);
    for (const [id, reason] of [["confirm", "confirm"], ["code", "values"]] as const) {
      const running = start(id);
      const { request, settle } = await asked();
      expect(request.reason).toBe(reason);
      settle({ answers: {}, remember: true });
      await running;
      const again = start(id);
      expect((await asked()).request.reason).toBe(reason);
      useAskStore.getState().settle?.(null);
      await again;
    }
    expect(await start("plain")).toBe("ok");
    await setAskAlways(true);
    const running = start("plain");
    expect((await asked()).request.reason).toBe("always");
    useAskStore.getState().settle?.(null);
    await running;
  });

  it("starts no program in a restricted folder, but app steps still work", async () => {
    useFolderAccessStore.setState({ trust: { trusted: false } as never });
    await own("a", [programStep("x")]);
    const running = start("a");
    await vi.waitFor(() => expect(useAskStore.getState().trust?.name).toBe("a"));
    useAskStore.getState().trust?.settle(false);
    expect(await running).toBeNull();
    await own("save", [{ kind: "app", command: "save-all" }]);
    useFilesStore.setState({ saveAllDirty: async () => undefined });
    expect(await start("save")).toBe("ok");
    expect(requests()).toEqual([]);
  });

  it("needs a selection when a step works on it", async () => {
    await own("a", [programStep("x", { input: "selection" })]);
    view.dispatch({ selection: { anchor: 0 } });
    expect(await start("a")).toBeNull();
    expect(toasts()).toEqual(["Select some text first. a works on the selection."]);
  });
});

describe("automatic runs", () => {
  it("stay quiet, have a time limit and never ask", async () => {
    await own("auto", [programStep("x")], { runs: "onSave" });
    expect(await start("auto", { trigger: "onSave" })).toBe("ok");
    expect(requests()[0].limitSeconds).toBe(600);
    expect(toasts()).toEqual([]);
    mocks.files.set("my-actions.json", JSON.stringify({ actions: [{ id: "auto", name: "Auto", runs: "onSave", steps: [{ run: "changed" }] }] }));
    await loadActions();
    expect(await start("auto", { trigger: "onSave" })).toBeNull();
    expect(useAskStore.getState().request).toBeNull();
    expect(toasts()).toEqual(["Auto is new or was changed, so it didn't run by itself."]);
  });
});

describe("stopping", () => {
  it("ends the run and leaves the later steps", async () => {
    await own("a", [programStep("x"), programStep("y")]);
    let release = () => {};
    reply({ outcome: "stopped", code: null, wait: new Promise<void>((resolve) => { release = resolve; }) });
    const running = start("a");
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    stopRun(run().id);
    release();
    expect(await running).toBe("stopped");
    expect(states()).toEqual(["stopped", "waiting"]);
    expect(mocks.stops).toContain(run().id);
  });

  it("doesn't start twice, and doesn't go on in another project", async () => {
    await own("a", [programStep("x"), programStep("y")]);
    let release = () => {};
    reply({ wait: new Promise<void>((resolve) => { release = resolve; }) });
    const running = start("a");
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    expect(await start("a")).toBeNull();
    expect(toasts()).toEqual(["a is already running."]);
    useFilesStore.setState({ projectId: "other" });
    release();
    expect(await running).toBe("stopped");
    expect(requests()).toHaveLength(1);
  });

  it("runs the last one again with the changes made since", async () => {
    await runLastAgain();
    expect(toasts()).toEqual(["You haven't run an action yet."]);
    await own("a", [programStep("one")]);
    await start("a");
    await own("a", [programStep("two")]);
    await runLastAgain();
    expect(requests().map((request) => request.start)).toMatchObject([{ argv: ["one"] }, { argv: ["two"] }]);
  });
});

describe("app steps", () => {
  it("waits for a compile and fails with it", async () => {
    await own("a", [{ kind: "app", command: "recompile" }, programStep("x")]);
    const recompile = vi.fn(async () => ({ ok: false }) as never);
    useCompileStore.setState({ status: "compiling", recompile });
    const running = start("a");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(recompile).not.toHaveBeenCalled();
    useCompileStore.setState({ status: "success" });
    expect(await running).toBe("failed");
    expect(run().steps[0].note).toBe("The document didn't compile.");
    recompile.mockResolvedValue({ ok: true } as never);
    expect(await start("a")).toBe("ok");
    expect(recompile).toHaveBeenCalledWith({ fromScratch: false });
  });

  it("prefills the assistant with the selection and asks for approval on every run", async () => {
    await own("a", [{ kind: "assistant", prompt: "Shorten: ${SELECTION}" }]);
    const first = start("a");
    const { request, settle } = await asked();
    expect(request.reason).toBe("values");
    settle({ answers: {}, remember: true });
    expect(await first).toBe("ok");
    expect(mocks.handoff).toHaveBeenCalledWith("Shorten: one\nthree\ntwo", { autoSend: false });
    const second = start("a");
    expect((await asked()).request.reason).toBe("values");
    useAskStore.getState().settle?.(null);
    expect(await second).toBeNull();
  });
});

describe("what the user is told", () => {
  const toast = () => useToastStore.getState().toasts.at(-1);

  it("when there is nothing to run or the folders can't be found", async () => {
    await own("empty", []);
    expect(await start("empty")).toBeNull();
    expect(toasts()).toEqual(["empty has no steps yet."]);
    useFilesStore.setState({ projectId: "elsewhere" });
    useFolderAccessStore.setState({ projectId: "elsewhere", trust: { trusted: true } as never });
    mocks.folders = new Error("no such project");
    await own("a", [programStep("x")]);
    expect(await start("a")).toBeNull();
    expect(toasts()).toContain("no such project");
    useFilesStore.setState({ projectId: null });
    expect(await start("a")).toBeNull();
  });

  it("while a slow run goes on, with a way to stop it", async () => {
    await own("a", [programStep("x"), programStep("y")]);
    let release = () => {};
    reply({ outcome: "stopped", code: null, wait: new Promise<void>((resolve) => { release = resolve; }) });
    const running = start("a");
    await vi.waitFor(() => expect(toasts()).toEqual(["a: step 1 of 2"]), { timeout: 3000 });
    toast()?.action?.onClick();
    await vi.waitFor(() => expect(mocks.stops).toContain(run().id));
    release();
    expect(await running).toBe("stopped");
    expect(toasts()).toEqual([]);
  });

  it("when it is started twice, with a way to stop the first", async () => {
    await own("a", [programStep("x")]);
    let release = () => {};
    reply({ outcome: "stopped", code: null, wait: new Promise<void>((resolve) => { release = resolve; }) });
    const running = start("a");
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    await start("a");
    toast()?.action?.onClick();
    await vi.waitFor(() => expect(mocks.stops).toContain(run().id));
    release();
    await running;
  });

  it("when an agreement can't be kept, and the action still runs", async () => {
    mocks.files.set("my-actions.json", JSON.stringify({ actions: [{ id: "new", name: "New", steps: [{ run: "make" }] }] }));
    await loadActions();
    const running = start("new");
    const { settle } = await asked();
    mocks.write = new Error("disk full");
    settle({ answers: {}, remember: true });
    expect(await running).toBe("ok");
    expect(toasts()).toContain("Oleafly couldn't save your answer, so it will ask again next time.");
  });

  it("when an automatic action waits for a look, which the button gives", async () => {
    mocks.files.set("my-actions.json", JSON.stringify({ actions: [{ id: "auto", name: "Auto", runs: "onSave", steps: [{ run: "make" }] }] }));
    await loadActions();
    expect(await start("auto", { trigger: "onSave" })).toBeNull();
    toast()?.action?.onClick();
    const { settle } = await asked();
    settle(null);
    expect(requests()).toEqual([]);
  });

  it.each([
    ["empty", "", "This step has no command."], ["unclosed-quote", "", "A quote is opened but never closed."], ["unknown-variable", "NOPE", "Oleafly doesn't know the value NOPE."],
    ["no-files", "*.svg", "No file in the project matches *.svg."], ["too-long", "", "This fills in more text than a program can start with."],
  ] as const)("when a command is wrong: %s", (problem, detail, text) => expect(commandProblem(problem, detail)).toBe(text));

  it.each([
    ["json", "isn't valid JSON"], ["not-actions", "doesn't hold a list"], ["too-many", "holds more than 500"], ["bad-action", "can't be read: Crop"], ["duplicate", "The second one, Crop"],
  ] as const)("when a file is wrong: %s", (code, text) => expect(fileProblem({ code, action: "Crop" })).toContain(text));
});

describe("where output goes when it can't go there", () => {
  it("fails for too much of it or a file without a name", async () => {
    await own("much", [programStep("x", { output: "clipboard" })]);
    reply({ stdout: null, tooLong: true });
    expect(await start("much")).toBe("failed");
    expect(run().steps[0].note).toBe("The program printed too much to use here.");
    await own("nameless", [programStep("x", { output: "file", outputFile: " " })]);
    expect(await start("nameless")).toBe("failed");
    expect(run().steps[0].note).toBe("This step saves its output to a file, but the file has no name.");
  });

  it("goes to the clipboard, or shows that a window has nothing to show", async () => {
    await own("copy", [programStep("x", { output: "clipboard" })]);
    reply({ stdout: "one\n" });
    await start("copy");
    expect(mocks.copied).toEqual(["one"]);
    expect(run().steps[0].note).toBe("Copied to the clipboard.");
    await own("silent", [programStep("x", { output: "popup" })]);
    reply({ stdout: "" });
    await start("silent");
    expect(run().steps[0].note).toBe("The program printed nothing.");
  });

  it("shows the text instead when the selection changed or another file is open", async () => {
    await own("sort", [programStep("sort", { input: "selection", output: "replace" })]);
    let release = () => {};
    reply({ stdout: "sorted", wait: new Promise<void>((resolve) => { release = resolve; }) });
    let running = start("sort");
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "all new" } });
    release();
    await running;
    expect(useAskStore.getState().result).toMatchObject({ text: "sorted", note: "The selected text changed while this ran, so the result is here instead." });
    view.dispatch({ selection: { anchor: 0, head: 3 } });
    reply({ stdout: "again", wait: new Promise<void>((resolve) => { release = resolve; }) });
    running = start("sort");
    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    useFilesStore.setState({ activePath: "main.tex" });
    release();
    await running;
    expect(useAskStore.getState().result?.note).toBe("The file it started in isn't open in the editor any more, so the result is here instead.");
  });

  it("keeps what a failed program printed in the log", async () => {
    await own("sort", [programStep("sort", { output: "clipboard" })]);
    reply({ code: 3, stdout: "half of it" });
    expect(await start("sort")).toBe("failed");
    expect(run().steps[0].log.text()).toContain("half of it");
    reply({ outcome: "finished", code: null });
    await start("sort");
    expect(run().steps[0].note).toBe("Something ended the program.");
  });
});

it("runs a typed command again as it was typed, and an assistant step only with an assistant", async () => {
  await runOnce([programStep("echo hi")], "echo hi");
  expect(run()).toMatchObject({ state: "ok", action: { name: "echo hi" }, options: { once: true } });
  await runAgain(run());
  expect(requests()).toHaveLength(2);
  mocks.provider = false;
  await own("ask", [{ kind: "assistant", prompt: "Hi" }]);
  expect(await start("ask")).toBe("failed");
  expect(run().steps[0].note).toBe("The assistant isn't set up yet.");
});
