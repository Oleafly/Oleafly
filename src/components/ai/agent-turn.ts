import type { AgentUsage, EffortLevel, WebToggle } from "@oleafly/ai-core";
import { i18n } from "@/i18n";
import type { ModelMessage, ToolSet } from "@/lib/chat-types";
import { packToolOutput, truncateText } from "@/lib/ai-context-pack";
import type { FinishedCall } from "@/lib/assistant-profile";
import { logError } from "@/lib/log";

const ATTACHMENT_MAX_CHARS = 48_000;
import {
  runViaBackend,
  type AgentContentPart,
  type AgentEvent,
  type AgentMessage,
  type AgentRunConfig,
  type AgentRunOutcome,
  type AgentToolCallContext,
  type AgentToolSchema,
} from "@/lib/agent-backend";

export interface HarnessToolCall {
  id: string;
  name: string;
  args: unknown;
}

interface HarnessToolRun {
  readonly row: HarnessToolCall;
  local: boolean;
  reported: boolean;
  started?: Promise<void>;
}

export interface UsageExtras {
  lastStep?: AgentUsage;
  contextWindow?: number;
}

export interface HarnessHandlers {
  onThinking(label: string | null): void;
  onText(full: string): void;
  onReasoningStart(): void;
  onReasoningDelta(chunk: string): void;
  onReasoningEnd(): void;
  onToolCall(call: HarnessToolCall): void | Promise<void>;
  onToolRequest?(call: HarnessToolCall, context: AgentToolCallContext): void;
  onToolResult(result: { id: string; name: string; output: unknown }): void;
  onUsage(usage: AgentUsage, extras?: UsageExtras): void;
  onStep(step: number): void;
  onRetry(attempt: number, max: number): void;
  onSubagentUpdate(update: Extract<AgentEvent, { kind: "subagentUpdate" }>): void;
  onSteered?(text: string): void;
  onNotice?(code: string, detail: string | null): void;
}

export function toolSchemasFor(tools: ToolSet): AgentToolSchema[] {
  return Object.entries(tools).map(([name, tool]) => {
    const definition = tool as {
      description?: string;
      inputSchema?: { jsonSchema?: unknown };
    };
    return {
      name,
      description: definition.description ?? "",
      input_schema: definition.inputSchema?.jsonSchema ??
        definition.inputSchema ?? { type: "object", properties: {} },
    };
  });
}

const TEXT_FILE_EXTENSIONS = /\.(txt|tex|typ|bib|md|csv|json|ya?ml|toml|log)$/i;

function isTextAttachment(mediaType: string, name: string): boolean {
  if (mediaType.startsWith("text/")) return true;
  if (mediaType === "application/json") return true;
  return TEXT_FILE_EXTENSIONS.test(name);
}

function decodeDataUrl(dataUrl: string): string | null {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.codePointAt(0) ?? 0);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

export function fileAttachmentText(part: {
  data?: unknown;
  mediaType?: unknown;
  name?: unknown;
}): string {
  const name = typeof part.name === "string" && part.name ? part.name : "attachment";
  const mediaType = typeof part.mediaType === "string" ? part.mediaType : "";
  const data = typeof part.data === "string" ? part.data : "";
  if (isTextAttachment(mediaType, name)) {
    const text = data ? decodeDataUrl(data) : null;
    if (text !== null) {
      return `Attached file "${name}":\n\n${truncateText(text, ATTACHMENT_MAX_CHARS)}`;
    }
  }
  return `[The attachment "${name}" (${mediaType || "unknown type"}) could not be included. Only text based files are supported here. Ask the user to paste the relevant content instead.]`;
}

function toolUsePart(part: Record<string, unknown>): AgentContentPart {
  return {
    type: "toolUse",
    id: String(part.toolCallId),
    name: String(part.toolName),
    arguments: JSON.stringify(part.input ?? {}),
  };
}

function toolResultPart(part: Record<string, unknown>): AgentContentPart {
  const output = part.output as { value?: unknown } | undefined;
  const value = output && "value" in output ? output.value : part.output;
  return {
    type: "toolResult",
    id: String(part.toolCallId),
    name: String(part.toolName),
    output: typeof value === "string" ? value : JSON.stringify(value ?? null),
  };
}

function convertPart(part: Record<string, unknown>): AgentContentPart | null {
  switch (part.type) {
    case "text":
      return part.text ? { type: "text", text: String(part.text) } : null;
    case "reasoning":
      return typeof part.text === "string" && part.text ? { type: "reasoning", text: part.text } : null;
    case "image":
      return { type: "image", image: String(part.image) };
    case "attachment":
      return typeof part.sha256 === "string" &&
        typeof part.name === "string" &&
        typeof part.mime === "string"
        ? { type: "attachment", sha256: part.sha256, name: part.name, mime: part.mime }
        : null;
    case "file":
      return { type: "text", text: fileAttachmentText(part) };
    case "tool-call":
      return toolUsePart(part);
    case "tool-result":
      return toolResultPart(part);
    default:
      return null;
  }
}

function partsFromContent(content: unknown): AgentContentPart[] {
  if (typeof content === "string") {
    return content ? [{ type: "text", text: content }] : [];
  }
  if (!Array.isArray(content)) return [];
  return content
    .map((raw) => convertPart(raw as Record<string, unknown>))
    .filter((part): part is AgentContentPart => part !== null);
}

function joinedParts(before: AgentContentPart[], after: AgentContentPart[]): AgentContentPart[] {
  const last = before.at(-1);
  const [first, ...rest] = after;
  if (last?.type !== "text" || first?.type !== "text") return [...before, ...after];
  return [...before.slice(0, -1), { type: "text", text: `${last.text}\n\n${first.text}` }, ...rest];
}

export function toAgentMessages(messages: ModelMessage[]): AgentMessage[] {
  const out: AgentMessage[] = [];
  let question: AgentMessage | null = null;
  for (const message of messages) {
    const parts = partsFromContent(message.content);
    if (parts.every((part) => part.type === "reasoning")) continue;
    if (message.role === "user" && question) {
      question.content = joinedParts(question.content, parts);
      continue;
    }
    const next: AgentMessage = {
      role: message.role === "assistant" ? "assistant" : "user",
      content: parts,
    };
    question = message.role === "user" ? next : null;
    out.push(next);
  }
  return out;
}

export function packToolOutputText(output: unknown): string {
  const packed = packToolOutput(output);
  if (typeof packed === "string") return packed;
  try {
    return JSON.stringify(packed ?? null);
  } catch {
    return String(packed);
  }
}

const TOOL_REPLY_ID_PREFIX = /^tool-\d+-\d+-/;

export function appendStepText(content: string, chunk: string, stepStart: string): string {
  const firstChunkOfStep = content === stepStart;
  if (firstChunkOfStep && content.length > 0 && !/\s$/u.test(content) && !/^\s/u.test(chunk)) {
    return `${content}\n\n${chunk}`;
  }
  return content + chunk;
}

export function providerCallIdFromToolReplyId(id: string): string {
  return id.replace(TOOL_REPLY_ID_PREFIX, "");
}

export async function runAgentHarness(args: {
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  signal: AbortSignal;
  config?: AgentRunConfig;
  providerOverride?: { provider_id: string; model_id: string };
  takePendingImages?: () => string[];
  imageInstruction?: string;
  projectId?: string | null;
  threadId?: string;
  clientTurnId?: string;
  onRequestId?: (id: string) => void;
  onRawEvent?: (event: AgentEvent) => void;
  guardToolCall?: (call: HarnessToolCall) => string | null;
  endRun?: (calls: readonly FinishedCall[]) => string | null;
  replyLimit?: number;
  effort?: EffortLevel;
  web?: WebToggle;
  networkNeedsApproval?: boolean;
  handlers: HarnessHandlers;
}): Promise<AgentRunOutcome> {
  const { handlers } = args;
  const names = new Map<string, string>();
  const open = new Map<string, HarnessToolRun[]>();
  const uses = new Map<string, number>();
  const finished: FinishedCall[] = [];
  let steps = 0;
  let replyLength = 0;
  let reasoningOpen = false;
  let ended = null as AgentRunOutcome | null;
  const turn = new AbortController();
  const stopTurn = () => turn.abort();
  if (args.signal.aborted) stopTurn();
  else args.signal.addEventListener("abort", stopTurn, { once: true });
  const endTurn = (reason: string) => {
    ended = { text: "", usage: { input: 0, output: 0 }, steps, stopped_at_cap: false, error: null, stop_reason: reason };
    stopTurn();
  };
  const thinking = () => handlers.onThinking(i18n.t(($) => $.ai.chat.timeline.thinking));

  const createRun = (id: string, name: string, callArgs: unknown): HarnessToolRun => {
    const count = (uses.get(id) ?? 0) + 1;
    uses.set(id, count);
    const row = { id: count === 1 ? id : `${id}#${count}`, name, args: callArgs };
    return { row, local: false, reported: false };
  };

  const queueRun = (id: string, run: HarnessToolRun): HarnessToolRun => {
    open.set(id, [...(open.get(id) ?? []), run]);
    return run;
  };

  const takeRun = (id: string): HarnessToolRun | undefined => {
    const runs = open.get(id);
    const run = runs?.shift();
    if (runs?.length === 0) open.delete(id);
    return run;
  };

  const startRun = (run: HarnessToolRun): Promise<void> => {
    run.started ??= Promise.resolve(handlers.onToolCall(run.row));
    return run.started;
  };

  const startLogged = (run: HarnessToolRun) => {
    startRun(run).catch((error) => void logError("agent tool call", error));
  };

  const reportRun = (run: HarnessToolRun, output: unknown) => {
    if (run.reported) return;
    run.reported = true;
    finished.push({ ...run.row, output });
    handlers.onToolResult({ id: run.row.id, name: run.row.name, output });
  };

  const parseJson = (raw: string): unknown => {
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      return raw;
    }
  };

  const endReasoning = () => {
    if (!reasoningOpen) return;
    reasoningOpen = false;
    handlers.onReasoningEnd();
  };

  const request: Parameters<typeof runViaBackend>[0] = {
    system: args.system,
    messages: toAgentMessages(args.messages),
    tools: toolSchemasFor(args.tools),
  };
  if (args.effort) request.effort = args.effort;
  if (args.web && (args.web.search || args.web.fetch)) request.web = { ...args.web };

  const outcome = runViaBackend(
    request,
    {
      onEvent: (event) => {
        if (turn.signal.aborted) return;
        if (event.kind === "stepStart") {
          const reason = args.endRun?.(finished.splice(0));
          if (reason) return endTurn(reason);
          steps = event.step + 1;
        }
        if (event.kind === "stepStart" || event.kind === "retry") replyLength = 0;
        if (event.kind === "textDelta") replyLength += event.text.length;
        if (event.kind === "toolCallArgsDelta") replyLength += event.json.length;
        if (args.replyLimit && replyLength > args.replyLimit) return endTurn("repeated");
        args.onRawEvent?.(event);
        switch (event.kind) {
          case "stepStart":
            handlers.onStep(event.step);
            thinking();
            break;
          case "retry":
            handlers.onRetry(event.attempt, event.max);
            break;
          case "textDelta":
            endReasoning();
            handlers.onThinking(null);
            handlers.onText(event.text);
            break;
          case "reasoningDelta":
            if (!reasoningOpen) {
              reasoningOpen = true;
              handlers.onReasoningStart();
            }
            thinking();
            handlers.onReasoningDelta(event.text);
            break;
          case "toolCallStart":
            endReasoning();
            names.set(event.id, event.name);
            thinking();
            break;
          case "toolCallEnd": {
            const name = names.get(event.id) ?? "tool";
            startLogged(queueRun(event.id, createRun(event.id, name, parseJson(event.arguments))));
            break;
          }
          case "toolOutcome": {
            const run = takeRun(event.id) ?? createRun(event.id, names.get(event.id) ?? "tool", {});
            if (run.reported) break;
            startLogged(run);
            reportRun(run, parseJson(event.output));
            break;
          }
          case "usage":
            handlers.onUsage(event.usage, {
              lastStep: event.lastStep ?? undefined,
              contextWindow: event.contextWindow ?? undefined,
            });
            break;
          case "notice":
            handlers.onNotice?.(event.code, event.detail ?? null);
            break;
          case "subagentUpdate":
            handlers.onSubagentUpdate(event);
            break;
          case "compacted":
            handlers.onThinking(i18n.t(($) => $.ai.turn.summarizing));
            break;
          case "steered":
            handlers.onSteered?.(event.text);
            break;
          case "done":
            endReasoning();
            break;
          default:
            break;
        }
      },
      onToolRequest: async (call, context) => {
        if (turn.signal.aborted) return { output: "" };
        endReasoning();
        const providerId = providerCallIdFromToolReplyId(call.id);
        let parsed: unknown = {};
        try {
          parsed = call.arguments ? JSON.parse(call.arguments) : {};
        } catch {
          parsed = {};
        }
        const run =
          open.get(providerId)?.find((candidate) => !candidate.local) ??
          queueRun(providerId, createRun(providerId, call.name, parsed));
        run.local = true;
        await startRun(run);
        if (turn.signal.aborted || context.signal.aborted) return { output: "" };

        const tool = args.tools[call.name] as
          | {
              execute?: (
                input: unknown,
                options: { toolCallId: string; abortSignal: AbortSignal },
              ) => Promise<unknown>;
            }
          | undefined;

        const refusal = args.guardToolCall?.({ id: call.id, name: call.name, args: parsed });
        let output: unknown;
        if (refusal) {
          output = { error: refusal };
        } else if (!tool?.execute) {
          output = { error: `Unknown tool: ${call.name}` };
        } else {
          handlers.onToolRequest?.({ id: run.row.id, name: call.name, args: parsed }, context);
          try {
            output = await tool.execute(parsed as Record<string, unknown>, {
              toolCallId: call.id,
              abortSignal: context.signal,
            });
          } catch (error) {
            output = { error: error instanceof Error ? error.message : String(error) };
          }
        }

        if (turn.signal.aborted || context.signal.aborted) return { output: "" };
        reportRun(run, output);
        const images = args.takePendingImages?.() ?? [];
        let packed = packToolOutputText(output);
        if (images.length && args.imageInstruction) {
          packed = `${packed}\n\n${args.imageInstruction}`;
        }
        return { output: packed, images };
      },
    },
    turn.signal,
    args.config,
    args.providerOverride,
    args.projectId ?? null,
    {
      threadId: args.threadId,
      clientTurnId: args.clientTurnId,
      onRequestId: args.onRequestId,
      networkNeedsApproval: args.networkNeedsApproval,
    },
  );
  return outcome
    .catch((error) => {
      if (ended) return ended;
      throw error;
    })
    .finally(() => args.signal.removeEventListener("abort", stopTurn));
}
