import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tauri", () => ({ gitIsInitialized: vi.fn(async () => false) }));

import { acpWarmStep, type AcpWarmInput } from "./acp-panel-effects";
import { agent, session } from "./tests/ui-fixtures";

const base: AcpWarmInput = {
  open: true,
  visible: true,
  agent: agent(),
  active: undefined,
  warmIn: undefined,
  workspace: "paper",
  failed: false,
};

describe("when a tab starts its CLI agent's session", () => {
  it("starts one for a shown tab with no conversation and a ready agent", () => {
    expect(acpWarmStep(base)).toBe("start");
  });

  it("waits while the tab is hidden, holds a conversation, the agent needs setup, or a start already failed", () => {
    expect(acpWarmStep({ ...base, visible: false })).toBe("keep");
    expect(acpWarmStep({ ...base, open: false })).toBe("keep");
    expect(acpWarmStep({ ...base, agent: undefined })).toBe("keep");
    expect(acpWarmStep({ ...base, agent: agent("fixture", { installed: false, canInstall: false }) })).toBe("keep");
    expect(acpWarmStep({ ...base, failed: true })).toBe("keep");
  });

  it("keeps a started session while the tab still wants it, hidden or not", () => {
    const warm = { ...base, active: session("w"), warmIn: "paper" };
    expect(acpWarmStep(warm)).toBe("keep");
    expect(acpWarmStep({ ...warm, visible: false })).toBe("keep");
    expect(acpWarmStep({ ...warm, active: session("w", { status: "auth_required" }) })).toBe("keep");
  });

  it("stops a started session the tab no longer uses", () => {
    const warm = { ...base, active: session("w"), warmIn: "paper" };
    expect(acpWarmStep({ ...warm, open: false })).toBe("stop");
    expect(acpWarmStep({ ...warm, agent: agent("other") })).toBe("stop");
    expect(acpWarmStep({ ...warm, workspace: "paper~tree" })).toBe("stop");
    for (const status of ["failed", "disconnected", "cancelled"] as const) {
      expect(acpWarmStep({ ...warm, active: session("w", { status }) })).toBe("stop");
    }
  });

  it("never touches a conversation the tab already has", () => {
    expect(acpWarmStep({ ...base, active: session("real") })).toBe("keep");
    expect(acpWarmStep({ ...base, active: session("real", { agentId: "other", status: "failed" }), open: false })).toBe("keep");
  });
});
