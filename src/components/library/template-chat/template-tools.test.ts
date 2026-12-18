import { describe, expect, it, vi } from "vitest";
import type { DraftedTemplate } from "@/features/template-generate";
import type { ToolEntry } from "@/store/chats";
import {
  ASK_CHOICE,
  choiceOf,
  createTemplateTools,
  type DraftOutcome,
  SET_TEMPLATE,
  SUGGEST_CHANGES,
  suggestionsOf,
  TEMPLATE_TOOL_NAMES,
  turnOffers,
} from "./template-tools";

function tools(outcome: DraftOutcome | null = { version: 1, compiled: true, log: "ok" }) {
  const submit = vi.fn(async (_draft: DraftedTemplate) => outcome);
  const set = createTemplateTools({ submit });
  const run = (name: string, input: unknown) => {
    const execute = set.tools[name].execute;
    if (!execute) throw new Error(`${name} has no execute`);
    return execute(input);
  };
  return { set, submit, run };
}

function call(name: string, output: unknown, status: ToolEntry["status"] = "done"): ToolEntry {
  return { id: `${name}-${status}`, name, status, output: JSON.stringify(output) };
}

describe("template tools", () => {
  it("offers exactly the three dialog tools, each with a schema", () => {
    const { set } = tools();
    expect(Object.keys(set.tools)).toEqual([...TEMPLATE_TOOL_NAMES]);
    expect(set.id).toBe("template");
    for (const name of TEMPLATE_TOOL_NAMES) {
      expect(set.tools[name].description).toBeTruthy();
      expect(set.tools[name].inputSchema).toMatchObject({ type: "object" });
    }
  });

  it("refuses a draft without a name, a known engine or a source, and never compiles it", async () => {
    const { run, submit } = tools();
    await expect(run(SET_TEMPLATE, { name: " ", engine: "typst", source: "= A" })).resolves.toEqual({ error: "name must not be empty" });
    await expect(run(SET_TEMPLATE, { name: "A", engine: "latex", source: "x" })).resolves.toMatchObject({ error: expect.stringContaining("engine") });
    await expect(run(SET_TEMPLATE, { name: "A", engine: "typst", source: "  " })).resolves.toMatchObject({ error: expect.stringContaining("source") });
    await expect(run(SET_TEMPLATE, { name: "A", engine: "typst", source: 3 })).resolves.toMatchObject({ error: expect.stringContaining("source") });
    await expect(run(SET_TEMPLATE, { name: "A", engine: "typst", source: "x".repeat(400_001) })).resolves.toEqual({ error: "source is too long" });
    await expect(run(SET_TEMPLATE, null)).resolves.toEqual({ error: "name must not be empty" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("hands a draft to the dialog and tells the model whether it compiled", async () => {
    const compiled = tools({ version: 2, compiled: true, log: "warning: unused" });
    await expect(
      compiled.run(SET_TEMPLATE, { name: " Paper ", engine: "typst", source: "= A", description: " For a workshop " }),
    ).resolves.toEqual({ success: true, version: 2, compiled: true, log: "warning: unused" });
    expect(compiled.submit).toHaveBeenCalledWith({ name: "Paper", engine: "typst", source: "= A", description: "For a workshop" });

    const failed = tools({ version: 3, compiled: false, log: "main.typ:1:1: error: unknown variable" });
    await expect(failed.run(SET_TEMPLATE, { name: "Paper", engine: "typst", source: "#foo" })).resolves.toMatchObject({
      success: false,
      version: 3,
      compiled: false,
      log: "main.typ:1:1: error: unknown variable",
      hint: expect.stringContaining("set_template"),
    });

    const markdown = tools({ version: 1, compiled: null, log: "" });
    await expect(markdown.run(SET_TEMPLATE, { name: "Notes", engine: "markdown", source: "# N" })).resolves.toMatchObject({
      success: true,
      version: 1,
      skipped: true,
    });
  });

  it("tells the model when the dialog was closed before the draft arrived", async () => {
    const { run } = tools(null);
    await expect(run(SET_TEMPLATE, { name: "A", engine: "xetex", source: "x" })).resolves.toEqual({
      error: "The dialog was closed, so this draft was dropped.",
    });
  });

  it("shows suggestions at once and returns them, or refuses an empty list", async () => {
    const { run } = tools();
    await expect(run(SUGGEST_CHANGES, { suggestions: ["Add a table of contents", " ", "Add a table of contents"] })).resolves.toMatchObject({
      success: true,
      status: "shown",
      suggestions: ["Add a table of contents"],
    });
    await expect(run(SUGGEST_CHANGES, { suggestions: [] })).resolves.toMatchObject({ error: expect.any(String) });
    await expect(run(SUGGEST_CHANGES, { suggestions: "Add a title" })).resolves.toMatchObject({ error: expect.any(String) });
  });

  it("shows a question at once and returns it, or refuses one with too few options", async () => {
    const { run } = tools();
    await expect(
      run(ASK_CHOICE, {
        question: "One column or two?",
        options: [{ label: "One" }, { label: "Two", detail: "Common for workshops" }],
        allow_other: true,
      }),
    ).resolves.toMatchObject({
      success: true,
      status: "shown",
      question: "One column or two?",
      options: [{ label: "One" }, { label: "Two", detail: "Common for workshops" }],
      allow_other: true,
    });
    await expect(run(ASK_CHOICE, { question: "Which?", options: [{ label: "Only" }] })).resolves.toMatchObject({ error: expect.any(String) });
    await expect(run(ASK_CHOICE, { options: [{ label: "A" }, { label: "B" }] })).resolves.toMatchObject({ error: expect.any(String) });
  });
});

describe("reading what a reply offers", () => {
  it("keeps up to five short, distinct suggestions", () => {
    const long = "x".repeat(200);
    expect(suggestionsOf({ suggestions: ["a", "b", "c", "d", "e", "f", 7, long] })).toEqual(["a", "b", "c", "d", "e"]);
    expect(suggestionsOf({ suggestions: [long] })).toEqual(["x".repeat(160)]);
    expect(suggestionsOf({})).toEqual([]);
    expect(suggestionsOf([])).toEqual([]);
  });

  it("accepts options as text or as labels with details, up to six", () => {
    expect(choiceOf({ question: "Size?", options: ["A4", { label: "Letter", detail: "US" }, { detail: "no label" }] })).toEqual({
      question: "Size?",
      options: [{ label: "A4" }, { label: "Letter", detail: "US" }],
      allowOther: false,
    });
    const many = Array.from({ length: 9 }, (_, index) => `Option ${index}`);
    expect(choiceOf({ question: "Pick", options: many })?.options).toHaveLength(6);
    expect(choiceOf({ question: "Pick", options: "A, B" })).toBeNull();
  });

  it("takes the last settled draft, suggestions and question of a turn", () => {
    const offers = turnOffers({
      toolCalls: [
        call(SET_TEMPLATE, { success: true, version: 1, compiled: true, log: "" }),
        call(SET_TEMPLATE, { success: false, version: 2, compiled: false, log: "error: x" }, "error"),
        call(SET_TEMPLATE, { version: 3 }, "running"),
        call(SUGGEST_CHANGES, { suggestions: ["Old"] }),
        call(SUGGEST_CHANGES, { suggestions: ["Add a logo"] }),
        call(ASK_CHOICE, { question: "Serif?", options: ["Yes", "No"], allow_other: true }),
        { id: "other", name: "web_search", status: "done", output: "{}" },
      ],
    });
    expect(offers).toEqual({
      draft: { version: 2, compiled: false, log: "error: x" },
      suggestions: ["Add a logo"],
      choice: { question: "Serif?", options: [{ label: "Yes" }, { label: "No" }], allowOther: true },
    });
  });

  it("finds nothing in a turn without the dialog tools, or with unreadable output", () => {
    expect(turnOffers({})).toEqual({ draft: null, suggestions: [], choice: null });
    expect(
      turnOffers({
        toolCalls: [
          { id: "a", name: SET_TEMPLATE, status: "done", output: "not json" },
          { id: "b", name: SUGGEST_CHANGES, status: "done" },
          { id: "c", name: ASK_CHOICE, status: "done", output: "[]" },
        ],
      }),
    ).toEqual({ draft: null, suggestions: [], choice: null });
    expect(turnOffers({ toolCalls: [call(SET_TEMPLATE, { version: 4, compiled: "yes", log: 5 })] }).draft).toEqual({
      version: 4,
      compiled: null,
      log: "",
    });
  });
});
