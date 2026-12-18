export const AI_SETTINGS_TABS = [
  "providers",
  "agents",
  "instructions",
  "personas",
  "skills",
  "mcp",
  "tools",
  "desktop-apps",
  "dictation",
] as const;

type AiSettingsTab = (typeof AI_SETTINGS_TABS)[number];

export interface AiSettingsDestination {
  tab: AiSettingsTab;
  elementId?: string;
  agentId?: string;
}

const AGENT_TARGET_PREFIX = "ai-agents:";

export const SAVED_INSTRUCTIONS_TARGET = "ai-saved-instructions";

export const DESKTOP_APPS_TARGET = "ai-desktop-apps";

export function aiAgentsTarget(agentId?: string | null): string {
  return agentId ? `${AGENT_TARGET_PREFIX}${agentId}` : "ai-agents";
}

export function aiSettingsDestination(
  scrollTarget: string | null,
): AiSettingsDestination | null {
  if (scrollTarget === "ai-personas") return { tab: "personas" };
  if (scrollTarget === "ai-agents") return { tab: "agents" };
  if (scrollTarget?.startsWith(AGENT_TARGET_PREFIX)) {
    const agentId = scrollTarget.slice(AGENT_TARGET_PREFIX.length);
    return agentId ? { tab: "agents", agentId } : { tab: "agents" };
  }
  if (scrollTarget === "ai-skills") return { tab: "skills" };
  if (scrollTarget === "ai-mcp") return { tab: "mcp" };
  if (scrollTarget === "ai-tools") return { tab: "tools" };
  if (scrollTarget === DESKTOP_APPS_TARGET) return { tab: "desktop-apps" };
  if (scrollTarget === "ai-dictation") return { tab: "dictation" };
  if (scrollTarget === SAVED_INSTRUCTIONS_TARGET) {
    return { tab: "instructions", elementId: SAVED_INSTRUCTIONS_TARGET };
  }
  if (scrollTarget === "ai-approvals") {
    return { tab: "providers", elementId: "ai-project-approvals" };
  }
  return null;
}
