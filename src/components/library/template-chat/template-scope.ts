import type { ReactNode } from "react";
import type { AiToolsetContribution } from "@oleafly/registry";
import type {
  AssistantScopeComposer,
  AssistantScopeFeatures,
  AssistantScopeLayout,
  AssistantScopeValue,
  AssistantTurnActions,
} from "@/components/ai/assistant-scope";
import { resolveAvailableTools } from "@/lib/ai-tool-availability";
import { createProjectToolsHost } from "@/lib/ai-tools";
import { createResearchWorkspaceTools } from "@/lib/research-workspace-tools";
import type { DocumentEngineDescriptor } from "@/lib/tauri";
import type { ChatMessage } from "@/store/chats";
import { templatePrompt } from "./template-prompt";
import { templateScopeKey } from "./template-session";
import { createTemplateTools, TEMPLATE_TOOL_NAMES, type TemplateToolHost } from "./template-tools";

export const TEMPLATE_FEATURES: AssistantScopeFeatures = {
  checkpoints: false,
  turnChanges: false,
  outputs: false,
  handoff: false,
  figures: false,
  promptShortcuts: false,
  homeSuggestions: false,
};

export const TEMPLATE_ENGINE: DocumentEngineDescriptor = {
  id: "unknown",
  label: "Template",
  source_format: "unknown",
  main_document: "main.tex",
  source_extensions: [],
  allow_shell_escape: false,
  capabilities: {
    produces_pdf: false,
    supports_synctex: false,
    supports_offline: true,
    supports_isolated_compile: false,
    formatting_profile: "none",
    source_preflight_profile: "none",
    features: [],
    conversion_exports: [],
    template_kinds: [],
    compiler_prerequisite: null,
  },
};

const SKILL_TOOLS: readonly string[] = ["load_skill", "read_skill_file"];
const NO_TREE: readonly never[] = [];
const UNAVAILABLE = "This chat builds a template. It has no project, so use set_template instead.";

function noRun() {
  return { confirm: () => Promise.resolve(false), onImage: () => {}, runId: () => null };
}

export function otherToolNames(toolsets: readonly AiToolsetContribution[], projectId: string): string[] {
  const own = new Set(TEMPLATE_TOOL_NAMES);
  const resolved = resolveAvailableTools({
    toolsets,
    mode: "chat",
    createOpts: noRun(),
    additions: [{ id: "research-workspace", source: { kind: "project" }, tools: createResearchWorkspaceTools(projectId) }],
  });
  return [...Object.keys(resolved.tools), ...SKILL_TOOLS].filter((name) => !own.has(name));
}

export interface TemplateScopeOptions {
  readonly session: string;
  readonly projectId: string;
  readonly excluded: readonly string[];
  readonly host: TemplateToolHost;
  readonly context: () => string;
  readonly composer: AssistantScopeComposer;
  readonly layout: AssistantScopeLayout;
  readonly turnExtras: (message: ChatMessage, actions: AssistantTurnActions) => ReactNode;
}

export function createTemplateScope(options: TemplateScopeOptions): AssistantScopeValue {
  const key = templateScopeKey(options.session);
  const { projectId } = options;
  return {
    key,
    kind: "template",
    projectId,
    storageKey: key,
    projectName: null,
    projectKind: null,
    engine: TEMPLATE_ENGINE,
    engineLoaded: true,
    tree: NO_TREE,
    currentProjectId: () => projectId,
    currentTree: () => NO_TREE,
    mainDoc: () => TEMPLATE_ENGINE.main_document,
    cachedContent: () => undefined,
    toolHost: createProjectToolsHost({ projectId: () => projectId, scope: key, unavailable: UNAVAILABLE }),
    toolAdditions: () => [createTemplateTools(options.host)],
    excludedNames: options.excluded,
    contextBlock: () => Promise.resolve(options.context()),
    networkNeedsApproval: true,
    systemPrompt: templatePrompt,
    setRuntime: () => {},
    features: TEMPLATE_FEATURES,
    composer: options.composer,
    layout: options.layout,
    renderTurnExtras: options.turnExtras,
  };
}
