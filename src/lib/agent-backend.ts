import { Channel, invoke } from "@tauri-apps/api/core";
import type {
  AgentEvent,
  AgentUsage,
  EffortLevel,
  ProviderCredit,
  WebToggle,
} from "@oleafly/ai-core";

export type AgentContentPart =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "image"; image: string }
  | { type: "attachment"; sha256: string; name: string; mime: string }
  | { type: "toolUse"; id: string; name: string; arguments: string; thoughtSignature?: string }
  | { type: "toolResult"; id: string; name: string; output: string };

export function agentErrorKind(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const match = /^\[([a-z_]+)\]/.exec(message.trim());
  return match ? match[1] : "";
}

export interface ProviderOverride {
  provider_id: string;
  model_id: string;
}

export interface AgentToolSchema {
  name: string;
  description: string;
  input_schema: unknown;
}

export interface AgentMessage {
  role: "user" | "assistant";
  content: AgentContentPart[];
}

export interface AgentCompletionRequest {
  system?: string;
  messages: AgentMessage[];
  temperature?: number;
  max_tokens?: number;
  timeout_ms?: number;
  idle_timeout_ms?: number;
  tools?: AgentToolSchema[];
  effort?: EffortLevel;
  web?: WebToggle;
  reasoning_summary?: boolean;
}

export interface AgentCompletionResponse {
  text: string;
  usage: AgentUsage;
  provider_id: string;
  model_id: string;
  stop_reason?: string | null;
}

let counter = 0;
const agentSessionId = crypto.randomUUID();

function nextRequestId(): string {
  counter += 1;
  return `agent:${agentSessionId}:${counter}:${crypto.randomUUID()}`;
}

interface InvokeRunOptions {
  args: Record<string, unknown>;
  signal?: AbortSignal;
  failure?: () => Error | null;
  onRequestId?: (id: string) => void;
  drained?: Promise<void>;
}

export const CHANNEL_DRAIN_GRACE_MS = 10_000;

function channelDrain(): { drained: Promise<void>; settle: () => void } {
  let settle!: () => void;
  const drained = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return { drained, settle };
}

function drainedWithinGrace(
  command: string,
  drained: Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      settle();
    };
    const onAbort = () => finish(() => reject(abortError()));
    const timer = setTimeout(() => {
      finish(() => {
        console.warn(
          `${command}: the result arrived but the event channel did not close within ${CHANNEL_DRAIN_GRACE_MS}ms, so trailing events may be missing`,
        );
        resolve();
      });
    }, CHANNEL_DRAIN_GRACE_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    void drained.then(() => finish(resolve));
  });
}

async function invokeRun<T>(command: string, options: InvokeRunOptions): Promise<T> {
  const { args, signal, failure, onRequestId, drained } = options;
  const requestId = nextRequestId();
  onRequestId?.(requestId);
  if (signal?.aborted) throw abortError();

  const onAbort = () => {
    void invoke("agent_cancel", { requestId, stopFigure: command === "agent_run" }).catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    const result = await withAbort<T>(invoke<T>(command, { requestId, ...args }), signal);
    if (signal?.aborted) throw abortError();
    if (drained) await drainedWithinGrace(command, drained, signal);
    const pending = failure?.();
    if (pending) throw pending;
    return result;
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (error instanceof AgentStreamError || error instanceof DOMException) throw error;
    throw new Error(typeof error === "string" ? error : String(error));
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function reapOrphanAgentRuns(): Promise<void> {
  await invoke("agent_cancel_all", { sessionId: agentSessionId }).catch(() => {});
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function withAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      cleanup();
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
  });
}

export const warmAgentConnection = (providerOverride?: ProviderOverride) =>
  invoke<void>("agent_warm", { providerOverride: providerOverride ?? null });

export async function completeViaBackend(
  request: AgentCompletionRequest,
  signal?: AbortSignal,
  providerOverride?: ProviderOverride,
): Promise<AgentCompletionResponse> {
  return invokeRun<AgentCompletionResponse>("agent_complete", {
    args: { request, providerOverride: providerOverride ?? null },
    signal,
  });
}

export type { AgentEvent } from "@oleafly/ai-core";

export class AgentStreamError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.name = "AgentStreamError";
    this.retryable = retryable;
  }
}

export async function streamViaBackend(
  request: AgentCompletionRequest,
  onEvent: (event: AgentEvent) => void,
  signal?: AbortSignal,
  providerOverride?: ProviderOverride,
): Promise<void> {
  const channel = new Channel<AgentEvent>();
  const drain = channelDrain();
  let failure: AgentStreamError | null = null;
  channel.onmessage = (event) => {
    if (event.kind === "runEnd") {
      drain.settle();
      return;
    }
    if (signal?.aborted) return;
    if (event.kind === "error") {
      failure = new AgentStreamError(event.message, event.retryable);
      return;
    }
    onEvent(event);
  };

  try {
    await invokeRun<void>("agent_stream", {
      args: { request, providerOverride: providerOverride ?? null, onEvent: channel },
      signal,
      failure: () => failure,
      drained: drain.drained,
    });
  } finally {
    channel.onmessage = () => {};
  }
}

export interface AgentRunOutcome {
  text: string;
  usage: AgentUsage;
  steps: number;
  stopped_at_cap: boolean;
  error: string | null;
  stop_reason?: string | null;
  cost_usd?: number | null;
  error_kind?: string | null;
}

export interface AgentRunConfig {
  max_steps: number;
  max_retries: number;
  retry_base_ms: number;
}

export interface AgentToolRequest {
  id: string;
  name: string;
  arguments: string;
}

export interface AgentToolOutput {
  output: string;
  images?: string[];
}

type AgentToolCallEnd = "cancelled" | "timedOut" | "runEnded";

export interface AgentToolCallContext {
  signal: AbortSignal;
  waiting: () => void;
  started: () => void;
}

type RunChannelEvent =
  | AgentEvent
  | { kind: "toolRequestWithdrawn"; id: string; reason: Exclude<AgentToolCallEnd, "runEnded"> };

function toolCallContext(requestId: string, callId: string, signal: AbortSignal): AgentToolCallContext {
  let waiting = false;
  let reported: Promise<unknown> = Promise.resolve();
  const report = (command: "agent_tool_waiting" | "agent_tool_started", wait: boolean) => {
    if (signal.aborted || waiting === wait) return;
    waiting = wait;
    reported = reported.then(() => invoke(command, { requestId, callId })).catch(() => {});
  };
  return {
    signal,
    waiting: () => report("agent_tool_waiting", true),
    started: () => report("agent_tool_started", false),
  };
}

export async function runViaBackend(
  request: AgentCompletionRequest,
  handlers: {
    onEvent: (event: AgentEvent) => void;
    onToolRequest: (call: AgentToolRequest, context: AgentToolCallContext) => Promise<AgentToolOutput>;
  },
  signal?: AbortSignal,
  config?: AgentRunConfig,
  providerOverride?: ProviderOverride,
  projectId?: string | null,
  run?: {
    threadId?: string;
    clientTurnId?: string;
    onRequestId?: (id: string) => void;
    networkNeedsApproval?: boolean;
  },
): Promise<AgentRunOutcome> {
  const channel = new Channel<RunChannelEvent>();
  const drain = channelDrain();
  const calls = new Map<string, AbortController>();
  const endCall = (id: string, reason: AgentToolCallEnd) => {
    calls.get(id)?.abort(reason);
    calls.delete(id);
  };
  let replyTo = "";
  channel.onmessage = (event) => {
    if (event.kind === "runEnd") {
      drain.settle();
      return;
    }
    if (signal?.aborted) return;
    if (event.kind === "toolRequestWithdrawn") {
      endCall(event.id, event.reason);
      return;
    }
    if (event.kind === "toolRequest") {
      const call: AgentToolRequest = {
        id: event.id,
        name: event.name,
        arguments: event.arguments,
      };
      const controller = new AbortController();
      calls.set(call.id, controller);
      void handlers
        .onToolRequest(call, toolCallContext(replyTo, call.id, controller.signal))
        .catch<AgentToolOutput>((error) => ({
          output: JSON.stringify({ error: String(error) }),
        }))
        .then((output) => {
          if (calls.get(call.id) === controller) calls.delete(call.id);
          if (signal?.aborted || controller.signal.aborted) return;
          return invoke("agent_tool_result", {
            requestId: replyTo,
            callId: call.id,
            output: { output: output.output, images: output.images ?? [] },
          }).catch(() => {});
        });
      return;
    }
    handlers.onEvent(event);
  };

  try {
    return await invokeRun<AgentRunOutcome>("agent_run", {
      args: {
        request,
        config: config ?? null,
        providerOverride: providerOverride ?? null,
        projectId: projectId ?? null,
        threadId: run?.threadId ?? null,
        clientTurnId: run?.clientTurnId ?? null,
        ...(run?.networkNeedsApproval ? { networkNeedsApproval: true } : {}),
        onEvent: channel,
      },
      signal,
      onRequestId: (id) => {
        replyTo = id;
        run?.onRequestId?.(id);
      },
      drained: drain.drained,
    });
  } finally {
    for (const id of [...calls.keys()]) endCall(id, "runEnded");
    channel.onmessage = () => {};
  }
}

export type SteerStatus = "delivered" | "run_finished";

export interface SteerResult {
  status: SteerStatus;
}

export const agentSteer = (requestId: string, message: AgentMessage) =>
  invoke<SteerResult>("agent_steer", { requestId, message });

export const agentSubagentsStop = (requestId: string) =>
  invoke<number>("agent_subagents_stop", { requestId });

export const agentThreadRead = (threadId: string) =>
  invoke<
    Array<{
      turnId: string;
      clientTurnId: string | null;
      status: string;
      items: Array<{ id: string; item: { type: string } & Record<string, unknown>; completed: boolean }>;
      usage: AgentUsage;
      error: string | null;
      stoppedAtCap: boolean;
    }>
  >("agent_thread_read", { threadId });

export const agentThreadArchive = (threadId: string) =>
  invoke<boolean>("agent_thread_archive", { threadId });

export const agentThreadDelete = (threadId: string) =>
  invoke<void>("agent_thread_delete", { threadId });

export const agentThreadFork = (threadId: string, projectId: string, excludeTurns?: number) =>
  invoke<string>("agent_thread_fork", {
    threadId,
    excludeTurns: excludeTurns ?? null,
    projectId,
  });

export const agentThreadRollback = (threadId: string, numTurns: number) =>
  invoke<unknown[]>("agent_thread_rollback", { threadId, numTurns });

export async function providerCredit(providerId: string): Promise<ProviderCredit | null> {
  try {
    return (await invoke<ProviderCredit | null>("agent_provider_credit", { providerId })) ?? null;
  } catch {
    return null;
  }
}

export const agentThreadClaimPrewarmed = (projectId: string) =>
  invoke<string | null>("agent_thread_claim_prewarmed", { projectId });

/** With no API provider set up, plain text requests go to the CLI agent
 * picked as the model for Tools. Loaded on demand: this module sits on the
 * app's start-up path. */
async function cliAgentFallback() {
  const route = await import("@/lib/ai-route");
  return { route, picked: await route.currentCliAgentRoute() };
}

export async function streamText(args: {
  system?: string;
  user: string;
  temperature?: number;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  effort?: EffortLevel;
  signal?: AbortSignal;
  onToken?: (full: string) => void;
  onStop?: (reason: string | null) => void;
  model?: ProviderOverride;
}): Promise<string> {
  const { route, picked } = await cliAgentFallback();
  let full = "";
  await route.withCliAgentErrors(picked, () =>
    streamViaBackend(
      {
        system: args.system,
        messages: [{ role: "user", content: [{ type: "text", text: args.user }] }],
        temperature: args.temperature,
        timeout_ms: args.timeoutMs,
        idle_timeout_ms: args.idleTimeoutMs,
        ...(args.effort ? { effort: args.effort } : {}),
      },
      (event) => {
        if (event.kind === "done") args.onStop?.(event.stopReason);
        if (event.kind !== "textDelta") return;
        full += event.text;
        args.onToken?.(full);
      },
      args.signal,
      picked ? route.routeOverride(picked) : args.model,
    ),
  );
  return full;
}

export async function completeText(args: {
  system?: string;
  user: string;
  temperature?: number;
  timeoutMs?: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
}): Promise<string> {
  if (args.idleTimeoutMs !== undefined) return streamText(args);
  const { route, picked } = await cliAgentFallback();
  const response = await route.withCliAgentErrors(picked, () =>
    completeViaBackend(
      {
        system: args.system,
        messages: [{ role: "user", content: [{ type: "text", text: args.user }] }],
        temperature: args.temperature,
        timeout_ms: args.timeoutMs,
      },
      args.signal,
      route.routeOverride(picked),
    ),
  );
  return response.text;
}
