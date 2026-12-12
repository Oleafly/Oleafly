// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

vi.mock("@/lib/tauri", () => ({ gitIsInitialized: vi.fn(async () => false) }));

import type { AcpSession } from "@/lib/acp";
import { useAcpSessionsStore } from "@/store/acp-sessions";
import { useAgentHandoffStore } from "@/store/agent-handoff";
import { useComposerDrafts } from "@/store/composer-drafts";
import { acpDraftId } from "./AcpComposer";
import { acpWarmStep, useAcpHandoff, type AcpWarmInput } from "./acp-panel-effects";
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

describe("a prompt handed to the CLI agent from elsewhere in the app", () => {
  const original = useAcpSessionsStore.getState();

  afterEach(() => {
    useAcpSessionsStore.setState({ enqueue: original.enqueue, sendPrompt: original.sendPrompt });
    useComposerDrafts.setState({ drafts: {} });
  });

  function handOff(active: AcpSession | undefined) {
    useAgentHandoffStore.setState({ pendingPrompt: "Tighten the introduction", autoSend: true, pendingContext: [], pendingImages: [], pendingChatId: null, target: "acp" });
    const startWithDraft = vi.fn();
    const onError = vi.fn();
    renderHook(() => useAcpHandoff({
      enabled: true, slot: "paper", agentId: "fixture", selectedAgent: agent(), session: active, unstarted: false,
      focusComposer: vi.fn(), startWithDraft, onError,
    }));
    return { startWithDraft, onError };
  }

  it("starts a conversation with it when the tab has none", () => {
    const { startWithDraft } = handOff(undefined);
    expect(startWithDraft).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "Tighten the introduction" }));
  });

  it("queues it behind a turn that is still running", () => {
    const enqueue = vi.fn();
    useAcpSessionsStore.setState({ enqueue });
    handOff(session("busy", { status: "running" }));
    expect(enqueue).toHaveBeenCalledExactlyOnceWith("busy", expect.objectContaining({ text: "Tighten the introduction" }));
  });

  it("gives the text back to the composer and says why when the send fails", async () => {
    useAcpSessionsStore.setState({ sendPrompt: vi.fn(async () => { throw new Error("The agent stopped responding."); }) });
    const ready = session("ready");
    const { onError } = handOff(ready);
    await waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith("The agent stopped responding."));
    expect(useComposerDrafts.getState().drafts[acpDraftId("paper", "fixture", ready)]?.text).toBe("Tighten the introduction");
  });
});
