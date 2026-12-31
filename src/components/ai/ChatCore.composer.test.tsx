import { JSDOM } from "jsdom";
import type { RenderResult } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationUsage, ModelPickerModel } from "@/components/ai/assistant-contracts";
import type { ConversationHistoryDialogProps } from "@/components/ai/history/ConversationHistoryDialog";
import type { AgentUsage } from "@oleafly/ai-core";
import type { ModelMessage, ToolSet } from "@/lib/chat-types";
import type { CompileError } from "@/lib/tauri";
import { TREE_DRAG_TYPE } from "@/lib/tree-drag";
import type { ChatMessage, ChatTurnChanges, StoredChat } from "@/store/chats";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };

interface RunOutcome {
  text: string;
  usage: { input: number; output: number };
  steps: number;
  stopped_at_cap: boolean;
  error: string | null;
  stop_reason?: string | null;
  error_kind?: string | null;
}

interface HarnessOptions {
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  signal?: AbortSignal;
  threadId?: string;
  clientTurnId?: string;
  effort?: string;
  web?: { search: boolean; fetch: boolean };
  endRun?: (calls: readonly { name: string; args: unknown; output: unknown }[]) => string | null;
  replyLimit?: number;
  onRequestId?: (requestId: string) => void;
  handlers: {
    onStep?: (step: number) => void;
    onText: (text: string) => void;
    onToolCall: (call: { id: string; name: string; args: unknown }) => void | Promise<void>;
    onToolResult: (result: { id: string; output: unknown }) => void;
    onUsage?: (
      usage: AgentUsage,
      extras?: { lastStep?: AgentUsage; contextWindow?: number },
    ) => void;
    onRetry?: (attempt: number, max: number) => void;
    onNotice?: (code: string, detail: string | null) => void;
    onReasoningStart?: () => void;
    onReasoningDelta?: (chunk: string) => void;
    onReasoningEnd?: () => void;
  };
}

interface PendingRun {
  options: HarnessOptions;
  resolve: (outcome: RunOutcome) => void;
}

interface MessageItemProps {
  msg: ChatMessage;
  live?: boolean;
  activity?: string | null;
  regenerateKind?: "regenerate" | "retry";
  editable?: boolean;
  onMessageAction?: (action: "regenerate" | "edit", messageId: string) => void;
}

const { EFFORT_MODEL } = vi.hoisted(() => ({ EFFORT_MODEL: "gpt-effort" }));

type PickerMockProps = {
  model: ModelPickerModel;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  dataTour?: string;
};

const mocks = vi.hoisted(() => ({
  runs: [] as PendingRun[],
  runAgentHarness: vi.fn(),
  runTool: vi.fn(),
  agentProbeModel: vi.fn(),
  agentWebSearchReady: vi.fn(),
  agentSteer: vi.fn(),
  agentThreadRead: vi.fn(),
  agentThreadArchive: vi.fn(),
  agentThreadFork: vi.fn(),
  agentThreadRollback: vi.fn(),
  agentThreadDelete: vi.fn(),
  claimPrewarmed: vi.fn(),
  providerCredit: vi.fn(),
  approvalsList: vi.fn(),
  approvalsSet: vi.fn(),
  approvalsModeGet: vi.fn(),
  approvalsModeSet: vi.fn(),
  chatRead: vi.fn(),
  getConfig: vi.fn(),
  gitHeadOid: vi.fn(),
  gitLog: vi.fn(),
  gitShow: vi.fn(),
  gitStatus: vi.fn(),
  mcpAgentToolsList: vi.fn(),
  readFileContent: vi.fn(),
  flushOpenFilesToDisk: vi.fn(),
  agentTurnBegin: vi.fn(),
  agentTurnFinish: vi.fn(),
  agentTurnStatus: vi.fn(),
  agentTurnRevert: vi.fn(),
  checkProjectBudget: vi.fn(),
  buildWorkspaceContext: vi.fn(),
  retrieveProjectChunks: vi.fn(),
  toastError: vi.fn(),
  toastErrorUnique: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  logError: vi.fn(),
  refetchSkills: vi.fn(),
  skillEntries: [] as Array<Record<string, unknown>>,
  storeToolImage: vi.fn(),
  attachmentObjectUrl: vi.fn(),
  queryUsageReport: vi.fn(),
  exportChatMarkdown: vi.fn(),
  messageItemProps: [] as MessageItemProps[],
  modelSelectorProps: null as null | {
    providerId?: string;
    modelId?: string;
    groups?: Array<{ id: string; models: ReadonlyArray<{ id: string }> }>;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onChange?: (providerId: string, modelId: string) => void;
  },
  pickerModel: null as null | ModelPickerModel,
  pickerTour: undefined as string | undefined,
  historyProps: null as null | {
    open: boolean;
    onClose: () => void;
    onOpen: (chat: StoredChat) => void;
    onDelete: (chatId: string) => void;
  },
}));

const { attachmentStore, attachmentReadFailures, normalizeExtras } = vi.hoisted(() => ({
  attachmentStore: new Map<string, { name: string; mime: string; bytes: Uint8Array }>(),
  attachmentReadFailures: new Set<string>(),
  normalizeExtras: new Map<string, Record<string, unknown>>(),
}));

vi.mock("./agent-turn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agent-turn")>()),
  runAgentHarness: (options: HarnessOptions) => mocks.runAgentHarness(options),
}));

vi.mock("@oleafly/ai-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@oleafly/ai-core")>()),
  effortChoicesFor: (_providerId: string, modelId: string) =>
    modelId === EFFORT_MODEL ? ["low", "medium", "high"] : [],
}));

vi.mock("@/lib/agent-backend", () => ({
  agentSteer: (...args: unknown[]) => mocks.agentSteer(...args),
  agentThreadRead: (...args: unknown[]) => mocks.agentThreadRead(...args),
  agentThreadArchive: (...args: unknown[]) => mocks.agentThreadArchive(...args),
  agentThreadFork: (...args: unknown[]) => mocks.agentThreadFork(...args),
  agentThreadRollback: (...args: unknown[]) => mocks.agentThreadRollback(...args),
  agentThreadDelete: (...args: unknown[]) => mocks.agentThreadDelete(...args),
  agentThreadClaimPrewarmed: (...args: unknown[]) => mocks.claimPrewarmed(...args),
  providerCredit: (...args: unknown[]) => mocks.providerCredit(...args),
}));

vi.mock("@/lib/attachments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/attachments")>();
  return {
    ...actual,
    attachmentPut: async (_scope: string | null, name: string, mime: string, bytes: Uint8Array) => {
      const sha256 = `sha-${name}`;
      attachmentStore.set(sha256, { name, mime, bytes });
      return { sha256, name, mime, size: bytes.length, pages: null, hasText: false };
    },
    attachmentPutText: async (_scope: string | null, sha256: string) => {
      const entry = attachmentStore.get(sha256);
      return {
        sha256,
        name: entry?.name ?? "",
        mime: entry?.mime ?? "",
        size: 0,
        pages: null,
        hasText: true,
      };
    },
    attachmentRead: async (_scope: string | null, sha256: string) => {
      const entry = attachmentStore.get(sha256);
      if (!entry) throw new Error("missing");
      return entry.bytes.slice().buffer;
    },
    attachmentText: async (_scope: string | null, sha256: string) => {
      if (attachmentReadFailures.has(sha256)) throw new Error("attachment store unavailable");
      const entry = attachmentStore.get(sha256);
      return entry ? new TextDecoder().decode(entry.bytes) : null;
    },
    attachmentGc: async () => 0,
    storeToolImage: (...args: unknown[]) => mocks.storeToolImage(...args),
    attachmentObjectUrl: (...args: unknown[]) => mocks.attachmentObjectUrl(...args),
  };
});

vi.mock("@/lib/attachments-normalize", () => ({
  normalizeAttachment: async (file: File) => ({
    name: file.name,
    mime: file.type || "text/plain",
    bytes: new TextEncoder().encode(await file.text()),
    ...normalizeExtras.get(file.name),
  }),
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  agentProbeModel: (...args: unknown[]) => mocks.agentProbeModel(...args),
  agentWebSearchReady: (...args: unknown[]) => mocks.agentWebSearchReady(...args),
  approvalsList: (...args: unknown[]) => mocks.approvalsList(...args),
  approvalsSet: (...args: unknown[]) => mocks.approvalsSet(...args),
  approvalsModeGet: (...args: unknown[]) => mocks.approvalsModeGet(...args),
  approvalsModeSet: (...args: unknown[]) => mocks.approvalsModeSet(...args),
  chatRead: (...args: unknown[]) => mocks.chatRead(...args),
  getConfig: (...args: unknown[]) => mocks.getConfig(...args),
  gitHeadOid: (...args: unknown[]) => mocks.gitHeadOid(...args),
  gitLog: (...args: unknown[]) => mocks.gitLog(...args),
  gitShow: (...args: unknown[]) => mocks.gitShow(...args),
  gitStatus: (...args: unknown[]) => mocks.gitStatus(...args),
  mcpAgentToolsList: (...args: unknown[]) => mocks.mcpAgentToolsList(...args),
  readFileContent: (...args: unknown[]) => mocks.readFileContent(...args),
}));

vi.mock("@/lib/external-file-changes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/external-file-changes")>()),
  flushOpenFilesToDisk: (...args: unknown[]) => mocks.flushOpenFilesToDisk(...args),
}));

vi.mock("@/lib/agent-turns", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent-turns")>()),
  agentTurnBegin: (...args: unknown[]) => mocks.agentTurnBegin(...args),
  agentTurnFinish: (...args: unknown[]) => mocks.agentTurnFinish(...args),
  agentTurnStatus: (...args: unknown[]) => mocks.agentTurnStatus(...args),
  agentTurnRevert: (...args: unknown[]) => mocks.agentTurnRevert(...args),
}));

vi.mock("@/lib/ai-budget", () => ({
  checkProjectBudget: (...args: unknown[]) => mocks.checkProjectBudget(...args),
}));

vi.mock("@/lib/toast", () => ({
  toast: {
    error: (...args: unknown[]) => mocks.toastError(...args),
    errorUnique: (...args: unknown[]) => mocks.toastErrorUnique(...args),
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args),
  },
}));

vi.mock("@/lib/log", () => ({
  logError: (...args: unknown[]) => mocks.logError(...args),
}));

vi.mock("@/lib/ai-context", () => ({
  activeFileExcerpt: () => null,
  buildWorkspaceContext: (...args: unknown[]) => mocks.buildWorkspaceContext(...args),
}));

vi.mock("@/lib/ai-rag", () => ({
  formatRagContext: () => "",
  retrieveProjectChunks: (...args: unknown[]) => mocks.retrieveProjectChunks(...args),
  withoutRepeatedChunks: (chunks: unknown) => chunks,
}));

vi.mock("@/lib/usage-report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage-report")>()),
  queryUsageReport: (...args: unknown[]) => mocks.queryUsageReport(...args),
}));

vi.mock("@/lib/chat-export", () => ({
  exportChatMarkdown: (...args: unknown[]) => mocks.exportChatMarkdown(...args),
}));

vi.mock("@/lib/skills", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/skills")>()),
  useSkills: () => ({ data: mocks.skillEntries, refetch: mocks.refetchSkills }),
}));

vi.mock("@/contributions/ai-toolsets", () => ({
  registerAiToolsets: () => {},
}));

vi.mock("@oleafly/registry", () => ({
  registry: {
    aiToolsets: [
      {
        id: "test-tools",
        mode: "chat",
        create: () => ({
          read_file: { execute: async () => ({ content: "" }) },
          update_todos: { execute: (input: unknown) => mocks.runTool("update_todos", input) },
          replace_in_file: { execute: (input: unknown) => mocks.runTool("replace_in_file", input) },
          compile: { execute: (input: unknown) => mocks.runTool("compile", input) },
        }),
      },
      {
        id: "figure-tools",
        mode: "chat",
        source: { kind: "figure" },
        create: ({ onImage }: { onImage?: (dataUrl: string) => void }) => ({
          preview_figure: { execute: async () => ({ success: true }) },
          insert_figure: { execute: async () => ({ success: true }) },
          load_image: {
            execute: async (input: unknown) => {
              const image = (input as { image?: string } | null)?.image;
              if (image) onImage?.(image);
              return { loaded: true };
            },
          },
        }),
      },
    ],
  },
}));

vi.mock("@/components/ai/AttachmentChips", async () => {
  const React = await import("react");
  return {
    AttachmentChips: ({
      items,
      onRemove,
    }: {
      items: Array<{ id: string; name: string; status?: string }>;
      onRemove?: (id: string) => void;
    }) =>
      React.createElement(
        "div",
        null,
        items.map((item) =>
          React.createElement(
            React.Fragment,
            { key: item.id },
            React.createElement("span", { "data-status": item.status }, item.name),
            React.createElement("button", {
              type: "button",
              "aria-label": `Remove attachment ${item.name}`,
              onClick: () => onRemove?.(item.id),
            }),
          ),
        ),
      ),
  };
});

vi.mock("@/components/ai/history/ConversationHistoryDialog", () => ({
  ConversationHistoryDialog: (props: ConversationHistoryDialogProps) => {
    mocks.historyProps = {
      open: props.open,
      onClose: () => props.onOpenChange(false),
      onOpen: (chat: { id: string }) => props.onOpen?.({ kind: "builtin", chatId: chat.id }),
      onDelete: (chatId: string) => props.onDeleteChat?.(chatId),
    };
    return null;
  },
}));

vi.mock("@/components/usage/UsageReport", async () => {
  const React = await import("react");
  const { ChatUsage } = await import("@/components/ai/usage/ChatUsage");
  return {
    UsageReportDialog: ({ open, current }: { open?: boolean; current?: ConversationUsage }) =>
      open && current
        ? React.createElement(
            "section",
            { "data-testid": "usage-this-chat" },
            React.createElement(ChatUsage, { snapshot: current.snapshot, loadExtras: current.loadExtras }),
          )
        : null,
  };
});

vi.mock("@/components/ai/model-picker/AssistantModelPicker", async () => {
  const React = await import("react");
  return {
    AssistantModelPicker: ({ model, open, onOpenChange, dataTour }: PickerMockProps) => {
      mocks.pickerTour = dataTour;
      const groups = model.sources.flatMap((source) =>
        source.entries.map((entry) => {
          const found = source.groupsFor(entry.id);
          return { id: entry.id, models: found === "after-start" ? [] : found.flatMap((group) => group.models) };
        }),
      );
      mocks.modelSelectorProps = {
        providerId: model.selectedEntryId ?? undefined,
        modelId: model.selectedModelId ?? undefined,
        groups,
        open,
        onOpenChange,
        onChange: (providerId: string, modelId: string) => model.onPick(providerId, modelId),
      };
      mocks.pickerModel = model;
      return React.createElement(
        "button",
        { "aria-label": "AI model", type: "button" },
        model.selectedModelId || "Select a model",
      );
    },
  };
});

vi.mock("@/components/ai/SubagentActivity", () => ({
  SubagentActivity: () => null,
}));

vi.mock("@/store/acp-sessions", () => {
  const state = {
    open: async () => undefined,
    permissions: {} as Record<string, unknown[]>,
    activeByProject: {} as Record<string, string | null>,
  };
  const useAcpSessionsStore = Object.assign(
    <T,>(selector: (value: typeof state) => T) => selector(state),
    { getState: () => state },
  );
  return {
    useAcpSessionsStore,
    useAcpSessionView: () => null,
    acpPickComposerId: (slot: string, agentId: string) => `${slot}:acp:${agentId}`,
    attachAcpListeners: async () => () => {},
  };
});

vi.mock("@/components/branding/OleaflyAssistantMascot", () => ({
  OleaflyAssistantMascot: () => null,
}));

vi.mock("@/components/ai/chat-parts", () => ({
  MessageItem: (props: MessageItemProps) => {
    mocks.messageItemProps.push(props);
    return null;
  },
}));

vi.mock("@/components/ai/agent-status", async () => {
  const React = await import("react");
  return {
    RunStatusLine: ({ approval }: { approval?: { status: string; onApprove: () => void } }) =>
      React.createElement(
        "div",
        { "data-testid": "agent-status-pill" },
        approval?.status === "awaiting"
          ? React.createElement("button", { type: "button", onClick: approval.onApprove }, "Approve plan")
          : null,
      ),
  };
});

vi.mock("@/components/ai/chat-errors", () => ({
  formatError: (error: unknown, _label?: string, kind?: string | null) =>
    kind ? `[${kind}] ${String(error)}` : String(error),
  formatToolOutput: (output: unknown) =>
    typeof output === "string" ? output : JSON.stringify(output),
}));

let ChatCore: typeof import("./ChatCore").ChatCore;
let resetProviderConfigCache: typeof import("./provider-config").resetProviderConfigCache;
let workspaceSessionMemory: typeof import("./scope-model-memory").workspaceSessionMemory;
let LATEX_ENGINE: typeof import("@/lib/document-engine").LATEX_ENGINE;
let formatUsd: typeof import("@/lib/ai-pricing").formatUsd;
let useFilesStore: typeof import("@/store/files").useFilesStore;
let useCompileStore: typeof import("@/store/compile").useCompileStore;
let useChatsStore: typeof import("@/store/chats").useChatsStore;
let useComposerDrafts: typeof import("@/store/composer-drafts").useComposerDrafts;
let builtinComposerId: typeof import("@/store/composer-drafts").builtinComposerId;
let useSettingsStore: typeof import("@/store/settings").useSettingsStore;
let useApprovalModeStore: typeof import("@/store/approval-mode").useApprovalModeStore;
let useAgentTurnsStore: typeof import("@/store/agent-turns").useAgentTurnsStore;
let useAgentTodoStore: typeof import("@/store/agent-todos").useAgentTodoStore;
let useAgentFileChangesStore: typeof import("@/store/agent-file-changes").useAgentFileChangesStore;
let usePlanModeStore: typeof import("@/store/plan-mode").usePlanModeStore;
let usePlanApprovalStore: typeof import("@/store/plan-approval").usePlanApprovalStore;
let useChatGoalStore: typeof import("@/store/chat-goal").useChatGoalStore;
let useAiToolSettingsStore: typeof import("@/store/ai-tool-settings").useAiToolSettingsStore;
let useAssistantRuntimeStore: typeof import("@/store/assistant-runtime").useAssistantRuntimeStore;
let useAgentHandoffStore: typeof import("@/store/agent-handoff").useAgentHandoffStore;
let registerComposerContextKind: typeof import("@/lib/composer-context").registerComposerContextKind;
let compileErrorsItem: typeof import("@/features/ask-ai-compile-errors").compileErrorsItem;
let activeChatRun: typeof import("./chat-run-registry").activeChatRun;
let AgentTabFrameContext: typeof import("./tabs/agent-tab-frame").AgentTabFrameContext;
let endChatRun: typeof import("./chat-run-registry").endChatRun;
let act: typeof import("@testing-library/react").act;
let cleanup: typeof import("@testing-library/react").cleanup;
let fireEvent: typeof import("@testing-library/react").fireEvent;
let render: typeof import("@testing-library/react").render;
let waitFor: typeof import("@testing-library/react").waitFor;
let within: typeof import("@testing-library/react").within;
let createElement: typeof import("react").createElement;
let Fragment: typeof import("react").Fragment;
let QueryClientProvider: typeof import("@tanstack/react-query").QueryClientProvider;
let createAppQueryClient: typeof import("@/lib/query").createAppQueryClient;
let projectSequence = 0;

beforeAll(async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost",
  });
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: dom.window },
    document: { configurable: true, value: dom.window.document },
    navigator: { configurable: true, value: dom.window.navigator },
    HTMLElement: { configurable: true, value: dom.window.HTMLElement },
    HTMLButtonElement: { configurable: true, value: dom.window.HTMLButtonElement },
    HTMLFormElement: { configurable: true, value: dom.window.HTMLFormElement },
    HTMLInputElement: { configurable: true, value: dom.window.HTMLInputElement },
    HTMLTextAreaElement: { configurable: true, value: dom.window.HTMLTextAreaElement },
    Element: { configurable: true, value: dom.window.Element },
    Node: { configurable: true, value: dom.window.Node },
    DocumentFragment: { configurable: true, value: dom.window.DocumentFragment },
    NodeFilter: { configurable: true, value: dom.window.NodeFilter },
    Event: { configurable: true, value: dom.window.Event },
    CustomEvent: { configurable: true, value: dom.window.CustomEvent },
    File: { configurable: true, value: dom.window.File },
    FileReader: { configurable: true, value: dom.window.FileReader },
    MutationObserver: { configurable: true, value: dom.window.MutationObserver },
    getComputedStyle: {
      configurable: true,
      value: dom.window.getComputedStyle.bind(dom.window),
    },
  });
  const requestFrame = (callback: FrameRequestCallback) =>
    dom.window.setTimeout(() => callback(Date.now()), 0);
  const cancelFrame = (handle: number) => dom.window.clearTimeout(handle);
  Object.defineProperties(globalThis, {
    requestAnimationFrame: { configurable: true, value: requestFrame },
    cancelAnimationFrame: { configurable: true, value: cancelFrame },
  });
  Object.defineProperties(dom.window, {
    requestAnimationFrame: { configurable: true, value: requestFrame },
    cancelAnimationFrame: { configurable: true, value: cancelFrame },
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperties(dom.window.HTMLElement.prototype, {
    attachEvent: { configurable: true, value: () => {} },
    detachEvent: { configurable: true, value: () => {} },
  });

  vi.resetModules();
  await (await import("./acp/tests/ui-fixtures")).initTestI18n();
  ({ createElement, Fragment } = await import("react"));
  ({ act, cleanup, fireEvent, render, waitFor, within } = await import("@testing-library/react"));
  ({ QueryClientProvider } = await import("@tanstack/react-query"));
  ({ createAppQueryClient } = await import("@/lib/query"));
  ({ ChatCore } = await import("./ChatCore"));
  ({ resetProviderConfigCache } = await import("./provider-config"));
  ({ workspaceSessionMemory } = await import("./scope-model-memory"));
  ({ LATEX_ENGINE } = await import("@/lib/document-engine"));
  ({ formatUsd } = await import("@/lib/ai-pricing"));
  ({ useFilesStore } = await import("@/store/files"));
  ({ useCompileStore } = await import("@/store/compile"));
  ({ useChatsStore } = await import("@/store/chats"));
  ({ useComposerDrafts, builtinComposerId } = await import("@/store/composer-drafts"));
  ({ useSettingsStore } = await import("@/store/settings"));
  ({ useApprovalModeStore } = await import("@/store/approval-mode"));
  ({ useAgentTurnsStore } = await import("@/store/agent-turns"));
  ({ useAgentTodoStore } = await import("@/store/agent-todos"));
  ({ useAgentFileChangesStore } = await import("@/store/agent-file-changes"));
  ({ usePlanModeStore } = await import("@/store/plan-mode"));
  ({ usePlanApprovalStore } = await import("@/store/plan-approval"));
  ({ useChatGoalStore } = await import("@/store/chat-goal"));
  ({ useAiToolSettingsStore } = await import("@/store/ai-tool-settings"));
  ({ useAssistantRuntimeStore } = await import("@/store/assistant-runtime"));
  ({ useAgentHandoffStore } = await import("@/store/agent-handoff"));
  ({ registerComposerContextKind } = await import("@/lib/composer-context"));
  ({ compileErrorsItem } = await import("@/features/ask-ai-compile-errors"));
  ({ activeChatRun, endChatRun } = await import("./chat-run-registry"));
  ({ AgentTabFrameContext } = await import("./tabs/agent-tab-frame"));
  await import("@/components/usage/UsageReport");
  await import("./usage/UsagePopover");
  await import("@/lib/attachments-intake");
  await import("@/lib/chat-attachments");
  await (await import("./conversation-lazy")).preloadConversation();
}, 60_000);

afterEach(() => cleanup());

beforeEach(() => {
  const active = activeChatRun();
  if (active) endChatRun(active);
  resetProviderConfigCache();
  workspaceSessionMemory.save({ providerId: "", modelId: "" });
  mocks.runs.length = 0;
  mocks.messageItemProps.length = 0;
  mocks.modelSelectorProps = null;
  mocks.historyProps = null;
  attachmentStore.clear();
  attachmentReadFailures.clear();
  normalizeExtras.clear();
  mocks.agentProbeModel
    .mockReset()
    .mockResolvedValue({ verdict: "verified", reason: "", probedAt: 1 });
  mocks.runTool.mockReset().mockResolvedValue({ success: true });
  mocks.agentWebSearchReady.mockReset().mockResolvedValue(true);
  mocks.agentSteer.mockReset().mockResolvedValue({ status: "delivered" });
  mocks.agentThreadRead.mockReset().mockResolvedValue([]);
  mocks.agentThreadArchive.mockReset().mockResolvedValue(true);
  mocks.agentThreadFork.mockReset().mockResolvedValue("thread-forked");
  mocks.agentThreadRollback.mockReset().mockResolvedValue([]);
  mocks.agentThreadDelete.mockReset().mockResolvedValue(undefined);
  mocks.claimPrewarmed.mockReset().mockResolvedValue(null);
  mocks.providerCredit.mockReset().mockResolvedValue(null);
  mocks.approvalsList.mockReset().mockResolvedValue({});
  mocks.approvalsSet.mockReset().mockResolvedValue(undefined);
  mocks.approvalsModeGet.mockReset().mockResolvedValue("approve-for-me");
  mocks.approvalsModeSet.mockReset().mockResolvedValue(undefined);
  mocks.chatRead.mockReset().mockRejectedValue(new Error("no chat file"));
  mocks.getConfig.mockReset().mockResolvedValue({
    ai_provider: "openai",
    ai_model: "gpt-4o",
    ai_api_key: "test-key",
    ai_keys: { openai: "test-key" },
    ai_provider_models: {},
    ai_custom_providers: [],
    ai_system_prompt: "",
    ai_personas: [],
  });
  mocks.gitHeadOid.mockReset().mockResolvedValue(null);
  mocks.gitLog.mockReset().mockResolvedValue([]);
  mocks.gitShow.mockReset().mockResolvedValue("");
  mocks.gitStatus.mockReset().mockResolvedValue([]);
  mocks.mcpAgentToolsList.mockReset().mockResolvedValue([]);
  mocks.readFileContent.mockReset().mockResolvedValue("");
  mocks.flushOpenFilesToDisk.mockReset().mockResolvedValue(undefined);
  mocks.agentTurnBegin.mockReset().mockResolvedValue({ snapshotId: "snap-1", unavailable: null });
  mocks.agentTurnFinish.mockReset().mockResolvedValue({
    snapshotId: "snap-1",
    files: [],
    moreFiles: 0,
    skipped: [],
    overlapped: false,
    unavailable: null,
  });
  mocks.agentTurnStatus.mockReset().mockResolvedValue({ expired: false, files: [] });
  mocks.agentTurnRevert.mockReset();
  mocks.checkProjectBudget.mockReset().mockResolvedValue("ok");
  mocks.buildWorkspaceContext.mockReset().mockResolvedValue("");
  mocks.retrieveProjectChunks.mockReset().mockResolvedValue([]);
  mocks.toastError.mockReset();
  mocks.toastErrorUnique.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.toastInfo.mockReset();
  mocks.logError.mockReset().mockResolvedValue(undefined);
  mocks.refetchSkills.mockReset().mockResolvedValue(undefined);
  mocks.skillEntries.length = 0;
  mocks.storeToolImage.mockReset().mockResolvedValue(null);
  mocks.attachmentObjectUrl.mockReset().mockResolvedValue("blob:attachment");
  mocks.queryUsageReport
    .mockReset()
    .mockResolvedValue({ totals: { costKnownRecords: 0, estimatedCostUsd: 0 } });
  mocks.exportChatMarkdown.mockReset().mockResolvedValue("saved");
  mocks.runAgentHarness.mockReset().mockImplementation(
    (options: HarnessOptions) =>
      new Promise((resolve) => {
        options.onRequestId?.(`request-${mocks.runs.length + 1}`);
        options.handlers.onStep?.(0);
        mocks.runs.push({ options, resolve });
      }),
  );
  try {
    localStorage.clear();
    window.sessionStorage.clear();
  } catch {
    void 0;
  }
  const projectId = `composer-project-${++projectSequence}`;
  const chat: StoredChat = {
    id: "chat-1",
    projectId,
    title: "New chat",
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    headOid: null,
  };
  useFilesStore.setState({
    projectId,
    projectName: "Test project",
    projectKind: "",
    mainDoc: "main.tex",
    engine: LATEX_ENGINE,
    engineLoaded: true,
    tree: [],
  });
  useChatsStore.setState({
    projectId,
    chats: [chat],
    activeId: chat.id,
    live: {},
    saveProblems: {},
    skippedOnLoad: 0,
  });
  useComposerDrafts.setState({ drafts: {} });
  useSettingsStore.setState({
    chatFloating: false,
    settingsInitialSection: "general",
    settingsOpen: false,
    settingsScrollTarget: null,
    aiComposerHeight: 56,
  });
  useApprovalModeStore.setState({ modes: {}, loaded: {}, persisted: {} });
  useAgentTurnsStore.getState().reset();
  useAgentTodoStore.getState().clear();
  useAgentFileChangesStore.setState({ turns: {}, activeTurnByChat: {}, lastTurnByChat: {} });
  usePlanModeStore.setState({ enabledByProject: {}, loaded: {} });
  usePlanApprovalStore.setState({ byChat: {}, loaded: {} });
  useChatGoalStore.setState({ goalsByProject: {}, loaded: {} });
  useAiToolSettingsStore.setState({ enabledByName: {} });
  useAssistantRuntimeStore.setState({ runtime: "built-in" });
  useAgentHandoffStore.setState({ pendingPrompt: null, autoSend: false, pendingImages: [] });
  useCompileStore.setState({ errors: [] });
  useFilesStore.setState({ files: {} });
});

async function renderChat(): Promise<RenderResult> {
  const rendered = render(
    createElement(
      QueryClientProvider,
      { client: createAppQueryClient() },
      createElement(ChatCore),
    ),
  );
  await waitFor(() => {
    expect(rendered.container.querySelector('[data-tour-configured="true"]')).not.toBeNull();
  });
  return rendered;
}

async function openHistory() {
  fireEvent.click(within(document.body).getByRole("button", { name: enAi.header.chatHistory }));
  await waitFor(() => expect(mocks.historyProps?.open).toBe(true));
}

function composerBox(): HTMLTextAreaElement {
  const box = document.querySelector("[data-chat-composer] textarea");
  if (!(box instanceof HTMLTextAreaElement)) throw new Error("composer missing");
  return box;
}

function changeComposer(text: string) {
  fireEvent.change(composerBox(), { target: { value: text } });
}

function pressEnter() {
  fireEvent.keyDown(composerBox(), { key: "Enter" });
}

function sendFromComposer(text: string) {
  changeComposer(text);
  pressEnter();
}

async function completeRun(index: number, text: string, outcome: Partial<RunOutcome> = {}) {
  await act(async () => {
    const run = mocks.runs[index];
    run.options.handlers.onText(text);
    run.resolve({
      text,
      usage: { input: 0, output: 0 },
      steps: 1,
      stopped_at_cap: false,
      error: null,
      ...outcome,
    });
  });
  await waitFor(() => expect(activeChatRun()).toBeNull());
}

function lastUserContent(index: number) {
  return mocks.runs[index].options.messages.at(-1)?.content;
}

function plainTranscript(messages: ModelMessage[]) {
  return messages.map((message) => ({ role: message.role, content: message.content }));
}

function savedMessages(chatId = "chat-1"): ChatMessage[] {
  return useChatsStore.getState().byId(chatId)?.messages ?? [];
}

function seedChat(messages: ChatMessage[], extra: Partial<StoredChat> = {}) {
  useChatsStore.setState((state) => ({
    chats: state.chats.map((chat) =>
      chat.id === "chat-1" ? { ...chat, ...extra, messages } : chat,
    ),
  }));
}

function composerDraft() {
  const { projectId, activeId } = { ...useFilesStore.getState(), ...useChatsStore.getState() };
  return useComposerDrafts.getState().drafts[builtinComposerId(projectId, activeId)];
}

function fileInput(rendered: RenderResult): HTMLInputElement {
  const input = rendered.container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("attachment input missing");
  return input;
}

async function attach(rendered: RenderResult, files: File[]) {
  fireEvent.change(fileInput(rendered), { target: { files } });
  for (const file of files) {
    await waitFor(() =>
      expect(rendered.getByText(file.name)).toHaveAttribute("data-status", "ready"),
    );
  }
}

function textFile(name: string, text: string) {
  return new File([text], name, { type: "text/plain", lastModified: 1 });
}

function imageFile(name: string) {
  return new File(["png-bytes"], name, { type: "image/png", lastModified: 1 });
}

function pdfFile(name: string, body = "%PDF-1.7") {
  return new File([body], name, { type: "application/pdf", lastModified: 1 });
}

function treeTransfer(path: string) {
  return {
    types: [TREE_DRAG_TYPE],
    files: [],
    effectAllowed: "move",
    dropEffect: "none",
    getData: (type: string) => (type === TREE_DRAG_TYPE ? path : ""),
  };
}

function configureModel(model: { id: string; name?: string; metadata?: Record<string, unknown> }) {
  mocks.getConfig.mockResolvedValue({
    ai_provider: "openai",
    ai_model: model.id,
    ai_api_key: "test-key",
    ai_keys: { openai: "test-key" },
    ai_provider_models: model.metadata
      ? {
          openai: [
            {
              id: model.id,
              name: model.name ?? model.id,
              enabled: true,
              source: "fetched",
              trust: "verified",
              metadata: model.metadata,
            },
          ],
        }
      : {},
    ai_model_probes: {},
    ai_custom_providers: [],
    ai_system_prompt: "",
    ai_personas: [],
  });
}

function textOnlyMetadata(name: string) {
  return {
    name,
    inputModalities: ["text"],
    outputModalities: ["text"],
    toolCall: true,
    reasoning: false,
    attachment: true,
    structuredOutput: false,
    status: "active",
  };
}

function skillEntry(overrides: Record<string, unknown> & { id: string }): Record<string, unknown> {
  return {
    name: overrides.id,
    description: `Description for ${overrides.id}.`,
    instructions: `Instructions for ${overrides.id}.`,
    dir: `/skills/${overrides.id}`,
    files: [],
    license: null,
    compatibility: null,
    allowedTools: [],
    version: null,
    author: null,
    tier: "user",
    phase: null,
    tools: [],
    source: "user",
    packVersion: null,
    updateAvailable: false,
    projectEnabled: false,
    enabled: false,
    removable: true,
    validation: { status: "valid" },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function effortLabel(level: string) {
  return enAi.effort.ariaLabel.replace("{{level}}", level);
}

async function pickEffort(rendered: RenderResult, value: string) {
  fireEvent.click(rendered.getByTestId("ai-effort-selector"));
  const { slideTo } = await import("@/components/ai/acp/tests/slide-to");
  fireEvent.keyDown(await slideTo(value), { key: "Escape" });
}

function webToggle(): HTMLElement {
  const toggle = document.querySelector<HTMLElement>('[data-testid="ai-web-toggle"]');
  if (!toggle) throw new Error("web toggle missing");
  return toggle;
}

function webPressed(): boolean {
  return webToggle().getAttribute("aria-pressed") === "true";
}

function webLocked(): boolean {
  return webToggle().getAttribute("aria-disabled") === "true";
}

function toggleWeb() {
  fireEvent.click(webToggle());
}

function headerButton(rendered: RenderResult, name: string) {
  return within(rendered.getByTestId("assistant-header-actions")).getByRole("button", { name });
}

async function openUsageReport(rendered: RenderResult) {
  fireEvent.click(headerButton(rendered, enAi.header.usageReport));
  return rendered.findByTestId("usage-this-chat");
}

function turnChangesFor(paths: string[]): ChatTurnChanges {
  return {
    snapshotId: "snap-1",
    files: paths.map((path, index) => ({
      index,
      path,
      change: "modified",
      beforeSize: 1,
      afterSize: 2,
      added: 1,
      removed: 1,
      alsoEditedHere: false,
      build: false,
    })),
    moreFiles: 0,
    skipped: [],
    overlapped: false,
    unavailable: null,
  };
}

function rowProps(messageId: string): MessageItemProps | undefined {
  for (let index = mocks.messageItemProps.length - 1; index >= 0; index -= 1) {
    const props = mocks.messageItemProps[index];
    if (props.msg.id === messageId) return props;
  }
  return undefined;
}

async function messageAction(action: "regenerate" | "edit", messageId: string) {
  const onMessageAction = mocks.messageItemProps.at(-1)?.onMessageAction;
  if (!onMessageAction) throw new Error("message actions are not wired");
  await act(async () => {
    onMessageAction(action, messageId);
  });
}

describe("ChatCore composer, drafts and attachments", () => {
  it("shows the new-thread placeholder and the home headline while the chat is empty", async () => {
    const rendered = await renderChat();
    expect(composerBox()).toHaveAttribute("placeholder", enAi.composer.placeholderNewThread);
    expect(rendered.container.querySelector('[data-assistant-home] [data-testid="assistant-home"]')).not.toBeNull();
    expect(rendered.getByTestId("assistant-home-shelf")).toBeInTheDocument();

    sendFromComposer("First question");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(composerBox()).toHaveAttribute("placeholder", enAi.composer.placeholderDefault);
    expect(rendered.container.querySelector("[data-assistant-home]")).toBeNull();
    await completeRun(0, "Answered.");
  });

  it("docks a delegated agent's request on the composer, titled by the sub-agent, and holds the draft until it is answered", async () => {
    const sessions = (await import("@/store/acp-sessions")).useAcpSessionsStore.getState();
    try {
      seedChat([
        { id: "u1", role: "user", content: "Check the sources" },
        {
          id: "a1",
          role: "assistant",
          content: "Asked a helper.",
          subagents: [
            { id: "helper", label: "Sources", state: "permission", runtime: "acp", sessionId: "acp-child-1", agentId: "claude" },
          ],
        },
      ]);
      act(() => useAgentTurnsStore.setState({ threadByChat: { "chat-1": "thread-parent" } }));
      sessions.permissions = {
        "acp-child-1": [
          {
            id: "request-1",
            sessionId: "acp-child-1",
            turnId: "turn-1",
            title: "Read the linked evidence?",
            toolCallId: "tool-1",
            kind: "read",
            options: [
              { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
              { optionId: "reject-once", name: "Decline", kind: "reject_once" },
            ],
            expiresAt: Date.now() + 60_000,
          },
        ],
      };
      const rendered = await renderChat();

      const strip = await rendered.findByTestId("approval-strip");
      expect(strip).toHaveAccessibleName(`${enAi.approvalRow.kind.read} · claude`);
      expect(strip).toHaveTextContent("Read the linked evidence?");
      expect(rendered.container.querySelector("[data-composer-dock] [data-testid=\"approval-strip\"]")).not.toBeNull();
      expect(rendered.queryByTestId("assistant-approval-notice")).toBeNull();
      expect(composerBox()).toHaveAttribute("placeholder", enAi.composer.approvalPending);
      changeComposer("Summarise them next");
      pressEnter();
      expect(mocks.runs).toHaveLength(0);
      expect(composerBox()).toHaveValue("Summarise them next");
    } finally {
      sessions.permissions = {};
    }
  });

  it("keeps a draft's attachments when the panel remounts", async () => {
    const first = await renderChat();
    changeComposer("Compare with my notes");
    await attach(first, [textFile("notes.txt", "draft notes")]);
    first.unmount();

    const second = await renderChat();
    expect(composerBox()).toHaveValue("Compare with my notes");
    expect(second.getByText("notes.txt")).toHaveAttribute("data-status", "ready");

    pressEnter();
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(lastUserContent(0)).toEqual([
      { type: "text", text: "Compare with my notes" },
      { type: "text", text: 'Attached file "notes.txt":\n\ndraft notes' },
    ]);
    await waitFor(() => expect(second.queryByText("notes.txt")).toBeNull());
    expect(composerBox()).toHaveValue("");
    expect(composerDraft()).toBeUndefined();
    await completeRun(0, "Compared.");
  });

  it("keeps each project's draft when switching projects", async () => {
    const rendered = await renderChat();
    const firstProject = useFilesStore.getState().projectId as string;
    changeComposer("Draft for the first project");
    await attach(rendered, [textFile("first.txt", "first")]);

    act(() => {
      useFilesStore.setState({ projectId: "composer-project-other", projectName: "Other project" });
    });
    expect(composerBox()).toHaveValue("");
    expect(rendered.queryByText("first.txt")).toBeNull();
    changeComposer("Draft for the other project");

    act(() => {
      useFilesStore.setState({ projectId: firstProject, projectName: "Test project" });
    });
    expect(composerBox()).toHaveValue("Draft for the first project");
    expect(rendered.getByText("first.txt")).toHaveAttribute("data-status", "ready");
    expect(useComposerDrafts.getState().drafts["composer-project-other:builtin"]).toEqual({
      text: "Draft for the other project",
      attachments: [],
      context: [],
    });
  });

  it("sends image attachments by reference and inlines text files", async () => {
    normalizeExtras.set("scan.pdf", {
      pages: 3,
      pageImages: [{ mime: "image/png", bytes: new Uint8Array([1, 2]) }],
    });
    const rendered = await renderChat();
    await attach(rendered, [
      imageFile("plot.png"),
      textFile("notes.txt", "draft notes"),
      pdfFile("scan.pdf"),
    ]);

    sendFromComposer("Compare the plot, the notes and the scan");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(lastUserContent(0)).toEqual([
      { type: "text", text: "Compare the plot, the notes and the scan" },
      { type: "attachment", sha256: "sha-plot.png", name: "plot.png", mime: "image/png" },
      { type: "text", text: 'Attached file "notes.txt":\n\ndraft notes' },
      { type: "attachment", sha256: "sha-scan.pdf", name: "scan.pdf", mime: "application/pdf" },
      {
        type: "attachment",
        sha256: "sha-scan.pdf page 1.png",
        name: "scan.pdf page 1.png",
        mime: "image/png",
      },
    ]);
    await completeRun(0, "Compared.");
  });

  it("saves each attachment's hash, size and pages on the user message", async () => {
    normalizeExtras.set("paper.pdf", { pages: 12, text: "[Page 1]\nAbstract" });
    normalizeExtras.set("scan.pdf", {
      pages: 2,
      pageImages: [{ mime: "image/png", bytes: new Uint8Array([7]) }],
    });
    const rendered = await renderChat();
    await attach(rendered, [
      textFile("notes.txt", "draft notes"),
      pdfFile("paper.pdf", "%PDF-1.7 paper"),
      pdfFile("scan.pdf", "%PDF scan"),
    ]);

    sendFromComposer("Summarise the paper");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const user = savedMessages().at(-2);
    expect(user).toMatchObject({ role: "user", content: "Summarise the paper" });
    expect(user?.turnId).toBe(mocks.runs[0].options.clientTurnId);
    expect(user?.attachments).toEqual([
      { name: "notes.txt", mediaType: "text/plain", sha256: "sha-notes.txt", size: 11, kind: "text" },
      {
        name: "paper.pdf",
        mediaType: "application/pdf",
        sha256: "sha-paper.pdf",
        size: 14,
        kind: "pdf",
        pages: 12,
        hasText: true,
      },
      {
        name: "scan.pdf",
        mediaType: "application/pdf",
        sha256: "sha-scan.pdf",
        size: 9,
        kind: "pdf",
        pages: 2,
        hasText: false,
        pageImages: [{ sha256: "sha-scan.pdf page 1.png", mime: "image/png" }],
      },
    ]);
    await completeRun(0, "Summarised.");
  });

  it("sends attachments again on the next message from recent turns", async () => {
    const rendered = await renderChat();
    await attach(rendered, [imageFile("plot.png"), textFile("notes.txt", "draft notes")]);
    sendFromComposer("Read these");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Read them.");

    sendFromComposer("What changed since then?");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Read these" },
          { type: "attachment", sha256: "sha-plot.png", name: "plot.png", mime: "image/png" },
          { type: "text", text: 'Attached file "notes.txt":\n\ndraft notes' },
        ],
      },
      { role: "assistant", content: "Read them." },
      { role: "user", content: "What changed since then?" },
    ]);
    await completeRun(1, "Nothing yet.");
  });

  it("waits for attachments that are still being prepared before sending", async () => {
    const rendered = await renderChat();
    const reading = deferred<string>();
    const slow = textFile("slow.txt", "unused");
    Object.defineProperty(slow, "text", { value: () => reading.promise });
    fireEvent.change(fileInput(rendered), { target: { files: [slow] } });
    await waitFor(() =>
      expect(rendered.getByText("slow.txt")).toHaveAttribute("data-status", "processing"),
    );

    sendFromComposer("Read the slow file");
    expect(rendered.getByRole("button", { name: enAi.composer.send })).toBeDisabled();
    fireEvent.click(rendered.getByRole("button", { name: enAi.suggestions.recompile }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mocks.runs).toHaveLength(0);
    expect(activeChatRun()).toBeNull();
    expect(composerBox()).toHaveValue("Read the slow file");

    await act(async () => reading.resolve("slow contents"));
    await waitFor(() =>
      expect(rendered.getByText("slow.txt")).toHaveAttribute("data-status", "ready"),
    );
    pressEnter();
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(lastUserContent(0)).toEqual([
      { type: "text", text: "Read the slow file" },
      { type: "text", text: 'Attached file "slow.txt":\n\nslow contents' },
    ]);
    await completeRun(0, "Read it.");
  });

  it("sends the message text alone when its attachments cannot be prepared", async () => {
    const rendered = await renderChat();
    await attach(rendered, [textFile("notes.txt", "draft notes")]);
    attachmentReadFailures.add("sha-notes.txt");

    sendFromComposer("Use the notes");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.messages).toEqual([{ role: "user", content: "Use the notes" }]);
    expect(mocks.logError).toHaveBeenCalledWith(
      "prepare chat messages",
      expect.objectContaining({ message: "attachment store unavailable" }),
    );
    expect(savedMessages().at(-2)?.attachments).toEqual([
      expect.objectContaining({ name: "notes.txt", sha256: "sha-notes.txt" }),
    ]);
    await completeRun(0, "Used them.");
  });

  it("sends and saves the message without the characters macOS gives function keys", async () => {
    await renderChat();
    sendFromComposer("Say hello in five words.\uF72B");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.messages).toEqual([{ role: "user", content: "Say hello in five words." }]);
    expect(savedMessages().at(-2)?.content).toBe("Say hello in five words.");
    await completeRun(0, "Hello there, how are you?");
  });

  it("mentions a project file dropped on the composer", async () => {
    useFilesStore.setState({
      tree: [
        { path: "figures", is_dir: true },
        { path: "figures/plot.png", is_dir: false },
      ],
    });
    const rendered = await renderChat();
    changeComposer("Compare");
    composerBox().setSelectionRange(7, 7);
    const root = rendered.container.querySelector("[data-chat-composer]");
    if (!(root instanceof HTMLElement)) throw new Error("composer root missing");

    const file = treeTransfer("figures/plot.png");
    fireEvent.dragEnter(root, { dataTransfer: file });
    expect(rendered.getByText(enAi.attachments.dropProjectFile)).toBeTruthy();
    fireEvent.drop(root, { dataTransfer: file });
    expect(composerBox()).toHaveValue("Compare @figures/plot.png ");
    expect(rendered.queryByText(enAi.attachments.dropProjectFile)).toBeNull();

    fireEvent.drop(root, { dataTransfer: treeTransfer("figures") });
    expect(composerBox()).toHaveValue("Compare @figures/plot.png @figures/ ");
  });

  it("notes when the selected model cannot read attached images", async () => {
    configureModel({ id: "gpt-text", name: "GPT Text", metadata: textOnlyMetadata("GPT Text") });
    const rendered = await renderChat();
    expect(rendered.queryByTestId("ai-attachment-notice")).toBeNull();

    await attach(rendered, [imageFile("plot.png")]);
    const notice = await rendered.findByTestId("ai-attachment-notice");
    expect(within(notice).getByRole("status")).toBeInTheDocument();
    expect(notice).toHaveTextContent(
      enAi.attachments.visionUnsupported.replace("{{model}}", "GPT Text"),
    );

    fireEvent.click(rendered.getByRole("button", { name: "Remove attachment plot.png" }));
    expect(rendered.queryByTestId("ai-attachment-notice")).toBeNull();

    await attach(rendered, [pdfFile("scan.pdf")]);
    expect(await rendered.findByTestId("ai-attachment-notice")).toHaveTextContent(
      enAi.attachments.scannedPdf.replace("{{name}}", "scan.pdf").replace("{{model}}", "GPT Text"),
    );
  });

  it("shows the too-long notice with an export action", async () => {
    seedChat([
      { id: "u1", role: "user", content: "Write the survey" },
      { id: "a1", role: "assistant", content: "Here is the survey." },
    ]);
    useChatsStore.setState({ saveProblems: { "chat-1": "tooLarge" } });
    mocks.exportChatMarkdown
      .mockResolvedValueOnce("saved")
      .mockResolvedValueOnce("cancelled")
      .mockRejectedValueOnce(new Error("disk full"));
    const rendered = await renderChat();

    const banner = rendered.getByTestId("ai-chat-too-large");
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveTextContent(enAi.conversation.tooLargeToSave);
    const exportButton = within(banner).getByRole("button", {
      name: enAi.conversation.exportChat,
    });

    fireEvent.click(exportButton);
    await waitFor(() =>
      expect(mocks.toastSuccess).toHaveBeenCalledWith(enAi.conversation.exported),
    );
    expect(mocks.exportChatMarkdown).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "chat-1",
        messages: [expect.objectContaining({ id: "u1" }), expect.objectContaining({ id: "a1" })],
      }),
      "Test project",
    );

    fireEvent.click(exportButton);
    await waitFor(() => expect(mocks.exportChatMarkdown).toHaveBeenCalledTimes(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).not.toHaveBeenCalled();

    fireEvent.click(exportButton);
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.conversation.exportFailed),
    );
    expect(mocks.logError).toHaveBeenCalledWith(
      "export chat",
      expect.objectContaining({ message: "disk full" }),
    );

    act(() => useChatsStore.setState({ saveProblems: { "chat-2": "tooLarge" } }));
    expect(rendered.queryByTestId("ai-chat-too-large")).toBeNull();
  });

  it("warns when new messages in a chat could not be saved", async () => {
    const rendered = await renderChat();
    expect(rendered.queryByTestId("ai-chat-save-failed")).toBeNull();

    act(() => {
      window.dispatchEvent(
        new CustomEvent("oleafly:chat-save-failed", { detail: { chatId: "chat-1" } }),
      );
    });

    expect(await rendered.findByTestId("ai-chat-save-failed")).toHaveTextContent(
      enAi.conversation.saveFailed,
    );
  });

  it("shows a save warning only in the tab on screen, and a dismissal there clears it for every tab", async () => {
    const tab = (tabId: string, shown: boolean) =>
      createElement(AgentTabFrameContext.Provider, { value: { tabId, shown }, children: createElement(ChatCore) });
    const tree = (shownTab: string) =>
      createElement(
        QueryClientProvider,
        { client: createAppQueryClient() },
        createElement(Fragment, null, tab("t1", shownTab === "t1"), tab("t2", shownTab === "t2")),
      );
    const rendered = render(tree("t1"));
    await waitFor(() => expect(rendered.container.querySelectorAll('[data-tour-configured="true"]')).toHaveLength(2));
    expect(rendered.container.querySelectorAll('[data-tour="ai-assistant"]')).toHaveLength(1);
    expect(rendered.container.querySelectorAll('[data-tour="ai-input"]')).toHaveLength(1);

    act(() => {
      window.dispatchEvent(new CustomEvent("oleafly:chat-save-failed", { detail: { chatId: "chat-1" } }));
    });
    expect(await rendered.findAllByTestId("ai-chat-save-failed")).toHaveLength(1);

    rendered.rerender(tree("t2"));
    expect(rendered.getAllByTestId("ai-chat-save-failed")).toHaveLength(1);
    fireEvent.click(within(rendered.getByTestId("ai-chat-save-failed")).getByRole("button"));
    await waitFor(() => expect(rendered.queryByTestId("ai-chat-save-failed")).toBeNull());
    rendered.rerender(tree("t1"));
    expect(rendered.queryByTestId("ai-chat-save-failed")).toBeNull();
  });

  it("opens an older chat that was loaded as a stub", async () => {
    const projectId = useFilesStore.getState().projectId as string;
    const body: StoredChat = {
      id: "chat-2",
      projectId,
      title: "Earlier review",
      createdAt: 1,
      updatedAt: 2,
      headOid: null,
      messages: [
        { id: "u2", role: "user", content: "Review section 2" },
        { id: "a2", role: "assistant", content: "Section 2 reads well." },
      ],
    };
    useChatsStore.setState((state) => ({
      chats: [...state.chats, { ...body, messages: [], stub: true, messageCount: 2 }],
    }));
    mocks.chatRead.mockResolvedValue(JSON.stringify(body));
    const rendered = await renderChat();

    fireEvent.click(rendered.getByRole("button", { name: new RegExp(enAi.home.recentChats, "i") }));
    const entry = rendered.getByRole("button", { name: /^Earlier review/ });
    expect(entry).toHaveTextContent(enAi.history.messages_other.replace("{{count}}", "2"));
    fireEvent.click(entry);

    await waitFor(() => expect(useChatsStore.getState().activeId).toBe("chat-2"));
    expect(mocks.chatRead).toHaveBeenCalledWith(projectId, "chat-2");
    expect(useChatsStore.getState().byId("chat-2")).toEqual(body);
    await waitFor(() =>
      expect(rendered.container.querySelectorAll("[data-message-role]")).toHaveLength(2),
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("says when an older chat cannot be opened", async () => {
    const projectId = useFilesStore.getState().projectId as string;
    const stub: StoredChat = {
      id: "chat-3",
      projectId,
      title: "Unreadable chat",
      createdAt: 1,
      updatedAt: 2,
      headOid: null,
      messages: [],
      stub: true,
      messageCount: 4,
    };
    useChatsStore.setState((state) => ({ chats: [...state.chats, stub] }));
    mocks.chatRead.mockRejectedValue(new Error("unreadable"));
    await renderChat();

    await openHistory();
    await act(async () => {
      mocks.historyProps?.onOpen(stub);
    });
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(enAi.history.openFailed));
    expect(mocks.logError).toHaveBeenCalledWith(
      "open chat",
      expect.objectContaining({ message: "unreadable" }),
    );
    expect(useChatsStore.getState().activeId).toBe("chat-1");

    mocks.toastError.mockClear();
    await act(async () => {
      mocks.historyProps?.onOpen({ ...stub, id: "chat-gone" });
    });
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(enAi.history.openFailed));
    expect(useChatsStore.getState().activeId).toBe("chat-1");
  });

  it("explains a chat that started from an older commit through its hover hint", async () => {
    seedChat([{ id: "u1", role: "user", content: "Earlier question" }], { headOid: "old-head" });
    mocks.gitLog.mockResolvedValue([{ oid: "new-head" }]);
    const rendered = await renderChat();

    const hint = await rendered.findByRole("button", { name: enAi.header.staleChatHint });
    expect(hint).toHaveAttribute("data-testid", "info-hint");
    expect(hint).not.toHaveAttribute("aria-expanded");
  });

  it("keeps the composer hooks the tours and e2e specs use", async () => {
    const rendered = await renderChat();

    const textarea = rendered.getByTestId("ai-composer-input");
    expect(textarea).toBe(composerBox());
    expect(textarea).toHaveAttribute("data-tour", "ai-input");
    expect(textarea).toHaveAttribute("role", "combobox");
    expect(rendered.container.querySelector('[data-tour="ai-attachments"]')).toBe(
      rendered.getByTestId("composer-attach"),
    );

    const left = rendered.getByTestId("ai-composer-controls-left");
    expect(within(left).getByRole("button", { name: "AI model" })).toBeInTheDocument();
    expect(mocks.pickerTour).toBe("ai-provider-model");
    const access = within(left).getByTestId("ai-access-picker");
    const plan = within(left).getByTestId("ai-plan-mode");
    expect(plan).toHaveTextContent(enAi.composer.plan);
    expect(within(left).getByTestId("ai-web-toggle")).toHaveTextContent(enAi.web.label);
    expect(access.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plan.compareDocumentPosition(webToggle()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mocks.pickerModel).not.toHaveProperty("options");
  });

  it("marks the web toggle and offers to add a search key when the model needs one to search", async () => {
    mocks.agentWebSearchReady.mockResolvedValue(false);
    const rendered = await renderChat();
    expect(webToggle().querySelector("[data-attention]")).toBeNull();
    expect(rendered.queryByTestId("ai-web-key-notice")).toBeNull();

    toggleWeb();

    await waitFor(() => expect(webToggle().querySelector("[data-attention]")).not.toBeNull());
    const notice = await rendered.findByTestId("ai-web-key-notice");
    expect(notice).toHaveTextContent(enAi.web.needsKey);
    expect(within(notice).getByRole("button", { name: enAi.web.addSearchKey })).toBeInTheDocument();
    expect(mocks.agentWebSearchReady).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.anything(),
    );
  });

  it("lets the message box measure the chat panel it sits in", async () => {
    const rendered = await renderChat();

    expect(composerBox().closest("[data-composer-panel]")).toBe(
      rendered.container.querySelector('[data-tour="ai-assistant"]'),
    );
  });

  it("keeps a tool screenshot by reference once it is stored", async () => {
    mocks.storeToolImage.mockResolvedValue({ sha256: "sha-shot", mime: "image/png" });
    await renderChat();
    sendFromComposer("Look at the figure");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const run = mocks.runs[0].options;
    const image = "data:image/png;base64,UExPVA==";

    await act(async () => {
      await run.handlers.onToolCall({ id: "img-1", name: "load_image", args: { path: "plot.png" } });
      await run.tools.load_image.execute?.({ image });
      run.handlers.onToolResult({ id: "img-1", output: { loaded: true } });
    });
    await completeRun(0, "It shows a rising curve.");

    expect(mocks.storeToolImage).toHaveBeenCalledWith(useFilesStore.getState().projectId, image);
    const tool = savedMessages().at(-1)?.toolCalls?.[0];
    expect(tool).toMatchObject({
      id: "img-1",
      name: "load_image",
      status: "done",
      imageRef: { sha256: "sha-shot", mime: "image/png" },
    });
    expect(tool).not.toHaveProperty("image");
  });

  it("keeps the inline screenshot when it could not be stored", async () => {
    mocks.storeToolImage.mockResolvedValue(null);
    await renderChat();
    sendFromComposer("Look at the figure");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const run = mocks.runs[0].options;
    const image = "data:image/png;base64,UExPVA==";

    await act(async () => {
      await run.handlers.onToolCall({ id: "img-1", name: "load_image", args: { path: "plot.png" } });
      await run.tools.load_image.execute?.({ image });
      run.handlers.onToolResult({ id: "img-1", output: { loaded: true } });
    });
    await completeRun(0, "It shows a rising curve.");

    const tool = savedMessages().at(-1)?.toolCalls?.[0];
    expect(tool).toMatchObject({ id: "img-1", image });
    expect(tool).not.toHaveProperty("imageRef");
  });

  it("saves streamed text without indexing and indexes the finished reply", async () => {
    await renderChat();
    const saveMessages = vi.spyOn(useChatsStore.getState(), "saveMessages");
    try {
      sendFromComposer("Stream a reply");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      act(() => mocks.runs[0].options.handlers.onText("Partial reply"));
      await waitFor(
        () =>
          expect(saveMessages).toHaveBeenCalledWith("chat-1", expect.any(Array), { index: false }),
        { timeout: 2_000 },
      );

      await completeRun(0, " done.");
      const last = saveMessages.mock.calls.at(-1);
      expect(last?.[0]).toBe("chat-1");
      expect(last?.[1].at(-1)?.content).toBe("Partial reply done.");
      expect(last?.[2]).toBeUndefined();
    } finally {
      saveMessages.mockRestore();
    }
  });
});

describe("ChatCore effort, web and usage", () => {
  it("sends the chosen effort when the model offers it and none on Auto", async () => {
    configureModel({ id: EFFORT_MODEL });
    seedChat([], { effort: "max" });
    const rendered = await renderChat();
    expect(rendered.getByTestId("ai-effort-selector")).toHaveAccessibleName(
      effortLabel(enAi.effort.auto),
    );

    sendFromComposer("Plan the proof");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.effort).toBeUndefined();
    await completeRun(0, "Planned.");

    await pickEffort(rendered, "high");
    expect(useChatsStore.getState().byId("chat-1")?.effort).toBe("high");
    expect(rendered.getByTestId("ai-effort-selector")).toHaveAccessibleName(
      effortLabel(enAi.effort.levels.high),
    );
    sendFromComposer("Prove it");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.effort).toBe("high");
    await completeRun(1, "Proved.");

    await pickEffort(rendered, "auto");
    expect(useChatsStore.getState().byId("chat-1")).not.toHaveProperty("effort");
    sendFromComposer("Once more");
    await waitFor(() => expect(mocks.runs).toHaveLength(3));
    expect(mocks.runs[2].options.effort).toBeUndefined();
    await completeRun(2, "Done.");
  });

  it("hides the effort selector for models without effort choices", async () => {
    const rendered = await renderChat();
    expect(rendered.queryByTestId("ai-effort-selector")).toBeNull();

    act(() => mocks.modelSelectorProps?.onChange?.("openai", EFFORT_MODEL));
    expect(rendered.getByTestId("ai-effort-selector")).toBeTruthy();

    act(() => mocks.modelSelectorProps?.onChange?.("openai", "gpt-4o"));
    expect(rendered.queryByTestId("ai-effort-selector")).toBeNull();
  });

  it("remembers effort and web for each chat", async () => {
    configureModel({ id: EFFORT_MODEL });
    const rendered = await renderChat();
    await pickEffort(rendered, "high");
    toggleWeb();
    expect(useChatsStore.getState().byId("chat-1")).toMatchObject({
      effort: "high",
      web: { search: true, fetch: true },
    });

    fireEvent.click(headerButton(rendered, enAi.header.newChat));
    expect(rendered.getByTestId("ai-effort-selector")).toHaveAccessibleName(
      effortLabel(enAi.effort.auto),
    );
    expect(webPressed()).toBe(false);

    await pickEffort(rendered, "medium");
    expect(rendered.getByTestId("ai-effort-selector")).toHaveAccessibleName(
      effortLabel(enAi.effort.levels.medium),
    );
    sendFromComposer("Start a new topic");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.effort).toBe("medium");
    expect(mocks.runs[0].options.web).toBeUndefined();
    const created = useChatsStore.getState().activeId as string;
    expect(created).not.toBe("chat-1");
    expect(useChatsStore.getState().byId(created)?.effort).toBe("medium");
    expect(useChatsStore.getState().byId(created)).not.toHaveProperty("web");
    await completeRun(0, "Started.");

    await openHistory();
    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-1") as StoredChat));
    expect(rendered.getByTestId("ai-effort-selector")).toHaveAccessibleName(
      effortLabel(enAi.effort.levels.high),
    );
    expect(webPressed()).toBe(true);
    sendFromComposer("Back to the first topic");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.effort).toBe("high");
    expect(mocks.runs[1].options.web).toEqual({ search: true, fetch: true });
    await completeRun(1, "Back again.");
  });

  it("turns web on for a new chat started from a literature quick start", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "oleafly-literature-sweep",
        name: "Oleafly Literature Sweep",
        description: "Build a reading list.",
        instructions: "Search the literature and write research/reading-list.md.",
      }),
    );
    const rendered = await renderChat();

    fireEvent.click(headerButton(rendered, enAi.header.newChat));
    fireEvent.click(rendered.getByRole("button", { name: enAi.suggestions.literatureSweep }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.web).toEqual({ search: true, fetch: true });
    const sweep = useChatsStore.getState().activeId as string;
    expect(sweep).not.toBe("chat-1");
    expect(useChatsStore.getState().byId(sweep)?.web).toEqual({ search: true, fetch: true });
    await completeRun(0, "Swept.");
    expect(webPressed()).toBe(true);

    fireEvent.click(headerButton(rendered, enAi.header.newChat));
    expect(webPressed()).toBe(false);
    fireEvent.click(rendered.getByRole("button", { name: enAi.suggestions.recompile }));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.web).toBeUndefined();
    const recompile = useChatsStore.getState().activeId as string;
    expect(recompile).not.toBe(sweep);
    expect(useChatsStore.getState().byId(recompile)).not.toHaveProperty("web");
    await completeRun(1, "Compiled.");
  });

  it("turns web on in the open empty chat a literature quick start runs in", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "oleafly-literature-sweep",
        name: "Oleafly Literature Sweep",
        description: "Build a reading list.",
        instructions: "Search the literature and write research/reading-list.md.",
      }),
    );
    const rendered = await renderChat();

    fireEvent.click(rendered.getByRole("button", { name: enAi.suggestions.literatureSweep }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.web).toEqual({ search: true, fetch: true });
    expect(useChatsStore.getState().activeId).toBe("chat-1");
    expect(useChatsStore.getState().byId("chat-1")?.web).toEqual({ search: true, fetch: true });
    await completeRun(0, "Swept.");
  });

  it("sends web tools only when the toggle is on", async () => {
    await renderChat();
    expect(webPressed()).toBe(false);
    sendFromComposer("No web yet");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.web).toBeUndefined();
    expect(webLocked()).toBe(true);
    await completeRun(0, "Answered.");

    toggleWeb();
    expect(webPressed()).toBe(true);
    sendFromComposer("Search the web");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.web).toEqual({ search: true, fetch: true });
    await completeRun(1, "Searched.");

    toggleWeb();
    expect(webPressed()).toBe(false);
    expect(useChatsStore.getState().byId("chat-1")).not.toHaveProperty("web");
    sendFromComposer("Offline again");
    await waitFor(() => expect(mocks.runs).toHaveLength(3));
    expect(mocks.runs[2].options.web).toBeUndefined();
    await completeRun(2, "Offline.");
  });

  it("shows context use in the picker tooltip and the last run in the Usage report", async () => {
    const rendered = await renderChat();
    expect(mocks.pickerModel?.usage?.snapshot.context).toBeUndefined();
    sendFromComposer("Measure the context");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    act(() =>
      mocks.runs[0].options.handlers.onUsage?.(
        { input: 1200, output: 340 },
        { lastStep: { input: 160_000, output: 0 }, contextWindow: 200_000 },
      ),
    );
    await waitFor(() =>
      expect(mocks.pickerModel?.usage?.line).toBe(enAi.usage.contextShare.replace("{{percent}}", "80%")),
    );

    const thisChat = await openUsageReport(rendered);
    const lastRun = within(thisChat).getByTestId("ai-run-usage");
    expect(lastRun).toHaveTextContent("1,200");
    expect(lastRun).toHaveTextContent("340");
    expect(within(thisChat).getByTestId("usage-context")).toHaveTextContent(
      enAi.usage.contextUsed.replace("{{used}}", "160,000").replace("{{size}}", "200,000"),
    );
    await completeRun(0, "Measured.");
    expect(useChatsStore.getState().byId("chat-1")?.usage).toMatchObject({
      inputTokens: 1200,
      outputTokens: 340,
      context: { used: 160_000, size: 200_000 },
    });
    rendered.unmount();
    await renderChat();
    expect(mocks.pickerModel?.usage?.snapshot.context).toEqual({ used: 160_000, size: 200_000 });
  });

  it("shows the usage ring before the paperclip once the chat has usage, and opens the popover from it", async () => {
    const rendered = await renderChat();
    const right = rendered.getByTestId("ai-composer-controls-right");
    expect(within(right).queryByRole("button", { name: enAi.usage.ariaLabel })).toBeNull();
    expect(rendered.queryByTestId("ai-usage-meter")).toBeNull();

    sendFromComposer("Measure the context");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() =>
      mocks.runs[0].options.handlers.onUsage?.(
        { input: 1200, output: 340 },
        { lastStep: { input: 160_000, output: 0 }, contextWindow: 200_000 },
      ),
    );
    const ring = await within(right).findByRole("button", { name: enAi.usage.ariaLabel });
    expect(within(right).getAllByRole("button")[0]).toBe(ring);
    await waitFor(() =>
      expect(ring.querySelector('[data-testid="ai-context-ring"]')).toHaveAttribute("data-tone", "warning"),
    );

    fireEvent.click(ring);
    const lastRun = await rendered.findByTestId("ai-run-usage");
    expect(lastRun).toHaveTextContent("1,200");
    expect(lastRun).toHaveTextContent("340");
    await completeRun(0, "Measured.");
  });

  it("measures the context against the model's own window when the catalog knows it", async () => {
    configureModel({
      id: "gpt-4o",
      name: "GPT-4o",
      metadata: { ...textOnlyMetadata("GPT-4o"), contextWindow: 400_000 },
    });
    const rendered = await renderChat();
    sendFromComposer("Measure again");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    act(() =>
      mocks.runs[0].options.handlers.onUsage?.(
        { input: 900, output: 100 },
        { lastStep: { input: 160_000, output: 0 } },
      ),
    );
    await waitFor(() =>
      expect(mocks.pickerModel?.usage?.line).toBe(enAi.usage.contextShare.replace("{{percent}}", "40%")),
    );
    await openUsageReport(rendered);
    expect(await rendered.findByTestId("usage-context")).toHaveTextContent(
      enAi.usage.contextUsed.replace("{{used}}", "160,000").replace("{{size}}", "400,000"),
    );
    await completeRun(0, "Measured.");
    expect(useChatsStore.getState().byId("chat-1")?.usage?.context).toEqual({
      used: 160_000,
      size: 400_000,
    });
  });

  it("fills the chat's estimated cost from the usage ledger after a run", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-cost");
    mocks.queryUsageReport.mockImplementation(async (filter: { sessionIds: string[] }) => ({
      totals: filter.sessionIds.includes("thread-cost")
        ? { costKnownRecords: 2, estimatedCostUsd: 0.42 }
        : { costKnownRecords: 0, estimatedCostUsd: 0 },
    }));
    const rendered = await renderChat();
    sendFromComposer("Price this run");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => mocks.runs[0].options.handlers.onUsage?.({ input: 100, output: 20 }));
    await completeRun(0, "Priced.");

    await waitFor(
      () => expect(useChatsStore.getState().byId("chat-1")?.usage?.estimatedUsd).toBe(0.42),
      { timeout: 4_000 },
    );
    expect(mocks.queryUsageReport).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: ["thread-cost"], pageSize: 1 }),
    );
    await openUsageReport(rendered);
    expect(await rendered.findByTestId("ai-chat-usage")).toHaveTextContent(formatUsd(0.42));
  }, 20_000);

  it("keeps the chat's cost when the usage ledger cannot be read", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-ledger-down");
    mocks.queryUsageReport.mockRejectedValue(new Error("ledger locked"));
    await renderChat();
    sendFromComposer("Price this run");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => mocks.runs[0].options.handlers.onUsage?.({ input: 100, output: 20 }));
    await completeRun(0, "Not priced.");

    await waitFor(
      () =>
        expect(mocks.logError).toHaveBeenCalledWith(
          "chat cost",
          expect.objectContaining({ message: "ledger locked" }),
        ),
      { timeout: 4_000 },
    );
    expect(mocks.queryUsageReport).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: ["thread-ledger-down"] }),
    );
    expect(useChatsStore.getState().byId("chat-1")?.usage?.estimatedUsd).toBe(0);
  }, 20_000);

  it("notes trimmed history in the usage popover", async () => {
    seedChat(
      Array.from({ length: 26 }, (_, index): ChatMessage => ({
        id: `m${index}`,
        role: index % 2 === 0 ? "user" : "assistant",
        content: `Message ${index}`,
      })),
    );
    const rendered = await renderChat();
    sendFromComposer("Continue the long chat");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.messages).toHaveLength(25);

    await openUsageReport(rendered);
    expect(await rendered.findByTestId("usage-notes")).toHaveTextContent(
      enAi.usage.historyTrimmed_other.replace("{{count}}", "24"),
    );
    await completeRun(0, "Continued.");
  });

  it("shows the retry status from the catalog and runs no stall timer", async () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    try {
      await renderChat();
      sendFromComposer("Take your time");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      await waitFor(() => expect(mocks.messageItemProps.at(-1)?.activity).toBe(enAi.chat.timeline.thinking));
      expect(setIntervalSpy.mock.calls.filter(([, timeout]) => timeout === 5_000)).toEqual([]);

      act(() => mocks.runs[0].options.handlers.onRetry?.(2, 3));
      await waitFor(() =>
        expect(mocks.messageItemProps.at(-1)?.activity).toBe(
          enAi.conversation.retrying.replace("{{attempt}}", "2").replace("{{max}}", "3"),
        ),
      );
      await completeRun(0, "Done at last.");
    } finally {
      setIntervalSpy.mockRestore();
    }
  });

  it("saves a stable stopped marker and marks failed replies", async () => {
    mocks.runAgentHarness.mockImplementationOnce(
      (options: HarnessOptions) =>
        new Promise((_resolve, reject) => {
          options.onRequestId?.("request-stop");
          options.handlers.onStep?.(0);
          options.handlers.onText("Started.");
          options.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    const rendered = await renderChat();
    sendFromComposer("Long task");
    await waitFor(() =>
      expect(rendered.getByRole("button", { name: enAi.composer.stop })).toBeTruthy(),
    );
    fireEvent.click(rendered.getByRole("button", { name: enAi.composer.stop }));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(savedMessages().at(-1)?.content).toBe("Started.\n\n_Stopped._"));
    expect(savedMessages().at(-1)?.failed).toBeUndefined();

    sendFromComposer("Try once more");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Half an answer", { error: "the provider failed" });
    expect(savedMessages().at(-1)).toMatchObject({
      role: "assistant",
      content: "Half an answer\n\nthe provider failed",
      failed: true,
    });

    mocks.runAgentHarness.mockImplementationOnce(() =>
      Promise.reject(new Error("socket hang up")),
    );
    sendFromComposer("And again");
    await waitFor(() => expect(savedMessages().at(-1)?.content).toBe("Error: socket hang up"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(savedMessages().at(-1)?.failed).toBe(true);
  });

  it("adds the output limit marker when the model ran out of room", async () => {
    await renderChat();
    sendFromComposer("Write the whole chapter");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Chapter one begins", { stop_reason: "max_tokens" });
    expect(savedMessages().at(-1)?.content).toBe(
      "Chapter one begins\n\n_The reply reached the model's output limit. Send another message to continue._",
    );
    expect(savedMessages().at(-1)?.failed).toBeUndefined();

    sendFromComposer("Keep going");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await completeRun(1, "Chapter two", { stop_reason: "max_tokens", stopped_at_cap: true });
    expect(savedMessages().at(-1)?.content).toBe(
      "Chapter two\n\n_Reached the step safety limit. You can continue by sending another message._",
    );

    sendFromComposer("Finish it");
    await waitFor(() => expect(mocks.runs).toHaveLength(3));
    await completeRun(2, "Chapter three", { stop_reason: "max_tokens", error: "the provider failed" });
    expect(savedMessages().at(-1)).toMatchObject({
      content: "Chapter three\n\nthe provider failed",
      failed: true,
    });
  });

  it("shows the notices a run sends about attachments and web search", async () => {
    await renderChat();
    sendFromComposer("Use everything");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const handlers = mocks.runs[0].options.handlers;

    act(() => {
      handlers.onNotice?.("attachment_sent_as_text", "paper.pdf");
      handlers.onNotice?.("attachment_sent_as_text", "paper.pdf");
      handlers.onNotice?.("attachment_skipped", "scan.pdf");
      handlers.onNotice?.("web_search_unavailable", null);
      handlers.onNotice?.("something_else", "ignored");
    });
    await completeRun(0, "Done.");

    expect(savedMessages().at(-1)?.notices).toEqual([
      enAi.attachments.sentAsText.replace("{{name}}", "paper.pdf"),
      enAi.attachments.skipped.replace("{{name}}", "scan.pdf"),
      enAi.web.searchUnavailable,
    ]);
  });
});

describe("ChatCore drafts per chat and queued follow-ups", () => {
  function otherChat(): StoredChat {
    const projectId = useFilesStore.getState().projectId as string;
    const chat: StoredChat = {
      id: "chat-2",
      projectId,
      title: "Earlier review",
      createdAt: 1,
      updatedAt: 2,
      headOid: null,
      messages: [{ id: "u9", role: "user", content: "Review section 2" }],
    };
    useChatsStore.setState((state) => ({ chats: [...state.chats, chat] }));
    return chat;
  }

  it("keeps the text of each chat in that chat", async () => {
    const other = otherChat();
    await renderChat();
    changeComposer("About the first chat");

    await openHistory();
    act(() => mocks.historyProps?.onOpen(other));
    await waitFor(() => expect(useChatsStore.getState().activeId).toBe("chat-2"));
    expect(composerBox()).toHaveValue("");
    changeComposer("About the second chat");

    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-1") as StoredChat));
    await waitFor(() => expect(composerBox()).toHaveValue("About the first chat"));
    act(() => mocks.historyProps?.onOpen(other));
    await waitFor(() => expect(composerBox()).toHaveValue("About the second chat"));
    pressEnter();
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(plainTranscript(mocks.runs[0].options.messages).at(-1)).toEqual({ role: "user", content: "About the second chat" });
    await completeRun(0, "Done.");
    expect(savedMessages("chat-1")).toEqual([]);
  });

  it("gives a new chat an empty box and keeps what was typed in the chat it left", async () => {
    const rendered = await renderChat();
    changeComposer("Half a thought");

    fireEvent.click(headerButton(rendered, enAi.header.newChat));

    expect(composerBox()).toHaveValue("");
    changeComposer("Text for the new chat");
    const projectId = useFilesStore.getState().projectId as string;
    expect(useComposerDrafts.getState().drafts[builtinComposerId(projectId, "chat-1")]?.text).toBe("Half a thought");
    expect(useComposerDrafts.getState().drafts[builtinComposerId(projectId)]?.text).toBe("Text for the new chat");
  });

  it("moves what is typed after pressing send into the chat the send creates", async () => {
    useChatsStore.setState({ activeId: null });
    await renderChat();
    const projectId = useFilesStore.getState().projectId as string;
    sendFromComposer("First message");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const created = useChatsStore.getState().activeId as string;
    expect(created).toBeTruthy();

    changeComposer("Typed while it answers");

    expect(useComposerDrafts.getState().drafts[builtinComposerId(projectId, created)]?.text).toBe("Typed while it answers");
    expect(useComposerDrafts.getState().drafts[builtinComposerId(projectId)]).toBeUndefined();
    await completeRun(0, "Answer.");
  });

  it("sends a queued follow-up on the model picked after it was queued", async () => {
    await renderChat();
    sendFromComposer("First question");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    sendFromComposer("Second question");
    act(() => mocks.modelSelectorProps?.onChange?.("openai", "gpt-4o-mini"));

    await act(async () => {
      mocks.runs[0].options.handlers.onText("First answer.");
      mocks.runs[0].resolve({ text: "First answer.", usage: { input: 0, output: 0 }, steps: 1, stopped_at_cap: false, error: null });
    });

    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    const second = mocks.runs[1].options as unknown as { providerOverride?: { provider_id: string; model_id: string } };
    expect(second.providerOverride).toEqual({ provider_id: "openai", model_id: "gpt-4o-mini" });
    expect((mocks.runs[0].options as unknown as { providerOverride?: { model_id: string } }).providerOverride?.model_id).toBe("gpt-4o");
    await completeRun(1, "Second answer.");
  });

  it("records the model a message is sent with on its chat, under the name the picker shows", async () => {
    configureModel({ id: "gpt-4o", name: "GPT-4o", metadata: textOnlyMetadata("GPT-4o") });
    await renderChat();
    expect(useChatsStore.getState().byId("chat-1")).not.toHaveProperty("model");

    sendFromComposer("First question");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(useChatsStore.getState().byId("chat-1")?.model).toEqual({ providerId: "openai", modelId: "gpt-4o", name: "GPT-4o" });
    await completeRun(0, "First answer.");

    act(() => mocks.modelSelectorProps?.onChange?.("openai", "gpt-4o-mini"));
    sendFromComposer("Second question");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(useChatsStore.getState().byId("chat-1")?.model).toMatchObject({ providerId: "openai", modelId: "gpt-4o-mini" });
    await completeRun(1, "Second answer.");
  });

  it.each([
    ["while the send is still preparing", "tools"],
    ["while the run is being set up", "budget"],
  ])("sends once and empties the box when Enter is pressed again %s", async (_when, step) => {
    let release: () => void = () => {};
    const held = step === "tools" ? mocks.mcpAgentToolsList : mocks.checkProjectBudget;
    await renderChat();
    await waitFor(() => expect(mocks.mcpAgentToolsList).toHaveBeenCalled());
    await act(async () => {});
    held.mockClear().mockImplementation(
      () => new Promise((resolve) => { release = () => resolve(step === "tools" ? [] : "ok"); }),
    );
    sendFromComposer("Only once");
    await waitFor(() => expect(held).toHaveBeenCalled());
    pressEnter();

    await act(async () => release());
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(composerBox().value).toBe("");
    expect(Object.values(useAgentTurnsStore.getState().queuedByChat).flat()).toEqual([]);
    await completeRun(0, "Done.");
    expect(mocks.runs).toHaveLength(1);
  });

  it("does not switch chats while a send is still preparing", async () => {
    let release: () => void = () => {};
    mocks.mcpAgentToolsList.mockImplementation(
      () => new Promise((resolve) => { release = () => resolve([]); }),
    );
    const other = otherChat();
    await renderChat();
    sendFromComposer("For the first chat");
    await waitFor(() => expect(mocks.mcpAgentToolsList).toHaveBeenCalled());

    await openHistory();
    await act(async () => {
      mocks.historyProps?.onOpen(other);
    });
    expect(useChatsStore.getState().activeId).toBe("chat-1");

    release();
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(plainTranscript(mocks.runs[0].options.messages)).toEqual([{ role: "user", content: "For the first chat" }]);
    expect(useChatsStore.getState().activeId).toBe("chat-1");
    expect(savedMessages("chat-2").map((message) => message.content)).toEqual(["Review section 2"]);
    await completeRun(0, "Done.");
  });
});

describe("ChatCore message actions", () => {
  it("regenerates the latest reply from the same prompt and attachments", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    const rendered = await renderChat();
    await attach(rendered, [textFile("notes.txt", "draft notes")]);
    sendFromComposer("Summarise the notes");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Here is the summary.");
    const [user, reply] = savedMessages();
    mocks.agentThreadRead.mockResolvedValue([{ turnId: "turn-a", clientTurnId: user.turnId }]);
    await waitFor(() => expect(rowProps(reply.id as string)?.regenerateKind).toBe("regenerate"));

    await messageAction("regenerate", reply.id as string);
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.agentThreadRead).toHaveBeenCalledWith("thread-1");
    expect(mocks.agentThreadRollback).toHaveBeenCalledWith("thread-1", 1);
    expect(mocks.runs[1].options.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: "Summarise the notes" },
          { type: "text", text: 'Attached file "notes.txt":\n\ndraft notes' },
        ],
      },
    ]);
    await completeRun(1, "A better summary.");

    const messages = savedMessages();
    expect(messages.map((message) => [message.role, message.content])).toEqual([
      ["user", "Summarise the notes"],
      ["assistant", "A better summary."],
    ]);
    expect(messages[0].attachments).toEqual([
      expect.objectContaining({ name: "notes.txt", sha256: "sha-notes.txt" }),
    ]);
    expect(messages.some((message) => message.id === reply.id)).toBe(false);
  });

  it("asks before replacing a reply that changed files", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["main.tex", "refs.bib"]));
    const rendered = await renderChat();
    sendFromComposer("Tidy the bibliography");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Tidied.");
    await waitFor(() => expect(savedMessages().at(-1)?.turnChanges?.files).toHaveLength(2));
    const replyId = savedMessages().at(-1)?.id as string;
    await waitFor(() => expect(rowProps(replyId)?.regenerateKind).toBe("regenerate"));

    await messageAction("regenerate", replyId);
    const dialog = await rendered.findByRole("alertdialog", {
      name: enAi.messageActions.replaceTitle,
    });
    expect(dialog).toHaveTextContent(
      enAi.messageActions.replaceDescription_other.replace("{{count}}", "2"),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /Cancel/ }));
    expect(rendered.queryByRole("alertdialog")).toBeNull();
    expect(mocks.runs).toHaveLength(1);
    expect(mocks.agentThreadRead).not.toHaveBeenCalled();

    await messageAction("regenerate", replyId);
    const confirm = await rendered.findByRole("alertdialog", {
      name: enAi.messageActions.replaceTitle,
    });
    fireEvent.click(
      within(confirm).getByRole("button", {
        name: new RegExp(enAi.messageActions.replaceConfirm),
      }),
    );
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "Tidy the bibliography" },
    ]);
    await completeRun(1, "Tidied again.");
  });

  it("hands the run's error kind to the error text", async () => {
    await renderChat();
    sendFromComposer("Summarise the draft");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "", {
      error: "Could not reach the provider. error sending request",
      error_kind: "transport",
    });
    expect(savedMessages().at(-1)).toMatchObject({
      content: "[transport] Could not reach the provider. error sending request",
      failed: true,
    });
  });

  it("sends a reply's reasoning back with it on the next turn", async () => {
    await renderChat();
    sendFromComposer("Fix the build");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => {
      const handlers = mocks.runs[0].options.handlers;
      handlers.onReasoningStart?.();
      handlers.onReasoningDelta?.("The brace is missing.");
      handlers.onReasoningEnd?.();
    });
    await completeRun(0, "Fixed.");

    sendFromComposer("Thanks");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "Fix the build" },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "The brace is missing." },
          { type: "text", text: "Fixed." },
        ],
      },
      { role: "user", content: "Thanks" },
    ]);
    await completeRun(1, "You're welcome.");
  });

  it("retries a failed reply", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    await renderChat();
    sendFromComposer("Summarise the draft");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "", { error: "the provider failed" });
    const failed = savedMessages().at(-1) as ChatMessage;
    expect(failed.failed).toBe(true);
    await waitFor(() => expect(rowProps(failed.id as string)?.regenerateKind).toBe("retry"));

    await messageAction("regenerate", failed.id as string);
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "Summarise the draft" },
    ]);
    await completeRun(1, "Here is the summary.");

    const messages = savedMessages();
    expect(messages).toHaveLength(2);
    const retried = messages[1];
    expect(retried).toMatchObject({ role: "assistant", content: "Here is the summary." });
    expect(retried.failed).toBeUndefined();
    await waitFor(() =>
      expect(rowProps(retried.id as string)?.regenerateKind).toBe("regenerate"),
    );
  });

  it("edits the latest message in place", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    const rendered = await renderChat();
    sendFromComposer("Draw the table");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Here is the table.");
    const [user, reply] = savedMessages();
    mocks.agentThreadRead.mockResolvedValue([{ turnId: "turn-a", clientTurnId: user.turnId }]);
    await waitFor(() => expect(rowProps(user.id as string)?.editable).toBe(true));

    await messageAction("edit", user.id as string);
    expect(rendered.getByTestId("ai-edit-banner")).toHaveTextContent(
      enAi.messageActions.editingLatest,
    );
    expect(composerBox()).toHaveValue("Draw the table");

    sendFromComposer("Fix the table");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    expect(composerBox()).toHaveValue("");
    expect(mocks.agentThreadRollback).toHaveBeenCalledWith("thread-1", 1);
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "Fix the table" },
    ]);
    await completeRun(1, "Fixed the table.");

    expect(savedMessages().map((message) => message.content)).toEqual([
      "Fix the table",
      "Fixed the table.",
    ]);
    expect(savedMessages().some((message) => message.id === reply.id)).toBe(false);
  });

  it("asks before an edit replaces a reply that changed files", async () => {
    seedChat([
      { id: "u1", role: "user", content: "Rewrite the intro", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Rewrote it.", turnChanges: turnChangesFor(["main.tex"]) },
    ]);
    const rendered = await renderChat();
    await waitFor(() => expect(rowProps("u1")?.editable).toBe(true));

    await messageAction("edit", "u1");
    sendFromComposer("Rewrite only the first paragraph");
    const dialog = await rendered.findByRole("alertdialog", {
      name: enAi.messageActions.replaceTitle,
    });
    expect(dialog).toHaveTextContent(
      enAi.messageActions.replaceDescription_one.replace("{{count}}", "1"),
    );
    expect(mocks.runs).toHaveLength(0);

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: new RegExp(enAi.messageActions.replaceConfirm),
      }),
    );
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(plainTranscript(mocks.runs[0].options.messages)).toEqual([
      { role: "user", content: "Rewrite only the first paragraph" },
    ]);
    await completeRun(0, "Rewrote the first paragraph.");
    expect(savedMessages().map((message) => message.content)).toEqual([
      "Rewrite only the first paragraph",
      "Rewrote the first paragraph.",
    ]);
  });

  it("edits an earlier message into a new chat and keeps the original", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    const rendered = await renderChat();
    const projectId = useFilesStore.getState().projectId;
    sendFromComposer("First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "First reply.");
    sendFromComposer("Second request");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await completeRun(1, "Second reply.");
    const original = savedMessages();
    expect(original).toHaveLength(4);
    mocks.agentThreadRead.mockResolvedValue(
      original
        .filter((message) => message.role === "user")
        .map((message, index) => ({ turnId: `turn-${index}`, clientTurnId: message.turnId })),
    );
    await waitFor(() => expect(rowProps(original[0].id as string)?.editable).toBe(true));

    await messageAction("edit", original[0].id as string);
    expect(rendered.getByTestId("ai-edit-banner")).toHaveTextContent(
      enAi.messageActions.editingEarlier,
    );
    sendFromComposer("Revised first request");
    await waitFor(() => expect(mocks.runs).toHaveLength(3));

    expect(mocks.agentThreadFork).toHaveBeenCalledWith("thread-1", projectId, 2);
    expect(mocks.agentThreadRollback).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(enAi.messageActions.forked);
    const forkId = useChatsStore.getState().activeId as string;
    expect(forkId).not.toBe("chat-1");
    expect(useAgentTurnsStore.getState().threadByChat[forkId]).toBe("thread-forked");
    expect(useChatsStore.getState().byId(forkId)?.threadId).toBe("thread-forked");
    expect(mocks.runs[2].options.threadId).toBe("thread-forked");
    expect(plainTranscript(mocks.runs[2].options.messages)).toEqual([
      { role: "user", content: "Revised first request" },
    ]);
    await completeRun(2, "Revised reply.");

    expect(savedMessages(forkId).map((message) => message.content)).toEqual([
      "Revised first request",
      "Revised reply.",
    ]);
    expect(savedMessages("chat-1")).toEqual(original);
  });

  it("forks an earlier message of a chat that has no thread yet", async () => {
    seedChat([
      { id: "u1", role: "user", content: "Outline the paper", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Here is an outline." },
      { id: "u2", role: "user", content: "Expand section 2", turnId: "turn-2" },
      { id: "a2", role: "assistant", content: "Expanded it." },
    ]);
    await renderChat();
    await waitFor(() => expect(rowProps("u1")?.editable).toBe(true));

    await messageAction("edit", "u1");
    sendFromComposer("Outline the paper in five parts");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.agentThreadRead).not.toHaveBeenCalled();
    expect(mocks.agentThreadFork).not.toHaveBeenCalled();
    const forkId = useChatsStore.getState().activeId as string;
    expect(forkId).not.toBe("chat-1");
    expect(mocks.runs[0].options.threadId).not.toBe("thread-forked");
    expect(plainTranscript(mocks.runs[0].options.messages)).toEqual([
      { role: "user", content: "Outline the paper in five parts" },
    ]);
    await completeRun(0, "Here is a five-part outline.");
    expect(savedMessages("chat-1").map((message) => message.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  it("cancelling an edit restores the draft that was there before", async () => {
    seedChat([
      {
        id: "u1",
        role: "user",
        content: "Plot the results",
        turnId: "turn-1",
        attachments: [
          { name: "plot.png", mediaType: "image/png", sha256: "sha-plot.png", size: 9, kind: "image" },
          { name: "old.pdf", mediaType: "application/pdf" },
        ],
      },
      { id: "a1", role: "assistant", content: "Here is the plot." },
      { id: "u2", role: "user", content: "Label the axes", turnId: "turn-2" },
      { id: "a2", role: "assistant", content: "Labelled them." },
    ]);
    const rendered = await renderChat();
    changeComposer("Unsent draft");
    await attach(rendered, [textFile("notes.txt", "draft notes")]);
    await waitFor(() => expect(rowProps("u1")?.editable).toBe(true));

    await messageAction("edit", "u1");
    expect(rendered.getByTestId("ai-edit-banner")).toHaveTextContent(
      enAi.messageActions.editingEarlier,
    );
    expect(composerBox()).toHaveValue("Plot the results");
    expect(rendered.queryByText("notes.txt")).toBeNull();
    expect(rendered.getByText("plot.png")).toHaveAttribute("data-status", "ready");
    expect(rendered.queryByText("old.pdf")).toBeNull();
    expect(composerDraft()?.attachments[0]).toMatchObject({ kind: "image", sha256: "sha-plot.png" });
    expect(composerDraft()?.attachments[0]?.thumbnailUrl).toBeUndefined();

    await messageAction("edit", "u2");
    expect(rendered.getByTestId("ai-edit-banner")).toHaveTextContent(
      enAi.messageActions.editingLatest,
    );
    expect(composerBox()).toHaveValue("Label the axes");
    expect(rendered.queryByText("plot.png")).toBeNull();

    fireEvent.click(rendered.getByRole("button", { name: enAi.messageActions.cancelEdit }));
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    expect(composerBox()).toHaveValue("Unsent draft");
    expect(rendered.getByText("notes.txt")).toHaveAttribute("data-status", "ready");
    expect(rendered.queryByText("plot.png")).toBeNull();
    expect(mocks.runs).toHaveLength(0);
    expect(savedMessages().map((message) => message.id)).toEqual(["u1", "a1", "u2", "a2"]);
  });

  async function editWithDraft(): Promise<RenderResult> {
    seedChat([
      { id: "u1", role: "user", content: "Plot the results", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Here is the plot." },
      { id: "u2", role: "user", content: "Label the axes", turnId: "turn-2" },
      { id: "a2", role: "assistant", content: "Labelled them." },
    ]);
    const rendered = await renderChat();
    changeComposer("Unsent draft");
    await attach(rendered, [textFile("notes.txt", "draft notes")]);
    await waitFor(() => expect(rowProps("u1")?.editable).toBe(true));
    await messageAction("edit", "u1");
    expect(composerBox()).toHaveValue("Plot the results");
    expect(rendered.queryByText("notes.txt")).toBeNull();
    return rendered;
  }

  it("puts the draft from before an edit back when a new chat starts", async () => {
    const rendered = await editWithDraft();

    fireEvent.click(headerButton(rendered, enAi.header.newChat));

    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    const projectId = useFilesStore.getState().projectId as string;
    expect(useComposerDrafts.getState().drafts[builtinComposerId(projectId, "chat-1")]?.text).toBe("Unsent draft");
    expect(composerBox()).toHaveValue("");
    expect(rendered.queryByText("notes.txt")).toBeNull();
    expect(savedMessages().map((message) => message.content)).toContain("Plot the results");
    await openHistory();
    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-1") as StoredChat));
    await waitFor(() => expect(composerBox()).toHaveValue("Unsent draft"));
    expect(rendered.getByText("notes.txt")).toHaveAttribute("data-status", "ready");
  });

  it("puts the draft from before an edit back when another chat opens", async () => {
    const projectId = useFilesStore.getState().projectId as string;
    const other: StoredChat = {
      id: "chat-2",
      projectId,
      title: "Earlier review",
      createdAt: 1,
      updatedAt: 2,
      headOid: null,
      messages: [{ id: "u9", role: "user", content: "Review section 2" }],
    };
    useChatsStore.setState((state) => ({ chats: [...state.chats, other] }));
    const rendered = await editWithDraft();

    await openHistory();
    act(() => mocks.historyProps?.onOpen(other));

    await waitFor(() => expect(useChatsStore.getState().activeId).toBe("chat-2"));
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    expect(composerBox()).toHaveValue("");
    expect(rendered.queryByText("notes.txt")).toBeNull();
    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-1") as StoredChat));
    await waitFor(() => expect(useChatsStore.getState().activeId).toBe("chat-1"));
    expect(composerBox()).toHaveValue("Unsent draft");
    expect(rendered.getByText("notes.txt")).toHaveAttribute("data-status", "ready");
  });

  it("keeps the draft from before an edit with its project when the project changes", async () => {
    const firstProject = useFilesStore.getState().projectId as string;
    const rendered = await editWithDraft();

    act(() => {
      useFilesStore.setState({ projectId: "composer-project-elsewhere", projectName: "Other project" });
    });
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    expect(composerBox()).toHaveValue("");

    act(() => {
      useFilesStore.setState({ projectId: firstProject, projectName: "Test project" });
    });
    expect(composerBox()).toHaveValue("Unsent draft");
    expect(rendered.getByText("notes.txt")).toHaveAttribute("data-status", "ready");
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
  });

  it("offers no message actions while a reply streams", async () => {
    seedChat([
      { id: "u1", role: "user", content: "First question", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "First answer." },
    ]);
    await renderChat();
    await waitFor(() => expect(rowProps("a1")?.regenerateKind).toBe("regenerate"));
    expect(rowProps("u1")?.editable).toBe(true);

    sendFromComposer("Second question");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await waitFor(() => expect(rowProps("u1")?.editable).toBeUndefined());
    for (const message of savedMessages()) {
      expect(rowProps(message.id as string)?.regenerateKind).toBeUndefined();
      expect(rowProps(message.id as string)?.editable).toBeUndefined();
    }
    await messageAction("regenerate", "a1");
    await messageAction("edit", "u1");
    expect(mocks.runs).toHaveLength(1);
    expect(mocks.agentThreadRead).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="ai-edit-banner"]')).toBeNull();

    await completeRun(0, "Second answer.");
    const latest = savedMessages().at(-1)?.id as string;
    await waitFor(() => expect(rowProps(latest)?.regenerateKind).toBe("regenerate"));
    expect(rowProps("a1")?.regenerateKind).toBeUndefined();
    expect(rowProps("u1")?.editable).toBe(true);
  });

  it("regenerates a chat saved before 0.4.8 without touching its thread", async () => {
    seedChat(
      [
        { id: "u1", role: "user", content: "Old question" },
        { id: "a1", role: "assistant", content: "Old answer." },
      ],
      { threadId: "thread-old" },
    );
    mocks.agentThreadRead.mockResolvedValue([{ turnId: "turn-a", clientTurnId: null }]);
    await renderChat();
    await waitFor(() => expect(rowProps("a1")?.regenerateKind).toBe("regenerate"));

    await messageAction("regenerate", "a1");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.agentThreadRead).toHaveBeenCalledWith("thread-old");
    expect(mocks.agentThreadRollback).not.toHaveBeenCalled();
    expect(mocks.runs[0].options.threadId).toBe("thread-old");
    expect(plainTranscript(mocks.runs[0].options.messages)).toEqual([
      { role: "user", content: "Old question" },
    ]);
    await completeRun(0, "A newer answer.");
    expect(savedMessages().map((message) => message.content)).toEqual([
      "Old question",
      "A newer answer.",
    ]);
  });

  it("keeps replaying when the thread cannot be rolled back", async () => {
    seedChat(
      [
        { id: "u1", role: "user", content: "Hello", turnId: "turn-1" },
        { id: "a1", role: "assistant", content: "Hi." },
      ],
      { threadId: "thread-1" },
    );
    mocks.agentThreadRead.mockResolvedValue([{ turnId: "turn-a", clientTurnId: "turn-1" }]);
    mocks.agentThreadRollback.mockRejectedValue(new Error("rollback refused"));
    await renderChat();
    await waitFor(() => expect(rowProps("a1")?.regenerateKind).toBe("regenerate"));

    await messageAction("regenerate", "a1");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.agentThreadRollback).toHaveBeenCalledWith("thread-1", 1);
    expect(mocks.logError).toHaveBeenCalledWith(
      "roll back thread",
      expect.objectContaining({ message: "rollback refused" }),
    );
    expect(plainTranscript(mocks.runs[0].options.messages)).toEqual([
      { role: "user", content: "Hello" },
    ]);
    await completeRun(0, "Hi again.");
  });

  it("keeps the turn when a regenerate cannot start", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    await renderChat();
    sendFromComposer("Summarise the notes");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Here is the summary.");
    const [user, reply] = savedMessages();
    mocks.agentThreadRead.mockResolvedValue([{ turnId: "turn-a", clientTurnId: user.turnId }]);
    await waitFor(() => expect(rowProps(reply.id as string)?.regenerateKind).toBe("regenerate"));

    mocks.checkProjectBudget.mockResolvedValue("blocked");
    await messageAction("regenerate", reply.id as string);
    await waitFor(() => expect(mocks.checkProjectBudget).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(mocks.runs).toHaveLength(1);
    expect(mocks.agentThreadRollback).not.toHaveBeenCalled();
    expect(savedMessages().map((message) => message.content)).toEqual(["Summarise the notes", "Here is the summary."]);
    expect(rowProps(reply.id as string)).toBeDefined();

    mocks.checkProjectBudget.mockResolvedValue("ok");
    await messageAction("regenerate", reply.id as string);
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.agentThreadRollback).toHaveBeenCalledWith("thread-1", 1);
    await completeRun(1, "A second summary.");
  });

  it("keeps an edit and its text when the run cannot start", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    const rendered = await renderChat();
    sendFromComposer("Draw the table");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Here is the table.");
    const [user] = savedMessages();
    mocks.agentThreadRead.mockResolvedValue([{ turnId: "turn-a", clientTurnId: user.turnId }]);
    await waitFor(() => expect(rowProps(user.id as string)?.editable).toBe(true));
    await messageAction("edit", user.id as string);
    changeComposer("Draw the table with borders");

    mocks.checkProjectBudget.mockResolvedValue("blocked");
    pressEnter();
    await waitFor(() => expect(mocks.checkProjectBudget).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(mocks.runs).toHaveLength(1);
    expect(rendered.getByTestId("ai-edit-banner")).toBeTruthy();
    expect(composerBox()).toHaveValue("Draw the table with borders");
    expect(savedMessages().map((message) => message.content)).toEqual(["Draw the table", "Here is the table."]);

    mocks.checkProjectBudget.mockResolvedValue("ok");
    pressEnter();
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    expect(lastUserContent(1)).toBe("Draw the table with borders");
    await completeRun(1, "Here it is with borders.");
  });

  it("says which files of an older message cannot be sent again", async () => {
    seedChat([
      {
        id: "u1",
        role: "user",
        content: "Read these",
        turnId: "turn-1",
        attachments: [
          { name: "old.pdf", mediaType: "application/pdf" },
          { name: "plot.png", mediaType: "image/png", sha256: "sha-plot.png", size: 9, kind: "image" },
          { name: "table.csv", mediaType: "text/csv" },
        ],
      },
      { id: "a1", role: "assistant", content: "Read them." },
    ]);
    await renderChat();
    await waitFor(() => expect(rowProps("a1")?.regenerateKind).toBe("regenerate"));

    await messageAction("regenerate", "a1");

    expect(mocks.toastInfo).toHaveBeenCalledWith("Files from an older version can't be sent again: old.pdf, table.csv.");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Read again.");
  });

  it("stops a run and clears the transcript when its chat is deleted from the history", async () => {
    mocks.runAgentHarness.mockImplementationOnce(
      (options: HarnessOptions) =>
        new Promise((_resolve, reject) => {
          options.onRequestId?.("request-delete");
          options.handlers.onStep?.(0);
          options.handlers.onText("Started.");
          options.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    const rendered = await renderChat();
    sendFromComposer("Long task");
    await waitFor(() => expect(rendered.getByRole("button", { name: enAi.composer.stop })).toBeTruthy());
    const chatId = useChatsStore.getState().activeId as string;

    await openHistory();
    act(() => mocks.historyProps?.onDelete(chatId));

    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(useChatsStore.getState().byId(chatId)).toBeUndefined();
    expect(useChatsStore.getState().activeId).toBeNull();
    expect(rendered.queryByText("Long task")).toBeNull();
    sendFromComposer("Another question");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(plainTranscript(mocks.runs[0].options.messages)).toEqual([{ role: "user", content: "Another question" }]);
    await completeRun(0, "Another answer.");
    const fresh = useChatsStore.getState().chats.filter((chat) => chat.id !== chatId);
    expect(fresh.flatMap((chat) => chat.messages.map((message) => message.content))).not.toContain("Long task");
  });

  it("says when a reply could not be sent again", async () => {
    seedChat(
      [
        { id: "u1", role: "user", content: "Hello", turnId: "turn-1" },
        { id: "a1", role: "assistant", content: "Hi." },
      ],
      { threadId: "thread-1" },
    );
    mocks.agentThreadRead.mockRejectedValue(new Error("thread store locked"));
    await renderChat();
    await waitFor(() => expect(rowProps("a1")?.regenerateKind).toBe("regenerate"));

    await messageAction("regenerate", "a1");
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.messageActions.failed),
    );
    expect(mocks.logError).toHaveBeenCalledWith(
      "replay message",
      expect.objectContaining({ message: "thread store locked" }),
    );
    expect(mocks.runs).toHaveLength(0);
    expect(savedMessages().map((message) => message.id)).toEqual(["u1", "a1"]);
  });

  it("runs the approved plan again when its reply is regenerated", async () => {
    usePlanModeStore.getState().setEnabled(useFilesStore.getState().projectId, true);
    seedChat([
      { id: "u1", role: "user", content: "Plan the edit", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Here is the plan." },
      { id: "u2", role: "user", content: "Carry out the approved plan.", turnId: "turn-2" },
      { id: "a2", role: "assistant", content: "Done." },
    ]);
    await renderChat();
    await waitFor(() => expect(rowProps("a2")?.regenerateKind).toBe("regenerate"));
    expect(rowProps("u1")?.editable).toBe(true);
    expect(rowProps("u2")?.editable).toBeUndefined();

    await messageAction("regenerate", "a2");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.system).toContain("Plan mode: the user approved this plan:");
    expect(plainTranscript(mocks.runs[0].options.messages).at(-1)).toEqual({
      role: "user",
      content: "Carry out the approved plan.",
    });
    await completeRun(0, "Done again.");
  });

  it("ignores message actions it cannot apply", async () => {
    seedChat([
      { id: "a0", role: "assistant", content: "Welcome back." },
      { id: "u1", role: "user", content: "Hello", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Hi." },
    ]);
    const rendered = await renderChat();
    await waitFor(() => expect(rowProps("a1")?.regenerateKind).toBe("regenerate"));
    expect(rowProps("a0")?.regenerateKind).toBeUndefined();

    await messageAction("regenerate", "a0");
    await messageAction("edit", "a1");
    await messageAction("edit", "missing");

    expect(mocks.runs).toHaveLength(0);
    expect(mocks.agentThreadRead).not.toHaveBeenCalled();
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    expect(composerBox()).toHaveValue("");
  });
});

describe("ChatCore chats, runs and what each keeps", () => {
  function otherChat(messages: ChatMessage[] = [{ id: "u9", role: "user", content: "Review section 2" }]): StoredChat {
    const projectId = useFilesStore.getState().projectId as string;
    const chat: StoredChat = { id: "chat-2", projectId, title: "Earlier review", createdAt: 1, updatedAt: 0, headOid: null, messages };
    useChatsStore.setState((state) => ({ chats: [...state.chats, chat] }));
    return chat;
  }

  async function runLoadImage(image: string) {
    const run = mocks.runs[0].options;
    await act(async () => {
      await run.handlers.onToolCall({ id: "img-1", name: "load_image", args: { path: "plot.png" } });
      await run.tools.load_image.execute?.({ image });
      run.handlers.onToolResult({ id: "img-1", output: { loaded: true } });
    });
  }

  it("keeps a screenshot stored during a run out of an attachment collection", async () => {
    const { draftAttachmentRefs } = await import("@/store/composer-drafts");
    mocks.storeToolImage.mockResolvedValue({ sha256: "sha-shot", mime: "image/png" });
    await renderChat();
    const projectId = useFilesStore.getState().projectId as string;
    sendFromComposer("Look at the figure");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await runLoadImage("data:image/png;base64,UExPVA==");

    await waitFor(() => expect(draftAttachmentRefs(projectId)).toContain("sha-shot"));
    await completeRun(0, "It shows a rising curve.");
    expect(savedMessages().at(-1)?.toolCalls?.[0]?.imageRef?.sha256).toBe("sha-shot");
  });

  it("puts a screenshot stored after the run ended into its own chat, not the one on show", async () => {
    const other = otherChat();
    let stored: (ref: { sha256: string; mime: string }) => void = () => {};
    mocks.storeToolImage.mockReturnValue(new Promise((resolve) => { stored = resolve; }));
    await renderChat();
    sendFromComposer("Look at the figure");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const image = "data:image/png;base64,UExPVA==";
    await runLoadImage(image);
    await completeRun(0, "It shows a rising curve.");
    await openHistory();
    act(() => mocks.historyProps?.onOpen(other));
    await waitFor(() => expect(useChatsStore.getState().activeId).toBe("chat-2"));

    await act(async () => stored({ sha256: "sha-late", mime: "image/png" }));

    await waitFor(() => expect(savedMessages("chat-1").at(-1)?.toolCalls?.[0]?.imageRef?.sha256).toBe("sha-late"));
    expect(savedMessages("chat-1").at(-1)?.toolCalls?.[0]).not.toHaveProperty("image");
    expect(savedMessages("chat-2")).toEqual(other.messages);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(savedMessages("chat-2")).toEqual(other.messages);
  });

  it("shows a new or another chat without the last run's context and trimmed note", async () => {
    const other = otherChat();
    const rendered = await renderChat();
    sendFromComposer("Measure the context");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() =>
      mocks.runs[0].options.handlers.onUsage?.(
        { input: 1200, output: 340 },
        { lastStep: { input: 160_000, output: 0 }, contextWindow: 200_000 },
      ),
    );
    await completeRun(0, "Measured.");
    const measured = enAi.usage.contextShare.replace("{{percent}}", "80%");
    expect(mocks.pickerModel?.usage?.line).toBe(measured);

    await openHistory();
    act(() => mocks.historyProps?.onOpen(other));
    await waitFor(() => expect(mocks.pickerModel?.usage?.snapshot.context).toBeUndefined());

    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-1") as StoredChat));
    await waitFor(() => expect(mocks.pickerModel?.usage?.line).toBe(measured));
    fireEvent.click(headerButton(rendered, enAi.header.newChat));
    await waitFor(() => expect(mocks.pickerModel?.usage?.snapshot.context).toBeUndefined());
  });

  it("does not open an older chat that finished loading after the project changed", async () => {
    const projectId = useFilesStore.getState().projectId as string;
    const stub: StoredChat = {
      id: "chat-2", projectId, title: "Earlier review", createdAt: 1, updatedAt: 2, headOid: null,
      messages: [], stub: true, messageCount: 2,
    };
    useChatsStore.setState((state) => ({ chats: [...state.chats, stub] }));
    let read: (json: string) => void = () => {};
    mocks.chatRead.mockReturnValue(new Promise((resolve) => { read = resolve; }));
    const rendered = await renderChat();

    await openHistory();
    act(() => mocks.historyProps?.onOpen(stub));
    await waitFor(() => expect(mocks.chatRead).toHaveBeenCalledWith(projectId, "chat-2"));
    act(() => {
      useFilesStore.setState({ projectId: "composer-project-elsewhere", projectName: "Other project" });
    });
    await act(async () => {
      read(JSON.stringify({ ...stub, stub: undefined, messageCount: undefined, messages: [{ id: "u2", role: "user", content: "Old" }] }));
    });

    expect(useChatsStore.getState().activeId).not.toBe("chat-2");
    expect(rendered.container.querySelectorAll("[data-message-role]")).toHaveLength(0);
  });

  it("keeps an edit and its text when its new chat cannot be forked", async () => {
    mocks.claimPrewarmed.mockResolvedValue("thread-1");
    const rendered = await renderChat();
    sendFromComposer("First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "First reply.");
    sendFromComposer("Second request");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await completeRun(1, "Second reply.");
    const original = savedMessages();
    mocks.agentThreadRead.mockResolvedValue(
      original
        .filter((message) => message.role === "user")
        .map((message, index) => ({ turnId: `turn-${index}`, clientTurnId: message.turnId })),
    );
    await waitFor(() => expect(rowProps(original[0].id as string)?.editable).toBe(true));
    changeComposer("Half-written note");
    await messageAction("edit", original[0].id as string);
    mocks.agentThreadFork.mockRejectedValue(new Error("rollout missing"));

    sendFromComposer("A long revised first request");
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(enAi.messageActions.failed));

    expect(mocks.runs).toHaveLength(2);
    expect(rendered.getByTestId("ai-edit-banner")).toBeTruthy();
    expect(composerBox()).toHaveValue("A long revised first request");
    expect(useChatsStore.getState().activeId).toBe("chat-1");
  });

  it("puts the draft from before an edit in the new chat when the edited chat is deleted", async () => {
    seedChat([
      { id: "u1", role: "user", content: "Plot the results", turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Here is the plot." },
    ]);
    const rendered = await renderChat();
    const projectId = useFilesStore.getState().projectId as string;
    changeComposer("Half-written message");
    await waitFor(() => expect(rowProps("u1")?.editable).toBe(true));
    await messageAction("edit", "u1");
    expect(composerBox()).toHaveValue("Plot the results");

    await openHistory();
    act(() => mocks.historyProps?.onDelete("chat-1"));

    await waitFor(() => expect(useChatsStore.getState().activeId).toBeNull());
    expect(rendered.queryByTestId("ai-edit-banner")).toBeNull();
    await waitFor(() => expect(composerBox()).toHaveValue("Half-written message"));
    expect(useComposerDrafts.getState().drafts[builtinComposerId(projectId, "chat-1")]).toBeUndefined();
  });

  it("saves a reply that streams without a pause every couple of seconds", async () => {
    await renderChat();
    const saveMessages = vi.spyOn(useChatsStore.getState(), "saveMessages");
    let offset = 0;
    const realNow = Date.now.bind(Date);
    const now = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      sendFromComposer("Stream a long reply");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      act(() => mocks.runs[0].options.handlers.onText("First part"));
      await waitFor(() => expect(useChatsStore.getState().live["chat-1"]?.at(-1)?.content).toBe("First part"));
      offset = 2_500;
      act(() => mocks.runs[0].options.handlers.onText(", second part"));
      await waitFor(() =>
        expect(useChatsStore.getState().live["chat-1"]?.at(-1)?.content).toBe("First part, second part"),
      );
      expect(saveMessages).toHaveBeenCalledWith(
        "chat-1",
        expect.arrayContaining([expect.objectContaining({ content: "First part, second part" })]),
        { index: false },
      );
      offset = 0;
      await completeRun(0, " Done.");
    } finally {
      now.mockRestore();
      saveMessages.mockRestore();
    }
  });

  it("keeps what streamed, marked as stopped, when the project changes mid-reply", async () => {
    await renderChat();
    const firstProject = useFilesStore.getState().projectId as string;
    const saveMessages = vi.spyOn(useChatsStore.getState(), "saveMessages");
    try {
      sendFromComposer("Write the introduction");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      act(() => mocks.runs[0].options.handlers.onText("The introduction so far"));
      await waitFor(() =>
        expect(useChatsStore.getState().live["chat-1"]?.at(-1)?.content).toBe("The introduction so far"),
      );

      act(() => {
        useFilesStore.setState({ projectId: "composer-project-elsewhere", projectName: "Other project" });
      });

      expect(saveMessages).toHaveBeenCalledWith(
        "chat-1",
        expect.arrayContaining([
          expect.objectContaining({ role: "assistant", content: "The introduction so far\n\n_Stopped._" }),
        ]),
        { projectId: firstProject },
      );
    } finally {
      saveMessages.mockRestore();
    }
  });
});

describe("ChatCore key-less custom providers", () => {
  const LEMONADE = {
    id: "lemonade",
    name: "Lemonade",
    baseURL: "http://localhost:13305/v1",
    keyOptional: true,
  };

  function configureCustom(overrides: Record<string, unknown> = {}) {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "lemonade",
      ai_model: "Qwen3-4B",
      ai_api_key: "",
      ai_keys: {},
      ai_provider_models: {
        lemonade: [
          { id: "Qwen3-4B", name: "Qwen3 4B", enabled: true, source: "fetched" },
          { id: "Llama-3.2-1B", name: "Llama 3.2 1B", enabled: true, source: "fetched" },
        ],
      },
      ai_model_probes: {},
      ai_custom_providers: [LEMONADE],
      ai_system_prompt: "",
      ai_personas: [],
      ...overrides,
    });
  }

  function override(index: number) {
    return (mocks.runs[index].options as unknown as { providerOverride?: { provider_id: string; model_id: string } })
      .providerOverride;
  }

  function pickedGroups() {
    return (mocks.modelSelectorProps as unknown as { groups: Array<{ id: string; models: Array<{ id: string }> }> })
      .groups;
  }

  it("shows the composer and sends without opening Settings when the active provider needs no key", async () => {
    configureCustom();
    const rendered = await renderChat();

    expect(rendered.container.querySelector('[data-tour="ai-connect-provider"]')).toBeNull();
    expect(rendered.getByRole("button", { name: "AI model" })).toBeTruthy();
    sendFromComposer("Hello from a local server");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(override(0)).toEqual({ provider_id: "lemonade", model_id: "Qwen3-4B" });
    expect(useSettingsStore.getState().settingsOpen).toBe(false);
    await completeRun(0, "Hi.");
  });

  it("still asks to connect a provider when the active custom provider needs a key it lacks", async () => {
    configureCustom({ ai_provider_models: {}, ai_custom_providers: [{ ...LEMONADE, keyOptional: false }] });
    const rendered = render(createElement(QueryClientProvider, { client: createAppQueryClient() }, createElement(ChatCore)));
    await waitFor(() => expect(rendered.container.querySelector('[data-tour="ai-connect-provider"]')).not.toBeNull());
    expect(rendered.container.querySelector("[data-chat-composer]")).toBeNull();
    expect(rendered.container.querySelector('[data-tour-configured="false"]')).not.toBeNull();
  });

  it("keeps the composer and the model picker when a keyed provider switches to a key-less custom model and back", async () => {
    configureCustom({
      ai_provider: "groq",
      ai_model: "openai/gpt-oss-120b",
      ai_keys: { groq: "gsk-test" },
    });
    const rendered = await renderChat();
    expect(mocks.modelSelectorProps?.modelId).toBe("openai/gpt-oss-120b");
    expect(pickedGroups().map((group) => group.id)).toEqual(["groq", "lemonade"]);

    act(() => mocks.modelSelectorProps?.onChange?.("lemonade", "Llama-3.2-1B"));
    expect(rendered.getByRole("button", { name: "AI model" })).toBeTruthy();
    expect(composerBox()).toBeTruthy();
    expect(rendered.container.querySelector('[data-tour-configured="true"]')).not.toBeNull();
    expect(rendered.container.querySelector('[data-tour="ai-connect-provider"]')).toBeNull();
    sendFromComposer("On the local model");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(override(0)).toEqual({ provider_id: "lemonade", model_id: "Llama-3.2-1B" });
    expect(useSettingsStore.getState().settingsOpen).toBe(false);
    await completeRun(0, "Local answer.");

    act(() => mocks.modelSelectorProps?.onChange?.("groq", "openai/gpt-oss-120b"));
    expect(composerBox()).toBeTruthy();
    sendFromComposer("Back on the hosted model");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(override(1)).toEqual({ provider_id: "groq", model_id: "openai/gpt-oss-120b" });
    await completeRun(1, "Hosted answer.");
  });

  it("keeps the key-less model picked in this session with the composer intact on a new chat", async () => {
    configureCustom();
    const rendered = await renderChat();
    act(() => mocks.modelSelectorProps?.onChange?.("lemonade", "Llama-3.2-1B"));
    expect(mocks.modelSelectorProps?.modelId).toBe("Llama-3.2-1B");

    fireEvent.click(headerButton(rendered, enAi.header.newChat));

    expect(mocks.modelSelectorProps?.modelId).toBe("Llama-3.2-1B");
    expect(composerBox()).toBeTruthy();
    expect(rendered.container.querySelector('[data-tour-configured="true"]')).not.toBeNull();
  });

  it("does not list a model the custom provider never had when the saved one is the old default", async () => {
    configureCustom({ ai_model: "gpt-4o-mini" });
    await renderChat();

    expect(mocks.modelSelectorProps?.modelId).toBe("Qwen3-4B");
    expect(pickedGroups().find((group) => group.id === "lemonade")?.models.map((model) => model.id)).toEqual([
      "Qwen3-4B",
      "Llama-3.2-1B",
    ]);
  });

  it("sends the provider's own choice, not a borrowed model, when its list is empty", async () => {
    configureCustom({ ai_model: "", ai_provider_models: {} });
    await renderChat();

    expect(mocks.modelSelectorProps?.modelId ?? "").toBe("");
    expect(pickedGroups().find((group) => group.id === "lemonade")?.models).toEqual([]);
    sendFromComposer("Whatever model you have");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(override(0)).toEqual({ provider_id: "lemonade", model_id: "" });
    await completeRun(0, "Done.");
  });
});

describe("ChatCore local model requests", () => {
  function configureLocal(baseURL = "http://localhost:13305/v1") {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "lemonade",
      ai_model: "Qwen3.5-4B-GGUF",
      ai_api_key: "",
      ai_keys: {},
      ai_provider_models: {
        lemonade: [{ id: "Qwen3.5-4B-GGUF", name: "Qwen3.5-4B-GGUF", enabled: true, source: "fetched" }],
      },
      ai_model_probes: {},
      ai_custom_providers: [{ id: "lemonade", name: "Lemonade", baseURL, keyOptional: true }],
      ai_system_prompt: "",
      ai_personas: [],
    });
  }

  function toolNames(index: number): string[] {
    return Object.keys(mocks.runs[index].options.tools).sort();
  }

  const FIX_IN_ONE_REPLY =
    "Make every fix in one reply: one replace_in_file call for each error, then one compile call.";
  const BRACE_ERROR: CompileError = {
    line: 2,
    file: "main.tex",
    message: "Missing } inserted.",
    kind: "error",
    explanation: null,
  };
  const BRACE_SOURCE = "\\begin{equation}\n  \\frac{1}{2,\n\\end{equation}";
  const BRACE_TEXT = [
    "Compile errors:",
    "````",
    "Fix these compile errors with the smallest change, then compile to confirm.",
    "- main.tex:2: Missing } inserted. in this line: \\frac{1}{2,",
    "",
    "main.tex:",
    "```",
    BRACE_SOURCE,
    "```",
    "````",
  ].join("\n");
  const BRACE_PLAN = [{ id: "brace", content: "Close the brace in line 2", status: "pending" as const }];

  function showErrors(errors: CompileError[]) {
    useCompileStore.setState({ errors });
    useFilesStore.setState((state) => ({
      files: { ...state.files, "main.tex": { content: BRACE_SOURCE, dirty: false } },
    }));
  }

  function turnOnPlanMode() {
    usePlanModeStore.getState().setEnabled(useFilesStore.getState().projectId, true);
  }

  async function askAboutErrors(rendered: RenderResult, text = "") {
    const { projectId, activeId } = { ...useFilesStore.getState(), ...useChatsStore.getState() };
    const run = mocks.runs.length;
    act(() =>
      useComposerDrafts
        .getState()
        .addContext(builtinComposerId(projectId, activeId), [compileErrorsItem(useCompileStore.getState().errors)]),
    );
    await rendered.findByTestId("composer-context-chip");
    sendFromComposer(text);
    await waitFor(() => expect(mocks.runs).toHaveLength(run + 1));
  }

  function callTool(index: number, name: string, input: Record<string, unknown>) {
    return mocks.runs[index].options.tools[name].execute?.(input);
  }

  it("leaves figure tools out of a plain turn on a model served from this computer", async () => {
    configureLocal();
    await renderChat();
    sendFromComposer("Tighten the introduction");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(toolNames(0)).toEqual(["compile", "read_file", "replace_in_file", "update_todos"]);
    expect(mocks.runs[0].options.system).toContain("not loaded for this turn");
    expect(mocks.runs[0].options.system).toContain("figure drawing");
    expect(mocks.runs[0].options.system).not.toContain("verify_citation");
    await completeRun(0, "Done.");
  });

  it("loads figure tools when the local turn asks for a figure", async () => {
    configureLocal("http://192.168.1.20:8080/v1");
    await renderChat();
    sendFromComposer("Draw a figure of the rod");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(toolNames(0)).toEqual([
      "compile",
      "insert_figure",
      "load_image",
      "preview_figure",
      "read_file",
      "replace_in_file",
      "update_todos",
    ]);
    expect(mocks.runs[0].options.system).toContain("not loaded for this turn, to keep the request small for a local model: linked research folders.");
    await completeRun(0, "Done.");
  });

  it("keeps every tool for a hosted custom provider", async () => {
    configureLocal("https://gateway.example.com/v1");
    await renderChat();
    sendFromComposer("Tighten the introduction");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(toolNames(0)).toContain("preview_figure");
    expect(mocks.runs[0].options.system).not.toContain("not loaded for this turn");
    await completeRun(0, "Done.");
  });

  it("lets the model read the log and the source when the user pastes an error the app has not seen", async () => {
    configureLocal();
    await renderChat();
    sendFromComposer("Fix these compilation errors in main.tex:\n! Missing } inserted.\nl.29 \\frac{1}{2");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(toolNames(0)).toEqual(["compile", "read_file", "replace_in_file"]);
    expect(mocks.runs[0].options.system).toContain(FIX_IN_ONE_REPLY);
    expect(mocks.runs[0].options.system).toContain("Use read_file only when that is not enough.");
    expect(mocks.runs[0].options.system).not.toContain("Agentic workflow");
    expect(lastUserContent(0)).toContain("The app has no parsed error to show.");
    expect(mocks.buildWorkspaceContext).not.toHaveBeenCalled();
    expect(mocks.retrieveProjectChunks).not.toHaveBeenCalled();
    await completeRun(0, "Fixed.");
  });

  it("adds the live compile errors with their source to a typed request, and saves only what was typed", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    await renderChat();
    sendFromComposer("Fix the compile errors");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(toolNames(0)).toEqual(["compile", "replace_in_file"]);
    expect(lastUserContent(0)).toBe(`Fix the compile errors\n\n${BRACE_TEXT}`);
    expect(savedMessages()[0]?.content).toBe("Fix the compile errors");
    await completeRun(0, "Fixed.");
  });

  it("fixes the errors of a chip with only the edit and compile tools", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    const rendered = await renderChat();
    await askAboutErrors(rendered);

    expect(toolNames(0)).toEqual(["compile", "replace_in_file"]);
    expect(mocks.runs[0].options.system).toContain(FIX_IN_ONE_REPLY);
    expect(mocks.runs[0].options.system).not.toContain("Plan mode");
    expect(lastUserContent(0)).toBe(BRACE_TEXT);
    expect(mocks.buildWorkspaceContext).not.toHaveBeenCalled();
    await completeRun(0, "Fixed.");
  });

  it.each([
    ["stops a fix at an error the user's words left out", "Only fix line 1 for now", "errors_left"],
    ["goes on with a fix until no error is left when the user only sent the errors", "", null],
  ])("%s", async (_name, text, stop) => {
    configureLocal();
    showErrors([{ ...BRACE_ERROR, line: 1, message: "Environment equation undefined." }, BRACE_ERROR]);
    const rendered = await renderChat();
    await askAboutErrors(rendered, text);

    mocks.runTool.mockResolvedValueOnce({ success: true }).mockResolvedValue({ success: false, errors: [BRACE_ERROR] });
    await callTool(0, "replace_in_file", { path: "main.tex" });
    await callTool(0, "compile", {});
    expect(mocks.runs[0].options.endRun?.([])).toBe(stop);
    await completeRun(0, "Fixed line 1.");
  });

  it("plans the fix with one checklist call in Plan mode and ends the turn after the closing reply", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    turnOnPlanMode();
    const rendered = await renderChat();
    await askAboutErrors(rendered);

    const { system, endRun } = mocks.runs[0].options;
    expect(toolNames(0)).toEqual(["update_todos"]);
    expect(system).toContain("Plan mode is on, so this turn only plans the fix.");
    expect(system).not.toContain("Read and inspect the project freely");
    expect(system).not.toContain("replace_in_file");
    expect(lastUserContent(0)).toBe(BRACE_TEXT);
    expect(endRun?.([])).toBeNull();

    mocks.runTool.mockResolvedValue({ success: true, count: 1 });
    expect(await callTool(0, "update_todos", { todos: BRACE_PLAN })).toMatchObject({
      next_step: expect.stringContaining("ask them to approve it"),
    });
    expect(endRun?.([])).toBeNull();
    expect(endRun?.([])).toBe("done");
    await completeRun(0, "Approve the plan to close the brace.");
  });

  it("carries out an approved fix with the edit and compile tools and ticks it off once it compiles", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    turnOnPlanMode();
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    act(() => useAgentTodoStore.getState().setTodos(BRACE_PLAN));
    await completeRun(0, "Approve the plan to close the brace.");

    fireEvent.click(await rendered.findByRole("button", { name: "Approve plan" }));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    const { system } = mocks.runs[1].options;
    expect(toolNames(1)).toEqual(["compile", "replace_in_file"]);
    expect(system).toContain(FIX_IN_ONE_REPLY);
    expect(system).toContain(
      "The user approved this plan:\n1. Close the brace in line 2\nMake these changes and nothing else. If the compile then finds new errors, fix those too.",
    );
    expect(system).not.toContain("Keep the checklist current");
    expect(lastUserContent(1)).toBe(`Carry out the approved plan.\n\n${BRACE_TEXT}`);

    mocks.runTool.mockResolvedValue({ success: true, errors: [] });
    await callTool(1, "compile", {});
    await completeRun(1, "Closed the brace.");
    expect(useAgentTodoStore.getState().todosForChat("chat-1")).toEqual([{ ...BRACE_PLAN[0], status: "completed" }]);
  });

  it("leaves the approved plan open and says so when errors are left", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    turnOnPlanMode();
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    act(() => useAgentTodoStore.getState().setTodos(BRACE_PLAN));
    await completeRun(0, "Approve the plan to close the brace.");
    fireEvent.click(await rendered.findByRole("button", { name: "Approve plan" }));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));

    mocks.runTool.mockResolvedValue({ success: false, errors: [BRACE_ERROR] });
    await callTool(1, "compile", {});
    expect(mocks.runs[1].options.endRun?.([])).toBeNull();
    await callTool(1, "compile", {});
    expect(mocks.runs[1].options.endRun?.([])).toBe("errors_left");
    await completeRun(1, "Closed the brace.", { stop_reason: "errors_left" });
    expect(savedMessages().at(-1)?.content).toBe(
      "Closed the brace.\n\n_Some compile errors are left. Send another message to fix them next._",
    );
    expect(useAgentTodoStore.getState().todosForChat("chat-1")).toEqual(BRACE_PLAN);
  });

  it("revises a planned fix with the same small request", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    turnOnPlanMode();
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    act(() => useAgentTodoStore.getState().setTodos(BRACE_PLAN));
    await completeRun(0, "Approve the plan to close the brace.");

    sendFromComposer("Leave the line as it is and drop the fraction");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(toolNames(1)).toEqual(["update_todos"]);
    expect(mocks.runs[1].options.system).toContain(
      "The user's message asks for changes to this plan:\n1. Close the brace in line 2\n",
    );
    expect(lastUserContent(1)).toBe(`Leave the line as it is and drop the fraction\n\n${BRACE_TEXT}`);
    await completeRun(1, "Here is the new plan.");
  });

  it("plans new errors from scratch when a chip arrives while a plan waits", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    turnOnPlanMode();
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    act(() => useAgentTodoStore.getState().setTodos(BRACE_PLAN));
    await completeRun(0, "Approve the plan to close the brace.");

    await askAboutErrors(rendered);
    expect(toolNames(1)).toEqual(["update_todos"]);
    expect(mocks.runs[1].options.system).not.toContain("this plan:");
    await completeRun(1, "Here is the new plan.");
  });

  it("keeps a follow-up to a fix small, with the errors of now and only the last exchange", async () => {
    configureLocal();
    seedChat([
      { id: "u1", role: "user", content: "Summarise the introduction" },
      { id: "a1", role: "assistant", content: "A long answer. ".repeat(400) },
    ]);
    showErrors([BRACE_ERROR]);
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    expect(JSON.stringify(mocks.runs[0].options.messages).length).toBeLessThan(2_500);
    await completeRun(0, "One error is left.");

    showErrors([{ ...BRACE_ERROR, message: "Undefined control sequence." }]);
    sendFromComposer("fix the rest");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(toolNames(1)).toEqual(["compile", "replace_in_file"]);
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "" },
      { role: "assistant", content: "One error is left." },
      {
        role: "user",
        content: `fix the rest\n\n${BRACE_TEXT.replace("Missing } inserted.", "Undefined control sequence.")}`,
      },
    ]);
    await completeRun(1, "Fixed.");
  });

  it("reads a short reply as an ordinary message when the last turn fixed nothing", async () => {
    configureLocal();
    seedChat([
      { id: "u1", role: "user", content: "Summarise the introduction" },
      { id: "a1", role: "assistant", content: "Shall I go on with the methods?" },
    ]);
    showErrors([BRACE_ERROR]);
    await renderChat();
    sendFromComposer("go ahead");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(toolNames(0)).toContain("update_todos");
    expect(mocks.runs[0].options.system).toContain("Agentic workflow");
    await completeRun(0, "Done.");
  });

  it("ends an ordinary planning turn once the plan is saved", async () => {
    configureLocal();
    turnOnPlanMode();
    await renderChat();
    sendFromComposer("Tighten the introduction");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const { endRun } = mocks.runs[0].options;
    mocks.runTool.mockResolvedValue({ success: true, count: 1 });
    await callTool(0, "update_todos", { todos: BRACE_PLAN });
    expect(endRun?.([])).toBeNull();
    expect(endRun?.([])).toBe("done");
    await completeRun(0, "Here is the plan.", { stop_reason: "done" });
    expect(savedMessages().at(-1)?.content).toBe("Here is the plan.");
  });

  it("ends a turn that repeats itself and says why", async () => {
    configureLocal();
    await renderChat();
    sendFromComposer("Tighten the introduction");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const read = { name: "read_file", args: { path: "main.tex" }, output: { content: "The introduction." } };
    for (const stop of [null, null, null, "repeated"]) expect(mocks.runs[0].options.endRun?.([read])).toBe(stop);
    expect(mocks.runs[0].options.replyLimit).toBeUndefined();
    await completeRun(0, "Let me read it.", { stop_reason: "repeated" });
    expect(savedMessages().at(-1)?.content).toBe(
      "Let me read it.\n\n_The model kept repeating the same step, so Oleafly stopped it. Send another message, or pick a larger model._",
    );
  });

  it("limits the length of a reply that fixes compile errors and marks a call it cut off as stopped", async () => {
    configureLocal();
    showErrors([BRACE_ERROR]);
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    expect(mocks.runs[0].options.replyLimit).toBe(10_000);

    await act(async () => mocks.runs[0].options.handlers.onToolCall({ id: "c1", name: "replace_in_file", args: {} }));
    await completeRun(0, "Wait, let me look again.", { stop_reason: "repeated" });
    expect(savedMessages().at(-1)).toMatchObject({
      content: expect.stringMatching(/^Wait, let me look again\.\n\n_The model kept repeating the same step/),
      toolCalls: [{ id: "c1", status: "done", interrupted: true }],
    });
  });

  it("never ends the turn of a hosted model", async () => {
    configureLocal("https://gateway.example.com/v1");
    showErrors([BRACE_ERROR]);
    const rendered = await renderChat();
    await askAboutErrors(rendered);
    expect(toolNames(0)).toEqual(["compile", "read_file", "replace_in_file"]);
    expect(mocks.runs[0].options.system).toContain("Use read_file only when that is not enough.");
    expect(mocks.runs[0].options.endRun).toBeUndefined();
    expect(mocks.runs[0].options.replyLimit).toBeUndefined();
    await completeRun(0, "Fixed.");
  });

  it("keeps the local system prompt stable across turns and puts volatile workspace context on the user turn", async () => {
    configureLocal();
    mocks.buildWorkspaceContext
      .mockResolvedValueOnce("### Live workspace context\nActive file: main.tex · cursor line 10")
      .mockResolvedValueOnce("### Live workspace context\nActive file: main.tex · cursor line 42");
    await renderChat();

    sendFromComposer("Tighten paragraph one");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const systemTurn1 = mocks.runs[0].options.system;
    expect(systemTurn1).not.toContain("cursor line 10");
    expect(lastUserContent(0)).toContain("cursor line 10");
    await completeRun(0, "Updated paragraph one.");

    sendFromComposer("Now tighten paragraph two");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.system).toBe(systemTurn1);
    expect(lastUserContent(1)).toContain("cursor line 42");
    await completeRun(1, "Updated paragraph two.");
  });

  it("stays on the local profile when the user asks a question about a pasted compile error or uses a chat-only model", async () => {
    configureLocal();
    await renderChat();
    sendFromComposer("What does ! Missing } inserted mean?");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.system).not.toContain(FIX_IN_ONE_REPLY);
    expect(mocks.runs[0].options.system).toContain("Agentic workflow");
    await completeRun(0, "It means a closing brace is missing.");
  });
});

describe("ChatCore context chips", () => {
  const note = { id: "note:n1", kind: "test-note", refId: "n1", label: "Note on page 2" };
  const expand = vi.fn();
  const sent = vi.fn();
  let unregister: () => void = () => {};

  beforeEach(() => {
    expand.mockReset().mockImplementation(async (_projectId: string, refIds: readonly string[]) =>
      refIds.map((refId) => ({ refId, path: "main.tex", text: `Fix the sign in ${refId}` })),
    );
    sent.mockReset();
    unregister = registerComposerContextKind("test-note", { expand, sent });
  });

  afterEach(() => unregister());

  function addNote() {
    const { projectId, activeId } = { ...useFilesStore.getState(), ...useChatsStore.getState() };
    act(() => useComposerDrafts.getState().addContext(builtinComposerId(projectId, activeId), [note]));
  }

  it("sends a chip-only draft with the expanded text and keeps only the ids on the message", async () => {
    const rendered = await renderChat();
    addNote();
    const chip = await rendered.findByTestId("composer-context-chip");
    expect(chip).toHaveTextContent("Note on page 2");
    expect(composerBox()).toHaveValue("");

    fireEvent.click(rendered.getByRole("button", { name: enAi.composer.send }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const projectId = useFilesStore.getState().projectId;
    expect(expand).toHaveBeenCalledExactlyOnceWith(projectId, ["n1"]);
    expect(lastUserContent(0)).toBe("Note on page 2 (main.tex):\n```\nFix the sign in n1\n```");
    expect(savedMessages()[0]).toMatchObject({ role: "user", content: "", context: [note] });
    expect(sent).toHaveBeenCalledExactlyOnceWith(projectId, ["n1"]);
    await waitFor(() => expect(rendered.queryByTestId("composer-context-chip")).toBeNull());
    expect(composerDraft()).toBeUndefined();
    await completeRun(0, "Fixed.");
  });

  it("appends the context after the typed text and lets a chip be removed before sending", async () => {
    const rendered = await renderChat();
    addNote();
    fireEvent.click(await rendered.findByRole("button", { name: "Remove Note on page 2" }));
    expect(rendered.queryByTestId("composer-context-chip")).toBeNull();
    addNote();
    await rendered.findByTestId("composer-context-chip");

    sendFromComposer("Please address this");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(lastUserContent(0)).toBe("Please address this\n\nNote on page 2 (main.tex):\n```\nFix the sign in n1\n```");
    expect(savedMessages()[0]).toMatchObject({ content: "Please address this", context: [note] });
    await completeRun(0, "Done.");
  });

  it("does not mark the context sent when the request fails before the provider takes it", async () => {
    mocks.runAgentHarness.mockImplementationOnce(() => Promise.reject(new Error("401 Unauthorized")));
    const rendered = await renderChat();
    addNote();
    sendFromComposer("Please address this");
    await waitFor(() => expect(expand).toHaveBeenCalled());
    await waitFor(() => expect(rendered.queryByTestId("composer-context-chip")).toBeNull());
    await waitFor(() => expect(savedMessages().some((message) => message.failed)).toBe(true));
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends a handed-off message with its own context and leaves waiting chips alone", async () => {
    const other = { id: "note:n2", kind: "test-note", refId: "n2", label: "Waiting note" };
    const rendered = await renderChat();
    const { projectId, activeId } = { ...useFilesStore.getState(), ...useChatsStore.getState() };
    act(() => useComposerDrafts.getState().addContext(builtinComposerId(projectId, activeId), [other]));
    await rendered.findByTestId("composer-context-chip");
    act(() => useAgentHandoffStore.getState().handoff("Translate this", { autoSend: true, context: [note] }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(lastUserContent(0)).toBe("Translate this\n\nNote on page 2 (main.tex):\n```\nFix the sign in n1\n```");
    expect(composerDraft()?.context).toEqual([other]);
    await completeRun(0, "Done.");
  });

  it("keeps the draft and does not mark the context sent when it cannot be read", async () => {
    expand.mockRejectedValue(new Error("source missing"));
    const rendered = await renderChat();
    addNote();
    sendFromComposer("Please address this");

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(enAi.composer.contextFailed));
    expect(mocks.runs).toHaveLength(0);
    expect(sent).not.toHaveBeenCalled();
    expect(composerBox()).toHaveValue("Please address this");
    expect(rendered.getByTestId("composer-context-chip")).toHaveTextContent("Note on page 2");
    expect(composerDraft()?.context).toEqual([note]);
  });

  it("marks a queued follow-up's context sent only once its run starts", async () => {
    const rendered = await renderChat();
    sendFromComposer("First question");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    addNote();
    sendFromComposer("Then this");

    await waitFor(() => expect(rendered.queryByTestId("composer-context-chip")).toBeNull());
    expect(rendered.getByTestId("agent-follow-up-chip")).toBeInTheDocument();
    expect(rendered.queryByTestId("agent-follow-up-steer")).toBeNull();
    expect(sent).not.toHaveBeenCalled();

    await act(async () => {
      mocks.runs[0].options.handlers.onText("First answer.");
      mocks.runs[0].resolve({ text: "First answer.", usage: { input: 0, output: 0 }, steps: 1, stopped_at_cap: false, error: null });
    });
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(lastUserContent(1)).toBe("Then this\n\nNote on page 2 (main.tex):\n```\nFix the sign in n1\n```");
    expect(sent).toHaveBeenCalledExactlyOnceWith(useFilesStore.getState().projectId, ["n1"]);
    await completeRun(1, "Second answer.");
    expect(savedMessages().filter((message) => message.role === "user").map((message) => message.context)).toEqual([
      undefined,
      [note],
    ]);
  });

  it("opens the chat a hand-off was meant for and sends it there", async () => {
    const projectId = useFilesStore.getState().projectId as string;
    const target: StoredChat = {
      id: "chat-2",
      projectId,
      title: "Earlier turn",
      createdAt: 1,
      updatedAt: 2,
      headOid: null,
      messages: [{ id: "u9", role: "user", content: "Tighten section 2" }],
    };
    useChatsStore.setState((state) => ({ chats: [...state.chats, target] }));
    await renderChat();
    act(() => useAgentHandoffStore.getState().handoff("Here's my review", { autoSend: true, chatId: "chat-2" }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(useChatsStore.getState().activeId).toBe("chat-2");
    expect(lastUserContent(0)).toBe("Here's my review");
    expect(useAgentHandoffStore.getState().pendingChatId).toBeNull();
    await completeRun(0, "Revised.");
    expect(savedMessages("chat-2").map((message) => message.content)).toContain("Here's my review");
  });

  it("still delivers a hand-off whose chat can't be opened, in the chat on screen", async () => {
    const projectId = useFilesStore.getState().projectId as string;
    useChatsStore.setState((state) => ({
      chats: [
        ...state.chats,
        { id: "chat-3", projectId, title: "Unreadable", createdAt: 1, updatedAt: 2, headOid: null, messages: [], stub: true, messageCount: 2 },
      ],
    }));
    mocks.chatRead.mockRejectedValue(new Error("unreadable"));
    await renderChat();
    act(() => useAgentHandoffStore.getState().handoff("Here's my review", { autoSend: true, chatId: "chat-3" }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(useChatsStore.getState().activeId).toBe("chat-1");
    expect(lastUserContent(0)).toBe("Here's my review");
    await completeRun(0, "Revised.");
  });

  it("puts handed-off context in the composer with an empty box", async () => {
    const rendered = await renderChat();
    act(() => useAgentHandoffStore.getState().handoff("", { autoSend: false, context: [note] }));

    expect(await rendered.findByTestId("composer-context-chip")).toHaveTextContent("Note on page 2");
    expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull();
    expect(composerBox()).toHaveValue("");
    expect(mocks.runs).toHaveLength(0);
    expect(sent).not.toHaveBeenCalled();
  });

  it("puts a hand-off it does not send in the composer with the caret at the end", async () => {
    await renderChat();
    changeComposer("Keep this");
    act(() => useAgentHandoffStore.getState().handoff("Explain this error", { autoSend: false }));

    await waitFor(() => expect(document.activeElement).toBe(composerBox()));
    const box = composerBox();
    expect(box.value.startsWith("Keep this")).toBe(true);
    expect(box.value.endsWith("Explain this error")).toBe(true);
    expect(box.selectionStart).toBe(box.value.length);
    expect(box.selectionEnd).toBe(box.value.length);
    expect(mocks.runs).toHaveLength(0);
  });

  it("sends the context again when its message is regenerated", async () => {
    seedChat([
      { id: "u1", role: "user", content: "", context: [note], createdAt: 1, turnId: "turn-1" },
      { id: "a1", role: "assistant", content: "Fixed.", createdAt: 1 },
    ]);
    await renderChat();
    await messageAction("regenerate", "a1");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(lastUserContent(0)).toBe("Note on page 2 (main.tex):\n```\nFix the sign in n1\n```");
    expect(savedMessages()[0]).toMatchObject({ content: "", context: [note] });
    await completeRun(0, "Fixed again.");
  });
});

describe("ChatCore model picker from the prompt", () => {
  function configureRetired() {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-retired",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {
        openai: [{ id: "gpt-4o", name: "GPT-4o", enabled: true, source: "fetched" }],
      },
      ai_model_probes: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
  }

  it("holds a send with a model its provider no longer offers until the person confirms it", async () => {
    configureRetired();
    const rendered = await renderChat();
    const notice = await rendered.findByTestId("ai-model-notice");
    expect(notice).toHaveTextContent(enAi.models.unavailableNote);

    sendFromComposer("Hello");
    expect(mocks.runs).toHaveLength(0);
    await waitFor(() => expect(mocks.modelSelectorProps?.open).toBe(true));
    expect(composerBox()).toHaveValue("Hello");

    act(() => mocks.modelSelectorProps?.onOpenChange?.(false));
    fireEvent.click(within(rendered.getByTestId("ai-model-notice")).getByTestId("ai-model-use-anyway"));
    await waitFor(() => expect(rendered.queryByTestId("ai-model-notice")).toBeNull());
    pressEnter();
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Hi.");
  });

  it("counts picking the retired model again in the picker as confirming it", async () => {
    configureRetired();
    const rendered = await renderChat();
    await rendered.findByTestId("ai-model-notice");
    act(() => mocks.modelSelectorProps?.onChange?.("openai", "gpt-retired"));
    await waitFor(() => expect(rendered.queryByTestId("ai-model-notice")).toBeNull());
    sendFromComposer("Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await completeRun(0, "Hi.");
  });

  it("opens the picker with its key while the prompt has focus, once a key is set", async () => {
    const { useShortcutStore } = await import("@/store/shortcuts");
    await renderChat();
    const chord = { key: "M", ctrlKey: true, shiftKey: true };
    fireEvent.keyDown(composerBox(), chord);
    expect(mocks.modelSelectorProps?.open).toBe(false);
    act(() => useShortcutStore.getState().setBinding("assistantModelPicker", { key: "m", ctrl: true, shift: true }));
    try {
      fireEvent.keyDown(composerBox(), chord);
      await waitFor(() => expect(mocks.modelSelectorProps?.open).toBe(true));
    } finally {
      act(() => useShortcutStore.getState().resetBinding("assistantModelPicker"));
    }
  });
});

describe("ChatCore without a provider", () => {
  it("offers a CLI agent on the connect screen and switches the workspace to it", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "",
      ai_keys: {},
      ai_provider_models: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
    const rendered = render(createElement(QueryClientProvider, { client: createAppQueryClient() }, createElement(ChatCore)));
    fireEvent.click(await rendered.findByRole("button", { name: enAi.provider.useCliAgent }));
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
    expect(rendered.container.querySelector("[data-chat-composer]")).toBeNull();
  });
});
