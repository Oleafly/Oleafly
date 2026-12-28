import type { ToolSet } from "@/lib/chat-types";
import { distillCompileLog } from "@/lib/compile-log-distill";

export const COMPILE_ERRORS_CONTEXT = "compileErrors";

export type AssistantProfile = "full" | "local" | "compile-fix";

export interface ProfileOptions {
  readonly text?: string;
  readonly hasLiveCompileErrors?: boolean;
  readonly planGated?: boolean;
  readonly chatOnly?: boolean;
  readonly canCompileFix?: boolean;
  readonly skillRequested?: boolean;
  readonly delegationMentioned?: boolean;
  readonly hasAttachments?: boolean;
  readonly priorWasCompileFix?: boolean;
}

const PASTED_ERROR_PATTERNS: readonly RegExp[] = [
  /^!\s+\S/m,
  /^l\.\d+\s/m,
  /(?:^|[\s(`"'])[^\s():]+\.(?:tex|typ|md|bib|cls|sty):\d+(?::\d+)?:/im,
  /\b(?:Undefined control sequence|Missing \$ inserted|Missing \} inserted|Missing \{ inserted|Runaway argument|Emergency stop|LaTeX Error:|Fatal error occurred|unclosed delimiter|unknown variable:|expected semicolon|Pandoc failed)\b/i,
];

const READ_ONLY_OR_QUESTION_PATTERNS: readonly RegExp[] = [
  /\b(?:explain\b|why\b|what does\b|what is\b|what are\b|meaning of\b|tell me\b|don't edit|do not edit|without editing|don't change|do not change|only explain|just explain)\b/i,
];

const BROAD_AUTHORING_PATTERNS: readonly RegExp[] = [
  /\b(?:write a|draft|add (?:a |an |the )?(?:\w+\s+){0,2}(?:section|subsection|paragraph|chapter|table|figure|bibliography|reference|abstract|conclusion|equation|appendix)|summariz\w*|translat\w*|paraphras\w*|rewrite|reword|expand|shorten|tighten|proofread|format\b|reformat\b|refactor\b|polish\b|review\b|create (?:a )?file|delete|rename)\b/i,
  /\b(?:and also|also\s+(?:add|write|create|draft|insert|update|check|review|format|improve|polish|explain|summarize))\b/i,
  /\b(?:draw|sketch|illustrat\w*|generate)\b.*\b(?:figures?|diagrams?|plots?|charts?|graphs?|schematics?|tikz)\b/i,
  /\b(?:search|find|look up|verify|check)\b.*\b(?:papers?|literature|citations?|references?|doi|arxiv|pubmed|crossref|scholar)\b/i,
  /\b(?:sub-?agents?|delegat\w*|spawn\w*|overleaf|zotero|desktop apps?|research tasks?)\b/i,
  /\b(?:run|execute)\b.*\b(?:shell|terminal|bash|git|script|python|command|pytest)\b/i,
];

const EXPLICIT_FIX_VERB = /\b(?:fix|resolve|repair|debug|solve|correct)\b/i;

const EXPLICIT_COMPILE_FIX_PATTERNS: readonly RegExp[] = [
  /\b(?:fix|resolve|repair|debug|solve|correct)\b.*\b(?:compil\w*|build|errors?|latex|typst|tex|syntax|issues?)\b/i,
  /\b(?:compil\w*|build)\s+errors?\b/i,
];

const COMPILE_FOLLOWUP_PATTERN =
  /^(?:(?:yes|ok|okay|sure)(?:[,\s]+|$))?(?:please\s+)?(?:(?:fix|solve|resolve|repair|correct|handle|do)\s+(?:the\s+)?(?:rest|remaining(?:\s+errors?)?|other(?:\s+errors?)?|others|next(?:\s+errors?)?|it|them|that|those)(?:\s+(?:too|as well|next|please|now))?|go ahead|continue|try again|keep going|yes|ok|okay|sure)(?:[,\s]+please)?[.!]?$/i;

export const COMPILE_FIX_TOOLS: readonly string[] = ["read_file", "replace_in_file", "write_file", "compile", "get_log"];

export type ToolGroupId =
  | "delegation"
  | "literature"
  | "researchFolders"
  | "figures"
  | "overleaf";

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

export function isFocusedCompileFixRequest(
  text: string,
  state: { readonly hasLiveCompileErrors: boolean; readonly priorWasCompileFix: boolean },
): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 12_000) return false;
  if (BROAD_AUTHORING_PATTERNS.some((pattern) => pattern.test(trimmed))) return false;
  if (READ_ONLY_OR_QUESTION_PATTERNS.some((pattern) => pattern.test(trimmed))) return false;
  const asksQuestionOnly = /[?？]\s*$/.test(trimmed) && !EXPLICIT_FIX_VERB.test(trimmed);
  if (asksQuestionOnly) return false;
  if (PASTED_ERROR_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  if (!state.hasLiveCompileErrors) return false;
  if (EXPLICIT_COMPILE_FIX_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  return state.priorWasCompileFix && trimmed.length <= 120 && COMPILE_FOLLOWUP_PATTERN.test(trimmed);
}

export function assistantProfile(
  local: boolean,
  contextKinds: readonly string[],
  options?: ProfileOptions,
): AssistantProfile {
  if (options?.chatOnly) return local ? "local" : "full";
  if (contextKinds.includes(COMPILE_ERRORS_CONTEXT)) return "compile-fix";
  if (
    local &&
    options &&
    !options.planGated &&
    options.canCompileFix !== false &&
    !options.skillRequested &&
    !options.delegationMentioned &&
    contextKinds.length === 0 &&
    !options.hasAttachments &&
    isFocusedCompileFixRequest(options.text ?? "", {
      hasLiveCompileErrors: options.hasLiveCompileErrors === true,
      priorWasCompileFix: options.priorWasCompileFix === true,
    })
  ) {
    return "compile-fix";
  }
  return local ? "local" : "full";
}

const NEVER_LOCAL: readonly string[] = ["toggle_theme"];

export interface ToolIntent {
  readonly text: string;
  readonly usedTools: readonly string[];
  readonly overleafLinked: boolean;
  readonly delegationMentioned: boolean;
  readonly skillRequested: boolean;
  readonly vision?: boolean;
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

const LOCAL_COMPILE_DESCRIPTION =
  "Compile the document to PDF and return `success`, remaining `errors`, and `reason` if it could not run. Fix reported errors with targeted edits, then compile to confirm.";

const LOCAL_TOOL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  read_file: "Read a project file (supports 1-based offset/limit, or page for PDFs).",
  write_file: "Overwrite a project file with full content. Prefer replace_in_file for small edits.",
  replace_in_file: "Replace an exact string in a project file. Set replace_all=true for all matches.",
  create_file: "Create a new project file (with optional content) or folder (is_dir=true).",
  delete_file: "Delete a project file or folder.",
  rename_file: "Rename or move a project file or folder.",
  list_files: "List project files.",
  search_project: "Search project files for a text query; returns matching lines.",
  get_log: "Return a distilled excerpt of errors from the last compile log.",
  get_pdf_text: "Extract text from the compiled PDF page by page.",
  project_map: "Return sections, labels, citation keys, included files, and unresolved refs/cites.",
  update_todos: "Replace the session task checklist (pending | in_progress | completed | cancelled).",
  get_todos: "Read the current task checklist.",
  remember_note: "Save a durable project convention or fact across chats.",
  forget_note: "Remove a saved project memory note by id.",
  list_notes: "List saved project memory notes.",
  show_location: "Scroll the editor to a file and 1-based line.",
  set_main_doc: "Change the project's main entry document.",
  run_command: "Run a shell command in the project directory when dedicated tools do not cover it.",
  load_skill: "Load full instructions for an enabled skill id before following it.",
  read_skill_file: "Read a supporting file listed by load_skill.",
};

const REPORTED_ERRORS = 8;
const LOCAL_DIAGNOSTICS = 5;
const LOCAL_COMPILE_LOG_CHARS = 1_500;
const DISTILLED_LOG_CHARS = 2_400;
const BOX_WARNING = /^(?:Overfull|Underfull)\s+\\[vh]box\b/;
const WARNING_INTENT = /\b(?:overfull|underfull|hbox|vbox|warnings?|badbox|bad box|margin|overflow|hyphenat\w*)\b/i;

function slimError(error: unknown, includeHints = false): unknown {
  if (error === null || typeof error !== "object") return error;
  const { file, line, column, end_column, message, source_line, hints } = error as Record<string, unknown>;
  return {
    file,
    line,
    column,
    end_column,
    message,
    source_line,
    ...(includeHints && Array.isArray(hints) && hints.length > 0 ? { hints } : {}),
  };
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

function localCompileResult(result: unknown, keepBoxWarnings: boolean): unknown {
  if (result === null || typeof result !== "object") return result;
  const record = result as Record<string, unknown>;
  const kept = Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== "log_tail" && key !== "diagnostics" && key !== "errors"),
  );
  const rawErrors = record.errors;
  const errors = Array.isArray(rawErrors)
    ? {
        errors: rawErrors.slice(0, REPORTED_ERRORS).map((error) => slimError(error, true)),
        ...(rawErrors.length > REPORTED_ERRORS ? { more_errors: rawErrors.length - REPORTED_ERRORS } : {}),
      }
    : {};
  const rawDiagnostics = record.diagnostics;
  let diagnostics: Record<string, unknown> = {};
  if (Array.isArray(rawDiagnostics)) {
    const actionable = keepBoxWarnings
      ? rawDiagnostics
      : rawDiagnostics.filter((entry) => {
          if (entry === null || typeof entry !== "object") return true;
          const message = (entry as { message?: unknown }).message;
          return typeof message !== "string" || !BOX_WARNING.test(message);
        });
    if (actionable.length > 0) {
      diagnostics = {
        diagnostics: actionable.slice(0, LOCAL_DIAGNOSTICS),
        ...(actionable.length > LOCAL_DIAGNOSTICS
          ? { more_diagnostics: actionable.length - LOCAL_DIAGNOSTICS }
          : {}),
      };
    }
  }
  const compiled = record.success === true;
  const hasStructuredErrors = Array.isArray(rawErrors) && rawErrors.length > 0;
  const rawTail = typeof record.log_tail === "string" ? record.log_tail.trim() : "";
  const logTail =
    !compiled && !hasStructuredErrors && rawTail
      ? { log_tail: distillCompileLog(rawTail, LOCAL_COMPILE_LOG_CHARS, { keepBoxWarnings }) }
      : {};
  return { ...kept, ...errors, ...diagnostics, ...logTail };
}

function distilledLogResult(result: unknown, keepBoxWarnings: boolean): unknown {
  if (result === null || typeof result !== "object") return result;
  const record = result as Record<string, unknown>;
  if (typeof record.log !== "string") return result;
  return { ...record, log: distillCompileLog(record.log, DISTILLED_LOG_CHARS, { keepBoxWarnings }) };
}

function withLocalDescription(name: string, tool: ToolSet[string]): ToolSet[string] {
  const description = LOCAL_TOOL_DESCRIPTIONS[name];
  return description && tool.description ? { ...tool, description } : tool;
}

function compileOnce(tools: ToolSet): ToolSet {
  let compiled = false;
  return Object.fromEntries(
    Object.entries(tools).map(([name, raw]) => {
      const tool = withLocalDescription(name, raw);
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
      if (name === "get_log") {
        const guarded = async (input: unknown) =>
          compiled ? COMPILED_ONCE : distilledLogResult(await execute(input), false);
        return [name, { ...tool, execute: guarded }];
      }
      const guarded = async (input: unknown) => (compiled ? COMPILED_ONCE : execute(input));
      return [name, { ...tool, execute: guarded }];
    }),
  );
}

function wrapLocalTools(tools: ToolSet, keepBoxWarnings: boolean): ToolSet {
  return Object.fromEntries(
    Object.entries(tools).map(([name, raw]) => {
      const tool = withLocalDescription(name, raw);
      const execute = tool.execute;
      if (!execute) return [name, tool];
      if (name === "compile") {
        return [
          name,
          {
            ...tool,
            description: LOCAL_COMPILE_DESCRIPTION,
            execute: async (input: unknown) => localCompileResult(await execute(input), keepBoxWarnings),
          },
        ];
      }
      if (name === "get_log") {
        return [
          name,
          { ...tool, execute: async (input: unknown) => distilledLogResult(await execute(input), keepBoxWarnings) },
        ];
      }
      return [name, tool];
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
    ...(intent.vision === false ? ["verify_pdf_pages"] : []),
    ...TOOL_GROUPS.filter((group) => left.has(group.id)).flatMap((group) => group.tools),
  ]);
  return wrapLocalTools(withoutNames(tools, dropped), WARNING_INTENT.test(intent.text));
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
