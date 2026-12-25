import type { ToolSet } from "@/lib/chat-types";

export const COMPILE_ERRORS_CONTEXT = "compileErrors";

export type AssistantProfile = "full" | "local" | "compile-fix";

export function assistantProfile(local: boolean, contextKinds: readonly string[]): AssistantProfile {
  if (contextKinds.includes(COMPILE_ERRORS_CONTEXT)) return "compile-fix";
  return local ? "local" : "full";
}

export const COMPILE_FIX_TOOLS: readonly string[] = ["read_file", "replace_in_file", "write_file", "compile", "get_log"];

export type ToolGroupId = "delegation" | "literature" | "researchFolders" | "figures" | "overleaf";

interface ToolGroup {
  readonly id: ToolGroupId;
  readonly name: string;
  readonly tools: readonly string[];
  readonly asks: readonly RegExp[];
}

const TOOL_GROUPS: readonly ToolGroup[] = [
  {
    id: "delegation",
    name: "agent delegation",
    tools: ["spawn_agent", "send_message", "followup_task", "wait_agent", "interrupt_agent", "list_agents", "close_agent"],
    asks: [/\b(?:sub-?agents?|agents?|delegat\w*|parallel\w*|spawn\w*)\b/i],
  },
  {
    id: "literature",
    name: "literature and citation search",
    tools: ["literature_search", "verify_citation", "project_library_search"],
    asks: [
      /\b(?:papers?|literature|journals?|articles?|survey|library)\b/i,
      /\b(?:cite[sd]?|citing|citations?|references?|sources?|bib\w*)\b/i,
      /\b(?:doi|arxiv|pubmed|openalex|crossref|scholar|zotero)\b/i,
      /\b(?:related|prior) work\b/i,
    ],
  },
  {
    id: "researchFolders",
    name: "linked research folders",
    tools: ["list_research_roots", "list_research_root_files", "read_research_root_file"],
    asks: [/\b(?:research folders?|linked folders?|folders?|data(?:sets?)?|csv|analysis|notebooks?)\b/i],
  },
  {
    id: "figures",
    name: "figure drawing",
    tools: ["preview_figure", "insert_figure", "load_image"],
    asks: [
      /\b(?:figures?|diagrams?|plots?|charts?|graphs?|schematics?)\b/i,
      /\b(?:images?|pictures?|photos?|tikz|pgfplots)\b/i,
      /\b(?:draw|illustrat|sketch|visuali[sz])\w*/i,
    ],
  },
  {
    id: "overleaf",
    name: "Overleaf",
    tools: ["open_overleaf_live", "import_overleaf_projects", "list_overleaf_projects"],
    asks: [/overleaf/i],
  },
];

const NEVER_LOCAL: readonly string[] = ["toggle_theme"];

export interface ToolIntent {
  readonly text: string;
  readonly usedTools: readonly string[];
  readonly overleafLinked: boolean;
  readonly delegationMentioned: boolean;
  readonly skillRequested: boolean;
}

function groupAsked(group: ToolGroup, intent: ToolIntent): boolean {
  if (intent.skillRequested) return true;
  if (group.id === "overleaf" && intent.overleafLinked) return true;
  if (group.id === "delegation" && intent.delegationMentioned) return true;
  if (group.tools.some((tool) => intent.usedTools.includes(tool) || intent.text.includes(tool))) return true;
  return group.asks.some((ask) => ask.test(intent.text));
}

function withoutNames(tools: ToolSet, names: ReadonlySet<string>): ToolSet {
  return Object.fromEntries(Object.entries(tools).filter(([name]) => !names.has(name)));
}

export function leftOutToolGroups(toolNames: readonly string[], intent: ToolIntent): ToolGroupId[] {
  return TOOL_GROUPS.filter(
    (group) => group.tools.some((tool) => toolNames.includes(tool)) && !groupAsked(group, intent),
  ).map((group) => group.id);
}

const REPORT =
  "Make no more tool calls. Reply to the user now: say what you changed, list the errors or the reason the compile reported, and offer to fix them next.";

export const COMPILED_ONCE = {
  success: false,
  error: `Not run: this fix has already compiled once. ${REPORT}`,
};

const COMPILED =
  "The document compiled. Make no more tool calls. Reply to the user in one or two sentences with what you changed.";

const COMPILE_ONCE_DESCRIPTION =
  "Compile the document once, after your edits, to confirm the fix. Returns `success`, the first errors that remain with `more_errors` counting the rest, `reason` when the build could not run, and `next_step`, which says how to finish.";

const REPORTED_ERRORS = 8;

function slimError(error: unknown): unknown {
  if (error === null || typeof error !== "object") return error;
  const { file, line, column, end_column, message, source_line } = error as Record<string, unknown>;
  return { file, line, column, end_column, message, source_line };
}

function oneCompileResult(result: unknown): unknown {
  if (result === null || typeof result !== "object") return result;
  const kept = Object.fromEntries(
    Object.entries(result).filter(([key]) => key !== "log_tail" && key !== "diagnostics" && key !== "errors"),
  );
  const errors = (result as { errors?: unknown }).errors;
  const listed = Array.isArray(errors)
    ? {
        errors: errors.slice(0, REPORTED_ERRORS).map((error) => slimError(error)),
        ...(errors.length > REPORTED_ERRORS ? { more_errors: errors.length - REPORTED_ERRORS } : {}),
      }
    : {};
  const compiled = (result as { success?: unknown }).success === true;
  return { ...kept, ...listed, next_step: compiled ? COMPILED : `That was the one compile for this fix. ${REPORT}` };
}

function compileOnce(tools: ToolSet): ToolSet {
  let compiled = false;
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const execute = tool.execute;
      if (!execute) return [name, tool];
      if (name === "compile") {
        const once = async (input: unknown) => {
          if (compiled) return COMPILED_ONCE;
          compiled = true;
          return oneCompileResult(await execute(input));
        };
        return [name, { ...tool, description: COMPILE_ONCE_DESCRIPTION, execute: once }];
      }
      const guarded = async (input: unknown) => (compiled ? COMPILED_ONCE : execute(input));
      return [name, { ...tool, execute: guarded }];
    }),
  );
}

export function profileTools(tools: ToolSet, profile: AssistantProfile, intent: ToolIntent): ToolSet {
  if (profile === "full") return tools;
  if (profile === "compile-fix") {
    return compileOnce(Object.fromEntries(Object.entries(tools).filter(([name]) => COMPILE_FIX_TOOLS.includes(name))));
  }
  const left = new Set(leftOutToolGroups(Object.keys(tools), intent));
  const dropped = new Set([
    ...NEVER_LOCAL,
    ...TOOL_GROUPS.filter((group) => left.has(group.id)).flatMap((group) => group.tools),
  ]);
  return withoutNames(tools, dropped);
}

export function leftOutToolsLine(groups: readonly ToolGroupId[]): string {
  if (groups.length === 0) return "";
  const names = TOOL_GROUPS.filter((group) => groups.includes(group.id)).map((group) => group.name);
  return `These tools are not loaded for this turn, to keep the request small for a local model: ${names.join(", ")}. If the user asks for one of them, say it is not loaded and ask them to name it in their next message.`;
}

export interface CompileFixPromptInput {
  readonly projectName: string | null;
  readonly mainDocument: string;
  readonly engineLabel: string;
  readonly sourceVocabulary: string;
}

export function compileFixSystemPrompt(input: CompileFixPromptInput): string {
  const project = input.projectName ? `the project "${input.projectName}"` : "this project";
  return `You are Oleafly AI. The user wants the compile errors in ${project} fixed. Main document: ${input.mainDocument}. The document engine is ${input.engineLabel}. Use only valid ${input.sourceVocabulary} source rules.
The user's message lists each error with the source lines around it. Lines start with their line number, and ">" marks the line the error points at.
1. Fix each error with the smallest change that makes the document compile. Do not reword, restructure or reformat anything else.
2. Use replace_in_file with text copied exactly from those source lines, without the line numbers, and with one backslash wherever the file has one. Use read_file only when the lines shown are not enough. Never rewrite a whole file.
3. When the edits are in, call compile once.
4. Then stop. If it compiled, say in one or two sentences what you changed. If errors remain, list them, say what you tried, and offer to fix them next. Do not compile again.`;
}
