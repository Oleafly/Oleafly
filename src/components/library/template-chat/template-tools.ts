import type { RuntimeToolset } from "@/lib/ai-tool-availability";
import { isTemplateEngine, type DraftedTemplate } from "@/features/template-generate";
import type { ChatMessage, ToolEntry } from "@/store/chats";

export const SET_TEMPLATE = "set_template";
export const SUGGEST_CHANGES = "suggest_changes";
export const ASK_CHOICE = "ask_choice";
export const TEMPLATE_TOOL_NAMES: readonly string[] = [SET_TEMPLATE, SUGGEST_CHANGES, ASK_CHOICE];

const MAX_SOURCE = 400_000;
const MAX_SUGGESTIONS = 5;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;
const MAX_TEXT = 160;
const SHOWN =
  "The person sees this under your reply. End your reply now: their answer arrives as their next message.";

export interface DraftOutcome {
  readonly version: number;
  readonly compiled: boolean | null;
  readonly log: string;
}

export interface TemplateToolHost {
  readonly submit: (draft: DraftedTemplate) => Promise<DraftOutcome | null>;
}

export interface ChoiceOption {
  readonly label: string;
  readonly detail?: string;
}

export interface ChoiceQuestion {
  readonly question: string;
  readonly options: readonly ChoiceOption[];
  readonly allowOther: boolean;
}

export interface TurnOffers {
  readonly draft: DraftOutcome | null;
  readonly suggestions: readonly string[];
  readonly choice: ChoiceQuestion | null;
}

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown): Fields {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : {};
}

function parsed(json: string | undefined): Fields {
  if (!json) return {};
  try {
    return fieldsOf(JSON.parse(json));
  } catch {
    return {};
  }
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_TEXT) : "";
}

export function suggestionsOf(input: unknown): string[] {
  const raw = fieldsOf(input).suggestions;
  if (!Array.isArray(raw)) return [];
  const unique = new Set(raw.map((entry) => textOf(entry)).filter(Boolean));
  return [...unique].slice(0, MAX_SUGGESTIONS);
}

function optionOf(value: unknown): ChoiceOption | null {
  const fields = fieldsOf(value);
  const label = textOf(typeof value === "string" ? value : fields.label);
  if (!label) return null;
  const detail = textOf(fields.detail);
  return detail ? { label, detail } : { label };
}

export function choiceOf(input: unknown): ChoiceQuestion | null {
  const fields = fieldsOf(input);
  const question = textOf(fields.question);
  const raw = Array.isArray(fields.options) ? fields.options : [];
  const options = raw.flatMap((item) => optionOf(item) ?? []).slice(0, MAX_OPTIONS);
  if (!question || options.length < MIN_OPTIONS) return null;
  return { question, options, allowOther: fields.allow_other === true };
}

function draftOf(call: ToolEntry): DraftOutcome | null {
  const output = parsed(call.output);
  if (typeof output.version !== "number") return null;
  const compiled = typeof output.compiled === "boolean" ? output.compiled : null;
  return { version: output.version, compiled, log: typeof output.log === "string" ? output.log : "" };
}

function lastSettled(calls: readonly ToolEntry[], name: string): ToolEntry | undefined {
  return [...calls].reverse().find((call) => call.name === name && call.status !== "running");
}

export function turnOffers(message: Pick<ChatMessage, "toolCalls">): TurnOffers {
  const calls = message.toolCalls ?? [];
  const draft = lastSettled(calls, SET_TEMPLATE);
  const suggestions = lastSettled(calls, SUGGEST_CHANGES);
  const choice = lastSettled(calls, ASK_CHOICE);
  return {
    draft: draft ? draftOf(draft) : null,
    suggestions: suggestions ? suggestionsOf(parsed(suggestions.output)) : [],
    choice: choice ? choiceOf(parsed(choice.output)) : null,
  };
}

async function setTemplate(host: TemplateToolHost, input: unknown): Promise<Fields> {
  const fields = fieldsOf(input);
  const name = textOf(fields.name);
  const source = typeof fields.source === "string" ? fields.source : "";
  if (!name) return { error: "name must not be empty" };
  if (!isTemplateEngine(fields.engine)) return { error: 'engine must be "xetex", "typst" or "markdown"' };
  if (!source.trim()) return { error: "source must be the complete document" };
  if (source.length > MAX_SOURCE) return { error: "source is too long" };
  const outcome = await host.submit({ name, engine: fields.engine, source, description: textOf(fields.description) });
  if (!outcome) return { error: "The dialog was closed, so this draft was dropped." };
  if (outcome.compiled === null) {
    return {
      success: true,
      version: outcome.version,
      skipped: true,
      note: "Markdown has no preview in this dialog. The person sees the source as a new version.",
    };
  }
  if (outcome.compiled) return { success: true, version: outcome.version, compiled: true, log: outcome.log };
  return {
    success: false,
    version: outcome.version,
    compiled: false,
    log: outcome.log,
    hint: "The person sees this version with the compile errors. Read the log, fix the source and call set_template again.",
  };
}

export function createTemplateTools(host: TemplateToolHost): RuntimeToolset {
  return {
    id: "template",
    source: { kind: "project" },
    tools: {
      [SET_TEMPLATE]: {
        description:
          "Deliver a complete draft of the template. It compiles the source, shows the result to the person as a new version, and returns whether it compiled with the end of the compile log. Call it again with the whole new source for every revision.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "A short name for the template, such as Two-column workshop paper" },
            engine: {
              type: "string",
              enum: ["xetex", "typst", "markdown"],
              description: "xetex for LaTeX, typst for Typst, markdown for Markdown",
            },
            source: { type: "string", description: "The complete document source, with placeholder content" },
            description: { type: "string", description: "One sentence that says what the template is for" },
          },
          required: ["name", "engine", "source"],
          additionalProperties: false,
        },
        execute: (input) => setTemplate(host, input),
      },
      [SUGGEST_CHANGES]: {
        description:
          "Offer 3 to 5 short next steps as buttons under your reply, each written the way the person would ask for it. A click sends that text as their next message. Call it after a draft that compiles, then end your reply.",
        inputSchema: {
          type: "object",
          properties: {
            suggestions: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: MAX_SUGGESTIONS,
              description: "Short requests, such as Add a table of contents",
            },
          },
          required: ["suggestions"],
          additionalProperties: false,
        },
        execute: (input) => {
          const suggestions = suggestionsOf(input);
          if (suggestions.length === 0) return Promise.resolve({ error: "suggestions must hold 1 to 5 short requests" });
          return Promise.resolve({ success: true, status: "shown", suggestions, note: SHOWN });
        },
      },
      [ASK_CHOICE]: {
        description:
          "Ask the person to decide something that is really open, such as one column or two. Shows the question with its options under your reply. Their pick arrives as their next message, so end your reply after calling it.",
        inputSchema: {
          type: "object",
          properties: {
            question: { type: "string", description: "A short question" },
            options: {
              type: "array",
              minItems: MIN_OPTIONS,
              maxItems: MAX_OPTIONS,
              items: {
                type: "object",
                properties: {
                  label: { type: "string", description: "The answer as the person would say it" },
                  detail: { type: "string", description: "Optional short explanation" },
                },
                required: ["label"],
                additionalProperties: false,
              },
            },
            allow_other: { type: "boolean", description: "Let the person type their own answer" },
          },
          required: ["question", "options"],
          additionalProperties: false,
        },
        execute: (input) => {
          const choice = choiceOf(input);
          if (!choice) return Promise.resolve({ error: "ask_choice needs a question and 2 to 6 options with a label" });
          return Promise.resolve({
            success: true,
            status: "shown",
            question: choice.question,
            options: choice.options,
            allow_other: choice.allowOther,
            note: SHOWN,
          });
        },
      },
    },
  };
}
