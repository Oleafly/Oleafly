import { describe, expect, it } from "vitest";
import {
  AI_SETTINGS_TABS,
  aiAgentsTarget,
  aiSettingsDestination,
  DESKTOP_APPS_TARGET,
  SAVED_INSTRUCTIONS_TARGET,
} from "./ai-settings-navigation";

describe("AI settings navigation", () => {
  it("routes approval links to the project rules on the Providers tab", () => {
    expect(aiSettingsDestination("ai-approvals")).toEqual({
      tab: "providers",
      elementId: "ai-project-approvals",
    });
  });

  it("keeps the existing persona deep link and ignores unrelated targets", () => {
    expect(aiSettingsDestination("ai-personas")).toEqual({ tab: "personas" });
    expect(aiSettingsDestination("editor-fonts")).toBeNull();
  });

  it("opens the Instructions tab at the saved instructions", () => {
    expect(aiSettingsDestination(SAVED_INSTRUCTIONS_TARGET)).toEqual({
      tab: "instructions",
      elementId: "ai-saved-instructions",
    });
  });

  it("routes skill recording links to the Skills preview", () => {
    expect(aiSettingsDestination("ai-skills")).toEqual({ tab: "skills" });
  });

  it("routes assistant MCP links to the MCP tab", () => {
    expect(aiSettingsDestination("ai-mcp")).toEqual({ tab: "mcp" });
  });

  it("opens the Tools tab from the ai-tools link", () => {
    expect(aiSettingsDestination("ai-tools")).toEqual({ tab: "tools" });
  });

  it("opens the Computer Use tab, which sits after Tools", () => {
    expect(aiSettingsDestination(DESKTOP_APPS_TARGET)).toEqual({ tab: "desktop-apps" });
    expect(AI_SETTINGS_TABS.indexOf("desktop-apps")).toBe(AI_SETTINGS_TABS.indexOf("tools") + 1);
  });

  it("opens the agents tab on one agent's card for a per-agent link", () => {
    expect(aiSettingsDestination("ai-agents")).toEqual({ tab: "agents" });
    expect(aiSettingsDestination("ai-agents:pi")).toEqual({ tab: "agents", agentId: "pi" });
    expect(aiSettingsDestination("ai-agents:")).toEqual({ tab: "agents" });
    expect(aiSettingsDestination(aiAgentsTarget("claude"))).toEqual({ tab: "agents", agentId: "claude" });
    expect(aiAgentsTarget()).toBe("ai-agents");
  });
});
