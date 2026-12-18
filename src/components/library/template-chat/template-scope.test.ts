import { describe, expect, it, vi } from "vitest";
import type { AiToolsetContribution } from "@oleafly/registry";
import { useComposerDrafts } from "@/store/composer-drafts";
import { templatePrompt, templateContext } from "./template-prompt";
import { createTemplateScope, otherToolNames, TEMPLATE_ENGINE, TEMPLATE_FEATURES } from "./template-scope";
import { forgetTemplateDrafts, templateDraftId, templateScopeKey } from "./template-session";
import { SET_TEMPLATE, TEMPLATE_TOOL_NAMES } from "./template-tools";

const SOURCE = "#set page(columns: 2)\n= Title";

describe("the template chat session", () => {
  it("keys the chat and its message box by the session", () => {
    expect(templateScopeKey("s1")).toBe("template:s1");
    expect(templateDraftId("s1")).toBe("template:s1:builtin");
  });

  it("forgets the session's drafts and leaves other drafts alone", () => {
    const drafts = useComposerDrafts.getState();
    drafts.setText(templateDraftId("s1"), "Make a template");
    drafts.setText(`${templateDraftId("s1")}:chat_1`, "Add a logo");
    drafts.setText(`${templateDraftId("s1")}x`, "Other session");
    drafts.setText(templateDraftId("s2"), "Keep me");
    forgetTemplateDrafts("s1");
    const left = useComposerDrafts.getState().drafts;
    expect(Object.keys(left)).not.toContain(templateDraftId("s1"));
    expect(Object.keys(left)).not.toContain(`${templateDraftId("s1")}:chat_1`);
    expect(left[`${templateDraftId("s1")}x`]?.text).toBe("Other session");
    expect(left[templateDraftId("s2")]?.text).toBe("Keep me");
  });
});

describe("the template chat prompt", () => {
  it("says there is no draft yet", () => {
    expect(templateContext({ versions: 0, shown: null })).toBe("### Drafts\nNo draft yet.");
  });

  it("describes the version the person is looking at, with its source as data", () => {
    const context = templateContext({
      versions: 3,
      shown: {
        number: 2,
        compiled: false,
        template: { slug: "paper", name: "Paper", description: "", engine: "typst", mainDoc: "main.typ", source: SOURCE },
      },
    });
    expect(context).toContain('version 2, "Paper", in Typst. It did not compile.');
    expect(context).toContain("Drafts so far: 3.");
    expect(context).toContain(`<source>\n${SOURCE}\n</source>`);
    expect(context).not.toContain("continues");
  });

  it("cuts a very long source and says so, and names Markdown and LaTeX drafts", () => {
    const long = "x".repeat(70_000);
    const markdown = templateContext({
      versions: 1,
      shown: {
        number: 1,
        compiled: null,
        template: { slug: "notes", name: "Notes", description: "", engine: "markdown", mainDoc: "main.md", source: long },
      },
    });
    expect(markdown).toContain("in Markdown. Markdown, so it has no preview.");
    expect(markdown).toContain("The source continues past this point.");
    expect(markdown.length).toBeLessThan(61_000);
    const latex = templateContext({
      versions: 1,
      shown: {
        number: 1,
        compiled: true,
        template: { slug: "a", name: "A", description: "", engine: "xetex", mainDoc: "main.tex", source: "x" },
      },
    });
    expect(latex).toContain("in LaTeX. It compiled.");
  });

  it("asks for drafts through set_template, suggestions after a good draft and a question for open decisions", () => {
    const prompt = templatePrompt({ tools: ["set_template", "suggest_changes"], context: "### Drafts\nNo draft yet.", custom: "\nBe brief." });
    expect(prompt).toContain("Available tools for this run: set_template, suggest_changes.");
    expect(prompt).toContain("Deliver every draft through set_template");
    expect(prompt).toContain("Never paste the whole source into the chat");
    expect(prompt).toContain("call suggest_changes with 3 to 5 short next steps");
    expect(prompt).toContain("call ask_choice");
    expect(prompt).toContain("Try at most twice");
    expect(prompt).toContain("### Drafts\nNo draft yet.");
    expect(prompt.endsWith("\nBe brief.")).toBe(true);
    expect(templatePrompt({ tools: [], context: "", custom: "" })).toContain("Available tools for this run: none.");
  });
});

describe("the template chat scope", () => {
  const toolset = (tools: Record<string, object>): AiToolsetContribution => ({
    id: "project-tools",
    mode: "chat",
    create: () => tools,
  });

  it("excludes every other tool the assistant has, and keeps its own", async () => {
    const asked: unknown[] = [];
    const names = otherToolNames(
      [
        {
          id: "inert",
          mode: "chat",
          create: (opts: { confirm: () => Promise<boolean>; onImage: (url: string) => void; runId: () => string | null }) => {
            opts.onImage("data:image/png;base64,");
            asked.push(opts.runId(), opts.confirm());
            return { show_location: {} };
          },
        },
        toolset({ read_file: {}, write_file: {}, compile: {} }),
        { id: "plan-only", mode: "plan", create: () => ({ plan_tool: {} }) },
        toolset({ [SET_TEMPLATE]: {} }),
      ],
      "scratch",
    );
    expect(names).toEqual(expect.arrayContaining(["read_file", "write_file", "compile", "list_research_roots", "load_skill", "read_skill_file"]));
    expect(names).not.toContain("plan_tool");
    expect(names).toContain("show_location");
    for (const own of TEMPLATE_TOOL_NAMES) expect(names).not.toContain(own);
    expect(asked[0]).toBeNull();
    await expect(asked[1]).resolves.toBe(false);
  });

  it("works in the hidden project with the dialog's own tools, prompt, layout and turn extras", async () => {
    const submit = vi.fn();
    const turnExtras = vi.fn(() => null);
    const layout = { render: vi.fn(() => null) };
    const composer = { placeholder: "Describe the template you want" };
    const scope = createTemplateScope({
      session: "s1",
      projectId: "scratch",
      excluded: ["read_file"],
      host: { submit },
      context: () => "### Drafts\nNo draft yet.",
      composer,
      layout,
      turnExtras,
    });
    expect(scope).toMatchObject({
      key: "template:s1",
      kind: "template",
      projectId: "scratch",
      storageKey: "template:s1",
      projectName: null,
      engine: TEMPLATE_ENGINE,
      engineLoaded: true,
      excludedNames: ["read_file"],
      networkNeedsApproval: true,
      features: TEMPLATE_FEATURES,
      composer,
      layout,
      renderTurnExtras: turnExtras,
    });
    expect(scope.currentProjectId()).toBe("scratch");
    expect(scope.currentTree()).toEqual([]);
    expect(scope.mainDoc()).toBe("main.tex");
    expect(scope.cachedContent("main.tex")).toBeUndefined();
    expect(scope.toolHost?.getProjectId()).toBe("scratch");
    await expect(scope.contextBlock?.("hi")).resolves.toBe("### Drafts\nNo draft yet.");
    const additions = scope.toolAdditions?.({
      projectId: "scratch",
      confirm: async () => false,
      onImage: () => {},
      runId: () => null,
      isActive: () => true,
    });
    expect(Object.keys(additions?.[0].tools ?? {})).toEqual([...TEMPLATE_TOOL_NAMES]);
    expect(scope.systemPrompt?.({ tools: ["set_template"], context: "ctx", goalLine: "", custom: "" })).toContain("ctx");
    expect(() => scope.setRuntime("acp")).not.toThrow();
    expect(Object.values(TEMPLATE_FEATURES).every((on) => !on)).toBe(true);
  });
});
