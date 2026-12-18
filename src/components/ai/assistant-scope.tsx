import { type AssistantScopeModelMemory, workspaceSessionMemory } from "./scope-model-memory";
import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
  type RefObject,
  type UIEventHandler,
} from "react";
import type { AiToolsHost } from "@oleafly/ai-tools";
import type { AssistantHeaderModel } from "@/components/ai/assistant-contracts";
import type { AttachedNoticeItem, NoticeBannerItem } from "@/components/ui/attached-notice";
import type { ComposerCommand } from "@/components/ai/composer-command-registry";
import type { ChatComposerHandle, MentionItem } from "@/components/ai/composer/ChatComposer";
import type { WorkspaceMenuProps } from "@/components/ai/composer/WorkspaceMenu";
import type { ConfirmFn } from "@/lib/ai-tools";
import type { MentionAttachment } from "@/lib/chat-attachments";
import type { RuntimeToolset } from "@/lib/ai-tool-availability";
import type { DocumentEngineDescriptor, FileEntry } from "@/lib/tauri";
import { useChatsStore, type ChatMessage } from "@/store/chats";
import { activeChatRun, subscribeChatRun, WORKSPACE_ASSISTANT_SCOPE } from "@/components/ai/chat-run-registry";
import { useAgentMemoryStore } from "@/store/agent-memory";
import { useAgentTodoStore } from "@/store/agent-todos";
import { useAssistantRuntimeStore, type AssistantRuntime } from "@/store/assistant-runtime";
import { useFilesStore } from "@/store/files";

export { WORKSPACE_ASSISTANT_SCOPE } from "@/components/ai/chat-run-registry";

export interface AssistantScopeRun {
  projectId: string;
  confirm: ConfirmFn;
  onImage: (dataUrl: string) => void;
  runId: () => string | null;
  isActive: () => boolean;
}

export interface AssistantScopePrompt {
  tools: readonly string[];
  context: string;
  goalLine: string;
  custom: string;
}

export interface AssistantScopeToolCall {
  name: string;
  args: unknown;
}

export interface AssistantTurnActions {
  send: (text: string) => void;
  latest: boolean;
}

export interface AssistantScopeFeatures {
  checkpoints: boolean;
  turnChanges: boolean;
  outputs: boolean;
  handoff: boolean;
  figures: boolean;
  promptShortcuts: boolean;
  homeSuggestions: boolean;
}

export interface AssistantScopeComposer {
  handle?: RefObject<ChatComposerHandle | null>;
  placeholder?: string;
  slashCommands?: (send: (text: string) => void) => ComposerCommand[];
  acpSlot?: string;
  cornerAction?: ReactNode;
  cardWrapper?: (card: ReactNode) => ReactNode;
}

export interface AssistantScopeMentions {
  items: (query: string) => MentionItem[];
  paths: readonly string[];
  attachments: (text: string) => Promise<MentionAttachment[]>;
}

export interface AssistantScopeLayout {
  render: (parts: AssistantLayoutParts) => ReactNode;
}

export interface AssistantScopeConversation {
  chatId: string | null;
  onChange: (chatId: string | null) => boolean;
  onProvider: (providerId: string) => void;
}

export interface AssistantScopeWork {
  projectId: string | null;
  prepare: (title: string | null, fresh?: boolean) => Promise<string | null>;
  hold: () => () => void;
  menu?: WorkspaceMenuProps;
  notice: AttachedNoticeItem | null;
}

type AssistantPhase = "idle" | "starting" | "working" | "stopping";

export interface AssistantLayoutParts {
  working: boolean;
  hasMessages: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScroll: UIEventHandler<HTMLDivElement>;
  composer: ReactNode;
  dialogs: ReactNode;
  newChat: () => void;
  openHistory: () => void;
  stop: () => void;
  chatCount: number;
  setup: ReactNode | null;
  runtime: AssistantRuntime;
  phase: AssistantPhase;
  label: string;
  header: AssistantHeaderModel;
  agentLabel?: string;
  agentLogo?: ReactNode;
  homeLead?: ReactNode;
  home?: ReactNode;
  timeline?: ReactNode;
  banners?: readonly NoticeBannerItem[];
  notices?: readonly AttachedNoticeItem[];
  queue?: ReactNode;
  status?: ReactNode;
  overlays?: ReactNode;
  scrollToEnd?: ReactNode;
  stack?: ReactNode;
}

export interface AssistantScopeValue {
  key: string;
  kind: "workspace" | "note" | "template";
  projectId: string | null;
  storageKey?: string;
  draftId?: string;
  planKey?: string;
  conversation?: AssistantScopeConversation;
  work?: AssistantScopeWork;
  projectName: string | null;
  projectKind: string | null;
  engine: DocumentEngineDescriptor;
  engineLoaded: boolean;
  tree: readonly FileEntry[];
  currentProjectId: () => string | null;
  currentTree: () => readonly FileEntry[];
  mainDoc: () => string;
  cachedContent: (path: string) => string | undefined;
  toolHost?: AiToolsHost;
  toolAdditions?: (run: AssistantScopeRun) => RuntimeToolset[];
  excludedNames: readonly string[];
  contextBlock?: (query: string) => Promise<string>;
  networkNeedsApproval?: boolean;
  systemPrompt?: (input: AssistantScopePrompt) => string;
  guardToolCall?: (call: AssistantScopeToolCall) => string | null;
  setRuntime: (runtime: AssistantRuntime) => void;
  features: AssistantScopeFeatures;
  composer?: AssistantScopeComposer;
  mentions?: AssistantScopeMentions;
  layout?: AssistantScopeLayout;
  modelMemory?: AssistantScopeModelMemory;
  renderTurnExtras?: (msg: ChatMessage, actions: AssistantTurnActions) => ReactNode;
}

export const WORKSPACE_FEATURES: AssistantScopeFeatures = {
  checkpoints: true,
  turnChanges: true,
  outputs: true,
  handoff: true,
  figures: true,
  promptShortcuts: true,
  homeSuggestions: true,
};

const NO_EXCLUDED_NAMES: readonly string[] = [];

const AssistantScopeContext = createContext<AssistantScopeValue | null>(null);

export function AssistantScopeProvider({
  value,
  children,
}: Readonly<{ value: AssistantScopeValue; children: ReactNode }>) {
  return <AssistantScopeContext.Provider value={value}>{children}</AssistantScopeContext.Provider>;
}

export function useProvidedAssistantScope(): AssistantScopeValue | null {
  return useContext(AssistantScopeContext);
}

const heldScopes = new Map<string, number>();

function forgetAssistantScope(scope: string): void {
  useChatsStore.getState().forgetScope(scope);
  useAgentTodoStore.getState().forgetScope(scope);
  useAgentMemoryStore.getState().forgetScope(scope);
}

export function assistantScopeHeld(scope: string): boolean {
  return heldScopes.has(scope);
}

export function holdAssistantScope(scope: string): () => void {
  heldScopes.set(scope, (heldScopes.get(scope) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (heldScopes.get(scope) ?? 1) - 1;
    if (left > 0) {
      heldScopes.set(scope, left);
      return;
    }
    heldScopes.delete(scope);
    const run = activeChatRun(scope);
    if (!run) {
      forgetAssistantScope(scope);
      return;
    }
    run.pendingApproval?.resolve(false);
    run.controller.abort();
    const stop = subscribeChatRun(() => {
      if (activeChatRun(scope)) return;
      stop();
      if (!heldScopes.has(scope)) forgetAssistantScope(scope);
    });
  };
}

function workspaceMainDoc(): string {
  const files = useFilesStore.getState();
  return files.mainDoc || files.engine.main_document || "main.tex";
}

function workspaceProjectId(): string | null {
  return useFilesStore.getState().projectId;
}

function workspaceTree(): readonly FileEntry[] {
  return useFilesStore.getState().tree;
}

function workspaceCachedContent(path: string): string | undefined {
  return useFilesStore.getState().files[path]?.content;
}

function setWorkspaceRuntime(runtime: AssistantRuntime): void {
  useAssistantRuntimeStore.getState().setRuntime(runtime);
}

export function useWorkspaceAssistantScope(): AssistantScopeValue {
  const projectId = useFilesStore((s) => s.projectId);
  const projectName = useFilesStore((s) => s.projectName);
  const engine = useFilesStore((s) => s.engine);
  const engineLoaded = useFilesStore((s) => s.engineLoaded);
  const projectKind = useFilesStore((s) => s.projectKind);
  const tree = useFilesStore((s) => s.tree);
  return useMemo(
    () => ({
      key: WORKSPACE_ASSISTANT_SCOPE,
      kind: "workspace" as const,
      projectId,
      projectName,
      projectKind,
      engine,
      engineLoaded,
      tree,
      currentProjectId: workspaceProjectId,
      currentTree: workspaceTree,
      mainDoc: workspaceMainDoc,
      cachedContent: workspaceCachedContent,
      excludedNames: NO_EXCLUDED_NAMES,
      setRuntime: setWorkspaceRuntime,
      features: WORKSPACE_FEATURES,
      modelMemory: workspaceSessionMemory,
    }),
    [engine, engineLoaded, projectId, projectKind, projectName, tree],
  );
}
