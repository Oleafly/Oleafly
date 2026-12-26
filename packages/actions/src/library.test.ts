import { describe, expect, it } from "vitest";
import { parseActionFile, serializeActionFile } from "./file";
import { actionForFile, actionRecords, assistantUsesDocumentVariables, fingerprint, flatAction, needsApproval, needsSelection, questionsOf } from "./library";
import { outputLinks, projectPath, resolvedLinks } from "./links";
import { type Action, programStep, type Step } from "./types";

const action = (id: string, steps: Step[], rest: Partial<Action> = {}): Action => ({
  id, name: id, icon: "play", group: "", languages: "any", steps, labels: {}, keys: "", slash: "", pinned: false, confirm: false, runs: "manual", ...rest,
});

describe("action files", () => {
  it("comes back the same", () => {
    const actions = [
      action("a", [programStep("x", { other: { windows: "y" }, onlyIf: "z", folder: "build", output: "file", outputFile: "o" })], { keys: "Alt-Shift-F3", slash: "tidy", pinned: true, runs: "onSave", labels: { "1": "Which" }, languages: ["latex", "typst"], group: "Mine" }),
      action("b", [{ kind: "script", language: "r", code: "1", args: "", folder: "file", input: "file", output: "log", keepGoing: true }, { kind: "app", command: "save-all" }, { kind: "assistant", prompt: "p" }]),
    ];
    expect(parseActionFile(serializeActionFile(actions))).toEqual({ actions, problems: [] });
  });

  it("keeps the good actions and names the bad ones", () => {
    const source = JSON.stringify({ actions: [{ id: "a", name: "Good", steps: [{ run: "x" }] }, { id: "b", name: "Bad step", steps: [{ run: 3 }] }, { id: "a", name: "Twice", steps: [] }, { name: "No id", steps: [] }, 7] });
    const { actions, problems } = parseActionFile(source);
    expect(actions.map((entry) => entry.name)).toEqual(["Good"]);
    expect(problems).toEqual([
      { code: "bad-action", action: "Bad step" },
      { code: "duplicate", action: "Twice" },
      { code: "bad-action", action: "No id" },
      { code: "bad-action", action: "5" },
    ]);
  });

  it("reports text that isn't an action file", () => {
    expect(parseActionFile("{").problems).toEqual([{ code: "json" }]);
    expect(parseActionFile('"x"').problems).toEqual([{ code: "not-actions" }]);
    expect(parseActionFile(JSON.stringify(Array.from({ length: 501 }, (_, index) => ({ id: `a${index}`, name: "n", steps: [] })))).problems).toEqual([{ code: "too-many" }]);
  });
});

describe("layers", () => {
  it("puts a changed pack action in the pack's place and strips what a project may not decide", () => {
    const records = actionRecords({
      packs: [action("p", [programStep("old")], { group: "Pack" })],
      mine: [action("p", [programStep("new")], { group: "Elsewhere", keys: "F8" }), action("m", [])],
      project: [action("x", [programStep("evil"), { kind: "action", action: "m" }], { keys: "Mod-s", slash: "a", pinned: true, runs: "onOpen", group: "g" })],
    });
    expect(records.map(({ id, source, changed, group, keys, slash, pinned, runs }) => [id, source, changed, group, keys, slash, pinned, runs])).toEqual([
      ["p", "pack", true, "Pack", "F8", "", false, "manual"],
      ["m", "mine", false, "", "", "", false, "manual"],
      ["project:x", "project", false, "", "", "", false, "manual"],
    ]);
    expect(records[2].steps[1]).toEqual({ kind: "action", action: "project:m" });
    expect(actionForFile(records[2])).toMatchObject({ id: "x", steps: [programStep("evil"), { kind: "action", action: "m" }] });
  });

  const flat = (actions: Action[]) => flatAction(actions[0], (id) => actions.find((entry) => entry.id === id));
  const run = (id: string, rest: Partial<Step> = {}): Step => ({ kind: "action", action: id, ...rest }) as Step;

  it("follows nested actions and keeps a step it can't follow, so the run stops there", () => {
    const result = flat([action("a", [programStep("1"), run("b"), run("gone")]), action("b", [programStep("2"), run("a")], { confirm: true })]);
    expect(result.steps).toEqual([programStep("1"), programStep("2"), run("a"), run("gone")]);
    expect(result.confirm).toBe(true);
    expect([...result.reuses.keys()]).toEqual(["b"]);
  });

  it("asks the questions of each action it runs, with their own labels", () => {
    const { steps, labels } = flat([
      action("a", [programStep("a ${1:x}"), run("b"), run("b")], { labels: { 1: "Mine" } }),
      action("b", [programStep("b ${1|low,high|} ${1} ${2@file}", { other: { linux: "c ${1}" }, outputFile: "${1}.txt" })], { labels: { 1: "Quality" } }),
    ]);
    expect(steps).toEqual([
      programStep("a ${1:x}"),
      programStep("b ${2|low,high|} ${2} ${3@file}", { other: { linux: "c ${2}" }, outputFile: "${2}.txt" }),
      programStep("b ${4|low,high|} ${4} ${5@file}", { other: { linux: "c ${4}" }, outputFile: "${4}.txt" }),
    ]);
    expect(labels).toEqual({ 1: "Mine", 2: "Quality", 4: "Quality" });
    expect(questionsOf(steps, "windows").map(({ number, kind }) => number + kind)).toEqual(["1text", "2choice", "3file", "4choice", "5file"]);
  });

  it("passes the condition of a step on to everything that step runs", () => {
    const { steps } = flat([action("a", [run("b", { onlyIf: "x.idx" }), programStep("end")]), action("b", [programStep("1"), run("c")]), action("c", [programStep("2", { onlyIf: "y" })])]);
    const under = [{ id: 0, onlyIf: "x.idx" }];
    expect(steps).toEqual([{ ...programStep("1"), under }, { ...programStep("2", { onlyIf: "y" }), under }, programStep("end")]);
  });

  it("stays small when a shared file nests actions without end", () => {
    const many = Array.from({ length: 6 }, (_, level) => action(`a${level}`, Array.from({ length: 50 }, () => run(`a${level + 1}`))));
    const started = performance.now();
    expect(flat(many).steps.length).toBeLessThan(10_500);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("asks before a prompt for the assistant, and again when it changes", () => {
    const prompt = (text: string): Step[] => [{ kind: "assistant", prompt: text }];
    expect([needsApproval(prompt("a")), needsApproval([{ kind: "app", command: "recompile" }])]).toEqual([true, false]);
    expect(fingerprint(prompt("a"), "linux")).not.toBe(fingerprint(prompt("b"), "linux"));
    expect(assistantUsesDocumentVariables(prompt("Shorten: ${SELECTION}"))).toBe(true);
    expect(assistantUsesDocumentVariables(prompt("Review ${OPEN_FILE}"))).toBe(true);
    expect(assistantUsesDocumentVariables(prompt("Check ${FILES:*.tex}"))).toBe(true);
    expect(assistantUsesDocumentVariables(prompt("Summarize ${TM_SELECTED_TEXT}"))).toBe(true);
    expect(assistantUsesDocumentVariables(prompt("Today is ${CURRENT_DATE}"))).toBe(false);
    expect(assistantUsesDocumentVariables(prompt("Fix ${1:it}"))).toBe(false);
  });

  it("asks again when anything that runs changes, also on one system only", () => {
    const steps: Step[] = [programStep("a", { other: { linux: "b" } }), { kind: "app", command: "recompile" }];
    const before = fingerprint(steps, "windows");
    expect(fingerprint([programStep("a", { other: { linux: "c" } })], "windows")).toBe(before);
    expect(fingerprint([programStep("a", { other: { linux: "c" } })], "linux")).not.toBe(fingerprint(steps, "linux"));
    for (const change of [{ command: "a2" }, { folder: "build" as const }, { input: "file" as const }, { output: "file" as const, outputFile: "x" }]) {
      expect(fingerprint([{ ...programStep("a"), ...change }], "windows")).not.toBe(before);
    }
  });

  it("knows what an action asks for and whether it needs a selection", () => {
    expect(questionsOf([programStep("a ${1:x}", { other: { linux: "a" } })], "linux")).toEqual([]);
    expect(needsSelection([programStep("a", { input: "selection" })], "linux")).toBe(true);
    expect(needsSelection([{ kind: "assistant", prompt: "${TM_SELECTED_TEXT}" }], "linux")).toBe(true);
    expect(needsSelection([programStep("a ${LINE}")], "linux")).toBe(false);
  });
});

describe("output links", () => {
  it("finds a file and line in common formats", () => {
    const found = (text: string) => outputLinks(text).map(({ path, line }) => `${path}@${line}`);
    expect(found("main.tex:19:15: Non-breaking space")).toEqual(["main.tex@19"]);
    expect(found("./sections/a.tex:3: error")).toEqual(["./sections/a.tex@3"]);
    expect(found("  --> C:\\thesis\\main.typ:4:1")).toEqual(["C:\\thesis\\main.typ@4"]);
    expect(found('  File "scripts/plots.py", line 12, in <module>')).toEqual(["scripts/plots.py@12"]);
    expect(found("at 12:30 see https://example.org:8080 and v1.2:3")).toEqual([]);
  });

  it("finds a file whose name has spaces, and no more than its name", () => {
    const files = new Set(["chapters/one two.tex", "two.tex", "main.tex"]);
    const found = (text: string) => resolvedLinks(text, (path) => (files.has(path) ? path : null)).map(({ path, line, from, to }) => [path, line, text.slice(from, to)]);
    expect(found("chapters/one two.tex:9:76:26:Double space")).toEqual([["chapters/one two.tex", 9, "chapters/one two.tex:9:76"]]);
    expect(found("Warning in chapters/one two.tex:3, see main.tex:5")).toEqual([["chapters/one two.tex", 3, "chapters/one two.tex:3"], ["main.tex", 5, "main.tex:5"]]);
    expect(found("other two.tex:3 gone.tex:4")).toEqual([["two.tex", 3, "two.tex:3"]]);
  });

  it("opens only files in the project", () => {
    const files = new Set(["main.tex", "sections/a.tex"]);
    expect(projectPath("C:\\Thesis\\Main.tex".replace("Main", "main"), "c:/thesis", "", files)).toBe("main.tex");
    expect(projectPath("a.tex", "/t", "sections", files)).toBe("sections/a.tex");
    const typst = (folder: string) => resolvedLinks(`  ┌─ \\\\?\\C:\\${folder}\\main.tex:4:1`, (path) => projectPath(path, `C:/${folder}`, "", files)).map(({ path, line }) => [path, line]);
    expect(typst("thesis")).toEqual([["main.tex", 4]]);
    expect(typst("my thesis")).toEqual([["main.tex", 4]]);
    expect(projectPath("/etc/passwd.conf", "/t", "", files)).toBeNull();
  });
});
