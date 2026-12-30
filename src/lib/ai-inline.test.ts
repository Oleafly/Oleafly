import { describe, it, expect, vi, beforeEach } from "vitest";

const { streamText } = vi.hoisted(() => ({ streamText: vi.fn() }));
vi.mock("@/lib/agent-backend", () => ({ streamText }));

import editor from "@/i18n/locales/en/editor.json" with { type: "json" };
import { instructionBlock, referenceQuery, runInlineCompletion } from "./ai-inline";
import { LATEX_ENGINE } from "./document-engine";

type StreamArgs = {
  user: string;
  system: string;
  signal?: AbortSignal;
  onToken?: (full: string) => void;
  onStop?: (reason: string | null) => void;
};

beforeEach(() => {
  streamText.mockReset();
});

describe("runInlineCompletion", () => {
  it("streams tokens and resolves to the concatenated text", async () => {
    streamText.mockImplementation(async (args: StreamArgs) => {
      args.onToken?.("Better ");
      args.onToken?.("Better sentence.");
      return "Better sentence.";
    });

    const seen: string[] = [];
    const out = await runInlineCompletion({
      instruction: "improve",
      selection: "bad sentence",
      onToken: (full) => seen.push(full),
    });

    expect(out).toBe("Better sentence.");
    expect(seen).toEqual(["Better ", "Better sentence."]);
  });

  it("strips a wrapping code fence if the model adds one", async () => {
    streamText.mockResolvedValue("```\n\\textbf{hi}\n```");
    const out = await runInlineCompletion({ instruction: "x", selection: "hi" });
    expect(out).toBe("\\textbf{hi}");
  });

  it.each([
    ["```\n\\textbf{hi}\n```", "\\textbf{hi}"],
    ["```latex\n\\textbf{hi}\n```", "\\textbf{hi}"],
    ["```tex\nline one\nline two\n```", "line one\nline two"],
    ["  ```typst\n#emph[hi]\n```  ", "#emph[hi]"],
    ["```js const x = 1```", "const x = 1"],
    ["```\n```", ""],
    ["``````", ""],
    ["```", "```"],
    ["`````", "`````"],
    ["Here you go:\n```\nx\n```", "Here you go:\n```\nx\n```"],
    ["no fence at all", "no fence at all"],
    ["  \\item indented\n\n", "\\item indented"],
  ])("unwraps %j to %j", async (raw, expected) => {
    streamText.mockResolvedValue(raw);
    const out = await runInlineCompletion({ instruction: "x", selection: "hi" });
    expect(out).toBe(expected);
  });

  it("refuses a revision that stopped at the model's limit, because accepting it would cut the text", async () => {
    streamText.mockImplementation(async (args: StreamArgs) => {
      args.onStop?.("length");
      return "the first half";
    });
    await expect(runInlineCompletion({ instruction: "x", selection: "y" })).rejects.toThrow(editor.inlineAi.cutOff);
  });

  it("passes the instruction, selection and context into the prompt", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({
      instruction: "Make it concise",
      selection: "the selected text",
      context: { before: "before ctx", after: "after ctx" },
      engine: LATEX_ENGINE,
    });

    const { user, system } = streamText.mock.calls[0][0] as StreamArgs;
    expect(user).toContain("Make it concise");
    expect(user).toContain("the selected text");
    expect(user).toContain("before ctx");
    expect(user).toContain("after ctx");
    expect(user.endsWith("Instruction: Make it concise")).toBe(true);
    expect(system).toMatch(/LaTeX/);
  });

  describe("with a model on this computer", () => {
    const localPrompt = async (selection: string, after: string) => {
      streamText.mockResolvedValue("");
      await runInlineCompletion({
        instruction: "Make it concise",
        selection,
        context: { before: "before ctx", after },
        local: true,
      });
      return (streamText.mock.calls[0][0] as StreamArgs).user;
    };

    it("leaves out the text after the selection, which a small model writes again, and asks for the selection only", async () => {
      const user = await localPrompt("The selected sentence.", " The next sentence.");
      expect(user).toContain("before ctx");
      expect(user).not.toContain("The next sentence.");
      expect(user).toMatch(/\n\nInstruction: Make it concise\n\nReply with [^\n]*do not repeat it\.$/u);
    });

    it.each([
      ["a line that wraps", "removes about half of the", "\nerrors in the data."],
      ["a line that wraps with an indent", "in Berlin,", "\r\n  and in Munich."],
      ["part of a line", "easier to use", " and removes half"],
      ["a word", "cheap", " (and small) model"],
      ["a line in a script without capitals", "我们使用", "\n票务数据。"],
    ])("says that the sentence goes on after %s", async (_name, selection, after) => {
      expect(await localPrompt(selection, after)).toMatch(/middle of a sentence\. [^\n]+$/u);
    });

    it.each([
      ["a finished sentence", "It works.", "\nThe next one starts here."],
      ["a paragraph without a full stop", "It works", "\n\nThe next paragraph."],
      ["an unfinished line above a new sentence", "The effect is", "\nWe discuss the limits below."],
      ["a list item", "- Water the plants", "\n- Feed the plants"],
      ["a numbered item", "1. Water the plants", "\n2. Feed the plants"],
      ["a command on the next line", "Water the plants", "\n\\end{itemize}"],
      ["the end of the file", "It works", "\n"],
    ])("does not say so after %s", async (_name, selection, after) => {
      expect(await localPrompt(selection, after)).not.toContain("middle of a sentence");
    });
  });

  it("tells a LaTeX edit to keep \\cite, \\ref and \\label keys", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({ instruction: "x", selection: "y", engine: LATEX_ENGINE });

    const { system } = streamText.mock.calls[0][0] as StreamArgs;
    expect(system).toContain(String.raw`Keep every \cite, \ref and \label command and its key unchanged.`);
  });

  it("tells a Typst edit to keep @key references, #cite calls and labels", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({
      instruction: "x",
      selection: "y",
      engine: {
        ...LATEX_ENGINE,
        id: "typst",
        label: "Typst",
        capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "typst" },
      },
    });

    const { system } = streamText.mock.calls[0][0] as StreamArgs;
    expect(system).toContain("Preserve valid Typst markup and scripting syntax.");
    expect(system).toContain("Keep every @key reference, #cite call and <label> unchanged.");
    expect(system).not.toContain("LaTeX");
    expect(system).not.toContain(String.raw`\cite`);
  });

  it("tells a Markdown edit to keep Pandoc citations", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({
      instruction: "x",
      selection: "y",
      engine: {
        ...LATEX_ENGINE,
        id: "markdown",
        label: "Markdown",
        capabilities: { ...LATEX_ENGINE.capabilities, formatting_profile: "markdown" },
      },
    });

    const { system } = streamText.mock.calls[0][0] as StreamArgs;
    expect(system).toContain("Keep every [@key] citation unchanged.");
  });

  it("adds no citation syntax when the engine is unknown", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({ instruction: "x", selection: "y" });

    const { system } = streamText.mock.calls[0][0] as StreamArgs;
    expect(system).not.toContain("@key");
    expect(system).not.toContain(String.raw`\cite`);
  });

  it("forwards the abort signal so an inline edit can be cancelled", async () => {
    streamText.mockResolvedValue("");
    const controller = new AbortController();
    await runInlineCompletion({
      instruction: "x",
      selection: "y",
      signal: controller.signal,
    });
    expect((streamText.mock.calls[0][0] as StreamArgs).signal).toBe(controller.signal);
  });

  it("labels the typed request as the instruction", () => {
    expect(instructionBlock("  Shorten ")).toBe("Instruction: Shorten");
  });

  it("refines the last revision and sends the chosen model and effort", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({
      instruction: "Shorter",
      selection: "the original",
      previous: "the first rewrite",
      model: { provider_id: "ollama", model_id: "qwen3:8b" },
      effort: "low",
    });

    const args = streamText.mock.calls[0][0] as StreamArgs & { model?: unknown; effort?: unknown };
    expect(args.user).toContain("Selected text to edit:\nthe original");
    expect(args.user).toContain("Your last revision of the selected text:\nthe first rewrite\n\nRevise your last revision.");
    expect(args.user.indexOf("Your last revision")).toBeLessThan(args.user.indexOf("Instruction: Shorter"));
    expect(args.model).toEqual({ provider_id: "ollama", model_id: "qwen3:8b" });
    expect(args.effort).toBe("low");
  });

  it("follows the custom instructions from Settings without letting them change the output rules", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({ instruction: "x", selection: "y", preferences: "  Always write in British English. " });

    const { system, user } = streamText.mock.calls[0][0] as StreamArgs;
    expect(system).toMatch(/^You edit a fragment/u);
    expect(system).toContain("Return ONLY the replacement for the selected text.");
    expect(system).toContain("<<<USER_PREFERENCES\nAlways write in British English.\nUSER_PREFERENCES");
    expect(system.indexOf("USER_PREFERENCES")).toBeGreaterThan(system.indexOf("Return ONLY"));
    expect(user).not.toContain("British English");
  });

  it("leaves the system prompt alone without custom instructions", async () => {
    streamText.mockResolvedValue("");
    await runInlineCompletion({ instruction: "x", selection: "y", preferences: "   " });

    const { system } = streamText.mock.calls[0][0] as StreamArgs;
    expect(system).not.toContain("USER_PREFERENCES");
  });
});

describe("referenceQuery", () => {
  it("asks for keywords and keeps only the first clean line", async () => {
    streamText.mockResolvedValue('```\n"build time variability median benchmarking"\nextra line\n```');
    const query = await referenceQuery({ selection: "We timed each compile five times." });
    expect(query).toBe("build time variability median benchmarking");
    const args = streamText.mock.calls[0][0] as StreamArgs & { timeoutMs?: number };
    expect(args.system).toContain("search query");
    expect(args.user).toBe("Passage:\nWe timed each compile five times.");
    expect(args.timeoutMs).toBeGreaterThan(0);
  });
});
