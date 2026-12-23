import { JSDOM } from "jsdom";
import { within, type RenderResult } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelPickerModel } from "@/components/ai/assistant-contracts";
import type { ConversationHistoryDialogProps } from "@/components/ai/history/ConversationHistoryDialog";
import type { AgentEvent } from "@oleafly/ai-core";
import type { ApprovalMode } from "@oleafly/ai-tools";
import type { ModelMessage, ToolSet } from "@/lib/chat-types";
import type { AppConfig, ModelProbe, StoredModel } from "@/lib/tauri";
import type { ChatMessage, StoredChat } from "@/store/chats";
import enAi from "@/i18n/locales/en/ai.json" with { type: "json" };
import enAnnotations from "@/i18n/locales/en/annotations.json" with { type: "json" };

interface ToolContext {
  signal: AbortSignal;
  waiting: () => void;
  started: () => void;
}

interface HarnessOptions {
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  onRequestId?: (requestId: string) => void;
  onRawEvent?: (event: AgentEvent) => void;
  guardToolCall?: (call: { id: string; name: string; args: unknown }) => string | null;
  takePendingImages: () => string[];
  signal?: AbortSignal;
  handlers: {
    onStep?: (step: number) => void;
    onText: (text: string) => void;
    onToolCall: (call: { id: string; name: string; args: unknown }) => void | Promise<void>;
    onToolRequest?: (call: { id: string; name: string; args?: unknown }, context?: ToolContext) => void;
    onToolResult: (result: { id: string; output: unknown }) => void;
    onSteered?: (text: string) => void;
  };
}

interface PendingRun {
  options: HarnessOptions;
  resolve: (outcome: {
    text: string;
    usage: { input: number; output: number };
    steps: number;
    stopped_at_cap: boolean;
    error: string | null;
  }) => void;
}

type PickerMockProps = {
  model: ModelPickerModel;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  dataTour?: string;
};

const mocks = vi.hoisted(() => ({
  runs: [] as PendingRun[],
  runAgentHarness: vi.fn(),
  agentProbeModel: vi.fn(),
  listOllamaModels: vi.fn(),
  agentSteer: vi.fn(),
  agentThreadRead: vi.fn(),
  agentThreadArchive: vi.fn(),
  acpOpen: vi.fn(),
  acpCatalog: [] as unknown[],
  agentThreadFork: vi.fn(),
  agentThreadRollback: vi.fn(),
  providerCredit: vi.fn(),
  claimPrewarmed: vi.fn(),
  approvalsList: vi.fn(),
  approvalsSet: vi.fn(),
  approvalsModeGet: vi.fn(),
  approvalsModeSet: vi.fn(),
  getConfig: vi.fn(),
  gitPreparePublish: vi.fn(),
  gitHeadOid: vi.fn(),
  gitLog: vi.fn(),
  gitShow: vi.fn(),
  gitStatus: vi.fn(),
  flushOpenFilesToDisk: vi.fn(),
  agentTurnBegin: vi.fn(),
  agentTurnFinish: vi.fn(),
  agentTurnStatus: vi.fn(),
  agentTurnRevert: vi.fn(),
  checkProjectBudget: vi.fn(),
  buildWorkspaceContext: vi.fn(),
  retrieveProjectChunks: vi.fn(),
  readFileContent: vi.fn(),
  mcpAgentToolsList: vi.fn(),
  mcpAgentToolAuthorize: vi.fn(),
  mcpAgentToolCall: vi.fn(),
  toastError: vi.fn(),
  toastErrorUnique: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  logError: vi.fn(),
  createSkill: vi.fn(),
  refetchSkills: vi.fn(),
  skillEntries: [] as Array<Record<string, unknown>>,
  skillsLoaded: true,
  planProps: [] as Array<{
    todos: unknown[];
    turn: { chatId: string; turnId: string } | null;
    approval?: {
      status: "awaiting" | "approved";
      busy?: boolean;
      onApprove: () => void;
      onRevise: () => void;
    };
  }>,
  textareaProps: null as null | {
    onChange: (event: { target: { value: string } }) => void;
    onKeyDown: (event: {
      key: string;
      shiftKey: boolean;
      nativeEvent: { isComposing: boolean };
      preventDefault: () => void;
    }) => void;
  },
  goalInputProps: null as null | {
    onChange: (event: { target: { value: string } }) => void;
  },
  modelSelectorRenders: 0,
  messageItemProps: [] as Array<{
    msg: ChatMessage;
    live?: boolean;
    todos?: ReadonlyArray<{ status: string }>;
    approvalWaitingId?: string;
  }>,
  modelSelectorProps: null as null | {
    providerId?: string;
    modelId?: string;
    groups?: Array<{ id: string; models: ReadonlyArray<{ id: string }> }>;
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onChange?: (providerId: string, modelId: string) => void;
  },
  pickerModel: null as null | ModelPickerModel,
  historyProps: null as null | {
    open: boolean;
    onClose: () => void;
    onOpen: (chat: { id: string } | undefined) => void;
    onDelete: (id: string) => void;
  },
}));

vi.mock("@/lib/ollama", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ollama")>()),
  listOllamaModels: (...args: unknown[]) => mocks.listOllamaModels(...args),
}));

vi.mock("./agent-turn", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./agent-turn")>()),
  runAgentHarness: (options: HarnessOptions) => mocks.runAgentHarness(options),
}));

vi.mock("@/lib/agent-backend", () => ({
  agentSteer: (...args: unknown[]) => mocks.agentSteer(...args),
  agentThreadRead: (...args: unknown[]) => mocks.agentThreadRead(...args),
  agentThreadArchive: (...args: unknown[]) => mocks.agentThreadArchive(...args),
  agentThreadFork: (...args: unknown[]) => mocks.agentThreadFork(...args),
  agentThreadRollback: (...args: unknown[]) => mocks.agentThreadRollback(...args),
  agentThreadClaimPrewarmed: (...args: unknown[]) => mocks.claimPrewarmed(...args),
  providerCredit: (...args: unknown[]) => mocks.providerCredit(...args),
}));

const attachmentStore = vi.hoisted(() => new Map<string, { name: string; mime: string; bytes: Uint8Array }>());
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
      return { sha256, name: entry?.name ?? "", mime: entry?.mime ?? "", size: 0, pages: null, hasText: true };
    },
    attachmentRead: async (_scope: string | null, sha256: string) => {
      const entry = attachmentStore.get(sha256);
      if (!entry) throw new Error("missing");
      return entry.bytes.slice().buffer;
    },
    attachmentText: async (_scope: string | null, sha256: string) => {
      const entry = attachmentStore.get(sha256);
      return entry ? new TextDecoder().decode(entry.bytes) : null;
    },
    attachmentGc: async () => 0,
    storeToolImage: async () => null,
    attachmentObjectUrl: async () => "blob:attachment",
  };
});
vi.mock("@/lib/attachments-normalize", () => ({
  normalizeAttachment: async (file: File) => ({
    name: file.name,
    mime: file.type || "text/plain",
    bytes: new TextEncoder().encode(await file.text()),
  }),
}));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  agentProbeModel: (...args: unknown[]) => mocks.agentProbeModel(...args),
  approvalsList: (...args: unknown[]) => mocks.approvalsList(...args),
  approvalsSet: (...args: unknown[]) => mocks.approvalsSet(...args),
  approvalsModeGet: (...args: unknown[]) => mocks.approvalsModeGet(...args),
  approvalsModeSet: (...args: unknown[]) => mocks.approvalsModeSet(...args),
  getConfig: (...args: unknown[]) => mocks.getConfig(...args),
  gitPreparePublish: (...args: unknown[]) => mocks.gitPreparePublish(...args),
  gitHeadOid: (...args: unknown[]) => mocks.gitHeadOid(...args),
  gitLog: (...args: unknown[]) => mocks.gitLog(...args),
  gitShow: (...args: unknown[]) => mocks.gitShow(...args),
  gitStatus: (...args: unknown[]) => mocks.gitStatus(...args),
  readFileContent: (...args: unknown[]) => mocks.readFileContent(...args),
  mcpAgentToolsList: (...args: unknown[]) => mocks.mcpAgentToolsList(...args),
  mcpAgentToolAuthorize: (...args: unknown[]) => mocks.mcpAgentToolAuthorize(...args),
  mcpAgentToolCall: (...args: unknown[]) => mocks.mcpAgentToolCall(...args),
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
    infoUnique: vi.fn(),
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

vi.mock("@/lib/skills", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/skills")>()),
  createSkill: (...args: unknown[]) => mocks.createSkill(...args),
  useSkills: () => ({
    data: mocks.skillsLoaded ? mocks.skillEntries : undefined,
    refetch: mocks.refetchSkills,
  }),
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
        create: ({ confirm }: { confirm: (request: unknown) => Promise<boolean> }) => ({
          read_file: {
            execute: async () => ({ content: "" }),
          },
          update_todos: {
            execute: async () => ({ ok: true }),
          },
          write_file: {
            execute: async () => ({
              approved: await confirm({
                tool: "write_file",
                summary: "Write main.tex",
                path: "main.tex",
              }),
            }),
          },
          run_command: {
            execute: async ({ command = "echo unsafe" }: { command?: string } = {}) => ({
              approved: await confirm({
                tool: "run_command",
                summary: `$ ${command}`,
                projectId: "project",
                command,
              }),
            }),
          },
          literature_search: {
            execute: async () => ({
              approved: await confirm({
                tool: "literature_search",
                summary: "Search OpenAlex for approval policies",
              }),
            }),
          },
        }),
      },
      {
        id: "figure-tools",
        mode: "chat",
        source: { kind: "figure" },
        create: () => ({
          preview_figure: { execute: async () => ({ success: true }) },
          insert_figure: { execute: async () => ({ success: true }) },
          load_image: { execute: async () => ({ loaded: true }) },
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
      onOpen: (chat: { id: string } | undefined) => {
        if (chat) props.onOpen?.({ kind: "builtin", chatId: chat.id });
      },
      onDelete: (chatId: string) => props.onDeleteChat?.(chatId),
    };
    return null;
  },
}));

vi.mock("@/components/ai/model-picker/AssistantModelPicker", async () => {
  const React = await import("react");
  return {
    AssistantModelPicker: ({ model, open, onOpenChange }: PickerMockProps) => {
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
      mocks.modelSelectorRenders += 1;
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          "button",
          {
            "aria-label": "AI model",
            type: "button",
            onClick: () => onOpenChange?.(!open),
          },
          model.selectedModelId || "Select a model",
        ),
        open ? React.createElement("input", { "aria-label": "Search models", autoFocus: true }) : null,
      );
    },
  };
});

vi.mock("@/components/ai/SubagentActivity", async () => {
  const React = await import("react");
  return {
    SubagentActivity: (props: {
      onOpenSession?: (sessionId: string, runtime?: "built-in" | "acp" | null) => void;
    }) =>
      React.createElement(
        "div",
        null,
        React.createElement(
          "button",
          {
            type: "button",
            "aria-label": "Open built-in child",
            onClick: () => props.onOpenSession?.("thread-child", "built-in"),
          },
          "built-in",
        ),
        React.createElement(
          "button",
          {
            type: "button",
            "aria-label": "Open CLI child",
            onClick: () => props.onOpenSession?.("acp-child", "acp"),
          },
          "acp",
        ),
      ),
  };
});

vi.mock("@/store/acp-sessions", () => {
  const state = {
    open: (...args: unknown[]) => mocks.acpOpen(...args),
    permissions: {} as Record<string, unknown[]>,
    get catalog() {
      return mocks.acpCatalog;
    },
    refreshCatalog: async () => true,
    activeByProject: {} as Record<string, string | null>,
    composers: {} as Record<string, { agentId: string | null }>,
  };
  const useAcpSessionsStore = Object.assign(
    <T,>(selector: (value: typeof state) => T) => selector(state),
    { getState: () => state },
  );
  return {
    useAcpSessionsStore,
    useAcpSessionView: () => null,
    acpPickComposerId: (slot: string, agentId: string) => `${slot}:acp:${agentId}`,
    acpSlot: (projectId: string, owner?: string) => (owner ? `${projectId}#${owner}` : projectId),
    acpSlotProject: (slot: string) => slot.split("#")[0],
    attachAcpListeners: async () => () => {},
  };
});

vi.mock("@/components/branding/OleaflyAssistantMascot", () => ({
  OleaflyAssistantMascot: () => null,
}));

vi.mock("@/components/ai/agent-status", async () => {
  const React = await import("react");
  return {
  RunStatusLine: (props: (typeof mocks.planProps)[number]) => {
    mocks.planProps.push(props);
    const approval = props.approval;
    return React.createElement(
      "div",
      { "data-testid": "agent-status-pill", "data-plan-status": approval?.status ?? "none" },
      approval?.status === "awaiting"
        ? [
            React.createElement(
              "button",
              {
                key: "approve",
                type: "button",
                "aria-label": "Approve plan",
                disabled: approval.busy,
                onClick: approval.onApprove,
              },
              "Approve plan",
            ),
            React.createElement(
              "button",
              {
                key: "revise",
                type: "button",
                "aria-label": "Revise",
                disabled: approval.busy,
                onClick: approval.onRevise,
              },
              "Revise",
            ),
          ]
        : null,
    );
  },
  };
});

vi.mock("@/components/ai/chat-parts", () => ({
  MessageItem: (props: { msg: ChatMessage; live?: boolean }) => {
    mocks.messageItemProps.push(props);
    return null;
  },
}));

vi.mock("@/components/ai/chat-errors", () => ({
  formatError: (error: unknown) => String(error),
  formatToolOutput: (output: unknown) =>
    typeof output === "string" ? output : JSON.stringify(output),
}));

vi.mock("@/components/ui/textarea", async () => {
  const React = await import("react");
  return {
    Textarea: React.forwardRef<HTMLTextAreaElement, Record<string, unknown>>((props, ref) => {
      mocks.textareaProps = props as typeof mocks.textareaProps;
      return React.createElement("textarea", { ...props, ref });
    }),
  };
});

vi.mock("@/components/ui/input", async () => {
  const React = await import("react");
  return {
    Input: React.forwardRef<HTMLInputElement, Record<string, unknown>>((props, ref) => {
      if (props["aria-label"] === "Goal") {
        mocks.goalInputProps = props as typeof mocks.goalInputProps;
      }
      return React.createElement("input", { ...props, ref });
    }),
  };
});

let ChatCore: typeof import("./ChatCore").ChatCore;
let ChatPanel: typeof import("./ChatPanel").ChatPanel;
let CopilotOverlay: typeof import("./CopilotOverlay").CopilotOverlay;
let resetProviderConfigCache: typeof import("./provider-config").resetProviderConfigCache;
let Fragment: typeof import("react").Fragment;
let LATEX_ENGINE: typeof import("@/lib/document-engine").LATEX_ENGINE;
let useFilesStore: typeof import("@/store/files").useFilesStore;
let useChatsStore: typeof import("@/store/chats").useChatsStore;
let useComposerDrafts: typeof import("@/store/composer-drafts").useComposerDrafts;
let formatBytes: typeof import("@/lib/format-bytes").formatBytes;
let useSettingsStore: typeof import("@/store/settings").useSettingsStore;
let useApprovalModeStore: typeof import("@/store/approval-mode").useApprovalModeStore;
let useAgentTurnsStore: typeof import("@/store/agent-turns").useAgentTurnsStore;
let useAgentTodoStore: typeof import("@/store/agent-todos").useAgentTodoStore;
let useAgentFileChangesStore: typeof import("@/store/agent-file-changes").useAgentFileChangesStore;
let agentFileChangeTurnForChat: typeof import("@/store/agent-file-changes").agentFileChangeTurnForChat;
let useAssistantOutputsStore: typeof import("@/store/assistant-outputs").useAssistantOutputsStore;
let usePlanModeStore: typeof import("@/store/plan-mode").usePlanModeStore;
let usePlanApprovalStore: typeof import("@/store/plan-approval").usePlanApprovalStore;
let planModeHint: typeof import("./ChatCore").planModeHint;
let blockedModelMessage: typeof import("./ChatCore").blockedModelMessage;
let PLAN_MODE_PLANNING_PROMPT: typeof import("./ChatCore").PLAN_MODE_PLANNING_PROMPT;
let PLAN_MODE_REVISION_LINE: typeof import("./ChatCore").PLAN_MODE_REVISION_LINE;
let useChatGoalStore: typeof import("@/store/chat-goal").useChatGoalStore;
let useAiToolSettingsStore: typeof import("@/store/ai-tool-settings").useAiToolSettingsStore;
let useAssistantRuntimeStore: typeof import("@/store/assistant-runtime").useAssistantRuntimeStore;
let useAgentHandoffStore: typeof import("@/store/agent-handoff").useAgentHandoffStore;
let useAgentTabs: typeof import("@/components/ai/tabs/agent-tabs").useAgentTabs;
let steerRunAlreadyEnded: typeof import("./ChatCore").steerRunAlreadyEnded;
let activeChatRun: typeof import("./chat-run-registry").activeChatRun;
let endChatRun: typeof import("./chat-run-registry").endChatRun;
let act: typeof import("@testing-library/react").act;
let cleanup: typeof import("@testing-library/react").cleanup;
let fireEvent: typeof import("@testing-library/react").fireEvent;
let render: typeof import("@testing-library/react").render;
let waitFor: typeof import("@testing-library/react").waitFor;
let createElement: typeof import("react").createElement;
let QueryClientProvider: typeof import("@tanstack/react-query").QueryClientProvider;
let createAppQueryClient: typeof import("@/lib/query").createAppQueryClient;
let chatQueryClient: ReturnType<typeof createAppQueryClient>;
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
  ({ act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react"));
  ({ QueryClientProvider } = await import("@tanstack/react-query"));
  ({ createAppQueryClient } = await import("@/lib/query"));
  ({
    ChatCore,
    blockedModelMessage,
    planModeHint,
    PLAN_MODE_PLANNING_PROMPT,
    PLAN_MODE_REVISION_LINE,
    steerRunAlreadyEnded,
  } = await import("./ChatCore"));
  ({ ChatPanel } = await import("./ChatPanel"));
  ({ CopilotOverlay } = await import("./CopilotOverlay"));
  ({ resetProviderConfigCache } = await import("./provider-config"));
  ({ LATEX_ENGINE } = await import("@/lib/document-engine"));
  ({ useFilesStore } = await import("@/store/files"));
  ({ useChatsStore } = await import("@/store/chats"));
  ({ useComposerDrafts } = await import("@/store/composer-drafts"));
  ({ formatBytes } = await import("@/lib/format-bytes"));
  ({ useSettingsStore } = await import("@/store/settings"));
  ({ useApprovalModeStore } = await import("@/store/approval-mode"));
  ({ useAgentTurnsStore } = await import("@/store/agent-turns"));
  ({ useAgentTodoStore } = await import("@/store/agent-todos"));
  ({ useAgentFileChangesStore, agentFileChangeTurnForChat } = await import("@/store/agent-file-changes"));
  ({ useAssistantOutputsStore } = await import("@/store/assistant-outputs"));
  ({ usePlanModeStore } = await import("@/store/plan-mode"));
  ({ usePlanApprovalStore } = await import("@/store/plan-approval"));
  ({ useChatGoalStore } = await import("@/store/chat-goal"));
  ({ useAiToolSettingsStore } = await import("@/store/ai-tool-settings"));
  ({ useAssistantRuntimeStore } = await import("@/store/assistant-runtime"));
  ({ useAgentHandoffStore } = await import("@/store/agent-handoff"));
  ({ useAgentTabs } = await import("@/components/ai/tabs/agent-tabs"));
  ({ activeChatRun, endChatRun } = await import("./chat-run-registry"));
  await import("@/components/usage/UsageReport");
  await import("./usage/UsagePopover");
  await (await import("./conversation-lazy")).preloadConversation();
}, 60_000);

afterEach(() => cleanup());

beforeEach(() => {
  const active = activeChatRun();
  if (active) endChatRun(active);
  resetProviderConfigCache();
  mocks.runs.length = 0;
  mocks.planProps.length = 0;
  mocks.textareaProps = null;
  mocks.goalInputProps = null;
  mocks.modelSelectorProps = null;
  mocks.modelSelectorRenders = 0;
  mocks.messageItemProps.length = 0;
  mocks.historyProps = null;
  mocks.agentProbeModel
    .mockReset()
    .mockResolvedValue({ verdict: "verified", reason: "", probedAt: 1 });
  mocks.listOllamaModels.mockReset().mockRejectedValue(new Error("Ollama is not running"));
  mocks.agentSteer.mockReset().mockResolvedValue({ status: "delivered" });
  mocks.agentThreadRead.mockReset().mockResolvedValue([]);
  mocks.acpOpen.mockReset().mockResolvedValue(undefined);
  useAssistantRuntimeStore.setState({ runtime: "built-in" });
  mocks.acpCatalog = [];
  useAgentHandoffStore.setState({ pendingPrompt: null, autoSend: false, pendingImages: [] });
  mocks.agentThreadArchive.mockReset().mockResolvedValue(true);
  mocks.agentThreadFork.mockReset().mockResolvedValue("thread-forked");
  mocks.agentThreadRollback.mockReset().mockResolvedValue([]);
  mocks.providerCredit.mockReset().mockResolvedValue(null);
  attachmentStore.clear();
  useComposerDrafts.setState({ drafts: {} });
  localStorage.removeItem("oleafly.composer.history");
  mocks.claimPrewarmed.mockReset().mockResolvedValue(null);
  mocks.approvalsList.mockReset().mockResolvedValue({});
  mocks.approvalsSet.mockReset().mockResolvedValue(undefined);
  mocks.approvalsModeGet.mockReset().mockResolvedValue("approve-for-me");
  mocks.approvalsModeSet.mockReset().mockResolvedValue(undefined);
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
  mocks.gitPreparePublish.mockReset().mockResolvedValue(undefined);
  mocks.gitHeadOid.mockReset().mockResolvedValue(null);
  mocks.gitLog.mockReset().mockResolvedValue([]);
  mocks.gitShow.mockReset().mockResolvedValue("");
  mocks.gitStatus.mockReset().mockResolvedValue([]);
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
  mocks.readFileContent.mockReset().mockResolvedValue("");
  mocks.mcpAgentToolsList.mockReset().mockResolvedValue([
    {
      name: "Papers",
      tools: [
        {
          name: "mcp__papers__search_papers",
          tool_handle: "search_papers",
          description: "Search the connected papers server.",
          input_schema: {
            type: "object",
            properties: { query: { type: "string" } },
          },
        },
      ],
    },
  ]);
  mocks.mcpAgentToolAuthorize.mockReset().mockResolvedValue("approval-1");
  mocks.mcpAgentToolCall.mockReset().mockResolvedValue({
    content: [{ type: "text", text: "No papers found" }],
  });
  mocks.toastError.mockReset();
  mocks.toastErrorUnique.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.logError.mockReset().mockResolvedValue(undefined);
  mocks.createSkill.mockReset().mockResolvedValue(
    skillEntry({
      id: "recorded-review",
      name: "Recorded Review",
      description: "Repeat the review approach from this chat.",
      instructions: "Review this draft before enabling it.",
    }),
  );
  mocks.refetchSkills.mockReset().mockResolvedValue(undefined);
  mocks.skillEntries.length = 0;
  mocks.skillsLoaded = true;
  mocks.runAgentHarness.mockReset().mockImplementation(
    (options: HarnessOptions) =>
      new Promise((resolve) => {
        const requestId = `request-${mocks.runs.length + 1}`;
        options.onRequestId?.(requestId);
        options.handlers.onStep?.(0);
        mocks.runs.push({ options, resolve });
      }),
  );
  const projectId = `project-${++projectSequence}`;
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
  });
  useChatsStore.setState({
    projectId,
    chats: [chat],
    activeId: chat.id,
    live: {},
  });
  useSettingsStore.setState({
    chatFloating: false,
    settingsInitialSection: "general",
    settingsOpen: false,
    settingsScrollTarget: null,
  });
  useApprovalModeStore.setState({ modes: {}, loaded: {}, persisted: {} });
  useAgentTurnsStore.getState().reset();
  useAgentTodoStore.getState().clear();
  useAgentFileChangesStore.setState({
    turns: {},
    activeTurnByChat: {},
    lastTurnByChat: {},
  });
  useAssistantOutputsStore.setState({ fileOpen: null, pdfEpoch: 0 });
  usePlanModeStore.setState({ enabledByProject: {}, loaded: {} });
  try {
    localStorage.clear();
  } catch {
    void 0;
  }
  usePlanApprovalStore.setState({ byChat: {}, loaded: {} });
  useChatGoalStore.setState({ goalsByProject: {}, loaded: {} });
  useAiToolSettingsStore.setState({ enabledByName: {} });
});

function turnChangesFor(paths: string[], overrides: Record<string, unknown> = {}) {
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
    ...overrides,
  };
}

function finishRun(index: number, text: string) {
  const run = mocks.runs[index];
  run.options.handlers.onText(text);
  run.resolve({
    text,
    usage: { input: 0, output: 0 },
    steps: 1,
    stopped_at_cap: false,
    error: null,
  });
}

function seedDelegatedChild() {
  seedCompletedChat();
  const turns = useAgentTurnsStore.getState();
  turns.beginTurn("chat-1", "thread-1", "turn-child", "Delegate the check");
  turns.applyEvent("chat-1", { kind: "subagentUpdate", id: "child", label: "Check", state: "done", detail: null });
  turns.finishTurn("chat-1", false);
}

async function openHistory(rendered: RenderResult) {
  fireEvent.click(rendered.getByRole("button", { name: enAi.header.chatHistory }));
  await waitFor(() => expect(mocks.historyProps?.open).toBe(true));
}

async function renderChat(): Promise<RenderResult> {
  chatQueryClient = createAppQueryClient();
  const rendered = render(
    createElement(
      QueryClientProvider,
      { client: chatQueryClient },
      createElement(ChatCore),
    ),
  );
  await waitFor(() => {
    expect(
      rendered.container.querySelector('[data-tour-configured="true"]'),
    ).not.toBeNull();
  });
  return rendered;
}

function followUpChip(rendered: RenderResult, text: string, status = ""): HTMLElement | null {
  return (
    rendered
      .queryAllByTestId("agent-follow-up-chip")
      .find((chip) => chip.textContent?.includes(text) && chip.textContent.includes(status)) ?? null
  );
}

function submit(rendered: RenderResult, text: string) {
  rendered.getByTestId("ai-composer-input");
  act(() => mocks.textareaProps?.onChange({ target: { value: text } }));
  act(() =>
    mocks.textareaProps?.onKeyDown({
      key: "Enter",
      shiftKey: false,
      nativeEvent: { isComposing: false },
      preventDefault: () => {},
    }),
  );
}

function changeComposer(text: string) {
  act(() => mocks.textareaProps?.onChange({ target: { value: text } }));
}

function pressComposerKey(key: string) {
  act(() =>
    mocks.textareaProps?.onKeyDown({
      key,
      shiftKey: false,
      nativeEvent: { isComposing: false },
      preventDefault: () => {},
    }),
  );
}

function planToggle() {
  const element = document.querySelector<HTMLElement>('[data-testid="ai-plan-mode"]');
  if (!element) throw new Error("plan toggle missing");
  return {
    element,
    checked: element.getAttribute("aria-pressed") === "true",
    disabled: element.getAttribute("aria-disabled") === "true",
  };
}

function togglePlanMode() {
  fireEvent.click(planToggle().element);
}

function personaPicker(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-testid="ai-persona-picker"]');
  if (!element) throw new Error("persona picker missing");
  return element;
}

async function pickPersona(testId: string) {
  fireEvent.click(personaPicker());
  fireEvent.click(await within(document.body).findByTestId(testId));
}

async function pickAccess(rendered: RenderResult, mode: string) {
  fireEvent.pointerDown(rendered.getByTestId("ai-access-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(await rendered.findByTestId(`ai-access-${mode}`));
}

function assistantHeader(rendered: RenderResult): HTMLElement {
  const header = rendered.container.querySelector('[data-tour="ai-assistant-header"]');
  if (!(header instanceof HTMLElement)) throw new Error("AI assistant header missing");
  return header;
}

function ownerTodos(): ReadonlyArray<{ status: string }> | undefined {
  return mocks.messageItemProps.filter((props) => props.msg.role === "assistant").at(-1)?.todos;
}

async function beginApprovalCall(
  mode: ApprovalMode,
  tool: "write_file" | "run_command" | "literature_search" = "write_file",
  rules: Record<string, "allow" | "deny"> = {},
) {
  mocks.approvalsModeGet.mockResolvedValue(mode);
  mocks.approvalsList.mockResolvedValue(rules);
  const rendered = await renderChat();
  submit(rendered, `Use ${tool}`);
  await waitFor(() => expect(mocks.runs).toHaveLength(1));
  mocks.runs[0].options.handlers.onToolCall({
    id: "call-1",
    name: tool,
    args: {},
  });
  const result = Promise.resolve(mocks.runs[0].options.tools[tool].execute?.({}));
  return { rendered, result };
}

function plainTranscript(messages: ModelMessage[]) {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
  }));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function attachTextFile(rendered: RenderResult, name: string, text: string) {
  const input = rendered.container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("attachment input missing");
  fireEvent.change(input, {
    target: { files: [new File([text], name, { type: "text/plain", lastModified: 1 })] },
  });
  await waitFor(() => expect(rendered.getByText(name)).toHaveAttribute("data-status", "ready"));
}

function skillEntry(
  overrides: Record<string, unknown> & { id: string },
): Record<string, unknown> {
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

function seedCompletedChat() {
  useChatsStore.setState((state) => ({
    chats: state.chats.map((chat) =>
      chat.id === state.activeId
        ? {
            ...chat,
            messages: [
              { id: "record-user", role: "user", content: "Review this proof carefully." },
              {
                id: "record-assistant",
                role: "assistant",
                content: "I mapped the claims, checked each dependency, and listed the gaps.",
              },
            ],
          }
        : chat,
    ),
  }));
}

describe("ChatCore agent turns", () => {
  it("counts the project's and the MCP servers' tools in the header and opens their switches in Settings", async () => {
    const rendered = await renderChat();
    const entry = within(assistantHeader(rendered)).getByRole("button", { name: /^Tools/ });
    await waitFor(() => expect(entry).toHaveAccessibleName(/^Tools · (\d+) of \1 enabled$/u));

    act(() => useAiToolSettingsStore.getState().setToolEnabled("mcp__papers__search_papers", false));
    await waitFor(() =>
      expect(within(assistantHeader(rendered)).getByRole("button", { name: /^Tools/ })).not.toHaveAccessibleName(
        /^Tools · (\d+) of \1 enabled$/u,
      ),
    );
    act(() => useAiToolSettingsStore.getState().setToolEnabled("mcp__papers__search_papers", true));

    fireEvent.click(within(assistantHeader(rendered)).getByRole("button", { name: /^Tools/ }));
    expect(useSettingsStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsInitialSection: "ai",
      settingsScrollTarget: "ai-tools",
    });
    expect(document.querySelector('[data-testid="ai-tools-dialog"]')).toBeNull();
  });

  it("opens a delegated built-in transcript in a dialog", async () => {
    mocks.agentThreadRead.mockResolvedValue([
      {
        turnId: "child-turn",
        clientTurnId: null,
        status: "completed",
        usage: { input: 1, output: 1 },
        error: null,
        stoppedAtCap: false,
        items: [
          { id: "u", item: { type: "userMessage", text: "verify the claim" }, completed: true },
          { id: "a", item: { type: "agentMessage", text: "Verified." }, completed: true },
        ],
      },
    ]);
    seedDelegatedChild();
    const rendered = await renderChat();

    fireEvent.click(await rendered.findByRole("button", { name: "Open built-in child" }));
    await waitFor(() => expect(mocks.agentThreadRead).toHaveBeenCalledWith("thread-child"));
    await waitFor(() =>
      expect(document.querySelector('[data-testid="session-transcript-dialog"]')).not.toBeNull(),
    );
    expect(document.body.textContent).toContain("Delegated task transcript");
    expect(mocks.acpOpen).not.toHaveBeenCalled();
  }, 20_000);

  it("routes a delegated CLI child to the CLI agent view", async () => {
    seedDelegatedChild();
    const rendered = await renderChat();

    fireEvent.click(await rendered.findByRole("button", { name: "Open CLI child" }));

    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
    expect(mocks.acpOpen).toHaveBeenCalledWith(useFilesStore.getState().projectId, "acp-child");
    expect(mocks.agentThreadRead).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="session-transcript-dialog"]')).toBeNull();
  });

  it("logs a CLI child that fails to open and leaves the notice to the CLI view", async () => {
    const failure = new Error("session gone");
    mocks.acpOpen.mockRejectedValueOnce(failure);
    seedDelegatedChild();
    const rendered = await renderChat();

    fireEvent.click(await rendered.findByRole("button", { name: "Open CLI child" }));

    await waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("open agent session", failure),
    );
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.toastErrorUnique).not.toHaveBeenCalled();
  });

  it("puts every header action on the bar as its own button", async () => {
    const rendered = await renderChat();
    const header = assistantHeader(rendered);

    const actions = within(header).getByTestId("assistant-header-actions");
    expect(within(actions).getByRole("button", { name: "New chat" })).toBeTruthy();
    expect(within(actions).getByRole("button", { name: "Chat history" })).toHaveAttribute("data-tour", "ai-history");
    expect(header.dataset.tourReady).toBe("true");
    expect(rendered.container.querySelectorAll('[data-tour="ai-assistant-header"]')).toHaveLength(1);

    expect(within(actions).getByRole("button", { name: /^Tools/ })).toBeTruthy();
    expect(within(actions).getByRole("button", { name: "Usage report" })).toBeTruthy();
    expect(within(actions).getByRole("button", { name: "Assistant settings" })).toBeTruthy();
    expect(within(actions).getByTestId("ai-chat-float")).toBeTruthy();
    expect(within(actions).queryByRole("button", { name: "More actions" })).toBeNull();
    fireEvent.click(within(actions).getByRole("button", { name: "Assistant MCP settings" }));

    expect(useSettingsStore.getState()).toMatchObject({
      settingsInitialSection: "ai",
      settingsScrollTarget: "ai-mcp",
      settingsOpen: true,
    });
  });

  it("keeps the composer row on one line with the picker and controls before attach and send", async () => {
    const rendered = await renderChat();
    const left = rendered.getByTestId("ai-composer-controls-left");
    const right = rendered.getByTestId("ai-composer-controls-right");

    const model = within(left).getByRole("button", { name: "AI model" });
    const access = within(left).getByRole("button", { name: "Approval mode. Approve for me" });
    expect(model.compareDocumentPosition(access) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const plan = within(left).getByRole("button", { name: enAi.composer.planModeAriaLabel });
    const web = within(left).getByRole("button", { name: enAi.web.ariaLabel });
    expect(access.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(plan.compareDocumentPosition(web) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(right).getByTestId("composer-attach")).toBeTruthy();
    expect(within(right).getByRole("button", { name: "Send" })).toBeVisible();
    for (const name of ["Add context", "Prompt shortcuts", "Choose persona"]) {
      expect(rendered.queryByRole("button", { name })).toBeNull();
    }

    fireEvent.click(model);
    expect(rendered.getByRole("textbox", { name: "Search models" })).toBeVisible();
  });

  it("lists personas in the row's persona menu and names the active one on its button", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [
        {
          id: "starter-research-writer",
          name: "Research Writer",
          color: "ocean",
          prompt: "Write from verified sources.",
        },
      ],
    });
    await renderChat();

    await waitFor(() => expect(personaPicker()).toHaveTextContent(enAi.composer.persona));
    expect(personaPicker()).toHaveAccessibleName(
      enAi.composer.personaAriaLabel.replace("{{name}}", enAi.composer.personaNone),
    );
    fireEvent.click(personaPicker());
    const rows = await within(document.body).findAllByRole("menuitemradio");
    expect(rows.map((row) => row.textContent)).toEqual([enAi.composer.personaNone, "Research Writer"]);
    expect(within(document.body).getByTestId("ai-persona-none")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(document.body).getByTestId("ai-persona-Research Writer"));

    await waitFor(() => expect(personaPicker()).toHaveTextContent("Research Writer"));
    expect(personaPicker()).toHaveAccessibleName(enAi.composer.personaAriaLabel.replace("{{name}}", "Research Writer"));
  });

  it("marks the running step done once the turn ends cleanly", async () => {
    const rendered = await renderChat();
    submit(rendered, "Review the manuscript");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => {
      useAgentTodoStore.getState().setTodos([
        { id: "1", content: "Inspect", status: "completed" },
        { id: "2", content: "Synthesize", status: "in_progress" },
      ]);
    });
    expect(await rendered.findByTestId("agent-status-pill")).toBeInTheDocument();
    expect(mocks.planProps.at(-1)?.todos).toHaveLength(2);

    await act(async () => finishRun(0, "Here is the synthesis."));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    await waitFor(() =>
      expect(useAgentTodoStore.getState().todos.map((todo) => todo.status)).toEqual([
        "completed",
        "completed",
      ]),
    );
    expect(rendered.queryByTestId("agent-status-pill")).toBeNull();
    await waitFor(() => expect(ownerTodos()).toHaveLength(2));
    expect(ownerTodos()?.every((todo) => todo.status === "completed")).toBe(true);
  });

  it("returns the running step to pending when the turn is stopped", async () => {
    const rendered = await renderChat();
    submit(rendered, "Review the manuscript");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => {
      useAgentTodoStore.getState().setTodos([
        { id: "1", content: "Inspect", status: "completed" },
        { id: "2", content: "Edit", status: "in_progress" },
        { id: "3", content: "Verify", status: "pending" },
      ]);
    });

    fireEvent.click(rendered.getByRole("button", { name: "Stop" }));
    await act(async () => finishRun(0, ""));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    await waitFor(() =>
      expect(useAgentTodoStore.getState().todos.map((todo) => todo.status)).toEqual([
        "completed",
        "pending",
        "pending",
      ]),
    );
    expect(rendered.getByTestId("agent-status-pill")).toBeInTheDocument();
    const pillTodos = (mocks.planProps.at(-1)?.todos ?? []) as Array<{ status: string }>;
    expect(pillTodos.map((todo) => todo.status)).toEqual(["completed", "pending", "pending"]);
  });

  it("clears the previous checklist when starting a new chat", async () => {
    const rendered = await renderChat();
    submit(rendered, "Finish a planned turn");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Done"));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    act(() => {
      useAgentTodoStore.getState().setTodos([
        { id: "old", content: "Old chat step", status: "completed" },
      ]);
    });
    expect(useAgentTodoStore.getState().todos).toHaveLength(1);

    fireEvent.click(rendered.getByRole("button", { name: "New chat" }));
    expect(useAgentTodoStore.getState().todos).toEqual([]);
  });

  it("discards the selected queued follow-up from its chip", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "Keep this queued");
    submit(rendered, "Discard this queued message");

    const discardButtons = await rendered.findAllByRole("button", { name: "Discard queued message" });
    fireEvent.click(discardButtons[1]);

    expect(followUpChip(rendered, "Keep this queued")).toHaveTextContent(enAi.chat.queue.status.queued);
    expect(followUpChip(rendered, "Discard this queued message")).toBeNull();
  });

  it("timestamps the user message at send and the assistant message at finalization", async () => {
    const rendered = await renderChat();
    const start = Date.now();
    let now = start;
    const dateNow = vi.spyOn(Date, "now").mockImplementation(() => now);

    try {
      submit(rendered, "Timestamp this turn");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      await waitFor(() =>
        expect(useChatsStore.getState().byId("chat-1")?.messages).toEqual([
          expect.objectContaining({ role: "user", createdAt: start }),
          expect.objectContaining({ role: "assistant", createdAt: start }),
        ]),
      );

      now = start + 1_000;
      await act(async () => finishRun(0, "Timestamped response"));
      await waitFor(() => expect(activeChatRun()).toBeNull());

      await waitFor(() =>
        expect(useChatsStore.getState().byId("chat-1")?.messages).toEqual([
          expect.objectContaining({ role: "user", createdAt: start }),
          expect.objectContaining({ role: "assistant", createdAt: start + 1_000 }),
        ]),
      );
    } finally {
      dateNow.mockRestore();
    }
  });

  it("queues follow-ups while streaming and sends every one with the complete transcript", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "First follow-up");
    submit(rendered, "Second follow-up");

    expect(mocks.runs).toHaveLength(1);
    expect(followUpChip(rendered, "First follow-up")).toHaveTextContent(enAi.chat.queue.status.queued);
    expect(followUpChip(rendered, "Second follow-up")).toHaveTextContent(enAi.chat.queue.status.queued);

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(followUpChip(rendered, "First follow-up")).toBeNull();
    expect(followUpChip(rendered, "Second follow-up")).toHaveTextContent(enAi.chat.queue.status.queued);
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "First request" },
      { role: "assistant", content: "First response" },
      { role: "user", content: "First follow-up" },
    ]);

    await waitFor(() =>
      expect(
        useChatsStore.getState().byId("chat-1")?.messages.map(
          (message: ChatMessage) => ({ role: message.role, content: message.content }),
        ),
      ).toEqual([
        { role: "user", content: "First request" },
        { role: "assistant", content: "First response" },
        { role: "user", content: "First follow-up" },
        { role: "assistant", content: "" },
      ]),
    );

    await act(async () => finishRun(1, "First follow-up response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(3));
    expect(plainTranscript(mocks.runs[2].options.messages)).toEqual([
      { role: "user", content: "First request" },
      { role: "assistant", content: "First response" },
      { role: "user", content: "First follow-up" },
      { role: "assistant", content: "First follow-up response" },
      { role: "user", content: "Second follow-up" },
    ]);

    await act(async () => finishRun(2, "Second follow-up response"));
  });

  it("keeps queued attachment bytes until the follow-up send is accepted", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await attachTextFile(rendered, "queued-a.txt", "attachment A");
    submit(rendered, "Read the queued attachment");
    expect(useAgentTurnsStore.getState().queuedByChat["chat-1"]).toEqual([
      expect.objectContaining({
        text: "Read the queued attachment",
        attachments: [
          expect.objectContaining({
            name: "queued-a.txt",
            sha256: "sha-queued-a.txt",
            status: "ready",
          }),
        ],
      }),
    ]);
    expect(rendered.queryByText("queued-a.txt")).toBeNull();
    await attachTextFile(rendered, "composer-b.txt", "attachment B");

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    const followUp = mocks.runs[1].options.messages.at(-1);
    expect(followUp?.content).toEqual([
      { type: "text", text: "Read the queued attachment" },
      { type: "text", text: 'Attached file "queued-a.txt":\n\nattachment A' },
    ]);
    expect(JSON.stringify(followUp?.content)).not.toContain("composer-b.txt");
    expect(rendered.getByText("composer-b.txt")).toHaveAttribute("data-status", "ready");

    await act(async () => finishRun(1, "Read it"));
  });

  it("keeps a queued follow-up when its budget gate rejects the resend", async () => {
    mocks.checkProjectBudget
      .mockResolvedValueOnce("ok")
      .mockResolvedValueOnce("blocked");
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    submit(rendered, "Keep this queued");

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.checkProjectBudget).toHaveBeenCalledTimes(2));

    expect(mocks.runs).toHaveLength(1);
    expect(followUpChip(rendered, "Keep this queued", enAi.chat.queue.status.queued)).not.toBeNull();
    expect(useAgentTurnsStore.getState().queuedByChat["chat-1"]).toHaveLength(1);
  });

  it("does not discard a follow-up reserved for auto-send during its budget check", async () => {
    const followUpBudget = deferred<"blocked">();
    mocks.checkProjectBudget
      .mockResolvedValueOnce("ok")
      .mockReturnValueOnce(followUpBudget.promise);
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    submit(rendered, "Reserve this follow-up");

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.checkProjectBudget).toHaveBeenCalledTimes(2));

    const discard = (await rendered.findByRole("button", { name: "Discard queued message" })) as HTMLButtonElement;
    expect(discard.disabled).toBe(true);
    fireEvent.click(discard);
    expect(followUpChip(rendered, "Reserve this follow-up", enAi.chat.queue.status.sending)).not.toBeNull();

    await act(async () => followUpBudget.resolve("blocked"));
    await waitFor(() => expect(discard.disabled).toBe(false));
    fireEvent.click(discard);
    expect(followUpChip(rendered, "Reserve this follow-up")).toBeNull();
  });

  it("flushes a debounced chat save on unmount instead of leaving it on a timer", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => mocks.runs[0].options.handlers.onText("Streamed so far"));
    await waitFor(() =>
      expect(
        useChatsStore.getState().live["chat-1"]?.at(-1)?.content,
      ).toBe("Streamed so far"),
    );
    expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.content).toBe("");

    rendered.unmount();
    expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.content).toBe(
      "Streamed so far",
    );

    const sentinel: ChatMessage[] = [
      { id: "sentinel", role: "user", content: "written after unmount", createdAt: 2 },
    ];
    useChatsStore.getState().saveMessages("chat-1", sentinel);
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(useChatsStore.getState().byId("chat-1")?.messages).toEqual(sentinel);
  });

  it("keeps a queued follow-up when backend startup fails before acceptance", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await attachTextFile(rendered, "retry.txt", "retry attachment");
    submit(rendered, "Keep this after startup failure");
    mocks.runAgentHarness.mockRejectedValueOnce(new Error("backend startup failed"));

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runAgentHarness).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(mocks.toastErrorUnique).toHaveBeenCalledExactlyOnceWith(
      "ai-follow-up:chat-1",
      "Error: backend startup failed",
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith(
      "queued follow-up",
      expect.objectContaining({ message: "backend startup failed" }),
    );
    expect(useAgentTurnsStore.getState().queuedByChat["chat-1"]).toEqual([
      expect.objectContaining({
        text: "Keep this after startup failure",
        status: "pending",
        attachments: [expect.objectContaining({ name: "retry.txt", sha256: "sha-retry.txt" })],
      }),
    ]);
    await waitFor(() =>
      expect(
        useChatsStore.getState().byId("chat-1")?.messages.map(
          (message: ChatMessage) => ({ role: message.role, content: message.content }),
        ),
      ).toEqual([
        { role: "user", content: "First request" },
        { role: "assistant", content: "First response" },
      ]),
    );
    expect(useAgentTurnsStore.getState().recordsByChat["chat-1"]).toHaveLength(1);

    submit(rendered, "Recovery request");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "First request" },
      { role: "assistant", content: "First response" },
      { role: "user", content: "Recovery request" },
    ]);

    await act(async () => finishRun(1, "Recovery response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(3));
    expect(plainTranscript(mocks.runs[2].options.messages.slice(0, -1))).toEqual([
      { role: "user", content: "First request" },
      { role: "assistant", content: "First response" },
      { role: "user", content: "Recovery request" },
      { role: "assistant", content: "Recovery response" },
    ]);
    expect(mocks.runs[2].options.messages.at(-1)).toEqual({
      role: "user",
      content: [
        { type: "text", text: "Keep this after startup failure" },
        { type: "text", text: 'Attached file "retry.txt":\n\nretry attachment' },
      ],
    });

    await act(async () => finishRun(2, "Queued response"));
  }, 20_000);

  it("does not let a stale budget callback replace the new project's active run", async () => {
    const firstBudget = deferred<"ok">();
    const firstProject = useFilesStore.getState().projectId;
    mocks.checkProjectBudget.mockImplementation((projectId: string) =>
      projectId === firstProject ? firstBudget.promise : Promise.resolve("ok"),
    );
    const rendered = await renderChat();
    submit(rendered, "Request in project A");
    await waitFor(() => expect(mocks.checkProjectBudget).toHaveBeenCalledWith(firstProject));

    const secondProject = `${firstProject}-second`;
    act(() => {
      useFilesStore.setState({ projectId: secondProject, projectName: "Second project" });
      useChatsStore.setState({
        projectId: secondProject,
        chats: [
          {
            id: "chat-2",
            projectId: secondProject,
            title: "New chat",
            createdAt: 2,
            updatedAt: 2,
            messages: [],
            headOid: null,
          },
        ],
        activeId: "chat-2",
        live: {},
      });
    });
    submit(rendered, "Request in project B");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => firstBudget.resolve("ok"));
    await act(async () => finishRun(0, "Project B response"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
  });

  it("marks only the acknowledged queued steer as delivered", async () => {
    const steerAck = deferred<{ status: string }>();
    mocks.agentSteer.mockReturnValueOnce(steerAck.promise);
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "Use this now");
    submit(rendered, "Use this now");
    const queued = useAgentTurnsStore.getState().queuedByChat["chat-1"];
    const steerButton = (await rendered.findAllByRole("button", { name: "Send now" }))[1];
    const discardButton = (await rendered.findAllByRole("button", { name: "Discard queued message" }))[1] as HTMLButtonElement;
    fireEvent.click(steerButton);
    fireEvent.click(steerButton);

    await waitFor(() => {
      expect(mocks.agentSteer).toHaveBeenCalledWith("request-1", {
        role: "user",
        content: [{ type: "text", text: "Use this now" }],
      });
    });
    expect(mocks.agentSteer).toHaveBeenCalledTimes(1);
    expect(discardButton.disabled).toBe(true);
    expect(
      (
        (await rendered.findAllByRole("button", { name: "Discard queued message" }))[0] as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(followUpChip(rendered, "Use this now", enAi.chat.queue.status.waiting)).not.toBeNull();
    expect(useAgentTurnsStore.getState().queuedByChat["chat-1"].map((item) => item.status)).toEqual([
      "pending",
      "pending",
    ]);

    await act(async () => steerAck.resolve({ status: "delivered" }));
    await waitFor(() => {
      expect(
        useAgentTurnsStore.getState().queuedByChat["chat-1"].map((item) => ({
          id: item.id,
          status: item.status,
        })),
      ).toEqual([
        { id: queued[0].id, status: "pending" },
        { id: queued[1].id, status: "steered" },
      ]);
    });
    const steeredChip = followUpChip(rendered, "Use this now", enAi.chat.queue.status.steered);
    expect(steeredChip?.querySelector('[data-testid="agent-follow-up-discard"]')).toBeDisabled();

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await act(async () => finishRun(1, "Follow-up response"));
  });

  it("steers queued attachments through the same backend message conversion", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await attachTextFile(rendered, "steer.txt", "steered attachment");
    submit(rendered, "Use the attachment now");
    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));

    await waitFor(() => {
      expect(mocks.agentSteer).toHaveBeenCalledWith("request-1", {
        role: "user",
        content: [
          { type: "text", text: "Use the attachment now" },
          { type: "text", text: 'Attached file "steer.txt":\n\nsteered attachment' },
        ],
      });
    });

    act(() =>
      mocks.runs[0].options.onRawEvent?.({ kind: "steered", text: "Use the attachment now" }),
    );
    await act(async () => finishRun(0, "First response"));
  });

  it("records a delivered steer as its own user turn and reopens the assistant reply", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    act(() => mocks.runs[0].options.handlers.onText("Working on it."));

    submit(rendered, "Use this direction now");
    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));
    await waitFor(() =>
      expect(followUpChip(rendered, "Use this direction now", enAi.chat.queue.status.steered)).not.toBeNull(),
    );

    await act(async () => {
      mocks.runs[0].options.handlers.onSteered?.("Use this direction now");
    });
    act(() => mocks.runs[0].options.handlers.onText("Following the new direction."));
    await act(async () => finishRun(0, ""));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    const stored = useChatsStore.getState().byId("chat-1")?.messages ?? [];
    expect(
      stored.map((message: ChatMessage) => ({
        role: message.role,
        content: message.content,
        steered: message.steered ?? false,
      })),
    ).toEqual([
      { role: "user", content: "First request", steered: false },
      { role: "assistant", content: "Working on it.", steered: false },
      { role: "user", content: "Use this direction now", steered: true },
      { role: "assistant", content: "Following the new direction.", steered: false },
    ]);
    submit(rendered, "Second request");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages)).toEqual([
      { role: "user", content: "First request" },
      { role: "assistant", content: "Working on it." },
      { role: "user", content: "Use this direction now" },
      { role: "assistant", content: "Following the new direction." },
      { role: "user", content: "Second request" },
    ]);
    await act(async () => finishRun(1, "Second response"));
  });

  it("leaves a steer the run could not take queued for the next turn", async () => {
    mocks.agentSteer.mockResolvedValueOnce({ status: "run_finished" });
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "Apply this instead");
    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));

    await waitFor(() => expect(mocks.agentSteer).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(followUpChip(rendered, "Apply this instead", enAi.chat.queue.status.queued)).not.toBeNull(),
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(
      useAgentTurnsStore.getState().queuedByChat["chat-1"].map((item) => item.status),
    ).toEqual(["pending"]);

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages).at(-1)).toEqual({
      role: "user",
      content: "Apply this instead",
    });
    await act(async () => finishRun(1, "Second response"));
  });

  it("stops offering discard once the steer request is in flight", async () => {
    const steerAck = deferred<{ status: string }>();
    mocks.agentSteer.mockReturnValueOnce(steerAck.promise);
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "Drop this while it waits");
    const discard = (await rendered.findByRole("button", { name: "Discard queued message" })) as HTMLButtonElement;
    expect(discard.disabled).toBe(false);

    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));
    await waitFor(() =>
      expect(followUpChip(rendered, "Drop this while it waits", enAi.chat.queue.status.waiting)).not.toBeNull(),
    );

    expect(discard.disabled).toBe(true);
    fireEvent.click(discard);
    expect(useAgentTurnsStore.getState().queuedByChat["chat-1"]).toHaveLength(1);

    await act(async () => steerAck.resolve({ status: "delivered" }));
    await waitFor(() =>
      expect(followUpChip(rendered, "Drop this while it waits", enAi.chat.queue.status.steered)).not.toBeNull(),
    );

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(mocks.runs).toHaveLength(1);
  });

  it("steers a queued skill command as the resolved skill directive", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "proof-review",
        name: "Proof Review",
        description: "Review a proof carefully.",
        instructions: "Check every inference.",
        enabled: true,
      }),
    );
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "/proof-review check table 2");
    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));

    await waitFor(() => expect(mocks.agentSteer).toHaveBeenCalledTimes(1));
    expect(mocks.agentSteer).toHaveBeenCalledWith("request-1", {
      role: "user",
      content: [
        {
          type: "text",
          text: 'Use the skill "Proof Review" (proof-review) for this request.\ncheck table 2',
        },
      ],
    });

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
  });

  it("carries the instructions of a skill the run cannot load into the steer", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "proof-review",
        name: "Proof Review",
        description: "Review a proof carefully.",
        instructions: "Check every inference.",
        enabled: false,
      }),
    );
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "/proof-review check table 2");
    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));

    await waitFor(() => expect(mocks.agentSteer).toHaveBeenCalledTimes(1));
    const steered = mocks.agentSteer.mock.calls[0][1] as {
      content: Array<{ text: string }>;
    };
    expect(steered.content[0].text).toContain(
      'Use the skill "Proof Review" (proof-review) for this request.',
    );
    expect(steered.content[0].text).toContain("<requested_skill");
    expect(steered.content[0].text).toContain("Check every inference.");
    expect(steered.content[0].text).toContain("check table 2");

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
  });

  it("waits for the run's first step before the steer button is usable", async () => {
    mocks.runAgentHarness.mockImplementationOnce(
      (options: HarnessOptions) =>
        new Promise((resolve) => {
          mocks.runs.push({ options, resolve });
        }),
    );
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "Steer once the run starts");
    const steerButton = (await rendered.findByRole("button", { name: "Send now" })) as HTMLButtonElement;
    expect(steerButton.disabled).toBe(true);
    fireEvent.click(steerButton);
    expect(mocks.agentSteer).not.toHaveBeenCalled();

    act(() => mocks.runs[0].options.onRequestId?.("request-1"));
    expect(steerButton.disabled).toBe(true);
    fireEvent.click(steerButton);
    expect(mocks.agentSteer).not.toHaveBeenCalled();

    act(() => mocks.runs[0].options.handlers.onStep?.(0));
    await waitFor(() => expect(steerButton.disabled).toBe(false));

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await act(async () => finishRun(1, "Second response"));
  });

  it("drops delivered steers but keeps queued messages when a run fails", async () => {
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    submit(rendered, "Steer this one");
    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));
    await waitFor(() =>
      expect(followUpChip(rendered, "Steer this one", enAi.chat.queue.status.steered)).not.toBeNull(),
    );
    submit(rendered, "Keep this one queued");

    await act(async () => {
      mocks.runs[0].options.handlers.onSteered?.("Steer this one");
      mocks.runs[0].resolve({
        text: "",
        usage: { input: 0, output: 0 },
        steps: 1,
        stopped_at_cap: false,
        error: "the provider failed",
      });
    });
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(
      useAgentTurnsStore.getState().queuedByChat["chat-1"].map((item) => ({
        text: item.text,
        status: item.status,
      })),
    ).toEqual([{ text: "Keep this one queued", status: "pending" }]);
    expect(mocks.runs).toHaveLength(1);
  });

  it("publishes no more than one capped text batch per animation frame", async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      nextFrame += 1;
      callbacks.set(nextFrame, callback);
      return nextFrame;
    });
    const cancelFrame = vi.fn((handle: number) => {
      callbacks.delete(handle);
    });
    const originalRequestFrame = globalThis.requestAnimationFrame;
    const originalCancelFrame = globalThis.cancelAnimationFrame;
    let unsubscribe = () => {};
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    Object.defineProperties(globalThis, {
      requestAnimationFrame: { configurable: true, value: requestFrame },
      cancelAnimationFrame: { configurable: true, value: cancelFrame },
    });
    Object.defineProperties(window, {
      requestAnimationFrame: { configurable: true, value: requestFrame },
      cancelAnimationFrame: { configurable: true, value: cancelFrame },
    });

    try {
      const rendered = await renderChat();
      submit(rendered, "Stream a burst");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      const flushFrame = (timestamp: number) => {
        const scheduled = [...callbacks.values()];
        callbacks.clear();
        act(() => { for (const callback of scheduled) callback(timestamp); });
      };
      flushFrame(-16);
      const publishedLengths: number[] = [];
      unsubscribe = useChatsStore.subscribe((state, previous) => {
        const length = state.live["chat-1"]?.at(-1)?.content.length ?? 0;
        const previousLength = previous.live["chat-1"]?.at(-1)?.content.length ?? 0;
        if (length !== previousLength) publishedLengths.push(length);
      });

      act(() => {
        for (let index = 0; index < 600; index += 1) {
          mocks.runs[0].options.handlers.onText("x");
        }
      });

      expect(publishedLengths).toEqual([]);
      flushFrame(0);
      expect(publishedLengths).toEqual([512]);
      expect(useChatsStore.getState().live["chat-1"].at(-1)?.content).toHaveLength(512);

      flushFrame(16);
      expect(publishedLengths).toEqual([512, 600]);
      expect(useChatsStore.getState().live["chat-1"].at(-1)?.content).toHaveLength(600);
      unsubscribe();

      await act(async () => {
        mocks.runs[0].resolve({
          text: "x".repeat(600),
          usage: { input: 0, output: 0 },
          steps: 1,
          stopped_at_cap: false,
          error: null,
        });
      });
      await waitFor(() => expect(activeChatRun()).toBeNull());
    } finally {
      unsubscribe();
      Reflect.deleteProperty(document, "visibilityState");
      Object.defineProperties(globalThis, {
        requestAnimationFrame: { configurable: true, value: originalRequestFrame },
        cancelAnimationFrame: { configurable: true, value: originalCancelFrame },
      });
      Object.defineProperties(window, {
        requestAnimationFrame: { configurable: true, value: originalRequestFrame },
        cancelAnimationFrame: { configurable: true, value: originalCancelFrame },
      });
    }
  });

  it("streams text into the newest message without rendering the rest of the assistant", async () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
      nextFrame += 1;
      callbacks.set(nextFrame, callback);
      return nextFrame;
    });
    const cancelFrame = vi.fn((handle: number) => {
      callbacks.delete(handle);
    });
    const originalRequestFrame = globalThis.requestAnimationFrame;
    const originalCancelFrame = globalThis.cancelAnimationFrame;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    Object.defineProperties(globalThis, {
      requestAnimationFrame: { configurable: true, value: requestFrame },
      cancelAnimationFrame: { configurable: true, value: cancelFrame },
    });
    Object.defineProperties(window, {
      requestAnimationFrame: { configurable: true, value: requestFrame },
      cancelAnimationFrame: { configurable: true, value: cancelFrame },
    });

    try {
      const rendered = await renderChat();
      submit(rendered, "Stream quietly");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      const flushFrame = (timestamp: number) => {
        const scheduled = [...callbacks.values()];
        callbacks.clear();
        act(() => { for (const callback of scheduled) callback(timestamp); });
      };
      flushFrame(-16);
      const shellRenders = mocks.modelSelectorRenders;

      act(() => mocks.runs[0].options.handlers.onText("Hello "));
      flushFrame(0);
      act(() => mocks.runs[0].options.handlers.onText("world"));
      flushFrame(16);

      expect(mocks.modelSelectorRenders).toBe(shellRenders);
      expect(mocks.messageItemProps.at(-1)?.msg.content).toBe("Hello world");
      expect(mocks.messageItemProps.at(-1)?.live).toBe(true);
      expect(useChatsStore.getState().live["chat-1"]?.at(-1)?.content).toBe("Hello world");

      await act(async () => {
        mocks.runs[0].resolve({
          text: "Hello world",
          usage: { input: 0, output: 0 },
          steps: 1,
          stopped_at_cap: false,
          error: null,
        });
      });
      for (let frame = 1; frame <= 6 && activeChatRun(); frame++) {
        flushFrame(16 + frame * 16);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });
      }
      await waitFor(() => expect(activeChatRun()).toBeNull());
      expect(mocks.messageItemProps.at(-1)?.msg.content).toBe("Hello world");
      expect(mocks.messageItemProps.at(-1)?.live).toBe(false);
      expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.content).toBe("Hello world");
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
      Object.defineProperties(globalThis, {
        requestAnimationFrame: { configurable: true, value: originalRequestFrame },
        cancelAnimationFrame: { configurable: true, value: originalCancelFrame },
      });
      Object.defineProperties(window, {
        requestAnimationFrame: { configurable: true, value: originalRequestFrame },
        cancelAnimationFrame: { configurable: true, value: originalCancelFrame },
      });
    }
  });

  it.each(["ask-for-approval", "approve-for-me"] as const)(
    "prompts for a risky tool in %s mode",
    async (mode) => {
      const { rendered, result } = await beginApprovalCall(mode);

      await waitFor(() =>
        expect(rendered.getByRole("group", { name: enAi.approvalRow.kind.edit })).toBeTruthy(),
      );
      fireEvent.click(rendered.getByTestId("approval-decline"));
      await expect(result).resolves.toEqual({ approved: false });
      await act(async () => finishRun(0, "Not changed"));
    },
  );

  it("auto-approves a risky tool without asking in Full access", async () => {
    const { rendered, result } = await beginApprovalCall("full-access");

    await expect(result).resolves.toEqual({ approved: true });
    expect(rendered.queryByRole("group", { name: enAi.approvalRow.kind.edit })).toBeNull();
    await act(async () => finishRun(0, "Updated"));
  });

  it("uses an explicit Custom allow without asking", async () => {
    const { rendered, result } = await beginApprovalCall("custom", "write_file", {
      write_file: "allow",
    });

    await expect(result).resolves.toEqual({ approved: true });
    expect(rendered.queryByRole("group", { name: enAi.approvalRow.kind.edit })).toBeNull();
    await act(async () => finishRun(0, "Updated"));
  });

  it("denies an explicit Custom rule without asking", async () => {
    const { rendered, result } = await beginApprovalCall("custom", "write_file", {
      write_file: "deny",
    });

    await expect(result).resolves.toEqual({ approved: false });
    expect(rendered.queryByRole("group", { name: enAi.approvalRow.kind.edit })).toBeNull();
    await act(async () => finishRun(0, "Denied"));
  });

  it("prompts for a risky Custom tool without a saved rule", async () => {
    const { rendered, result } = await beginApprovalCall("custom");

    await waitFor(() =>
      expect(rendered.getByRole("group", { name: enAi.approvalRow.kind.edit })).toBeTruthy(),
    );
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(result).resolves.toEqual({ approved: false });
    await act(async () => finishRun(0, "Not changed"));
  });

  it.each(["ask-for-approval", "approve-for-me", "full-access"] as const)(
    "denies an explicit rule without asking in %s mode",
    async (mode) => {
      const { rendered, result } = await beginApprovalCall(mode, "run_command", {
        run_command: "deny",
      });

      await expect(result).resolves.toEqual({ approved: false });
      expect(mocks.approvalsList).toHaveBeenCalledWith(useFilesStore.getState().projectId);
      expect(rendered.queryByRole("group", { name: enAi.approvalRow.kind.command })).toBeNull();
      await act(async () => finishRun(0, "Denied"));
    },
  );

  it("ignores an allow rule outside Custom mode", async () => {
    const { rendered, result } = await beginApprovalCall("approve-for-me", "write_file", {
      write_file: "allow",
    });

    await waitFor(() =>
      expect(rendered.getByRole("group", { name: enAi.approvalRow.kind.edit })).toBeTruthy(),
    );
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(result).resolves.toEqual({ approved: false });
    await act(async () => finishRun(0, "Not changed"));
  });

  it("aborts a Full access run when project approval rules cannot be loaded", async () => {
    mocks.approvalsModeGet.mockResolvedValue("full-access");
    mocks.approvalsList.mockRejectedValue(new Error("unreadable approvals"));
    const rendered = await renderChat();

    submit(rendered, "Search the literature");

    await waitFor(() => expect(mocks.approvalsList).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(mocks.runAgentHarness).not.toHaveBeenCalled();
  });

  it("aborts a Custom run when project approval rules cannot be loaded", async () => {
    mocks.approvalsModeGet.mockResolvedValue("custom");
    mocks.approvalsList.mockRejectedValue(new Error("unreadable approvals"));
    const rendered = await renderChat();

    submit(rendered, "Search the literature");

    await waitFor(() => expect(mocks.approvalsList).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(mocks.runAgentHarness).not.toHaveBeenCalled();
    expect(
      rendered.getByRole("button", { name: "Approval mode. Custom (approvals.toml)" }),
    ).not.toBeDisabled();
  });

  it("prompts before internet access in Ask for approval", async () => {
    const { rendered, result } = await beginApprovalCall(
      "ask-for-approval",
      "literature_search",
    );

    await waitFor(() =>
      expect(rendered.getByRole("group", { name: enAi.approvalRow.kind.internet })).toBeTruthy(),
    );
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(result).resolves.toEqual({ approved: false });
    await act(async () => finishRun(0, "Not searched"));
  });

  function callTool(
    tool: "write_file" | "run_command" | "literature_search",
    id: string,
    context?: ToolContext,
    args: { command?: string } = {},
  ) {
    const handlers = mocks.runs[0].options.handlers;
    handlers.onToolCall({ id, name: tool, args });
    handlers.onToolRequest?.({ id, name: tool, args }, context);
    return Promise.resolve(mocks.runs[0].options.tools[tool].execute?.(args));
  }

  function toolContext(signal = new AbortController().signal): ToolContext {
    return { signal, waiting: vi.fn(), started: vi.fn() };
  }

  function queueCount(index: number, total: number) {
    return enAi.approvalRow.count.replace("{{index}}", String(index)).replace("{{total}}", String(total));
  }

  function openApprovalMenu(rendered: RenderResult) {
    fireEvent.pointerDown(rendered.getByRole("button", { name: enAi.approvalRow.more }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
  }

  it("asks on a strip docked on the composer and keeps the draft without sending it until the request is answered", async () => {
    const { rendered, result } = await beginApprovalCall("ask-for-approval", "run_command");

    const strip = await rendered.findByTestId("approval-strip");
    expect(strip).toHaveAccessibleName(enAi.approvalRow.kind.command);
    expect(within(strip).getByText("echo unsafe")).toBeInTheDocument();
    expect(rendered.container.querySelector('[data-composer-dock] [data-testid="approval-strip"]')).not.toBeNull();
    const input = rendered.getByTestId("ai-composer-input");
    expect(input).toHaveAttribute("placeholder", enAi.composer.approvalPending);
    submit(rendered, "then compile");
    expect(input).toHaveValue("then compile");
    expect(Object.values(useAgentTurnsStore.getState().queuedByChat).flat()).toEqual([]);
    expect(mocks.runs).toHaveLength(1);

    fireEvent.click(rendered.getByTestId("approval-approve"));
    await expect(result).resolves.toEqual({ approved: true });
    await waitFor(() => expect(rendered.queryByTestId("approval-strip")).toBeNull());
    expect(input).toHaveAttribute("placeholder", enAi.composer.placeholderDefault);
    expect(input).toHaveValue("then compile");
    await act(async () => finishRun(0, "Ran"));
  });

  it("cancels a request from the strip's menu and stops the run", async () => {
    const { rendered, result } = await beginApprovalCall("ask-for-approval", "run_command");
    await rendered.findByTestId("approval-strip");

    openApprovalMenu(rendered);
    fireEvent.click(await rendered.findByTestId("approval-cancel"));

    await expect(result).resolves.toEqual({ approved: false });
    expect(mocks.runs[0].options.signal?.aborted).toBe(true);
    await waitFor(() => expect(rendered.queryByTestId("approval-strip")).toBeNull());
    await act(async () => finishRun(0, "Stopped"));
  });

  it("lets a tool allowed for this session through without asking again", async () => {
    const { rendered, result } = await beginApprovalCall("ask-for-approval", "run_command");
    await rendered.findByTestId("approval-strip");

    openApprovalMenu(rendered);
    expect(rendered.getAllByRole("menuitem").map((item) => item.getAttribute("data-testid"))).toEqual([
      "approval-cancel",
      "approval-session",
    ]);
    fireEvent.click(rendered.getByTestId("approval-session"));
    await expect(result).resolves.toEqual({ approved: true });

    await expect(callTool("run_command", "call-2")).resolves.toEqual({ approved: true });
    expect(rendered.queryByTestId("approval-strip")).toBeNull();
    const search = callTool("literature_search", "call-3");
    expect(await rendered.findByTestId("approval-strip")).toHaveAccessibleName(enAi.approvalRow.kind.internet);
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(search).resolves.toEqual({ approved: false });
    await act(async () => finishRun(0, "Ran twice"));
  });

  it("shows requests that arrive together one at a time, the next once the first is answered", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    mocks.approvalsList.mockResolvedValue({});
    const rendered = await renderChat();
    submit(rendered, "Search twice");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const first = callTool("literature_search", "call-1");
    const second = callTool("run_command", "call-2");

    expect(await rendered.findByTestId("approval-strip")).toHaveAccessibleName(enAi.approvalRow.kind.internet);
    fireEvent.click(rendered.getByTestId("approval-approve"));
    await expect(first).resolves.toEqual({ approved: true });
    await waitFor(() => expect(rendered.getByTestId("approval-strip")).toHaveAccessibleName(enAi.approvalRow.kind.command));
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(second).resolves.toEqual({ approved: false });
    await waitFor(() => expect(rendered.queryByTestId("approval-strip")).toBeNull());
    await act(async () => finishRun(0, "Done"));
  });

  it("tells the backend an approved tool has started, and drops a request the backend gave up on so it never runs late", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    mocks.approvalsList.mockResolvedValue({});
    const rendered = await renderChat();
    submit(rendered, "Run it");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const reported: string[] = [];
    const approved = callTool("run_command", "call-1", {
      signal: new AbortController().signal,
      waiting: () => reported.push("waiting"),
      started: () => reported.push("started"),
    });
    await rendered.findByTestId("approval-strip");
    expect(reported).toEqual(["waiting"]);
    fireEvent.click(rendered.getByTestId("approval-approve"));
    await expect(approved).resolves.toEqual({ approved: true });
    expect(reported).toEqual(["waiting", "started"]);

    const late = new AbortController();
    const lateContext = toolContext(late.signal);
    const expired = callTool("run_command", "call-2", lateContext);
    await rendered.findByTestId("approval-strip");
    expect(lateContext.waiting).toHaveBeenCalledOnce();
    act(() => late.abort());
    await expect(expired).resolves.toEqual({ approved: false });
    await waitFor(() => expect(rendered.queryByTestId("approval-strip")).toBeNull());
    expect(lateContext.started).not.toHaveBeenCalled();

    const gone = new AbortController();
    gone.abort();
    const goneContext = toolContext(gone.signal);
    await expect(callTool("run_command", "call-3", goneContext)).resolves.toEqual({ approved: false });
    expect(rendered.queryByTestId("approval-strip")).toBeNull();
    expect(goneContext.waiting).not.toHaveBeenCalled();
    await act(async () => finishRun(0, "Done"));
  });

  it("counts every waiting request, drops a queued one the backend gave up on and marks each answer on its own call", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    mocks.approvalsList.mockResolvedValue({});
    const rendered = await renderChat();
    submit(rendered, "Search three times");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const gaveUp = new AbortController();
    const first = callTool("literature_search", "call-1", toolContext());
    const second = callTool("literature_search", "call-2", toolContext(gaveUp.signal));
    const third = callTool("literature_search", "call-3", toolContext());
    expect(within(await rendered.findByTestId("approval-strip")).getByText(queueCount(1, 3))).toBeInTheDocument();

    act(() => gaveUp.abort());
    await expect(second).resolves.toEqual({ approved: false });
    expect(within(rendered.getByTestId("approval-strip")).getByText(queueCount(1, 2))).toBeInTheDocument();
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(first).resolves.toEqual({ approved: false });
    await waitFor(() => expect(within(rendered.getByTestId("approval-strip")).queryByText(queueCount(1, 2))).toBeNull());
    fireEvent.click(rendered.getByTestId("approval-approve"));
    await expect(third).resolves.toEqual({ approved: true });
    await waitFor(() => expect(rendered.queryByTestId("approval-strip")).toBeNull());

    await waitFor(() =>
      expect(
        useChatsStore
          .getState()
          .liveOrSaved("chat-1")
          ?.at(-1)
          ?.toolCalls?.map((call) => [call.id, call.approval, call.interrupted, call.status]),
      ).toEqual([
        ["call-1", "rejected", undefined, "done"],
        ["call-2", undefined, true, "done"],
        ["call-3", "approved", undefined, "running"],
      ]),
    );
    await act(async () => finishRun(0, "Done"));
  });

  it("lets a waiting request through once its tool is allowed for this session", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    mocks.approvalsList.mockResolvedValue({});
    const rendered = await renderChat();
    submit(rendered, "Run twice");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const first = callTool("run_command", "call-1", toolContext());
    const secondContext = toolContext();
    const second = callTool("run_command", "call-2", secondContext);
    await rendered.findByTestId("approval-strip");
    openApprovalMenu(rendered);
    fireEvent.click(await rendered.findByTestId("approval-session"));

    await expect(first).resolves.toEqual({ approved: true });
    await expect(second).resolves.toEqual({ approved: true });
    expect(secondContext.started).toHaveBeenCalledOnce();
    await waitFor(() => expect(rendered.queryByTestId("approval-strip")).toBeNull());
    await act(async () => finishRun(0, "Ran twice"));
  });

  it("keeps asking about every other command after one is allowed for this session", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    mocks.approvalsList.mockResolvedValue({});
    const rendered = await renderChat();
    submit(rendered, "Clean up");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const build = callTool("run_command", "call-1", toolContext(), { command: "make pdf" });
    const remove = callTool("run_command", "call-2", toolContext(), { command: "rm -rf ." });
    const strip = await rendered.findByTestId("approval-strip");
    expect(within(strip).getByText("make pdf")).toBeInTheDocument();
    openApprovalMenu(rendered);
    fireEvent.click(await rendered.findByTestId("approval-session"));
    await expect(build).resolves.toEqual({ approved: true });

    await waitFor(() => expect(within(rendered.getByTestId("approval-strip")).getByText("rm -rf .")).toBeInTheDocument());
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(remove).resolves.toEqual({ approved: false });
    await expect(callTool("run_command", "call-3", toolContext(), { command: "make pdf" })).resolves.toEqual({ approved: true });
    expect(rendered.queryByTestId("approval-strip")).toBeNull();
    await act(async () => finishRun(0, "Built"));
  });

  it("records where each note falls between the tools, so the reply reads in order", async () => {
    const rendered = await renderChat();
    submit(rendered, "Read both");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const { handlers } = mocks.runs[0].options;
    const reply = () => mocks.messageItemProps.filter((props) => props.msg.role === "assistant").at(-1)?.msg;
    await act(async () => {
      handlers.onText("Reading the paper.");
      void handlers.onToolCall({ id: "call-1", name: "read_file", args: { path: "main.tex" } });
      void handlers.onToolCall({ id: "call-2", name: "read_file", args: { path: "refs.bib" } });
    });
    await waitFor(() => expect(reply()?.textMarks).toEqual([{ end: 18, beforeTool: 0 }]));
    await act(async () => {
      handlers.onText(" Now compiling.");
      void handlers.onToolCall({ id: "call-3", name: "read_file", args: { path: "notes.tex" } });
    });
    await waitFor(() => expect(reply()?.textMarks).toEqual([{ end: 18, beforeTool: 0 }, { end: 33, beforeTool: 2 }]));
    await act(async () => finishRun(0, " Done."));
  });

  it("names the call that waits for approval, not an earlier call that still runs", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    mocks.approvalsList.mockResolvedValue({});
    const rendered = await renderChat();
    submit(rendered, "Read, then run");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    mocks.runs[0].options.handlers.onToolCall({ id: "call-1", name: "read_file", args: { path: "main.tex" } });
    const ran = callTool("run_command", "call-2", toolContext());
    await rendered.findByTestId("approval-strip");
    const waitingId = () =>
      mocks.messageItemProps.filter((props) => props.msg.role === "assistant").at(-1)?.approvalWaitingId;
    await waitFor(() => expect(waitingId()).toBe("call-2"));
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(ran).resolves.toEqual({ approved: false });
    await waitFor(() => expect(waitingId()).toBeUndefined());
    await act(async () => finishRun(0, "Not run"));
  });

  it.each([
    [
      "ask-for-approval",
      "Approval posture: Ask for approval before external file changes, internet access, or shell commands.",
    ],
    [
      "approve-for-me",
      "Approval posture: Safe and read-only actions may run automatically. Ask for approval before risky actions.",
    ],
    ["full-access", "Approval posture: Tool actions may run without asking for approval."],
    [
      "custom",
      "Approval posture: Project approval rules apply. Actions without a matching rule follow the standard risk policy.",
    ],
  ] as const)("assembles the %s posture into the system prompt", async (mode, posture) => {
    mocks.approvalsModeGet.mockResolvedValue(mode);
    const rendered = await renderChat();
    submit(rendered, "Check the prompt");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.system).toContain(posture);
    await act(async () => finishRun(0, "Ready"));
  });

  it("excludes disabled project and MCP tools from the model schemas and prompt inventory", async () => {
    useAiToolSettingsStore.setState({
      enabledByName: {
        write_file: false,
        mcp__papers__search_papers: false,
      },
    });
    const rendered = await renderChat();

    submit(rendered, "Check enabled tools");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).not.toHaveProperty("write_file");
    expect(mocks.runs[0].options.tools).not.toHaveProperty(
      "mcp__papers__search_papers",
    );
    expect(mocks.runs[0].options.tools).toHaveProperty("run_command");
    const inventoryLine = mocks.runs[0].options.system
      .split("\n")
      .find((line) => line.startsWith("Available tools for this run"));
    expect(inventoryLine).not.toContain("write_file");
    expect(inventoryLine).not.toContain("mcp__papers__search_papers");
    expect(inventoryLine).toContain("run_command");

    await act(async () => finishRun(0, "Ready"));
  });

  it("uses the refreshed MCP catalog for the run being sent", async () => {
    const rendered = await renderChat();
    await waitFor(() =>
      expect(chatQueryClient.getQueryData(["mcp-agent-tools"])).toBeDefined(),
    );
    mocks.mcpAgentToolsList.mockResolvedValue([
      {
        name: "Papers",
        tools: [
          {
            name: "mcp__papers__find_current",
            tool_handle: "find_current",
            description: "Search the current papers catalog.",
            input_schema: { type: "object" },
          },
        ],
      },
    ]);

    submit(rendered, "Use the current catalog");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).toHaveProperty("mcp__papers__find_current");
    expect(mocks.runs[0].options.tools).not.toHaveProperty(
      "mcp__papers__search_papers",
    );
    expect(mocks.runs[0].options.system).toContain("mcp__papers__find_current");
    expect(mocks.runs[0].options.system).not.toContain(
      "mcp__papers__search_papers",
    );

    await act(async () => finishRun(0, "Ready"));
  });

  it("keeps project B tool images when project A settles late", async () => {
    mocks.approvalsModeGet.mockResolvedValue("full-access");
    const rendered = await renderChat();
    submit(rendered, "Start project A");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const secondProject = `${useFilesStore.getState().projectId}-second`;
    act(() => {
      useFilesStore.setState({
        projectId: secondProject,
        projectName: "Second project",
      });
      useChatsStore.setState({
        projectId: secondProject,
        chats: [
          {
            id: "chat-2",
            projectId: secondProject,
            title: "New chat",
            createdAt: 2,
            updatedAt: 2,
            messages: [],
            headOid: null,
          },
        ],
        activeId: "chat-2",
        live: {},
      });
    });

    submit(rendered, "Start project B");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    mocks.mcpAgentToolCall.mockResolvedValueOnce({
      content: [
        { type: "text", text: "Chart ready" },
        { type: "image", mimeType: "image/png", data: "UFJPSkVDVC1C" },
      ],
    });
    await mocks.runs[1].options.tools.mcp__papers__search_papers.execute?.({
      query: "project B chart",
    });
    expect(mocks.mcpAgentToolAuthorize).toHaveBeenCalledWith(
      secondProject,
      "Papers",
      "search_papers",
      { query: "project B chart" },
      "request-2",
      undefined,
    );
    expect(mocks.mcpAgentToolCall).toHaveBeenCalledWith(
      secondProject,
      "Papers",
      "search_papers",
      { query: "project B chart" },
      "request-2",
      "approval-1",
    );

    await act(async () => finishRun(0, "Late project A response"));
    expect(mocks.runs[1].options.takePendingImages()).toEqual([
      "data:image/png;base64,UFJPSkVDVC1C",
    ]);

    await act(async () => finishRun(1, "Project B response"));
  });

  it("blocks a send when enabled tools exceed the agent schema limit", async () => {
    const rendered = await renderChat();
    await waitFor(() =>
      expect(chatQueryClient.getQueryData(["mcp-agent-tools"])).toBeDefined(),
    );
    mocks.mcpAgentToolsList.mockResolvedValue([
      {
        name: "Large catalog",
        tools: Array.from({ length: 124 }, (_, index) => ({
          name: `mcp__large__tool_${index}`,
          tool_handle: `tool_${index}`,
          description: `Tool ${index}`,
          input_schema: { type: "object" },
        })),
      },
    ]);

    submit(rendered, "Do not silently truncate tools");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "132 tools are enabled, but a run supports up to 128. Disable at least 4 in Tools and try again.",
      ),
    );
    expect(mocks.runs).toHaveLength(0);
    expect(activeChatRun()).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue(
      "Do not silently truncate tools",
    );
  });

  it("uses an explicit empty inventory when every available tool is disabled", async () => {
    useAiToolSettingsStore.setState({
      enabledByName: {
        read_file: false,
        update_todos: false,
        write_file: false,
        run_command: false,
        literature_search: false,
        list_research_roots: false,
        list_research_root_files: false,
        read_research_root_file: false,
        mcp__papers__search_papers: false,
        preview_figure: false,
        insert_figure: false,
        load_image: false,
      },
    });
    const rendered = await renderChat();

    submit(rendered, "Answer without tools");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).toEqual({});
    expect(mocks.runs[0].options.system).toContain(
      "Available tools for this run: none.",
    );

    await act(async () => finishRun(0, "Ready"));
  });

  it("does not advertise enabled skills when load_skill is disabled", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "proof-review",
        name: "Proof Review",
        description: "Review a proof carefully.",
        instructions: "Check every inference.",
        enabled: true,
      }),
    );
    useAiToolSettingsStore.setState({ enabledByName: { load_skill: false } });
    const rendered = await renderChat();

    submit(rendered, "Review this proof");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).not.toHaveProperty("load_skill");
    expect(mocks.runs[0].options.system).not.toContain("<enabled_skills>");
    expect(mocks.runs[0].options.system).not.toContain("load_skill");

    await act(async () => finishRun(0, "Ready"));
  });

  it("injects enabled OpenResearch metadata and loads its full instructions on demand", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "openresearch",
        name: "OpenResearch (orx)",
        description:
          "Ground research in literature and run or inspect experiments with the local orx CLI.",
        instructions:
          "Before using it, check whether `orx` is available on PATH. Run `orx --help` for the full interface.",
        source: "bundled",
        tier: "native",
        phase: "research",
        enabled: true,
        removable: false,
      }),
      skillEntry({
        id: "citation-audit",
        name: "Citation Audit",
        description: "Check every citation.",
        instructions: "Inspect every bibliography entry.",
      }),
      skillEntry({
        id: "broken",
        name: "Broken Skill",
        description: "This skill is invalid.",
        instructions: "Do not load this.",
        validation: {
          status: "invalid",
          code: "missing-description",
          message: "Missing description.",
        },
      }),
    );
    const rendered = await renderChat();

    submit(rendered, "Review the prompt");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.system).toContain("OpenResearch (orx)");
    expect(mocks.runs[0].options.system).toContain(
      "Ground research in literature and run or inspect experiments with the local orx CLI.",
    );
    expect(mocks.runs[0].options.system).not.toContain("Run `orx --help` for the full interface.");
    expect(mocks.runs[0].options.system).not.toContain("Citation Audit");
    expect(mocks.runs[0].options.system).not.toContain("Broken Skill");
    await expect(
      mocks.runs[0].options.tools.load_skill.execute?.({ id: "openresearch" }),
    ).resolves.toContain("Run `orx --help` for the full interface.");
    await act(async () => finishRun(0, "Ready"));
  });

  it("groups the skill catalog by phase and states the workflow rules", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "oleafly-research-loop",
        name: "Research loop",
        description: "Entry point for research writing in Oleafly.",
        instructions: "Plan the work, then hand off.",
        phase: "research",
        tier: "native",
        source: "bundled",
        enabled: true,
      }),
      skillEntry({
        id: "scientific-writing",
        name: "Scientific writing",
        description: "Draft a section that reads like a paper.",
        phase: "authoring",
        tier: "vendored",
        source: "bundled",
        enabled: true,
      }),
    );
    const rendered = await renderChat();

    submit(rendered, "Help me start this paper");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const system = mocks.runs[0].options.system;
    expect(system).toContain("Research workflow map");
    expect(system.indexOf("## research")).toBeLessThan(system.indexOf("## authoring"));
    expect(system).toContain(
      'call load_skill with "oleafly-research-loop" first and follow the handoffs it names',
    );
    expect(mocks.runs[0].options.tools).toHaveProperty("read_skill_file");
    await act(async () => finishRun(0, "Ready"));
  });

  it("states the research rules for a document project and not for an image project", async () => {
    const rendered = await renderChat();

    submit(rendered, "Draft the introduction");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const system = mocks.runs[0].options.system;
    expect(system).toContain("Never invent a reference");
    expect(system).toContain("Every \\cite key must resolve to an entry in the project bibliography");
    expect(system).toContain("research/sources/");
    expect(system).toContain("Compile after each section you write");
    await act(async () => finishRun(0, "Ready"));

    act(() => {
      useFilesStore.setState({ projectKind: "image" });
    });
    submit(rendered, "Add an arrow");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));

    expect(mocks.runs[1].options.system).not.toContain("Never invent a reference");
    await act(async () => finishRun(1, "Ready"));
  });

  it("loads a slash-requested skill that is not enabled and directs the turn to it", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "citation-audit",
        name: "Citation Audit",
        description: "Check every citation.",
        instructions: "Inspect every bibliography entry.",
      }),
    );
    const rendered = await renderChat();

    submit(rendered, "/citation-audit check section 3");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const run = mocks.runs[0].options;
    expect(run.system).toContain('<requested_skill id="citation-audit" name="Citation Audit">');
    expect(run.system).toContain("Inspect every bibliography entry.");
    const last = run.messages[run.messages.length - 1];
    expect(last.content).toBe(
      'Use the skill "Citation Audit" (citation-audit) for this request.\ncheck section 3',
    );
    expect(last.content).not.toContain("/citation-audit");
    await expect(
      run.tools.load_skill.execute?.({ id: "citation-audit" }),
    ).resolves.toContain("Inspect every bibliography entry.");
    await act(async () => finishRun(0, "Ready"));
  });

  it("offers skill-backed suggestions and runs the skill when one is clicked", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "oleafly-literature-sweep",
        name: "Oleafly Literature Sweep",
        description: "Build a reading list.",
        instructions: "Search the literature and write research/reading-list.md.",
      }),
    );
    const rendered = await renderChat();

    const chips = rendered.getAllByTestId("chat-suggestion").map((chip) => chip.textContent);
    expect(chips).toContain("Sweep the literature for this project");
    expect(chips).toContain("Recompile and check for errors");
    expect(chips).not.toContain("Draft the related work section");

    fireEvent.click(rendered.getByRole("button", { name: "Sweep the literature for this project" }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const run = mocks.runs[0].options;
    expect(run.system).toContain(
      '<requested_skill id="oleafly-literature-sweep" name="Oleafly Literature Sweep">',
    );
    const last = run.messages[run.messages.length - 1];
    expect(last.content).toBe(
      'Use the skill "Oleafly Literature Sweep" (oleafly-literature-sweep) for this request.\nBuild an annotated reading list for this project\'s research question',
    );
    expect(last.content).not.toContain("/oleafly-literature-sweep");
    await act(async () => finishRun(0, "Ready"));
  });

  it("attaches a mentioned file to the model message and keeps the mention in the stored bubble", async () => {
    mocks.readFileContent.mockResolvedValue("\\section{Intro}\nHello.\n");
    useFilesStore.setState({
      tree: [
        { path: "sections", is_dir: true },
        { path: "sections/intro.tex", is_dir: false },
        { path: "figures", is_dir: true },
        { path: "figures/plot.png", is_dir: false },
      ],
    });
    const rendered = await renderChat();

    submit(rendered, "Summarise @sections/intro.tex for me");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const last = mocks.runs[0].options.messages[mocks.runs[0].options.messages.length - 1];
    expect(Array.isArray(last.content)).toBe(true);
    const parts = last.content as Array<Record<string, unknown>>;
    expect(parts[0]).toEqual({ type: "text", text: "Summarise @sections/intro.tex for me" });
    const file = parts.find((part) => part.type === "file");
    expect(file).toMatchObject({ name: "sections/intro.tex", mediaType: "text/plain" });
    expect(mocks.readFileContent).toHaveBeenCalledWith(
      useFilesStore.getState().projectId,
      "sections/intro.tex",
    );
    const stored = useChatsStore.getState().byId("chat-1")?.messages.at(-2);
    expect(stored).toMatchObject({
      role: "user",
      content: "Summarise @sections/intro.tex for me",
      mentions: ["sections/intro.tex"],
    });
    await act(async () => finishRun(0, "Summarised"));
  });

  it("attaches a folder listing for a mentioned folder", async () => {
    useFilesStore.setState({
      tree: [
        { path: "figures", is_dir: true },
        { path: "figures/plot.png", is_dir: false },
        { path: "figures/map.pdf", is_dir: false },
      ],
    });
    const rendered = await renderChat();

    submit(rendered, "What is in @figures/ right now");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const last = mocks.runs[0].options.messages[mocks.runs[0].options.messages.length - 1];
    const parts = last.content as Array<Record<string, unknown>>;
    const listing = parts.find((part) => part.type === "file") as { name: string; data: string };
    expect(listing.name).toBe("figures/ (listing)");
    const decoded = Buffer.from(String(listing.data).split(",")[1] ?? "", "base64").toString("utf8");
    expect(decoded).toContain("figures/plot.png");
    expect(decoded).toContain("figures/map.pdf");
    expect(mocks.readFileContent).not.toHaveBeenCalled();
    await act(async () => finishRun(0, "Listed"));
  });

  it("keeps the typed slash command in the stored bubble while the model gets the directive", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "citation-audit",
        name: "Citation Audit",
        description: "Check every citation.",
        instructions: "Inspect every bibliography entry.",
      }),
    );
    const rendered = await renderChat();

    submit(rendered, "/citation-audit check section 3");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const stored = useChatsStore.getState().byId("chat-1")?.messages.at(-2);
    expect(stored).toMatchObject({
      role: "user",
      content: "/citation-audit check section 3",
      skillId: "citation-audit",
    });
    const modelMessages = mocks.runs[0].options.messages;
    expect(modelMessages[modelMessages.length - 1].content).toBe(
      'Use the skill "Citation Audit" (citation-audit) for this request.\ncheck section 3',
    );
    await act(async () => finishRun(0, "Ready"));
  });

  it("sends an unknown slash word as plain text", async () => {
    const rendered = await renderChat();

    submit(rendered, "/summarise the results");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const run = mocks.runs[0].options;
    expect(run.messages[run.messages.length - 1].content).toBe("/summarise the results");
    expect(run.system).not.toContain("<requested_skill");
    await act(async () => finishRun(0, "Ready"));
  });

  it("gives a chat-only model the requested skill in the system prompt", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {
        openai: [
          {
            id: "gpt-4o",
            name: "GPT-4o",
            enabled: true,
            source: "fetched",
            trust: "trusted",
            metadata: {
              name: "GPT-4o",
              inputModalities: ["text"],
              outputModalities: ["text"],
              toolCall: false,
              reasoning: false,
              attachment: false,
              structuredOutput: false,
              status: "active",
            },
          },
        ],
      },
      ai_model_probes: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    mocks.skillEntries.push(
      skillEntry({
        id: "citation-audit",
        name: "Citation Audit",
        description: "Check every citation.",
        instructions: "Inspect every bibliography entry.",
      }),
    );
    const rendered = await renderChat();

    submit(rendered, "/citation-audit look at the bibliography");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).toEqual({});
    expect(mocks.runs[0].options.system).toContain('<requested_skill id="citation-audit"');
    expect(mocks.runs[0].options.system).toContain("Inspect every bibliography entry.");
    await act(async () => finishRun(0, "Ready"));
  });

  it("keeps skills out of the slash menu and inserts one from the skills menu", async () => {
    mocks.skillEntries.push(
      skillEntry({
        id: "paper-lookup",
        name: "Paper Lookup",
        description: "Search literature APIs.",
        enabled: true,
      }),
    );
    const rendered = await renderChat();

    changeComposer("/paper-look");
    expect(rendered.queryByRole("option", { name: /Paper Lookup/ })).toBeNull();

    changeComposer("$paper");
    fireEvent.click(await rendered.findByRole("option", { name: /Paper Lookup/ }));

    await waitFor(() => expect(rendered.getByTestId("ai-composer-input")).toHaveValue("$paper-lookup "));
    expect(rendered.queryByRole("listbox")).toBeNull();
  });

  it("waits for the initial skills query before assembling a run", async () => {
    const skill = skillEntry({
      id: "proof-review",
      name: "Proof Review",
      description: "Review a proof for logical gaps.",
      instructions: "Read each claim and verify its dependencies.",
      enabled: true,
    });
    mocks.skillEntries.push(skill);
    mocks.skillsLoaded = false;
    const pending = deferred<{ data: Array<Record<string, unknown>>; error: null }>();
    mocks.refetchSkills.mockReturnValue(pending.promise);
    const rendered = await renderChat();

    submit(rendered, "Review the prompt immediately");

    await waitFor(() => expect(mocks.refetchSkills).toHaveBeenCalledOnce());
    expect(mocks.runs).toHaveLength(0);
    await act(async () => pending.resolve({ data: [skill], error: null }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.system).toContain("Proof Review");
    await act(async () => finishRun(0, "Ready"));
  });

  it("admits only one rapid send while the initial skills query is pending", async () => {
    mocks.skillsLoaded = false;
    const pending = deferred<{ data: Array<Record<string, unknown>>; error: null }>();
    mocks.refetchSkills.mockReturnValue(pending.promise);
    const rendered = await renderChat();
    const approvalsBefore = mocks.approvalsModeGet.mock.calls.length;

    submit(rendered, "First immediate request");
    submit(rendered, "Second immediate request");
    await waitFor(() => expect(mocks.refetchSkills).toHaveBeenCalledTimes(1));
    await act(async () => pending.resolve({ data: [], error: null }));

    await waitFor(() =>
      expect(mocks.approvalsModeGet).toHaveBeenCalledTimes(approvalsBefore + 1),
    );
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue(
      "Second immediate request",
    );
    await act(async () => finishRun(0, "Ready"));
  });

  it("abandons a pending cold-start send after the project changes", async () => {
    mocks.skillsLoaded = false;
    const pending = deferred<{ data: Array<Record<string, unknown>>; error: null }>();
    mocks.refetchSkills.mockReturnValue(pending.promise);
    const rendered = await renderChat();

    submit(rendered, "Request for the original project");
    await waitFor(() => expect(mocks.refetchSkills).toHaveBeenCalledOnce());
    act(() => {
      useFilesStore.setState({ projectId: "project-next", projectName: "Next project" });
    });
    await waitFor(() =>
      expect(mocks.approvalsModeGet).toHaveBeenCalledWith("project-next"),
    );
    mocks.approvalsModeGet.mockClear();
    await act(async () => pending.resolve({ data: [], error: null }));

    expect(mocks.approvalsModeGet).not.toHaveBeenCalled();
    expect(mocks.runs).toHaveLength(0);
    expect(activeChatRun()).toBeNull();
  });

  it("tells the planning model to plan tool work instead of refusing it", () => {
    expect(PLAN_MODE_PLANNING_PROMPT).toContain("do not say you lack access to tools");
    expect(PLAN_MODE_PLANNING_PROMPT).toContain("the approved plan runs with the full toolset");
    expect(PLAN_MODE_PLANNING_PROMPT).toContain("turn Plan off for direct tool access");
    expect(planModeHint()).toBe(enAi.composer.planModeHint);
  });

  it("adds the planning prompt only after Plan mode is turned on in the picker", async () => {
    const rendered = await renderChat();
    expect(planToggle().checked).toBe(false);
    expect(planToggle().element).toHaveAccessibleName(enAi.composer.planModeAriaLabel);
    expect(planToggle().element).toHaveTextContent(enAi.composer.plan);
    expect(rendered.queryByTestId("ai-plan-mode-info")).toBeNull();

    submit(rendered, "Run without planning posture");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.runs[0].options.system).not.toContain("Plan mode:");
    expect(mocks.runs[0].options.tools).toHaveProperty("write_file");
    await act(async () => finishRun(0, "Done"));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    togglePlanMode();
    expect(planToggle().checked).toBe(true);
    submit(rendered, "Run with planning posture");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.system).toContain(PLAN_MODE_PLANNING_PROMPT);
    expect(mocks.runs[1].options.system).not.toContain(PLAN_MODE_REVISION_LINE);
    await act(async () => finishRun(1, "Planned"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("planning");
    expect(rendered.queryByRole("button", { name: "Approve plan" })).toBeNull();
    expect(lastAssistantContent()).toBe("Planned");
    expect(await rendered.findByTestId("plan-note")).toHaveTextContent(
      enAi.conversation.planMissing,
    );
  });

  function lastAssistantContent() {
    return useChatsStore
      .getState()
      .byId("chat-1")
      ?.messages.filter((message) => message.role === "assistant")
      .at(-1)?.content;
  }

  const PLAN_TODOS = [
    { id: "intro", content: "Rename the intro section in main.tex", status: "pending" as const },
    { id: "abstract", content: "Tighten the abstract in main.tex", status: "pending" as const },
  ];

  async function planFirstTurn(rendered: RenderResult, text: string) {
    togglePlanMode();
    submit(rendered, text);
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    return mocks.runs[0].options;
  }

  it("plans with read-only tools, waits for approval, then executes with write tools and the approved plan", async () => {
    const rendered = await renderChat();
    const planning = await planFirstTurn(rendered, "Rename the intro and tighten the abstract");

    expect(Object.keys(planning.tools).sort()).toEqual([
      "list_research_root_files",
      "list_research_roots",
      "literature_search",
      "load_image",
      "read_file",
      "read_research_root_file",
      "update_todos",
    ]);
    for (const name of ["write_file", "run_command", "mcp__papers__search_papers"]) {
      expect(planning.tools).not.toHaveProperty(name);
    }
    const inventoryLine = planning.system
      .split("\n")
      .find((line) => line.startsWith("Available tools for this run"));
    expect(inventoryLine).toContain("read_file");
    expect(inventoryLine).not.toContain("write_file");
    expect(planning.system).toContain(PLAN_MODE_PLANNING_PROMPT);
    expect(planning.guardToolCall?.({ id: "c1", name: "write_file", args: {} })).toBe(
      "Plan mode: this tool runs only after the plan is approved. Add the step to the plan with update_todos instead of calling it now.",
    );
    expect(planning.guardToolCall?.({ id: "c2", name: "run_command", args: {} })).toBe(
      "Plan mode: this tool runs only after the plan is approved. Add the step to the plan with update_todos instead of calling it now.",
    );
    expect(planning.guardToolCall?.({ id: "c3", name: "read_file", args: {} })).toBeNull();
    expect(planning.guardToolCall?.({ id: "c4", name: "update_todos", args: {} })).toBeNull();

    act(() => useAgentTodoStore.getState().setTodos(PLAN_TODOS));
    await act(async () => finishRun(0, "Here is the plan."));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    await waitFor(() =>
      expect(mocks.planProps.at(-1)?.approval).toMatchObject({ status: "awaiting", busy: false }),
    );
    expect(rendered.getByPlaceholderText("Describe what to change in the plan")).toBeTruthy();
    expect(rendered.getByRole("button", { name: "Revise" })).not.toBeDisabled();

    fireEvent.click(rendered.getByRole("button", { name: "Approve plan" }));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    const execution = mocks.runs[1].options;
    for (const name of [
      "read_file",
      "update_todos",
      "write_file",
      "run_command",
      "literature_search",
      "mcp__papers__search_papers",
    ]) {
      expect(execution.tools).toHaveProperty(name);
    }
    expect(execution.system).toContain(
      "Plan mode: the user approved this plan:\n1. Rename the intro section in main.tex\n2. Tighten the abstract in main.tex",
    );
    expect(execution.system).not.toContain(PLAN_MODE_PLANNING_PROMPT);
    expect(execution.guardToolCall?.({ id: "c5", name: "write_file", args: {} })).toBeNull();
    expect(JSON.stringify(execution.messages.at(-1))).toContain("Carry out the approved plan.");
    expect(useAgentTodoStore.getState().todos).toEqual(PLAN_TODOS);
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("approved");
    await waitFor(() =>
      expect(mocks.planProps.at(-1)?.approval).toMatchObject({ status: "approved" }),
    );
    expect(rendered.queryByRole("button", { name: "Approve plan" })).toBeNull();

    act(() =>
      useAgentTodoStore
        .getState()
        .setTodos(PLAN_TODOS.map((todo) => ({ ...todo, status: "completed" as const }))),
    );
    await act(async () => finishRun(1, "All done."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("planning");
    expect(useAgentTodoStore.getState().todos.every((todo) => todo.status === "completed")).toBe(
      true,
    );
    expect(planToggle().checked).toBe(true);
    expect(rendered.getByTestId("ai-composer-input")).toBeTruthy();
    expect(rendered.queryByTestId("agent-status-pill")).toBeNull();
    await waitFor(() => expect(ownerTodos()?.every((todo) => todo.status === "completed")).toBe(true));
  });

  it("sends typed feedback as a revision turn that keeps tools gated and the plan awaiting", async () => {
    const rendered = await renderChat();
    await planFirstTurn(rendered, "Plan a two-step edit");
    act(() => useAgentTodoStore.getState().setTodos(PLAN_TODOS));
    await act(async () => finishRun(0, "Here is the plan."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(rendered.getByRole("button", { name: "Revise" })).toBeTruthy());

    fireEvent.click(rendered.getByRole("button", { name: "Revise" }));
    await waitFor(() => expect(document.activeElement).toBe(rendered.getByPlaceholderText("Describe what to change in the plan")));

    changeComposer("Skip the abstract");
    pressComposerKey("Enter");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    const revision = mocks.runs[1].options;
    expect(Object.keys(revision.tools).sort()).toEqual([
      "list_research_root_files",
      "list_research_roots",
      "literature_search",
      "load_image",
      "read_file",
      "read_research_root_file",
      "update_todos",
    ]);
    expect(revision.system).toContain(PLAN_MODE_PLANNING_PROMPT);
    expect(revision.system).toContain(PLAN_MODE_REVISION_LINE);
    expect(revision.guardToolCall?.({ id: "c1", name: "write_file", args: {} })).toBe(
      "Plan mode: this tool runs only after the plan is approved. Add the step to the plan with update_todos instead of calling it now.",
    );
    expect(useAgentTodoStore.getState().todos).toEqual(PLAN_TODOS);
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    expect(rendered.getByRole("button", { name: "Approve plan" })).toBeDisabled();

    act(() => useAgentTodoStore.getState().setTodos([PLAN_TODOS[0]]));
    await act(async () => finishRun(1, "Updated the plan."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    expect(useAgentTodoStore.getState().todos).toEqual([PLAN_TODOS[0]]);
    await waitFor(() => expect(rendered.getByRole("button", { name: "Approve plan" })).not.toBeDisabled());
  });

  it("leaves a stopped planning turn awaiting approval only when it produced a plan", async () => {
    const rendered = await renderChat();
    await planFirstTurn(rendered, "Plan something");
    fireEvent.click(rendered.getByRole("button", { name: "Stop" }));
    await act(async () => finishRun(0, ""));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("planning");
    expect(rendered.queryByRole("button", { name: "Approve plan" })).toBeNull();

    submit(rendered, "Plan again");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    act(() => useAgentTodoStore.getState().setTodos(PLAN_TODOS));
    fireEvent.click(rendered.getByRole("button", { name: "Stop" }));
    await act(async () => finishRun(1, ""));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    await waitFor(() => expect(rendered.getByRole("button", { name: "Approve plan" })).toBeTruthy());
  });

  it("discards the pending approval when Plan mode is turned off and runs a normal turn", async () => {
    const rendered = await renderChat();
    await planFirstTurn(rendered, "Plan a change");
    act(() => useAgentTodoStore.getState().setTodos(PLAN_TODOS));
    await act(async () => finishRun(0, "Here is the plan."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(rendered.getByRole("button", { name: "Approve plan" })).toBeTruthy());

    togglePlanMode();
    expect(planToggle().checked).toBe(false);
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("planning");
    expect(rendered.queryByRole("button", { name: "Approve plan" })).toBeNull();
    expect(useAgentTodoStore.getState().todos).toEqual(PLAN_TODOS);

    submit(rendered, "Just do it");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.runs[1].options.tools).toHaveProperty("write_file");
    expect(mocks.runs[1].options.system).not.toContain("Plan mode:");
    expect(mocks.runs[1].options.guardToolCall?.({ id: "c1", name: "write_file", args: {} })).toBeNull();
    await act(async () => finishRun(1, "Done"));
  });

  it("keeps the plan awaiting approval when the approved run cannot start", async () => {
    const rendered = await renderChat();
    await planFirstTurn(rendered, "Plan a change");
    act(() => useAgentTodoStore.getState().setTodos(PLAN_TODOS));
    await act(async () => finishRun(0, "Here is the plan."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");

    const originalThreadFor = useAgentTurnsStore.getState().threadFor;
    const threadFor = vi.fn(() => Promise.reject(new Error("thread unavailable")));
    useAgentTurnsStore.setState({ threadFor });
    try {
      fireEvent.click(rendered.getByRole("button", { name: "Approve plan" }));
      await waitFor(() => expect(threadFor).toHaveBeenCalled());
      await waitFor(() => expect(activeChatRun()).toBeNull());

      expect(mocks.runs).toHaveLength(1);
      expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
      expect(localStorage.getItem("oleafly.plan-approval.chat-1")).toBe("awaiting");
      expect(useAgentTodoStore.getState().todos).toEqual(PLAN_TODOS);
      await waitFor(() =>
        expect(rendered.getByRole("button", { name: "Approve plan" })).not.toBeDisabled(),
      );
    } finally {
      useAgentTurnsStore.setState({ threadFor: originalThreadFor });
    }
  });

  it("restores an awaiting plan with its checklist after a reload", async () => {
    const projectId = useFilesStore.getState().projectId;
    usePlanModeStore.getState().setEnabled(projectId, true);
    seedCompletedChat();
    localStorage.setItem("oleafly.plan-approval.chat-1", "awaiting");
    localStorage.setItem("oleafly.agent-todos.chat-1", JSON.stringify(PLAN_TODOS));

    const rendered = await renderChat();

    await waitFor(() =>
      expect(rendered.getByRole("button", { name: "Approve plan" })).toBeTruthy(),
    );
    expect(rendered.getByRole("button", { name: "Revise" })).not.toBeDisabled();
    expect(rendered.getByPlaceholderText("Describe what to change in the plan")).toBeTruthy();
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    expect(useAgentTodoStore.getState().todos).toEqual(PLAN_TODOS);
  });

  it("leaves a clarifying question without a plan note", async () => {
    const rendered = await renderChat();
    await planFirstTurn(rendered, "Tidy the paper");
    await act(async () => finishRun(0, "Which section should I start with?"));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("planning");
    expect(lastAssistantContent()).toBe("Which section should I start with?");
    expect(rendered.queryByTestId("plan-note")).toBeNull();
  });

  it("notes when a revision leaves the plan unchanged", async () => {
    const rendered = await renderChat();
    await planFirstTurn(rendered, "Plan a two-step edit");
    act(() => useAgentTodoStore.getState().setTodos(PLAN_TODOS));
    await act(async () => finishRun(0, "Here is the plan."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    expect(rendered.queryByTestId("plan-note")).toBeNull();

    changeComposer("Cut the abstract to 100 words");
    pressComposerKey("Enter");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await act(async () => finishRun(1, "I've updated step 2 as you asked."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(usePlanApprovalStore.getState().status("chat-1")).toBe("awaiting");
    expect(useAgentTodoStore.getState().todosForChat("chat-1")).toEqual(PLAN_TODOS);
    expect(await rendered.findByTestId("plan-note")).toHaveTextContent(
      enAi.conversation.planUnchanged,
    );
  });

  it("downgrades a persisted approved plan to planning when no run is live", async () => {
    const projectId = useFilesStore.getState().projectId;
    usePlanModeStore.getState().setEnabled(projectId, true);
    localStorage.setItem("oleafly.plan-approval.chat-1", "approved");
    localStorage.setItem("oleafly.agent-todos.chat-1", JSON.stringify(PLAN_TODOS));

    const rendered = await renderChat();

    await waitFor(() =>
      expect(usePlanApprovalStore.getState().status("chat-1")).toBe("planning"),
    );
    expect(localStorage.getItem("oleafly.plan-approval.chat-1")).toBeNull();
    expect(rendered.queryByRole("button", { name: "Approve plan" })).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toBeTruthy();
  });

  it("adds the active project goal to the assembled system prompt", async () => {
    const projectId = useFilesStore.getState().projectId;
    useChatGoalStore.getState().setGoal(projectId, "Finish the Stage 3 UX");
    const rendered = await renderChat();

    submit(rendered, "Keep going");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.system).toContain(
      "Persistent goal: Finish the Stage 3 UX",
    );
    await act(async () => finishRun(0, "Done"));
  });

  it("offers the figure tools and their guidance to an ordinary LaTeX run", async () => {
    const rendered = await renderChat();

    submit(rendered, "Draw the encoder block");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).toHaveProperty("preview_figure");
    expect(mocks.runs[0].options.tools).toHaveProperty("insert_figure");
    expect(mocks.runs[0].options.tools).toHaveProperty("load_image");
    expect(mocks.runs[0].options.system).toContain("Figures and diagrams:");
    expect(mocks.runs[0].options.system).toContain(
      "Render it with preview_figure",
    );
    await act(async () => finishRun(0, "Done"));
  });

  it("offers Typst figure tools with CeTZ guidance and @key citation rules to a Typst run", async () => {
    useFilesStore.setState({
      engine: {
        ...LATEX_ENGINE,
        id: "typst",
        label: "Typst",
        source_format: "typst",
        main_document: "main.typ",
        source_extensions: ["typ"],
        capabilities: {
          ...LATEX_ENGINE.capabilities,
          formatting_profile: "typst",
          supports_isolated_compile: false,
        },
      },
      mainDoc: "main.typ",
    });
    const rendered = await renderChat();

    submit(rendered, "Draw the encoder block");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    const system = mocks.runs[0].options.system;
    expect(mocks.runs[0].options.tools).toHaveProperty("preview_figure");
    expect(mocks.runs[0].options.tools).toHaveProperty("insert_figure");
    expect(mocks.runs[0].options.tools).toHaveProperty("load_image");
    expect(system).toContain("Main document: main.typ.");
    expect(system).toContain("Use CeTZ for drawings");
    expect(system).not.toContain("TikZ");
    expect(system).toContain("Every citation, written as @key or #cite(<key>)");
    expect(system).not.toContain("Every \\cite key");
    await act(async () => finishRun(0, "Done"));
  });

  it("leaves the figure preview tools and their guidance out of a Markdown run", async () => {
    useFilesStore.setState({
      engine: {
        ...LATEX_ENGINE,
        id: "markdown",
        label: "Markdown",
        source_format: "markdown",
        main_document: "main.md",
        source_extensions: ["md"],
        capabilities: {
          ...LATEX_ENGINE.capabilities,
          formatting_profile: "markdown",
          supports_isolated_compile: false,
        },
      },
      mainDoc: "main.md",
    });
    const rendered = await renderChat();

    submit(rendered, "Draw the encoder block");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options.tools).not.toHaveProperty("preview_figure");
    expect(mocks.runs[0].options.tools).not.toHaveProperty("insert_figure");
    expect(mocks.runs[0].options.tools).toHaveProperty("load_image");
    expect(mocks.runs[0].options.system).not.toContain("Figures and diagrams:");
    expect(mocks.runs[0].options.system).toContain("Every [@key] citation");
    await act(async () => finishRun(0, "Done"));
  });

  it("edits and clears the active project goal from the composer", async () => {
    const projectId = useFilesStore.getState().projectId;
    useChatGoalStore.getState().setGoal(projectId, "Finish the Stage 3 UX");
    const rendered = await renderChat();

    fireEvent.click(
      rendered.getByRole("button", { name: "Edit goal: Finish the Stage 3 UX" }),
    );
    rendered.getByRole("textbox", { name: "Goal" });
    act(() =>
      mocks.goalInputProps?.onChange({ target: { value: "Ship the command menus" } }),
    );
    fireEvent.click(rendered.getByRole("button", { name: "Save goal" }));

    expect(useChatGoalStore.getState().goal(projectId)).toBe("Ship the command menus");
    expect(
      rendered.getByRole("button", { name: "Edit goal: Ship the command menus" }),
    ).toBeTruthy();

    fireEvent.click(rendered.getByRole("button", { name: "Clear goal" }));
    expect(useChatGoalStore.getState().goal(projectId)).toBe("");
    expect(rendered.queryByRole("button", { name: /Edit goal:/ })).toBeNull();
  });

  it("opens, filters, and dismisses slash commands only from the leading slash token", async () => {
    const rendered = await renderChat();

    changeComposer("Please /model this");
    expect(rendered.queryByRole("listbox", { name: "Slash commands" })).toBeNull();

    changeComposer("/");
    expect(rendered.getByRole("listbox", { name: "Slash commands" })).toBeTruthy();
    expect(rendered.getByRole("option", { name: /Goal/ })).toBeTruthy();

    changeComposer("/mod");
    expect(rendered.getByRole("option", { name: /Model/ })).toBeTruthy();
    expect(rendered.queryByRole("option", { name: /Goal/ })).toBeNull();

    pressComposerKey("Escape");
    expect(rendered.queryByRole("listbox", { name: "Slash commands" })).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue(
      "/mod",
    );

    changeComposer("/mode");
    expect(rendered.getByRole("listbox", { name: "Slash commands" })).toBeTruthy();
  });

  it("uses arrow keys and Enter to open the real model picker and clear the slash token", async () => {
    const rendered = await renderChat();
    changeComposer("/");

    pressComposerKey("ArrowDown");
    pressComposerKey("ArrowDown");
    expect(rendered.getByRole("option", { name: /Model/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    pressComposerKey("Enter");

    expect(mocks.modelSelectorProps?.open).toBe(true);
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue("");
    expect(rendered.queryByRole("listbox", { name: "Slash commands" })).toBeNull();
    await waitFor(() =>
      expect(rendered.getByRole("textbox", { name: "Search models" })).toHaveFocus(),
    );
  });

  it("opens the real goal editor from the slash command", async () => {
    const rendered = await renderChat();
    changeComposer("/goal");
    pressComposerKey("Enter");

    await waitFor(() => expect(rendered.getByRole("textbox", { name: "Goal" })).toHaveFocus());
  });

  it.each([
    ["IME composition", false, true],
    ["Shift+Enter", true, false],
  ] as const)("does not run a slash command during %s", async (_label, shiftKey, isComposing) => {
    const rendered = await renderChat();
    changeComposer("/goal");
    const preventDefault = vi.fn();

    act(() =>
      mocks.textareaProps?.onKeyDown({
        key: "Enter",
        shiftKey,
        nativeEvent: { isComposing },
        preventDefault,
      }),
    );

    expect(rendered.queryByRole("textbox", { name: "Goal" })).toBeNull();
    expect(rendered.getByRole("listbox", { name: "Slash commands" })).toBeTruthy();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  it("opens the assistant MCP settings from the slash command", async () => {
    await renderChat();
    changeComposer("/mcp");
    pressComposerKey("Enter");

    expect(useSettingsStore.getState()).toMatchObject({
      settingsInitialSection: "ai",
      settingsScrollTarget: "ai-mcp",
      settingsOpen: true,
    });
  });

  it("toggles the real project plan mode from the slash command", async () => {
    await renderChat();
    const projectId = useFilesStore.getState().projectId;
    changeComposer("/plan");
    pressComposerKey("Enter");

    expect(usePlanModeStore.getState().isEnabled(projectId)).toBe(true);
  });

  it("archives a current chat with a mapped native thread", async () => {
    const rendered = await renderChat();
    const chatId = useChatsStore.getState().activeId;
    if (!chatId) throw new Error("active chat missing");
    act(() => {
      useAgentTurnsStore.setState({ threadByChat: { [chatId]: "thread-source" } });
    });

    changeComposer("/archive");
    pressComposerKey("Enter");

    await waitFor(() => expect(mocks.agentThreadArchive).toHaveBeenCalledWith("thread-source"));
    expect(useChatsStore.getState().byId(chatId)).toBeUndefined();
    expect(useChatsStore.getState().activeId).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue("");
  });

  it("forks the current chat and binds its native thread", async () => {
    const chatId = useChatsStore.getState().activeId;
    const projectId = useFilesStore.getState().projectId;
    if (!chatId || !projectId) throw new Error("active chat missing");
    useChatsStore.getState().saveMessages(chatId, [
      { id: "user-1", role: "user", content: "Review this proof" },
      { id: "assistant-1", role: "assistant", content: "I found one gap" },
    ]);
    const rendered = await renderChat();
    act(() => {
      useAgentTurnsStore.setState({ threadByChat: { [chatId]: "thread-source" } });
    });

    changeComposer("/fork");
    pressComposerKey("Enter");

    await waitFor(() =>
      expect(mocks.agentThreadFork).toHaveBeenCalledWith("thread-source", projectId),
    );
    const state = useChatsStore.getState();
    expect(state.activeId).not.toBe(chatId);
    expect(state.byId(state.activeId ?? "")?.messages).toEqual([
      { id: "user-1", role: "user", content: "Review this proof" },
      { id: "assistant-1", role: "assistant", content: "I found one gap" },
    ]);
    expect(useAgentTurnsStore.getState().threadByChat[state.activeId ?? ""]).toBe(
      "thread-forked",
    );
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue("");
  });

  it("records a disabled skill draft from the current chat through slash", async () => {
    seedCompletedChat();
    await renderChat();
    changeComposer("/record");
    pressComposerKey("Enter");

    await waitFor(() => expect(mocks.createSkill).toHaveBeenCalledOnce());
    expect(mocks.createSkill).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "review-this-proof",
        description: expect.stringContaining("Review this proof carefully"),
        instructions: expect.stringContaining("Replace this scaffold"),
      }),
    );
    await expect(mocks.createSkill.mock.results[0]?.value).resolves.toMatchObject({
      enabled: false,
    });
    await waitFor(() =>
      expect(
        chatQueryClient.getQueryData(["skills", useFilesStore.getState().projectId]),
      ).toEqual([
        expect.objectContaining({ id: "recorded-review", enabled: false }),
      ]),
    );
    await waitFor(() => expect(mocks.refetchSkills).toHaveBeenCalledOnce());
    expect(useSettingsStore.getState()).toMatchObject({
      settingsInitialSection: "ai",
      settingsOpen: true,
      settingsScrollTarget: "ai-skills",
    });
  });

  it("opens the existing file attachment input from the paperclip", async () => {
    const rendered = await renderChat();
    const input = rendered.container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("attachment input missing");
    const click = vi.spyOn(input, "click");

    fireEvent.click(rendered.getByTestId("composer-attach"));

    expect(click).toHaveBeenCalledOnce();
  });

  it("closes an unsaved goal draft when the project changes", async () => {
    const initialProjectId = useFilesStore.getState().projectId;
    const rendered = await renderChat();
    changeComposer("/goal");
    pressComposerKey("Enter");
    expect(await rendered.findByRole("textbox", { name: "Goal" })).toBeTruthy();

    act(() => {
      useFilesStore.setState({ projectId: "project-next", projectName: "Next project" });
    });

    expect(rendered.queryByRole("textbox", { name: "Goal" })).toBeNull();

    act(() => {
      useFilesStore.setState({ projectId: initialProjectId, projectName: "Test project" });
    });

    expect(rendered.queryByRole("textbox", { name: "Goal" })).toBeNull();
  });

  it("toggles the real project plan mode from the Plan toggle in the row", async () => {
    await renderChat();
    const projectId = useFilesStore.getState().projectId;
    expect(planToggle().checked).toBe(false);

    togglePlanMode();

    expect(usePlanModeStore.getState().isEnabled(projectId)).toBe(true);
    expect(planToggle().checked).toBe(true);
  });

  it("records a disabled skill draft from the current chat through the slash menu", async () => {
    seedCompletedChat();
    const rendered = await renderChat();
    changeComposer("/record");
    fireEvent.click(await rendered.findByRole("option", { name: /Record a skill/ }));

    await waitFor(() => expect(mocks.createSkill).toHaveBeenCalledOnce());
    await waitFor(() => expect(mocks.refetchSkills).toHaveBeenCalledOnce());
    expect(useSettingsStore.getState()).toMatchObject({
      settingsInitialSection: "ai",
      settingsOpen: true,
      settingsScrollTarget: "ai-skills",
    });
  });

  it("hides Plan mode and chat mutations while a run is active", async () => {
    const rendered = await renderChat();
    submit(rendered, "Keep working");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    changeComposer("/");
    expect(rendered.queryByRole("option", { name: /Plan Mode/ })).toBeNull();
    expect(rendered.queryByRole("option", { name: /Archive/ })).toBeNull();
    expect(rendered.queryByRole("option", { name: /Fork chat/ })).toBeNull();

    changeComposer("");
    expect(planToggle().disabled).toBe(true);

    await act(async () => finishRun(0, "Done"));
  });

  it("omits project-dependent actions when no project is open", async () => {
    act(() => {
      useFilesStore.setState({ projectId: null, projectName: "" });
      useChatsStore.setState({ projectId: null, chats: [], activeId: null, live: {} });
    });
    const rendered = await renderChat();

    changeComposer("/");
    expect(rendered.queryByRole("option", { name: /^Goal/ })).toBeNull();
    expect(rendered.queryByRole("option", { name: /Plan Mode/ })).toBeNull();
    expect(rendered.queryByRole("option", { name: /Archive/ })).toBeNull();
    expect(rendered.queryByRole("option", { name: /Fork chat/ })).toBeNull();
    expect(rendered.queryByRole("option", { name: /Record a skill/ })).toBeNull();

    changeComposer("");
    expect(rendered.queryByTestId("composer-attach")).toBeNull();
  });

  it("clears the previous chat and record action when its project closes", async () => {
    seedCompletedChat();
    const rendered = await renderChat();
    await waitFor(() =>
      expect(rendered.container.querySelectorAll("[data-message-role]")).toHaveLength(2),
    );
    changeComposer("/record");
    expect(rendered.getByRole("option", { name: /Record a skill/ })).toBeTruthy();

    act(() => {
      useFilesStore.setState({ projectId: null, projectName: "" });
    });

    await waitFor(() =>
      expect(rendered.queryByRole("option", { name: /Record a skill/ })).toBeNull(),
    );
    expect(rendered.container.querySelectorAll("[data-message-role]")).toHaveLength(0);
    expect(mocks.createSkill).not.toHaveBeenCalled();
  });

  it("tracks a successful write from the existing tool-result mirror path", async () => {
    const rendered = await renderChat();
    act(() => {
      useFilesStore.setState((state) => ({
        files: {
          ...state.files,
          "main.tex": { content: "alpha\nbeta\n", dirty: false },
        },
      }));
    });
    submit(rendered, "Edit the file");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    act(() => {
      mocks.runs[0].options.handlers.onToolCall({
        id: "write-1",
        name: "write_file",
        args: { path: "main.tex", content: "alpha\ngamma\ndelta\n" },
      });
      useFilesStore.setState((state) => ({
        files: {
          ...state.files,
          "main.tex": { content: "alpha\ngamma\ndelta\n", dirty: false },
        },
      }));
      mocks.runs[0].options.handlers.onToolResult({
        id: "write-1",
        output: { success: true, path: "main.tex" },
      });
    });

    const turn = agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1");
    expect(turn?.changedFiles["main.tex"]).toMatchObject({ additions: 2, deletions: 1 });
    expect(useAssistantOutputsStore.getState().fileOpen).toMatchObject({
      path: "main.tex",
      reason: "write",
    });
    await waitFor(() =>
      expect(mocks.planProps.at(-1)?.turn).toMatchObject({ chatId: "chat-1" }),
    );
    expect(mocks.planProps.at(-1)?.approval).toBeUndefined();
    expect(rendered.queryByTestId("agent-run-summary")).toBeNull();
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["main.tex"]));
    await act(async () => finishRun(0, "Edited"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(mocks.agentTurnFinish).toHaveBeenCalledWith(
      useFilesStore.getState().projectId,
      "snap-1",
      ["main.tex"],
    );
    const card = await rendered.findByTestId("turn-changes");
    expect(card).toHaveTextContent(enAnnotations.turn.changed_one.replace("{{count}}", "1"));
    expect(card).toHaveTextContent("main.tex");
    expect(card.closest('[data-message-role="assistant"]')).not.toBeNull();
    expect(rendered.queryByTestId("agent-run-summary")).toBeNull();
    expect(rendered.queryByTestId("agent-status-pill")).toBeNull();
  });

  it("saves open files, takes the before-turn copy, then compares after the run", async () => {
    const rendered = await renderChat();
    const projectId = useFilesStore.getState().projectId;
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["main.tex", "refs.bib"]));
    submit(rendered, "Tidy the bibliography");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.flushOpenFilesToDisk).toHaveBeenCalledWith(projectId, "save before assistant run");
    expect(mocks.agentTurnBegin).toHaveBeenCalledWith(projectId, "Oleafly assistant");
    const flushed = mocks.flushOpenFilesToDisk.mock.invocationCallOrder[0];
    const begun = mocks.agentTurnBegin.mock.invocationCallOrder[0];
    const ran = mocks.runAgentHarness.mock.invocationCallOrder[0];
    expect(flushed).toBeLessThan(begun);
    expect(begun).toBeLessThan(ran);
    expect(mocks.agentTurnFinish).not.toHaveBeenCalled();

    await act(async () => finishRun(0, "Tidied."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(mocks.agentTurnFinish).toHaveBeenCalledExactlyOnceWith(projectId, "snap-1", []);
    expect(mocks.agentTurnFinish.mock.invocationCallOrder[0]).toBeGreaterThan(ran);

    const card = await rendered.findByTestId("turn-changes");
    expect(card).toHaveAttribute("data-tour", "ai-turn-changes");
    expect(card).toHaveTextContent(enAnnotations.turn.changed_other.replace("{{count}}", "2"));
    expect(rendered.container.querySelector('[data-tour-has-restore="true"]')).not.toBeNull();
    const saved = useChatsStore.getState().byId("chat-1")?.messages.at(-1);
    expect(saved?.turnChanges).toMatchObject({ snapshotId: "snap-1", files: [{ path: "main.tex" }, { path: "refs.bib" }] });
  });

  it("claims the document and PNG insert_figure wrote, and saves the editor before comparing", async () => {
    const rendered = await renderChat();
    const projectId = useFilesStore.getState().projectId;
    submit(rendered, "Add the loss figure");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "figure-1",
        name: "insert_figure",
        args: { code: String.raw`\draw (0,0);`, caption: "Loss curve" },
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "figure-1",
        output: { success: true, path: "chapters/results.tex", figure: "figures/loss-curve.png" },
      });
    });
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["chapters/results.tex", "figures/loss-curve.png"]));
    await act(async () => finishRun(0, "Inserted."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(mocks.agentTurnFinish).toHaveBeenCalled());

    expect(mocks.agentTurnFinish).toHaveBeenCalledExactlyOnceWith(projectId, "snap-1", [
      "chapters/results.tex",
      "figures/loss-curve.png",
    ]);
    expect(mocks.flushOpenFilesToDisk).toHaveBeenLastCalledWith(projectId, "save after assistant run");
    const savedAfter = mocks.flushOpenFilesToDisk.mock.invocationCallOrder.at(-1) ?? 0;
    expect(savedAfter).toBeGreaterThan(mocks.runAgentHarness.mock.invocationCallOrder[0]);
    expect(savedAfter).toBeLessThan(mocks.agentTurnFinish.mock.invocationCallOrder[0]);
  });

  it("still compares the turn when saving open files after the run fails", async () => {
    mocks.flushOpenFilesToDisk.mockResolvedValueOnce(undefined).mockRejectedValue(new Error("disk full"));
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["main.tex"]));
    const rendered = await renderChat();
    submit(rendered, "Edit the intro");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Edited."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(await rendered.findByTestId("turn-changes")).toHaveTextContent(
      enAnnotations.turn.changed_one.replace("{{count}}", "1"),
    );
    expect(mocks.agentTurnFinish).toHaveBeenCalledOnce();
  });

  it("finishes a turn an earlier load of this window left open before the next one begins", async () => {
    const storageKey = "oleafly.open-built-in-turns";
    window.sessionStorage.clear();
    window.sessionStorage.setItem(
      storageKey,
      JSON.stringify([{ projectId: "project-before-reload", snapshotId: "snap-left", page: "earlier-page" }]),
    );
    const rendered = await renderChat();
    await waitFor(() =>
      expect(mocks.agentTurnFinish).toHaveBeenCalledWith("project-before-reload", "snap-left"),
    );
    expect(window.sessionStorage.getItem(storageKey)).toBeNull();

    const projectId = useFilesStore.getState().projectId;
    submit(rendered, "Edit the intro");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(JSON.parse(window.sessionStorage.getItem(storageKey) ?? "[]")).toEqual([
      expect.objectContaining({ projectId, snapshotId: "snap-1" }),
    ]);
    await act(async () => finishRun(0, "Edited."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(mocks.agentTurnFinish).toHaveBeenCalledWith(projectId, "snap-1", []));
    expect(window.sessionStorage.getItem(storageKey)).toBeNull();
    expect(mocks.agentTurnFinish).toHaveBeenCalledTimes(2);
  });

  it("closes a leftover turn before taking the next before-turn copy", async () => {
    const storageKey = "oleafly.open-built-in-turns";
    window.sessionStorage.clear();
    const leftover = deferred<unknown>();
    mocks.agentTurnFinish.mockImplementation((_project: string, snapshotId: string) =>
      snapshotId === "snap-left"
        ? leftover.promise
        : Promise.resolve(turnChangesFor([])),
    );
    window.sessionStorage.setItem(
      storageKey,
      JSON.stringify([{ projectId: "project-before-reload", snapshotId: "snap-left", page: "earlier-page" }]),
    );
    const rendered = await renderChat();
    submit(rendered, "Edit the intro");
    await waitFor(() => expect(mocks.flushOpenFilesToDisk).toHaveBeenCalled());
    await act(async () => {});
    expect(mocks.agentTurnBegin).not.toHaveBeenCalled();
    await act(async () => leftover.resolve(turnChangesFor([])));
    await waitFor(() => expect(mocks.agentTurnBegin).toHaveBeenCalled());
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Edited."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
  });

  it("shows no card when the run changed nothing", async () => {
    const rendered = await renderChat();
    submit(rendered, "Explain the method");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "It works like this."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(mocks.agentTurnFinish).toHaveBeenCalled());
    expect(rendered.queryByTestId("turn-changes")).toBeNull();
    expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.turnChanges).toBeUndefined();
    expect(rendered.container.querySelector('[data-tour-has-restore="false"]')).not.toBeNull();
  });

  it("runs without Revert when open files cannot be saved first", async () => {
    mocks.flushOpenFilesToDisk.mockRejectedValue(new Error("disk full"));
    const rendered = await renderChat();
    submit(rendered, "Edit the intro");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.agentTurnBegin).not.toHaveBeenCalled();
    await act(async () => finishRun(0, "Edited."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    expect(mocks.agentTurnFinish).not.toHaveBeenCalled();
    expect(rendered.queryByTestId("turn-changes")).toBeNull();
  });

  it("says once per chat when Revert is not available", async () => {
    mocks.agentTurnBegin.mockResolvedValue({ snapshotId: null, unavailable: "too_large" });
    const rendered = await renderChat();
    submit(rendered, "First edit");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "One."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    submit(rendered, "Second edit");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    await act(async () => finishRun(1, "Two."));
    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() =>
      expect(rendered.getAllByTestId("turn-changes-unavailable")).toHaveLength(1),
    );
    expect(rendered.getByTestId("turn-changes-unavailable")).toHaveTextContent(
      "Revert isn't available for this turn. The project is too large to copy.",
    );
    expect(mocks.agentTurnFinish).not.toHaveBeenCalled();
  });

  it("preserves create-file and compile output mirroring", async () => {
    const rendered = await renderChat();
    submit(rendered, "Create and compile");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "create-1",
        name: "create_file",
        args: { path: "notes.md", is_dir: false },
      });
      useFilesStore.setState((state) => ({
        files: { ...state.files, "notes.md": { content: "", dirty: false } },
      }));
      mocks.runs[0].options.handlers.onToolResult({
        id: "create-1",
        output: { success: true, path: "notes.md", is_dir: false },
      });
      await mocks.runs[0].options.handlers.onToolCall({
        id: "compile-1",
        name: "compile",
        args: {},
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "compile-1",
        output: { success: true, errors: [], has_pdf: true },
      });
    });

    expect(useAssistantOutputsStore.getState().fileOpen).toMatchObject({
      path: "notes.md",
      reason: "write",
    });
    expect(useAssistantOutputsStore.getState().pdfEpoch).toBe(1);
    await act(async () => finishRun(0, "Compiled"));
  });

  it("records what a created file holds on disk, never the call's arguments", async () => {
    mocks.readFileContent.mockResolvedValue("on disk\n");
    const rendered = await renderChat();
    submit(rendered, "Create a chapter");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "create-2",
        name: "create_file",
        args: { path: "chapter.tex", content: "one\ntwo\nthree\n" },
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "create-2",
        output: { success: true, path: "chapter.tex", is_dir: false },
      });
    });

    await waitFor(() =>
      expect(
        agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1")?.changedFiles["chapter.tex"],
      ).toMatchObject({ created: true, additions: 1, deletions: 0 }),
    );
    expect(mocks.readFileContent).toHaveBeenCalledWith(expect.anything(), "chapter.tex");
    await act(async () => finishRun(0, "Created"));
  });

  it("records nothing for a written file it cannot read back", async () => {
    mocks.readFileContent.mockRejectedValue(new Error("gone"));
    const rendered = await renderChat();
    submit(rendered, "Create a chapter");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "create-3",
        name: "create_file",
        args: { path: "chapter.tex", content: "one\ntwo\n" },
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "create-3",
        output: { success: true, path: "chapter.tex", is_dir: false },
      });
    });
    await act(async () => {});

    const turn = agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1");
    expect(turn?.changedFiles["chapter.tex"]).toBeUndefined();
    await act(async () => finishRun(0, "Created"));
  });

  it("reads an unopened file before a replace and does not track a declined write", async () => {
    mocks.readFileContent.mockResolvedValue("alpha\nbeta\n");
    const rendered = await renderChat();
    submit(rendered, "Edit an unopened file");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "replace-1",
        name: "replace_in_file",
        args: { path: "chapter.tex", find: "beta", replace: "gamma" },
      });
      useFilesStore.setState((state) => ({
        files: {
          ...state.files,
          "chapter.tex": { content: "alpha\ngamma\n", dirty: false },
        },
      }));
      mocks.runs[0].options.handlers.onToolResult({
        id: "replace-1",
        output: { success: true, path: "chapter.tex" },
      });
      await mocks.runs[0].options.handlers.onToolCall({
        id: "write-declined",
        name: "write_file",
        args: { path: "declined.tex", content: "not written\n" },
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "write-declined",
        output: { declined: true, status: "declined", tool: "write_file" },
      });
    });

    const turn = agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1");
    expect(turn?.changedFiles["chapter.tex"]).toMatchObject({ additions: 1, deletions: 1 });
    expect(turn?.changedFiles["declined.tex"]).toBeUndefined();
    expect(useAssistantOutputsStore.getState().fileOpen).toMatchObject({
      path: "chapter.tex",
      reason: "write",
    });
    await act(async () => finishRun(0, "Edited"));
  });

  it("keeps an empty file created through write_file in the turn summary", async () => {
    mocks.readFileContent.mockRejectedValue(new Error("missing"));
    const rendered = await renderChat();
    submit(rendered, "Create an empty file by writing it");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "write-empty",
        name: "write_file",
        args: { path: "empty.md", content: "" },
      });
      useFilesStore.setState((state) => ({
        files: { ...state.files, "empty.md": { content: "", dirty: false } },
      }));
      mocks.runs[0].options.handlers.onToolResult({
        id: "write-empty",
        output: { success: true, path: "empty.md" },
      });
    });

    const turn = agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1");
    expect(turn?.changedFiles["empty.md"]).toMatchObject({
      created: true,
      additions: 0,
      deletions: 0,
    });
    await act(async () => finishRun(0, "Created"));
  });

  it("does not create an automatic Git checkpoint when an assistant run starts", async () => {
    const rendered = await renderChat();
    submit(rendered, "Explain this document");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.gitPreparePublish).not.toHaveBeenCalled();
    await act(async () => finishRun(0, "Done"));
  });

  it("reconciles a commit made explicitly during the agent turn", async () => {
    mocks.gitHeadOid.mockResolvedValueOnce("head-0").mockResolvedValue("head-2");
    mocks.gitShow.mockResolvedValue("new\n");
    const rendered = await renderChat();
    act(() => {
      useFilesStore.setState((state) => ({
        files: { ...state.files, "notes.md": { content: "old\n", dirty: false } },
      }));
    });
    submit(rendered, "Edit and commit");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "write-1",
        name: "write_file",
        args: { path: "notes.md", content: "new\n" },
      });
      useFilesStore.setState((state) => ({
        files: { ...state.files, "notes.md": { content: "new\n", dirty: false } },
      }));
      mocks.runs[0].options.handlers.onToolResult({
        id: "write-1",
        output: { success: true, path: "notes.md" },
      });
      await mocks.runs[0].options.handlers.onToolCall({
        id: "commit-1",
        name: "run_command",
        args: { command: "git add notes.md && git commit -m update" },
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "commit-1",
        output: {
          exec: true,
          command: "git add notes.md && git commit -m update",
          output: "",
          exit_code: 0,
          status: "Success",
        },
      });
    });

    await waitFor(() => {
      const turn = agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1");
      expect(turn?.commits).toContainEqual({ id: "head-2", files: ["notes.md"] });
    });
    expect(mocks.gitShow).toHaveBeenCalledWith(
      useFilesStore.getState().projectId,
      "head-2",
      "notes.md",
    );
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["notes.md"]));
    await act(async () => finishRun(0, "Committed"));
    const card = await rendered.findByTestId("turn-changes");
    expect(within(card).queryByRole("button", { name: "Revert all" })).toBeNull();
    expect(card).toHaveTextContent("Committed in head-2");
    expect(within(card).queryByRole("button", { name: "Revert notes.md" })).toBeNull();
  });

  it("keeps a commit for a file past the listed ones, so Revert all never asks for every file", async () => {
    mocks.gitHeadOid.mockResolvedValueOnce("head-0").mockResolvedValue("head-2");
    mocks.gitShow.mockResolvedValue("new\n");
    const rendered = await renderChat();
    act(() => {
      useFilesStore.setState((state) => ({
        files: { ...state.files, "notes.md": { content: "old\n", dirty: false } },
      }));
    });
    submit(rendered, "Edit and commit");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await act(async () => {
      await mocks.runs[0].options.handlers.onToolCall({
        id: "write-1",
        name: "write_file",
        args: { path: "notes.md", content: "new\n" },
      });
      useFilesStore.setState((state) => ({
        files: { ...state.files, "notes.md": { content: "new\n", dirty: false } },
      }));
      mocks.runs[0].options.handlers.onToolResult({
        id: "write-1",
        output: { success: true, path: "notes.md" },
      });
      await mocks.runs[0].options.handlers.onToolCall({
        id: "commit-1",
        name: "run_command",
        args: { command: "git add notes.md && git commit -m update" },
      });
      mocks.runs[0].options.handlers.onToolResult({
        id: "commit-1",
        output: {
          exec: true,
          command: "git add notes.md && git commit -m update",
          output: "",
          exit_code: 0,
          status: "Success",
        },
      });
    });

    await waitFor(() => {
      const turn = agentFileChangeTurnForChat(useAgentFileChangesStore.getState(), "chat-1");
      expect(turn?.commits).toContainEqual({ id: "head-2", files: ["notes.md"] });
    });
    mocks.agentTurnFinish.mockResolvedValue(turnChangesFor(["main.tex"], { moreFiles: 1 }));
    await act(async () => finishRun(0, "Committed"));
    await rendered.findByTestId("turn-changes");
    expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.turnChanges?.committed).toEqual({
      "notes.md": "head-2",
    });
  });

  it("reports an approval mode the backend could not save", async () => {
    mocks.approvalsModeSet.mockRejectedValue(new Error("approvals db locked"));
    const rendered = await renderChat();
    await pickAccess(rendered, "full-access");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(enAi.toasts.approvalModeSaveFailed),
    );
  });

  it("persists a mode selected from the composer footer", async () => {
    const rendered = await renderChat();
    await pickAccess(rendered, "full-access");

    await waitFor(() =>
      expect(mocks.approvalsModeSet).toHaveBeenCalledWith(
        useFilesStore.getState().projectId,
        "full-access",
      ),
    );
  });

  it("keeps the snapshotted approval mode selector disabled during a run", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    const rendered = await renderChat();
    submit(rendered, "Keep this mode for the run");

    expect(rendered.getByRole("button", { name: "Approval mode. Ask for approval" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(planToggle().disabled).toBe(true);
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Done"));
    await waitFor(() =>
      expect(rendered.getByRole("button", { name: "Approval mode. Ask for approval" })).not.toHaveAttribute(
        "aria-disabled",
      ),
    );
    expect(planToggle().disabled).toBe(false);
  });

  it("keeps the approval mode locked after remounting on another project chat", async () => {
    mocks.approvalsModeGet.mockResolvedValue("ask-for-approval");
    const first = await renderChat();
    submit(first, "Keep the project mode locked");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    first.unmount();

    const projectId = useFilesStore.getState().projectId;
    if (!projectId) throw new Error("project missing");
    act(() => {
      useChatsStore.setState((state) => ({
        chats: [
          ...state.chats,
          {
            id: "chat-2",
            projectId,
            title: "Another chat",
            createdAt: 2,
            updatedAt: 2,
            messages: [],
            headOid: null,
          },
        ],
        activeId: "chat-2",
      }));
    });

    const second = await renderChat();
    await waitFor(() =>
      expect(second.getByRole("button", { name: "Approval mode. Ask for approval" })).toHaveAttribute(
        "aria-disabled",
        "true",
      ),
    );

    await act(async () => finishRun(0, "Done"));
    await waitFor(() => expect(activeChatRun()).toBeNull());
  });

  it("opens the project approval settings from Custom mode", async () => {
    mocks.approvalsModeGet.mockResolvedValue("custom");
    const rendered = await renderChat();
    await waitFor(() =>
      expect(rendered.getByRole("button", { name: "Approval mode. Custom (approvals.toml)" })).toBeTruthy(),
    );
    fireEvent.pointerDown(rendered.getByTestId("ai-access-picker"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await rendered.findByTestId("ai-access-project-rules"));

    expect(useSettingsStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsInitialSection: "ai",
      settingsScrollTarget: "ai-approvals",
    });
  });

});

describe("ChatCore provider readiness", () => {
  const keyedConfig = {
    ai_provider: "openai",
    ai_model: "gpt-4o",
    ai_api_key: "test-key",
    ai_keys: { openai: "test-key" },
    ai_provider_models: {},
    ai_custom_providers: [],
    ai_system_prompt: "",
    ai_personas: [],
  } as unknown as AppConfig;
  const connectPrompt = "Connect an AI provider to continue";

  function mount(node: ReturnType<typeof createElement>) {
    chatQueryClient = createAppQueryClient();
    return render(
      createElement(QueryClientProvider, { client: chatQueryClient }, node),
    );
  }

  function assistantRoot(scope: ParentNode) {
    return scope.querySelector('[data-tour="ai-assistant"]');
  }

  it("shows a neutral loading state, never the connect prompt, before the first config read resolves", async () => {
    const pending = deferred<AppConfig>();
    mocks.getConfig.mockReturnValue(pending.promise);

    const rendered = mount(createElement(ChatCore));

    expect(rendered.queryByText(connectPrompt)).toBeNull();
    expect(rendered.getByTestId("ai-provider-loading")).toBeTruthy();
    expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-ready", "false");

    await act(async () => {
      pending.resolve(keyedConfig);
    });
    await waitFor(() =>
      expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-configured", "true"),
    );
    expect(rendered.queryByTestId("ai-provider-loading")).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toBeTruthy();
  });

  it("shows the connect prompt once a keyless config has loaded", async () => {
    mocks.getConfig.mockResolvedValue({ ...keyedConfig, ai_api_key: "", ai_keys: {} });

    const rendered = mount(createElement(ChatCore));

    expect(rendered.queryByText(connectPrompt)).toBeNull();
    expect(await rendered.findByText(connectPrompt)).toBeTruthy();
    expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-configured", "false");
    expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-ready", "true");
    expect(rendered.queryByTestId("ai-provider-loading")).toBeNull();
  });

  it("sends a hand-off to a connected CLI agent when no provider is set up", async () => {
    mocks.getConfig.mockResolvedValue({ ...keyedConfig, ai_api_key: "", ai_keys: {} });
    mocks.acpCatalog = [{ definition: { id: "claude", name: "Claude Code" }, installed: true, canInstall: true, cli: null }];
    const rendered = mount(createElement(ChatCore));
    expect(await rendered.findByText(connectPrompt)).toBeTruthy();

    act(() => useAgentHandoffStore.getState().handoff("Fix the compile errors", { autoSend: false }));

    await waitFor(() => expect(useAgentHandoffStore.getState().target).toBe("acp"));
    expect(useAgentHandoffStore.getState().pendingPrompt).toBe("Fix the compile errors");
    const tab = useAgentHandoffStore.getState().tab;
    expect(tab && useAgentTabs.getState().tabs(tab.projectId).find((entry) => entry.id === tab.id)?.runtime).toBe("acp");
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
  });

  it("keeps a hand-off here when there is no CLI agent either", async () => {
    mocks.getConfig.mockResolvedValue({ ...keyedConfig, ai_api_key: "", ai_keys: {} });
    const rendered = mount(createElement(ChatCore));
    expect(await rendered.findByText(connectPrompt)).toBeTruthy();

    act(() => useAgentHandoffStore.getState().handoff("Fix the compile errors", { autoSend: false }));

    await waitFor(() => expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull());
    expect(useAssistantRuntimeStore.getState().runtime).toBe("built-in");
  });

  it("remounts straight into the thread once the config is known", async () => {
    const first = await renderChat();
    first.unmount();
    const pending = deferred<AppConfig>();
    mocks.getConfig.mockReturnValue(pending.promise);

    const second = mount(createElement(ChatCore));

    expect(assistantRoot(second.container)).toHaveAttribute("data-tour-configured", "true");
    expect(assistantRoot(second.container)).toHaveAttribute("data-tour-ready", "true");
    expect(second.queryByText(connectPrompt)).toBeNull();
    expect(second.getByTestId("ai-composer-input")).toBeTruthy();

    await act(async () => {
      pending.resolve(keyedConfig);
    });
  });

  it("keeps the thread on screen while the assistant floats and docks", async () => {
    const rendered = mount(
      createElement(Fragment, null, createElement(ChatPanel), createElement(CopilotOverlay)),
    );
    await waitFor(() =>
      expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-configured", "true"),
    );
    const pending = deferred<AppConfig>();
    mocks.getConfig.mockReturnValue(pending.promise);

    act(() => useSettingsStore.getState().setChatFloating(true));

    const overlay = document.body.querySelector('[data-testid="copilot-overlay"]');
    expect(overlay).not.toBeNull();
    expect(assistantRoot(overlay as ParentNode)).toHaveAttribute("data-tour-configured", "true");
    expect(assistantRoot(overlay as ParentNode)).toHaveAttribute("data-tour-ready", "true");
    expect(document.body.textContent).not.toContain(connectPrompt);
    expect(
      overlay?.querySelector('[data-testid="ai-composer-input"]'),
    ).not.toBeNull();

    act(() => useSettingsStore.getState().setChatFloating(false));

    expect(document.body.querySelector('[data-testid="copilot-overlay"]')).toBeNull();
    expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-configured", "true");
    expect(assistantRoot(rendered.container)).toHaveAttribute("data-tour-ready", "true");
    expect(document.body.textContent).not.toContain(connectPrompt);
    expect(
      rendered.container.querySelector('[data-testid="ai-composer-input"]'),
    ).not.toBeNull();

    await act(async () => {
      pending.resolve(keyedConfig);
    });
  });
});

describe("ChatCore model trust", () => {
  function configureStoredModel(extra: Partial<StoredModel> = {}, probes?: Record<string, ModelProbe>) {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {
        openai: [
          {
            id: "gpt-4o",
            name: "GPT-4o",
            enabled: true,
            source: "fetched",
            trust: "untested",
            ...extra,
          },
        ],
      },
      ai_model_probes: probes ?? {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
  }


  it("checks an untested model once before its first assistant run", async () => {
    configureStoredModel();
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.agentProbeModel).toHaveBeenCalledTimes(1);
    expect(mocks.agentProbeModel).toHaveBeenCalledWith({ providerId: "openai", modelId: "gpt-4o" });
    expect(rendered.queryByTestId("ai-model-notice")).toBeNull();
    expect(mocks.runs[0].options.tools).toHaveProperty("write_file");
    await act(async () => finishRun(0, "Ready"));

    submit(rendered, "Again");
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(mocks.agentProbeModel).toHaveBeenCalledTimes(1);
    await act(async () => finishRun(1, "Ready"));
  });

  it("shows that the model is being checked while the probe runs", async () => {
    configureStoredModel();
    const probe = deferred<ModelProbe>();
    mocks.agentProbeModel.mockReturnValue(probe.promise);
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() =>
      expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent("Checking this model"),
    );
    expect(within(rendered.getByTestId("ai-model-notice")).getByRole("status")).toBeInTheDocument();
    expect(mocks.runs).toHaveLength(0);

    await act(async () => probe.resolve({ verdict: "verified", reason: "", probedAt: 1 }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(rendered.queryByTestId("ai-model-notice")).toBeNull();
    await act(async () => finishRun(0, "Ready"));
  });

  it("stops before the run when the probe reports the model blocked", async () => {
    configureStoredModel();
    mocks.agentProbeModel.mockResolvedValue({
      verdict: "blocked",
      reason: "No tool call came back.",
      probedAt: 1,
    });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() =>
      expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent(
        "This model is blocked for the assistant: No tool call came back.",
      ),
    );
    expect(within(rendered.getByTestId("ai-model-notice")).getByRole("alert")).toBeInTheDocument();
    expect(mocks.runs).toHaveLength(0);
    expect(activeChatRun()).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue("Hello");

    submit(rendered, "Hello");
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.agentProbeModel).toHaveBeenCalledTimes(1);
    expect(mocks.runs).toHaveLength(0);
  });

  it("refuses a model the catalog blocks without probing it", async () => {
    configureStoredModel({
      trust: "blocked",
      blockedReason: "Its thinking output breaks the assistant loop.",
    });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() =>
      expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent(
        "This model is blocked for the assistant: Its thinking output breaks the assistant loop.",
      ),
    );
    expect(mocks.agentProbeModel).not.toHaveBeenCalled();
    expect(mocks.runs).toHaveLength(0);
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue("Hello");
  });

  it("runs a chat-only model without tools and without a probe", async () => {
    configureStoredModel({
      metadata: {
        name: "GPT-4o",
        inputModalities: ["text"],
        outputModalities: ["text"],
        toolCall: false,
        reasoning: false,
        attachment: false,
        structuredOutput: false,
        status: "active",
      },
    });
    const rendered = await renderChat();
    expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent(
      "Chat only, this model cannot use tools",
    );
    expect(within(rendered.getByTestId("ai-model-notice")).getByRole("status")).toBeInTheDocument();

    submit(rendered, "Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.agentProbeModel).not.toHaveBeenCalled();
    expect(mocks.runs[0].options.tools).toEqual({});
    expect(mocks.runs[0].options.system).toContain("Available tools for this run: none.");
    await act(async () => finishRun(0, "Ready"));
  });

  it("skips the probe when the run offers no tools", async () => {
    configureStoredModel();
    useAiToolSettingsStore.setState({
      enabledByName: {
        read_file: false,
        update_todos: false,
        write_file: false,
        run_command: false,
        literature_search: false,
        list_research_roots: false,
        list_research_root_files: false,
        read_research_root_file: false,
        mcp__papers__search_papers: false,
        preview_figure: false,
        insert_figure: false,
        load_image: false,
      },
    });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.agentProbeModel).not.toHaveBeenCalled();
    expect(mocks.runs[0].options.tools).toEqual({});
    await act(async () => finishRun(0, "Ready"));
  });

  it("does not probe a verified model", async () => {
    configureStoredModel({ trust: "verified" });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.agentProbeModel).not.toHaveBeenCalled();
    await act(async () => finishRun(0, "Ready"));
  });

  it("trusts a verdict already saved in the config", async () => {
    configureStoredModel({}, {
      "openai/gpt-4o": { verdict: "verified", reason: "", probedAt: 5 },
    });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.agentProbeModel).not.toHaveBeenCalled();
    await act(async () => finishRun(0, "Ready"));
  });

  it("keeps the composer editable when the probe cannot run", async () => {
    configureStoredModel();
    mocks.agentProbeModel.mockRejectedValue(new Error("[network] The provider did not answer."));
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() =>
      expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent(
        "Could not check this model. The provider did not answer.",
      ),
    );
    expect(within(rendered.getByTestId("ai-model-notice")).getByRole("alert")).toBeInTheDocument();
    expect(mocks.runs).toHaveLength(0);
    expect(activeChatRun()).toBeNull();
    expect(rendered.getByTestId("ai-composer-input")).toHaveValue("Hello");
  });
});

describe("ChatCore model re-check", () => {
  it("offers a re-check for a model an earlier probe blocked and runs once it passes", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {
        openai: [
          { id: "gpt-4o", name: "GPT-4o", enabled: true, source: "fetched", trust: "untested" },
        ],
      },
      ai_model_probes: {
        "openai/gpt-4o": { verdict: "blocked", reason: "No tool call came back.", probedAt: 5 },
      },
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() =>
      expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent(
        "This model is blocked for the assistant: No tool call came back.",
      ),
    );
    expect(mocks.agentProbeModel).not.toHaveBeenCalled();
    expect(mocks.runs).toHaveLength(0);

    mocks.agentProbeModel.mockResolvedValue({ verdict: "verified", reason: "", probedAt: 9 });
    fireEvent.click(rendered.getByTestId("ai-model-recheck"));
    await waitFor(() => expect(rendered.queryByTestId("ai-model-notice")).toBeNull());
    expect(mocks.agentProbeModel).toHaveBeenCalledTimes(1);

    submit(rendered, "Hello");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(mocks.agentProbeModel).toHaveBeenCalledTimes(1);
    await act(async () => finishRun(0, "Ready"));
  });

  it("does not offer a re-check for a model the catalog blocks", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {
        openai: [
          {
            id: "gpt-4o",
            name: "GPT-4o",
            enabled: true,
            source: "fetched",
            trust: "blocked",
            blockedReason: "Its thinking output breaks the assistant loop.",
          },
        ],
      },
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    const rendered = await renderChat();

    submit(rendered, "Hello");
    await waitFor(() => expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent("blocked"));
    expect(rendered.queryByTestId("ai-model-recheck")).toBeNull();
  });
});

describe("ChatCore failure notices", () => {
  it("names a blocked model with and without a reason", () => {
    expect(blockedModelMessage("  breaks the loop  ")).toBe(
      enAi.models.blockedWithReason.replace("{{reason}}", "breaks the loop"),
    );
    expect(blockedModelMessage("   ")).toBe(enAi.models.blocked);
  });

  it("reports an archive the backend refused", async () => {
    mocks.agentThreadArchive.mockRejectedValue(new Error("thread gone"));
    await renderChat();
    const chatId = useChatsStore.getState().activeId;
    if (!chatId) throw new Error("active chat missing");
    act(() => {
      useAgentTurnsStore.setState({ threadByChat: { [chatId]: "thread-source" } });
    });

    changeComposer("/archive");
    pressComposerKey("Enter");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.toasts.chatArchiveFailed),
    );
  });

  it("reports a fork the backend refused", async () => {
    mocks.agentThreadFork.mockRejectedValue(new Error("thread gone"));
    const chatId = useChatsStore.getState().activeId;
    if (!chatId) throw new Error("active chat missing");
    useChatsStore.getState().saveMessages(chatId, [
      { id: "user-1", role: "user", content: "Review this proof" },
    ]);
    await renderChat();
    act(() => {
      useAgentTurnsStore.setState({ threadByChat: { [chatId]: "thread-source" } });
    });

    changeComposer("/fork");
    pressComposerKey("Enter");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.toasts.chatForkFailed),
    );
  });

  it("keeps a send quiet while the document engine is unavailable", async () => {
    useFilesStore.setState({ engineLoaded: false });
    const rendered = await renderChat();

    const composer = rendered.getByPlaceholderText(enAi.composer.placeholderEngineUnavailable);
    changeComposer("Fix the preamble");
    pressComposerKey("Enter");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(mocks.runs).toHaveLength(0);
    expect(activeChatRun()).toBeNull();
    expect(composer).toHaveValue("Fix the preamble");
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("holds an auto-send handoff until the document engine loads", async () => {
    const image = "data:image/png;base64,SEFORE9GRg==";
    useFilesStore.setState({ engineLoaded: false });
    await renderChat();

    act(() => {
      useAgentHandoffStore
        .getState()
        .handoff("Fix the compile errors", { autoSend: true, images: [image] });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mocks.runs).toHaveLength(0);
    expect(useAgentHandoffStore.getState().pendingPrompt).toBe("Fix the compile errors");
    expect(mocks.toastError).not.toHaveBeenCalled();

    act(() => useFilesStore.setState({ engineLoaded: true }));

    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull();
    expect(plainTranscript(mocks.runs[0].options.messages).at(-1)).toEqual({
      role: "user",
      content: "Fix the compile errors",
    });
    expect(mocks.runs[0].options.takePendingImages()).toEqual([image]);
    await act(async () => finishRun(0, "Fixed"));
  });

  it("still drafts a handoff into the composer while the engine loads", async () => {
    useFilesStore.setState({ engineLoaded: false });
    const rendered = await renderChat();

    act(() => {
      useAgentHandoffStore.getState().handoff("Explain this error", { autoSend: false });
    });

    await waitFor(() =>
      expect(
        rendered.getByPlaceholderText(enAi.composer.placeholderEngineUnavailable),
      ).toHaveValue("Explain this error"),
    );
    expect(useAgentHandoffStore.getState().pendingPrompt).toBeNull();
    expect(mocks.runs).toHaveLength(0);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("refuses an attachment that is larger than the cap", async () => {
    const rendered = await renderChat();
    const input = rendered.container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("attachment input missing");
    const text = new File(["x"], "huge.txt", { type: "text/plain" });
    Object.defineProperty(text, "size", { value: 3 * 1024 * 1024 });
    const pdf = new File(["x"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(pdf, "size", { value: 33 * 1024 * 1024 });

    fireEvent.change(input, { target: { files: [text, pdf] } });

    await waitFor(() =>
      expect(mocks.toastErrorUnique).toHaveBeenCalledExactlyOnceWith(
        "ai-attach",
        [
          enAi.attachments.tooLarge
            .replace("{{name}}", "huge.txt")
            .replace("{{limit}}", formatBytes(2 * 1024 * 1024)),
          enAi.attachments.tooLarge
            .replace("{{name}}", "huge.pdf")
            .replace("{{limit}}", formatBytes(32 * 1024 * 1024)),
        ].join(" "),
      ),
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("reports rejected files in one notice and a failed read as an error chip", async () => {
    const rendered = await renderChat();
    const input = rendered.container.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("attachment input missing");
    const huge = new File(["x"], "huge.pdf", { type: "application/pdf" });
    Object.defineProperty(huge, "size", { value: 33 * 1024 * 1024 });
    const broken = new File(["y"], "broken.txt", { type: "text/plain" });
    Object.defineProperty(broken, "text", { value: () => Promise.reject(new Error("unreadable")) });
    const notes = new File(["notes"], "notes.txt", { type: "text/plain", lastModified: 1 });

    fireEvent.change(input, { target: { files: [huge, broken, notes] } });

    await waitFor(() => expect(rendered.getByText("notes.txt")).toHaveAttribute("data-status", "ready"));
    expect(rendered.getByText("broken.txt")).toHaveAttribute("data-status", "error");
    expect(mocks.toastErrorUnique).toHaveBeenCalledExactlyOnceWith(
      "ai-attach",
      enAi.attachments.tooLarge
        .replace("{{name}}", "huge.pdf")
        .replace("{{limit}}", formatBytes(32 * 1024 * 1024)),
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("reports skills that could not be loaded before the send", async () => {
    mocks.skillsLoaded = false;
    mocks.refetchSkills.mockRejectedValue(new Error("skills db locked"));
    const rendered = await renderChat();

    submit(rendered, "Review the prompt");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.toasts.skillsLoadFailed),
    );
    expect(mocks.runs).toHaveLength(0);
  });

  it("reports a skills refetch that came back empty", async () => {
    mocks.skillsLoaded = false;
    mocks.refetchSkills.mockResolvedValue({ data: undefined, error: null });
    const rendered = await renderChat();

    submit(rendered, "Review the prompt");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.toasts.skillsLoadFailed),
    );
    expect(mocks.runs).toHaveLength(0);
  });

  it("reports an approval mode that could not be read", async () => {
    const rendered = await renderChat();
    mocks.approvalsModeGet.mockRejectedValue(new Error("approvals db locked"));
    useApprovalModeStore.setState({ modes: {}, loaded: {}, persisted: {} });

    submit(rendered, "Rewrite the abstract");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.toasts.approvalModeLoadFailed),
    );
    expect(mocks.runs).toHaveLength(0);
  });

  it("says nothing arrived when a user message has no reply", async () => {
    const chatId = useChatsStore.getState().activeId;
    if (!chatId) throw new Error("active chat missing");
    useChatsStore.getState().saveMessages(chatId, [
      { id: "user-1", role: "user", content: "Review this proof" },
    ]);
    const rendered = await renderChat();

    expect(rendered.getByText(enAi.conversation.noResponse)).toBeTruthy();
  });
});

describe("ChatCore failure notices, continued", () => {
  it("recognizes the backend answer for a run that already ended", () => {
    expect(steerRunAlreadyEnded("no active run request-7 to steer")).toBe(true);
    expect(steerRunAlreadyEnded(new Error("no active run request-7"))).toBe(true);
    expect(steerRunAlreadyEnded(new Error("run gone"))).toBe(false);
    expect(steerRunAlreadyEnded(undefined)).toBe(false);
  });

  it("stays quiet when the run already dropped its steer channel", async () => {
    mocks.agentSteer.mockRejectedValueOnce("no active run request-1 to steer");
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    submit(rendered, "Use this next");

    fireEvent.click(await rendered.findByRole("button", { name: "Send now" }));

    await waitFor(() => expect(mocks.agentSteer).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(followUpChip(rendered, "Use this next", enAi.chat.queue.status.queued)).not.toBeNull(),
    );
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(
      useAgentTurnsStore.getState().queuedByChat["chat-1"].map((item) => item.status),
    ).toEqual(["pending"]);

    await act(async () => finishRun(0, "First response"));
    await waitFor(() => expect(mocks.runs).toHaveLength(2));
    expect(plainTranscript(mocks.runs[1].options.messages).at(-1)).toEqual({
      role: "user",
      content: "Use this next",
    });
    await act(async () => finishRun(1, "Second response"));
  });

  it("reports a steer the backend refused", async () => {
    mocks.agentSteer.mockRejectedValue(new Error("run gone"));
    const rendered = await renderChat();
    submit(rendered, "First request");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    submit(rendered, "Use this now");

    fireEvent.click((await rendered.findAllByRole("button", { name: "Send now" }))[0]);

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(enAi.toasts.steerFailed),
    );
    await act(async () => finishRun(0, "Done"));
  });

  it("reports a skill draft that could not be written", async () => {
    mocks.createSkill.mockRejectedValue(new Error("skills dir read only"));
    seedCompletedChat();
    await renderChat();

    changeComposer("/record");
    pressComposerKey("Enter");

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        enAi.toasts.skillDraftFailed.replace("{{error}}", "skills dir read only"),
      ),
    );
  });

  it("shows a project approval rule that could not be saved under the strip's buttons", async () => {
    mocks.approvalsSet.mockRejectedValue(new Error("approvals db locked"));
    const { rendered, result } = await beginApprovalCall("custom");

    fireEvent.pointerDown(await rendered.findByRole("button", { name: enAi.approvalRow.more }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(await rendered.findByTestId("approval-project"));

    expect(await rendered.findByRole("alert")).toHaveTextContent(enAi.toasts.approvalRuleSaveFailed);
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(rendered.getByTestId("approval-strip")).toBeInTheDocument();
    fireEvent.click(rendered.getByTestId("approval-decline"));
    await expect(result).resolves.toEqual({ approved: false });
    await act(async () => finishRun(0, "Not changed"));
  });

});

describe("ChatCore streaming details", () => {
  type Handlers = Record<string, (...args: unknown[]) => unknown>;

  function handlersOf(index: number): Handlers {
    return mocks.runs[index].options.handlers as unknown as Handlers;
  }

  function savedReply() {
    return useChatsStore.getState().byId("chat-1")?.messages.at(-1);
  }

  function resolveRun(index: number, overrides: Record<string, unknown> = {}) {
    mocks.runs[index].resolve({
      text: "",
      usage: { input: 0, output: 0 },
      steps: 1,
      stopped_at_cap: false,
      error: null,
      ...overrides,
    } as never);
  }

  function liveReply() {
    return useChatsStore.getState().liveOrSaved("chat-1")?.at(-1);
  }

  function installManualFrames() {
    const callbacks: FrameRequestCallback[] = [];
    const requestFrame = vi.fn((callback: FrameRequestCallback) => callbacks.push(callback));
    const cancelFrame = vi.fn();
    const originalRequestFrame = globalThis.requestAnimationFrame;
    const originalCancelFrame = globalThis.cancelAnimationFrame;
    const setFrameFunctions = (request: unknown, cancel: unknown) => {
      for (const target of [globalThis, window]) {
        Object.defineProperties(target, {
          requestAnimationFrame: { configurable: true, value: request },
          cancelAnimationFrame: { configurable: true, value: cancel },
        });
      }
    };
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    setFrameFunctions(requestFrame, cancelFrame);
    return {
      flushFrame() {
        const scheduled = callbacks.splice(0);
        act(() => {
          for (const callback of scheduled) callback(0);
        });
      },
      restore() {
        Reflect.deleteProperty(document, "visibilityState");
        setFrameFunctions(originalRequestFrame, originalCancelFrame);
      },
    };
  }

  it("keeps reasoning and sub-agent progress in the saved reply", async () => {
    const rendered = await renderChat();
    submit(rendered, "Check the proof");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const handlers = handlersOf(0);

    act(() => {
      handlers.onReasoningStart();
      handlers.onReasoningStart();
    });
    await waitFor(() =>
      expect(useChatsStore.getState().liveOrSaved("chat-1")?.at(-1)?.reasoningBlocks).toHaveLength(1),
    );
    act(() => {
      handlers.onReasoningDelta("Check lemma 2");
    });
    await waitFor(() =>
      expect(useChatsStore.getState().liveOrSaved("chat-1")?.at(-1)?.reasoningBlocks?.[0]?.text).toBe(
        "Check lemma 2",
      ),
    );
    act(() => {
      handlers.onReasoningEnd();
      handlers.onReasoningEnd();
      handlers.onSubagentUpdate({ id: "s1", label: "Reader", state: "running", detail: "Reading", runtime: null });
      handlers.onSubagentUpdate({ id: "s1", label: "Reader", state: "done", detail: null, sessionId: "thread-9" });
      handlers.onSubagentUpdate({ id: "s2", label: "Checker", state: "running" });
      handlers.onUsage({ input: 1200, output: 340 });
      handlers.onText("The proof holds.");
    });
    await act(async () => resolveRun(0));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    const reply = savedReply();
    expect(reply?.content).toBe("The proof holds.");
    expect(reply?.reasoningBlocks).toEqual([
      expect.objectContaining({ text: "Check lemma 2", beforeTool: 0, ms: expect.any(Number) }),
    ]);
    expect(reply?.subagents).toEqual([
      expect.objectContaining({ id: "s1", state: "done", sessionId: "thread-9", detail: undefined }),
      expect.objectContaining({ id: "s2", state: "running" }),
    ]);

    expect(mocks.pickerModel?.usage?.snapshot.lastTurn).toMatchObject({ inputTokens: 1200, outputTokens: 340 });
  });

  it("keeps reasoning text that reaches the screen before its block opens", async () => {
    const frames = installManualFrames();
    const liveBlocks = () => liveReply()?.reasoningBlocks ?? [];

    try {
      const rendered = await renderChat();
      submit(rendered, "Check the proof");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      const handlers = handlersOf(0);

      act(() => {
        handlers.onReasoningStart();
        handlers.onReasoningDelta("Check lemma 2");
      });
      frames.flushFrame();
      await waitFor(() => expect(liveBlocks()).toHaveLength(1));

      await act(async () => {
        handlers.onReasoningEnd();
        await handlers.onToolCall({ id: "t1", name: "list_files", args: {} });
        handlers.onToolResult({ id: "t1", name: "list_files", output: { success: true } });
        handlers.onReasoningStart();
        handlers.onReasoningDelta("Then lemma 3");
      });
      frames.flushFrame();
      await waitFor(() => expect(liveBlocks()).toHaveLength(2));
      act(() => {
        handlers.onReasoningEnd();
      });
      await act(async () => resolveRun(0));
      await waitFor(() => expect(activeChatRun()).toBeNull());

      expect(savedReply()?.reasoningBlocks).toEqual([
        expect.objectContaining({ text: "Check lemma 2", beforeTool: 0, ms: expect.any(Number) }),
        expect.objectContaining({ text: "Then lemma 3", beforeTool: 1, ms: expect.any(Number) }),
      ]);
    } finally {
      frames.restore();
    }
  });

  it("keeps the reply and reasoning that stream in after a retry", async () => {
    const frames = installManualFrames();

    try {
      const rendered = await renderChat();
      submit(rendered, "Summarise the draft");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      const handlers = handlersOf(0);

      await act(async () => {
        handlers.onStep(0);
        handlers.onText("Checking the files. ");
        await handlers.onToolCall({ id: "t1", name: "list_files", args: {} });
        handlers.onToolResult({ id: "t1", name: "list_files", output: { success: true } });
        handlers.onStep(1);
      });
      frames.flushFrame();
      await waitFor(() => expect(liveReply()?.toolCalls?.[0]?.status).toBe("done"));

      act(() => {
        handlers.onRetry(1, 3);
        handlers.onReasoningStart();
        handlers.onReasoningDelta("Read the abstract");
        handlers.onReasoningEnd();
        handlers.onText("The draft argues for local-first tools.");
      });
      frames.flushFrame();
      await act(async () => resolveRun(0));
      await waitFor(() => expect(activeChatRun()).toBeNull());

      expect(savedReply()?.content).toBe(
        "Checking the files. The draft argues for local-first tools.",
      );
      expect(savedReply()?.reasoningBlocks).toEqual([
        expect.objectContaining({ text: "Read the abstract", beforeTool: 1, ms: expect.any(Number) }),
      ]);
    } finally {
      frames.restore();
    }
  });

  it("keeps the earlier steps' text when a retry follows a step start", async () => {
    const frames = installManualFrames();

    try {
      const rendered = await renderChat();
      submit(rendered, "Summarise the draft");
      await waitFor(() => expect(mocks.runs).toHaveLength(1));
      const handlers = handlersOf(0);

      act(() => {
        handlers.onStep(0);
        handlers.onText("First pass. ");
      });
      frames.flushFrame();
      act(() => {
        handlers.onStep(1);
        handlers.onRetry(1, 3);
        handlers.onText("Second pass.");
      });
      frames.flushFrame();
      await act(async () => resolveRun(0));
      await waitFor(() => expect(activeChatRun()).toBeNull());

      expect(savedReply()?.content).toBe("First pass. Second pass.");
    } finally {
      frames.restore();
    }
  });

  it("notes when a run reached the step safety limit", async () => {
    const rendered = await renderChat();
    submit(rendered, "Refactor every chapter");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    act(() => {
      handlersOf(0).onText("Halfway there.");
    });
    await act(async () => resolveRun(0, { stopped_at_cap: true, steps: 50 }));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(savedReply()?.content).toBe(
      "Halfway there.\n\n_Reached the step safety limit. You can continue by sending another message._",
    );
  });

  it("names the token limit when a run stopped on the turn's token budget", async () => {
    const rendered = await renderChat();
    submit(rendered, "Refactor every chapter");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    act(() => {
      handlersOf(0).onText("Halfway there.");
    });
    await act(async () => resolveRun(0, { stopped_at_cap: true, stop_reason: "token_budget", steps: 12 }));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(savedReply()?.content).toBe(
      "Halfway there.\n\n_Reached the token limit for this turn. Send another message to continue._",
    );
  });

  it("marks a reply stopped when the user cancels the run", async () => {
    mocks.runAgentHarness.mockImplementationOnce(
      (options: HarnessOptions & { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.onRequestId?.("request-stop");
          options.handlers.onStep?.(0);
          options.handlers.onText("Started.");
          options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    const rendered = await renderChat();
    submit(rendered, "Long task");
    await waitFor(() => expect(rendered.getByRole("button", { name: "Stop" })).toBeTruthy());

    fireEvent.click(rendered.getByRole("button", { name: "Stop" }));

    await waitFor(() => expect(activeChatRun()).toBeNull());
    await waitFor(() => expect(savedReply()?.content).toBe("Started.\n\n_Stopped._"));
  });

  it("explains a run that produced no output and one that failed", async () => {
    mocks.runAgentHarness.mockImplementationOnce(() =>
      Promise.reject(new Error("AI_NoOutputGeneratedError: NoOutputGenerated")),
    );
    const rendered = await renderChat();
    submit(rendered, "First");
    await waitFor(() => expect(savedReply()?.content).toBe(enAi.conversation.noOutput));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    mocks.runAgentHarness.mockImplementationOnce(() => Promise.reject(new Error("socket hang up")));
    submit(rendered, "Second");
    await waitFor(() => expect(savedReply()?.content).toContain("socket hang up"));
  });

  it("opens a file the assistant reads and refuses tools after the project changes", async () => {
    const rendered = await renderChat();
    submit(rendered, "Read the intro");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    const options = mocks.runs[0].options;

    await act(async () => {
      await options.handlers.onToolCall({ id: "r1", name: "read_file", args: { path: "chapters/intro.tex" } });
    });
    expect(useAssistantOutputsStore.getState().fileOpen).toMatchObject({ path: "chapters/intro.tex", reason: "read" });
    expect(options.guardToolCall?.({ id: "w1", name: "write_file", args: {} })).toBeNull();

    act(() => useFilesStore.setState({ projectId: "another-project" }));
    expect(options.guardToolCall?.({ id: "w2", name: "write_file", args: {} })).toContain(
      "The open project changed while this run was active.",
    );
  });

  it("warns once chat history can no longer be saved", async () => {
    const rendered = await renderChat();

    act(() => {
      window.dispatchEvent(new Event("oleafly:chats-quota-exceeded"));
    });

    expect(await rendered.findByText(enAi.provider.quotaWarning)).toBeTruthy();
  });

  it("offers a jump to the latest message after scrolling up a long conversation", async () => {
    seedCompletedChat();
    const rendered = await renderChat();
    await waitFor(() => expect(mocks.messageItemProps.length).toBeGreaterThan(0));
    const scroller = rendered.container.querySelector<HTMLElement>("[data-keep-scroll]");
    if (!scroller) throw new Error("message scroller missing");
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 3000 },
      clientHeight: { configurable: true, value: 500 },
      scrollTop: { configurable: true, writable: true, value: 100 },
    });
    expect(rendered.queryByRole("button", { name: enAi.conversation.scrollToEnd })).toBeNull();

    fireEvent.wheel(scroller, { deltaY: -120 });
    fireEvent.scroll(scroller);
    fireEvent.click(await rendered.findByRole("button", { name: enAi.conversation.scrollToEnd }));

    await waitFor(() => expect(rendered.queryByRole("button", { name: enAi.conversation.scrollToEnd })).toBeNull());
  });

});

describe("ChatCore provider setup", () => {
  it("marks a configuration it could not read", async () => {
    mocks.getConfig.mockRejectedValue(new Error("config unreadable"));
    chatQueryClient = createAppQueryClient();
    const rendered = render(createElement(QueryClientProvider, { client: chatQueryClient }, createElement(ChatCore)));

    await waitFor(() =>
      expect(rendered.container.querySelector('[data-tour="ai-assistant"]')).toHaveAttribute(
        "data-tour-config-error",
        "true",
      ),
    );
  });

  it("opens the assistant settings from the connect prompt and its local-model link", async () => {
    mocks.getConfig.mockResolvedValue({ ai_provider: "openai", ai_model: "gpt-4o", ai_api_key: "", ai_keys: {} });
    chatQueryClient = createAppQueryClient();
    const rendered = render(createElement(QueryClientProvider, { client: chatQueryClient }, createElement(ChatCore)));

    fireEvent.click(await rendered.findByRole("button", { name: new RegExp(enAi.provider.connectButton) }));
    expect(useSettingsStore.getState()).toMatchObject({ settingsOpen: true, settingsInitialSection: "ai" });

    act(() => useSettingsStore.setState({ settingsOpen: false, settingsInitialSection: "general" }));
    fireEvent.click(rendered.getByRole("button", { name: enAi.provider.runLocal }));
    expect(useSettingsStore.getState()).toMatchObject({ settingsOpen: true, settingsInitialSection: "ai" });
  });
});

describe("ChatCore conversation navigation", () => {
  function seedEarlierChat() {
    useChatsStore.setState((state) => ({
      chats: [
        ...state.chats,
        {
          id: "chat-2",
          projectId: state.projectId as string,
          title: "Earlier review",
          createdAt: 1,
          updatedAt: 2,
          messages: [
            { id: "u2", role: "user", content: "Review section 2" },
            { id: "a2", role: "assistant", content: "Section 2 reads well." },
          ],
          headOid: null,
        },
      ],
    }));
  }

  it("opens an earlier chat from the recent list", async () => {
    seedEarlierChat();
    const rendered = await renderChat();
    fireEvent.click(rendered.getByRole("button", { name: new RegExp(enAi.home.recentChats, "i") }));

    fireEvent.click(rendered.getByRole("button", { name: /^Earlier review/ }));

    expect(useChatsStore.getState().activeId).toBe("chat-2");
    await waitFor(() => expect(rendered.queryByTestId("assistant-home-shelf")).toBeNull());
  });

  it("opens, uses and closes the chat history", async () => {
    seedEarlierChat();
    const rendered = await renderChat();

    await openHistory(rendered);
    act(() => mocks.historyProps?.onClose());
    expect(mocks.historyProps?.open).toBe(false);

    fireEvent.click(rendered.getByRole("button", { name: new RegExp(enAi.home.recentChats, "i") }));
    fireEvent.click(rendered.getByText(/history/i, { selector: "button" }));
    expect(mocks.historyProps?.open).toBe(true);
    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-2")));
    expect(useChatsStore.getState().activeId).toBe("chat-2");
    expect(mocks.historyProps?.open).toBe(false);

    act(() => mocks.historyProps?.onDelete("chat-2"));
    expect(useChatsStore.getState().byId("chat-2")).toBeUndefined();
    expect(useChatsStore.getState().activeId).not.toBe("chat-2");
  });

  it("deletes a chat that is not open without leaving the current one", async () => {
    seedEarlierChat();
    const rendered = await renderChat();

    await openHistory(rendered);
    act(() => mocks.historyProps?.onDelete("chat-2"));

    expect(useChatsStore.getState().activeId).toBe("chat-1");
  });

  it("keeps the open chat while a run streams", async () => {
    seedEarlierChat();
    const rendered = await renderChat();
    submit(rendered, "Keep going");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    await openHistory(rendered);
    act(() => mocks.historyProps?.onOpen(useChatsStore.getState().byId("chat-2")));

    expect(useChatsStore.getState().activeId).toBe("chat-1");
    await act(async () => finishRun(0, "Done"));
  });
});

describe("ChatCore composer shortcuts", () => {
  it("inserts the picked file mention where the user is typing", async () => {
    useFilesStore.setState({
      tree: [
        { path: "sections", is_dir: true },
        { path: "sections/intro.tex", is_dir: false },
      ],
    });
    const rendered = await renderChat();
    const textarea = rendered.getByTestId("ai-composer-input") as HTMLTextAreaElement;

    changeComposer("Summarise @intr");
    fireEvent.click(await rendered.findByRole("option", { name: /intro\.tex/ }));

    expect(textarea.value).toBe("Summarise @sections/intro.tex ");
    expect(rendered.queryByRole("listbox")).toBeNull();
  });

  it("closes the mention menu on Escape without inserting anything", async () => {
    useFilesStore.setState({ tree: [{ path: "main.tex", is_dir: false }] });
    const rendered = await renderChat();
    const textarea = rendered.getByTestId("ai-composer-input") as HTMLTextAreaElement;

    changeComposer("See @mai");
    await rendered.findByRole("listbox");
    pressComposerKey("Escape");

    await waitFor(() => expect(rendered.queryByRole("listbox")).toBeNull());
    expect(textarea.value).toBe("See @mai");
  });

  it("starts a skill command from a home card", async () => {
    mocks.skillEntries.push(
      skillEntry({ id: "proofread", name: "Proofread", enabled: true, projectEnabled: true }),
    );
    const rendered = await renderChat();

    fireEvent.click(await rendered.findByTestId("assistant-home-card-proofread"));

    expect((rendered.getByTestId("ai-composer-input") as HTMLTextAreaElement).value).toBe(
      "/proofread ",
    );
  });

  it("puts a home card's skill command before what the user typed", async () => {
    mocks.skillEntries.push(
      skillEntry({ id: "proofread", name: "Proofread", enabled: true, projectEnabled: true }),
    );
    const rendered = await renderChat();
    changeComposer("the abstract, please keep it short");

    fireEvent.click(await rendered.findByTestId("assistant-home-card-proofread"));

    expect((rendered.getByTestId("ai-composer-input") as HTMLTextAreaElement).value).toBe(
      "/proofread the abstract, please keep it short",
    );
  });

  it("fills the composer from a prompt shortcut and sends with the button", async () => {
    const rendered = await renderChat();

    changeComposer("/fix gram");
    fireEvent.click(await rendered.findByRole("option", { name: new RegExp(enAi.shortcuts.fixGrammar.label) }));
    const textarea = rendered.getByTestId("ai-composer-input") as HTMLTextAreaElement;
    expect(textarea.value).toBe("Fix grammar and punctuation issues in the current document.");

    fireEvent.click(rendered.getByRole("button", { name: enAi.composer.send }));
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    expect(plainTranscript(mocks.runs[0].options.messages).at(-1)).toMatchObject({ role: "user", content: "Fix grammar and punctuation issues in the current document." });
    await act(async () => finishRun(0, "Done"));
  });

  it("switches the model for this chat from the model picker", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key", anthropic: "anthropic-key" },
      ai_provider_models: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    const rendered = await renderChat();

    act(() => mocks.modelSelectorProps?.onChange?.("anthropic", "claude-sonnet-4-5"));
    expect(mocks.modelSelectorProps?.modelId).toBe("claude-sonnet-4-5");
    submit(rendered, "Use the other model");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));

    expect(mocks.runs[0].options as unknown as { providerOverride: unknown }).toMatchObject({
      providerOverride: { provider_id: "anthropic", model_id: "claude-sonnet-4-5" },
    });
    await act(async () => finishRun(0, "Done"));
  });

  it("drops an attachment the user removes before sending", async () => {
    const rendered = await renderChat();
    await attachTextFile(rendered, "notes.txt", "draft notes");

    fireEvent.click(rendered.getByRole("button", { name: "Remove attachment notes.txt" }));

    expect(rendered.queryByText("notes.txt")).toBeNull();
  });

  it("clears the active persona from the picker", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [{ id: "writer", name: "Writer", color: "ocean", prompt: "Write." }],
    });
    await renderChat();
    await waitFor(() => expect(personaPicker()).toBeTruthy());
    await pickPersona("ai-persona-Writer");
    await waitFor(() => expect(personaPicker()).toHaveTextContent("Writer"));

    await pickPersona("ai-persona-none");
    await waitFor(() => expect(personaPicker()).toHaveTextContent(enAi.composer.persona));
    expect(personaPicker()).toHaveAccessibleName(
      enAi.composer.personaAriaLabel.replace("{{name}}", enAi.composer.personaNone),
    );
  });

  it("leaves Persona out of the row until a persona exists", async () => {
    const rendered = await renderChat();
    expect(rendered.getByTestId("ai-plan-mode")).toBeTruthy();
    expect(rendered.queryByTestId("ai-persona-picker")).toBeNull();
  });

});


describe("ChatCore turn snapshot failures", () => {
  it("marks the turn without Revert when the before-turn copy fails", async () => {
    const failure = new Error("snapshot store unavailable");
    mocks.agentTurnBegin.mockRejectedValue(failure);
    const rendered = await renderChat();

    submit(rendered, "Rewrite the abstract");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Rewritten."));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    expect(mocks.logError).toHaveBeenCalledWith("agent turn begin", failure);
    await waitFor(() =>
      expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.turnChanges).toMatchObject({
        snapshotId: null,
        unavailable: "error",
      }),
    );
    expect(mocks.agentTurnFinish).not.toHaveBeenCalled();
  });

  it("keeps the reason the project could not be copied", async () => {
    mocks.agentTurnBegin.mockResolvedValue({ snapshotId: null, unavailable: "too_large" });
    const rendered = await renderChat();

    submit(rendered, "Rewrite the abstract");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Rewritten."));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    await waitFor(() =>
      expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.turnChanges).toMatchObject({
        unavailable: "too_large",
      }),
    );
  });

  it("marks the turn without Revert when the after-turn comparison fails", async () => {
    const failure = new Error("compare failed");
    mocks.agentTurnFinish.mockRejectedValue(failure);
    const rendered = await renderChat();

    submit(rendered, "Rewrite the abstract");
    await waitFor(() => expect(mocks.runs).toHaveLength(1));
    await act(async () => finishRun(0, "Rewritten."));
    await waitFor(() => expect(activeChatRun()).toBeNull());

    await waitFor(() => expect(mocks.logError).toHaveBeenCalledWith("agent turn finish", failure));
    await waitFor(() =>
      expect(useChatsStore.getState().byId("chat-1")?.messages.at(-1)?.turnChanges).toMatchObject({
        unavailable: "error",
      }),
    );
  });
});

describe("ChatCore checkpoints of older chats", () => {
  const edit = (id: string, extra: object = {}) => [{ id, name: "write_file", status: "done" as const, ...extra }];

  function seedCheckpoints() {
    const messages: ChatMessage[] = [
      { id: "u1", role: "user", content: "Rename the intro" },
      { id: "a1", role: "assistant", content: "Renamed it.", checkpointOid: "cp-1", toolCalls: edit("t1") },
      { id: "u2", role: "user", content: "Rename the outro" },
      { id: "a2", role: "assistant", content: "Renamed that too.", checkpointOid: "cp-2", toolCalls: edit("t2") },
      { id: "u3", role: "user", content: "And the title" },
      { id: "a3", role: "assistant", content: "You declined.", checkpointOid: "cp-3", toolCalls: edit("t3", { approval: "rejected" }) },
    ];
    useChatsStore.setState((state) => ({
      chats: state.chats.map((chat) => (chat.id === "chat-1" ? { ...chat, messages } : chat)),
    }));
  }

  async function withRestore(restoreFromGit: (projectId: string, oid: string) => Promise<void>, check: () => Promise<void>) {
    const original = useFilesStore.getState().restoreFromGit;
    useFilesStore.setState({ restoreFromGit });
    seedCheckpoints();
    try {
      await check();
    } finally {
      useFilesStore.setState({ restoreFromGit: original });
    }
  }

  it("asks before rolling back past later responses and restores only on yes", async () => {
    const projectId = useFilesStore.getState().projectId;
    const restoreFromGit = vi.fn(async (_projectId: string, _oid: string) => {});
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await withRestore(restoreFromGit, async () => {
      const rendered = await renderChat();
      const buttons = await rendered.findAllByTestId("ai-restore-checkpoint");
      expect(buttons.map((button) => button.textContent)).toEqual([enAi.conversation.restoreCheckpoint, enAi.conversation.restoreCheckpoint]);

      fireEvent.click(buttons[0]);
      await waitFor(() => expect(confirm).toHaveBeenCalledWith(enAi.conversation.restoreConfirm));
      expect(restoreFromGit).not.toHaveBeenCalled();

      fireEvent.click(buttons[0]);
      await waitFor(() => expect(restoreFromGit).toHaveBeenCalledExactlyOnceWith(projectId, "cp-1"));
      expect(await rendered.findByText(enAi.conversation.checkpointRestored)).toBeInTheDocument();
      expect(
        useChatsStore.getState().byId("chat-1")?.messages.filter((message) => message.checkpointRestored).map((message) => message.id),
      ).toEqual(["a1"]);
    });
    confirm.mockRestore();
  });

  it("reports a restore that fails and keeps the restore button", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await withRestore(() => Promise.reject(new Error("dirty tree")), async () => {
      const rendered = await renderChat();
      const buttons = await rendered.findAllByTestId("ai-restore-checkpoint");
      fireEvent.click(buttons[1]);
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(expect.stringContaining("dirty tree")));
      await waitFor(() => expect(rendered.getAllByTestId("ai-restore-checkpoint")[1]).toBeEnabled());
    });
    confirm.mockRestore();
  });
});

describe("ChatCore model checks", () => {
  it("says when a model re-check could not run", async () => {
    mocks.getConfig.mockResolvedValue({
      ai_provider: "openai",
      ai_model: "gpt-4o",
      ai_api_key: "test-key",
      ai_keys: { openai: "test-key" },
      ai_provider_models: {
        openai: [{ id: "gpt-4o", name: "GPT-4o", enabled: true, source: "fetched", trust: "untested" }],
      },
      ai_model_probes: {
        "openai/gpt-4o": { verdict: "blocked", reason: "No tool call came back.", probedAt: 5 },
      },
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    const rendered = await renderChat();
    submit(rendered, "Hello");
    await waitFor(() => expect(rendered.getByTestId("ai-model-recheck")).toBeTruthy());

    mocks.agentProbeModel.mockRejectedValueOnce(new Error("[network] connection refused"));
    fireEvent.click(rendered.getByTestId("ai-model-recheck"));
    await waitFor(() =>
      expect(rendered.getByTestId("ai-model-notice")).toHaveTextContent("Could not check this model. connection refused"),
    );
    expect(within(rendered.getByTestId("ai-model-notice")).getByRole("alert")).toBeInTheDocument();
  });

  it("lists the models a running Ollama server reports", async () => {
    mocks.listOllamaModels.mockResolvedValue(["llama3.2", "qwen3"]);
    mocks.getConfig.mockResolvedValue({
      ai_provider: "ollama",
      ai_model: "llama3.2",
      ai_api_key: "",
      ai_keys: { ollama: "http://127.0.0.1:11434" },
      ai_provider_models: {},
      ai_custom_providers: [],
      ai_system_prompt: "",
      ai_personas: [],
    });
    await renderChat();

    await waitFor(() => {
      const groups = (mocks.modelSelectorProps as unknown as { groups: Array<{ id: string; models: Array<{ id: string }> }> }).groups;
      expect(groups.find((group) => group.id === "ollama")?.models.map((model) => model.id)).toEqual(["llama3.2", "qwen3"]);
    });
    expect(mocks.listOllamaModels).toHaveBeenCalledWith("http://127.0.0.1:11434");
  });
});

