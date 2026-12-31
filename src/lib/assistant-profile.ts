import type { ToolSet } from "@/lib/chat-types";
import { distillCompileLog } from "@/lib/compile-log-distill";
import type { CompileError } from "@/lib/tauri";

export const COMPILE_ERRORS_CONTEXT = "compileErrors";

export type AssistantProfile = "full" | "local" | "compile-fix";

export type PlanTurn = "planning" | "revision" | "execution";

export interface ProfileOptions {
  readonly text?: string;
  readonly hasLiveCompileErrors?: boolean;
  readonly followsPlan?: boolean;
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

function asksForCompileFix(options: ProfileOptions): boolean {
  const text = (options.text ?? "").trim();
  if (!text || text.length > 12_000) return false;
  if (BROAD_AUTHORING_PATTERNS.some((pattern) => pattern.test(text))) return false;
  if (READ_ONLY_OR_QUESTION_PATTERNS.some((pattern) => pattern.test(text))) return false;
  const asksQuestionOnly = /[?？]\s*$/.test(text) && !EXPLICIT_FIX_VERB.test(text);
  if (asksQuestionOnly) return false;
  if (PASTED_ERROR_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (!options.hasLiveCompileErrors) return false;
  if (EXPLICIT_COMPILE_FIX_PATTERNS.some((pattern) => pattern.test(text))) return true;
  if (!options.priorWasCompileFix) return false;
  return options.followsPlan === true || (text.length <= 120 && COMPILE_FOLLOWUP_PATTERN.test(text));
}

export function assistantProfile(
  local: boolean,
  contextKinds: readonly string[],
  options: ProfileOptions = {},
): AssistantProfile {
  const usual = local ? "local" : "full";
  if (options.chatOnly || options.canCompileFix === false) return usual;
  if (contextKinds.includes(COMPILE_ERRORS_CONTEXT)) return "compile-fix";
  const typedFix =
    local &&
    !options.skillRequested &&
    !options.delegationMentioned &&
    contextKinds.length === 0 &&
    !options.hasAttachments &&
    asksForCompileFix(options);
  return typedFix ? "compile-fix" : usual;
}

const NEVER_LOCAL: readonly string[] = ["toggle_theme"];

export interface ToolIntent {
  readonly text: string;
  readonly usedTools: readonly string[];
  readonly overleafLinked: boolean;
  readonly delegationMentioned: boolean;
  readonly skillRequested: boolean;
  readonly vision?: boolean;
  readonly local?: boolean;
  readonly planGated?: boolean;
  readonly listedErrors?: readonly CompileError[];
}

export type TurnStop = "done" | "errors_left" | "repeated";

export interface TurnEnding {
  closed: string | null;
  answering: boolean;
  compiled: boolean;
  stop: TurnStop | null;
  repeats: number;
  readonly known: Set<string>;
}

export function newTurnEnding(): TurnEnding {
  return { closed: null, answering: false, compiled: false, stop: null, repeats: 0, known: new Set() };
}

export interface FinishedCall {
  readonly name: string;
  readonly args: unknown;
  readonly output: unknown;
}

function isNews({ known }: TurnEnding, { name, args, output }: FinishedCall): boolean {
  if (name === "run_command" || !(name in LOCAL_TOOL_DESCRIPTIONS)) return true;
  const key = JSON.stringify([name, fields(output).error ?? [args, output]]);
  const news = !known.has(key);
  known.add(key);
  return news;
}

export function stopBeforeStep(ending: TurnEnding, calls: readonly FinishedCall[]): TurnStop | null {
  const news = calls.filter((call) => isNews(ending, call));
  ending.repeats = calls.length > 0 && news.length === 0 ? ending.repeats + 1 : 0;
  if (ending.repeats === REPEATED_STEPS) ending.stop ??= "repeated";
  if (ending.stop || !ending.closed) return ending.stop;
  if (ending.answering) return "done";
  ending.answering = true;
  return null;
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

const COMPILED =
  "The document compiled. Make no more tool calls. Reply to the user in one or two sentences with what you changed.";

const ERRORS_REMAIN =
  "Errors remain. If the user asked to fix only some of the errors, stop and say what is left. Otherwise fix them now in one reply: one replace_in_file call for each error, then one compile call.";

const LAST_COMPILE = `That was the last compile for this fix. ${REPORT}`;

const NOT_CHECKED = `The compile could not check the fix. ${REPORT}`;

const COPY_EXACTLY = "Copy the text to find exactly from the source in the user's message. One line is enough.";

const SAME_TEXT = "The text in replace is the same as in find. Put the corrected text in replace.";

const EDITS_SAVED = "Your earlier edits are already in the file. Call compile now to see what is left.";

const PLAN_SAVED =
  "The plan is saved. Make no more tool calls. Reply to the user now: say in one or two sentences what the plan does, and ask them to approve it.";

const PLAN_DESCRIPTION =
  "Save the plan for the user to approve: one pending item for each change to make. Call it once, when the plan is ready.";

const FIX_COMPILE_DESCRIPTION =
  "Compile the document after your edits, to check the fix. Returns `success`, the first errors that remain with `more_errors` counting the rest, `reason` when the build could not run, and `next_step`, which says how to go on.";

const LOCAL_TOOL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  compile:
    "Compile the document to PDF and return `success`, remaining `errors`, and `reason` if it could not run. Fix reported errors with targeted edits, then compile to confirm.",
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

const FIX_COMPILES = 4;
export const FIX_REPLY_CHARS = 10_000;
const REPEATED_STEPS = 3;
const REPORTED_ERRORS = 8;
const LOCAL_DIAGNOSTICS = 5;
const LOCAL_COMPILE_LOG_CHARS = 1_500;
const DISTILLED_LOG_CHARS = 2_400;
const BOX_WARNING = /^(?:Overfull|Underfull)\s+\\[vh]box\b/;
const WARNING_INTENT = /\b(?:overfull|underfull|hbox|vbox|warnings?|badbox|bad box|margin|overflow|hyphenat\w*)\b/i;

function fields(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function slimError(error: unknown): unknown {
  if (error === null || typeof error !== "object") return error;
  const { file, line, column, end_column, message, source_line, hints, kind } = fields(error);
  return {
    file,
    line,
    column,
    end_column,
    message,
    source_line,
    ...(kind === "warning" ? { kind } : {}),
    ...(Array.isArray(hints) && hints.length > 0 ? { hints } : {}),
  };
}

function reportedErrors(output = ""): CompileError[] | null {
  try {
    const { errors } = fields(JSON.parse(output));
    return Array.isArray(errors) ? errors.map((error) => ({ kind: "error", ...error })) : null;
  } catch {
    return null;
  }
}

interface ChatWithTools {
  readonly toolCalls?: readonly { readonly name: string; readonly output?: string }[];
}

export function lastCompileErrors(messages: readonly ChatWithTools[]): CompileError[] | null {
  const calls = messages.flatMap(({ toolCalls }) => toolCalls ?? []).filter(({ name }) => name === "compile");
  for (const { output } of calls.reverse()) {
    const errors = reportedErrors(output);
    if (errors) return errors;
  }
  return null;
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
        errors: rawErrors.slice(0, REPORTED_ERRORS).map(slimError),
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

function errorKeys(errors: unknown): string[] {
  return (Array.isArray(errors) ? errors : []).map((error) => {
    const { file, message, source_line } = fields(error);
    return JSON.stringify([file, message, source_line]);
  });
}

function withoutWarnings(errors: unknown): unknown {
  return Array.isArray(errors) ? errors.filter((error) => fields(error).kind !== "warning") : errors;
}

function editHint(input: unknown, saved: number): string {
  if (saved > 0) return EDITS_SAVED;
  const { find, replace } = fields(input);
  return find !== undefined && find === replace ? SAME_TEXT : COPY_EXACTLY;
}

function fixResults(ending: TurnEnding, listedErrors: readonly CompileError[] = []) {
  const listed = new Set(errorKeys(listedErrors));
  const rounds: string[][] = [];
  let raw: unknown;
  let compiles = 0;
  let saved = 0;
  let editFailed = false;

  function edit(result: unknown, input: unknown): unknown {
    const { success, error } = fields(result);
    if (success === true) saved += 1;
    editFailed ||= Boolean(error);
    return error ? { ...fields(result), next_step: editHint(input, saved) } : result;
  }

  async function compile(run: () => unknown): Promise<unknown> {
    if (saved > 0 || compiles === 0) {
      raw = await run();
      compiles += 1;
    }
    const errors = withoutWarnings(fields(raw).errors);
    const result = fields(localCompileResult({ ...fields(raw), errors, diagnostics: undefined }, false));
    const left = errorKeys(errors);
    const unsaved = editFailed && saved === 0;
    const stuck =
      !unsaved && rounds.some((before) => left.length >= before.length && before.every((key) => left.includes(key)));
    const eachEditFixed = saved > 0 && !editFailed && saved <= listed.size - left.length;
    const leftAlone = eachEditFixed && left.length > 0 && left.every((key) => listed.has(key));
    rounds.push(left);
    saved = 0;
    editFailed = false;
    if (result.success === true) {
      ending.compiled = true;
      ending.closed = COMPILED;
    } else if (result.reason || result.error) {
      ending.closed = NOT_CHECKED;
    } else if (stuck || leftAlone || compiles === FIX_COMPILES || rounds.length - compiles === REPEATED_STEPS) {
      ending.closed = LAST_COMPILE;
      ending.stop = "errors_left";
    }
    return { ...result, next_step: ending.closed ?? ERRORS_REMAIN };
  }

  return { edit, compile };
}

function pendingPlan(input: unknown): unknown {
  const { todos } = fields(input);
  if (!Array.isArray(todos)) return input;
  const pending = todos.map((todo) =>
    fields(todo).status === "cancelled" ? todo : { ...fields(todo), status: "pending" },
  );
  return { ...fields(input), todos: pending };
}

function savedPlanResults(ending: TurnEnding): (result: unknown) => unknown {
  return (result) => {
    if (!fields(result).count) return result;
    ending.closed = PLAN_SAVED;
    return { ...fields(result), next_step: PLAN_SAVED };
  };
}

function turnTools(tools: ToolSet, compileFix: boolean, intent: ToolIntent, ending: TurnEnding): ToolSet {
  const keepBoxWarnings = !compileFix && WARNING_INTENT.test(intent.text);
  const fix = fixResults(ending, intent.listedErrors);
  const descriptions: Readonly<Record<string, string>> = {
    ...LOCAL_TOOL_DESCRIPTIONS,
    ...(compileFix ? { compile: FIX_COMPILE_DESCRIPTION } : {}),
    ...(intent.planGated ? { update_todos: PLAN_DESCRIPTION } : {}),
  };
  const results: Readonly<Record<string, (result: unknown, input: unknown) => unknown>> = {
    compile: (result) => localCompileResult(result, keepBoxWarnings),
    get_log: (result) => distilledLogResult(result, keepBoxWarnings),
    ...(compileFix ? { replace_in_file: fix.edit, write_file: fix.edit } : {}),
    ...(intent.planGated ? { update_todos: savedPlanResults(ending) } : {}),
  };
  return Object.fromEntries(
    Object.entries(tools).map(([name, tool]) => {
      const description = tool.description && (descriptions[name] ?? tool.description);
      const execute = tool.execute;
      if (!execute) return [name, { ...tool, description }];
      const run = async (...[input, ...rest]: Parameters<typeof execute>) => {
        if (ending.closed) return { success: false, error: `Not run: ${ending.closed}` };
        const savesPlan = intent.planGated && name === "update_todos";
        const work = () => execute(savesPlan ? pendingPlan(input) : input, ...rest);
        if (compileFix && name === "compile") return fix.compile(work);
        const result = await work();
        return results[name]?.(result, input) ?? result;
      };
      return [name, { ...tool, description, execute: run }];
    }),
  );
}

function compileFixTools(intent: ToolIntent): readonly string[] {
  const edits = ["replace_in_file", "compile", ...(intent.local ? [] : ["write_file"])];
  const reads = ["read_file", "get_log"].filter((name) => !intent.local || intent.text.includes(name));
  return [...(intent.planGated ? ["update_todos"] : edits), ...reads];
}

export function profileTools(
  tools: ToolSet,
  profile: AssistantProfile,
  intent: ToolIntent,
  ending: TurnEnding = newTurnEnding(),
): ToolSet {
  if (profile === "full") return tools;
  if (profile === "compile-fix") {
    const kept = compileFixTools(intent);
    return turnTools(Object.fromEntries(Object.entries(tools).filter(([name]) => kept.includes(name))), true, intent, ending);
  }
  const left = new Set(leftOutToolGroups(Object.keys(tools), intent));
  const dropped = new Set([
    ...NEVER_LOCAL,
    ...(intent.vision === false ? ["verify_pdf_pages"] : []),
    ...TOOL_GROUPS.filter((group) => left.has(group.id)).flatMap((group) => group.tools),
  ]);
  return turnTools(withoutNames(tools, dropped), false, intent, ending);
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
  readonly canRead?: boolean;
  readonly planTurn?: PlanTurn | null;
  readonly plan?: string;
}

const FIX_RULES = `1. Fix each error with the smallest change that makes the document compile. Do not reword, restructure or reformat anything else.
2. Make every fix in one reply: one replace_in_file call for each error, then one compile call. Copy the text to find exactly from the source shown, with one backslash wherever the file has one. Never rewrite a whole file.
3. If the compile still reports errors, fix those the same way and compile again.
4. Then stop, and say in one or two sentences what you changed. If errors remain, list them and offer to fix them next.`;

const PLAN_RULES = `Plan mode is on, so this turn only plans the fix. Nothing is edited or compiled until the user approves the plan.
1. Work out the smallest change that fixes each error. Do not reword, restructure or reformat anything else.
2. Reply with one update_todos call: one pending item for each error, saying which line to change and how. The user can only approve a plan that is sent with update_todos.
3. After that call, say in one or two sentences what the plan does, ask the user to approve it, and stop.`;

export function compileFixSystemPrompt(input: CompileFixPromptInput): string {
  const project = input.projectName ? `the project "${input.projectName}"` : "this project";
  const reading = input.canRead ? " Use read_file only when that is not enough." : "";
  const execution = input.planTurn === "execution";
  const rules = input.planTurn && !execution ? PLAN_RULES : FIX_RULES;
  const planned = execution
    ? `The user approved this plan:\n${input.plan}\nMake these changes and nothing else. If the compile then finds new errors, fix those too.`
    : `The user's message asks for changes to this plan:\n${input.plan}\nSend the whole revised plan with update_todos.`;
  const prompt = `You are Oleafly AI. The user wants the compile errors in ${project} fixed. Main document: ${input.mainDocument}. The document engine is ${input.engineLabel}. Use only valid ${input.sourceVocabulary} source rules.
The user's message lists the errors and shows the source around them.${reading}
${rules}`;
  return input.plan ? `${prompt}\n\n${planned}` : prompt;
}
