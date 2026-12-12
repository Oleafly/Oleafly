// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { useAgentTabs } from "@/components/ai/tabs/agent-tabs";
import enCore from "@/i18n/locales/en/core.json" with { type: "json" };
import { handoffWaitsFor, useAgentHandoffStore } from "./agent-handoff";
import { useAssistantRuntimeStore } from "./assistant-runtime";
import { useFilesStore } from "./files";
import { useToastStore } from "./toast";

const PROJECT = "paper";

function tabs() {
  return useAgentTabs.getState();
}

function toastMessages(): string[] {
  return useToastStore.getState().toasts.map((toast) => toast.message);
}

describe("agent hand-offs go to a tab", () => {
  beforeEach(() => {
    localStorage.clear();
    useAgentTabs.setState({ layouts: {} });
    useFilesStore.setState({ projectId: PROJECT });
    useAssistantRuntimeStore.setState({ runtime: "built-in", runtimeByScope: {} });
    useAgentHandoffStore.setState({ pendingPrompt: null, autoSend: false, pendingImages: [], target: "built-in", tab: null });
    useToastStore.setState({ toasts: [] });
  });

  it("gives a hand-off to the active tab when it runs Oleafly's assistant", () => {
    const [tab] = tabs().tabs(PROJECT);

    useAgentHandoffStore.getState().handoff("Draw a figure of a pendulum");

    expect(useAgentHandoffStore.getState()).toMatchObject({
      pendingPrompt: "Draw a figure of a pendulum",
      autoSend: true,
      target: "built-in",
      tab: { id: tab.id, projectId: PROJECT },
    });
    expect(handoffWaitsFor(useAgentHandoffStore.getState(), tab.id)).toBe(true);
    expect(handoffWaitsFor(useAgentHandoffStore.getState(), "other")).toBe(false);
    expect(toastMessages()).toEqual([]);
  });

  it("leaves the diff for the conversation, where the hand-off waits", () => {
    const [tab] = tabs().tabs(PROJECT);
    tabs().showDiff(PROJECT, tab.id);
    useAgentHandoffStore.getState().handoff("Fix the notes", { autoSend: false });
    expect(tabs().tabs(PROJECT)[0]).toMatchObject({ id: tab.id, view: "chat" });
  });

  it("keeps a hand-off on the CLI agent of the active tab", () => {
    const cli = tabs().openTab(PROJECT, { runtime: "acp", agentId: "codex" });

    useAgentHandoffStore.getState().handoff("Fix the compile error", { autoSend: true });

    expect(useAgentHandoffStore.getState()).toMatchObject({ target: "acp", tab: { id: cli.id } });
    expect(tabs().tabs(PROJECT).find((tab) => tab.id === cli.id)?.runtime).toBe("acp");
    expect(toastMessages()).toEqual([]);
  });

  it("moves a hand-off with images to the last built-in tab and leaves the CLI tab alone", () => {
    const [builtIn] = tabs().tabs(PROJECT);
    const cli = tabs().openTab(PROJECT, { runtime: "acp", agentId: "codex" });

    useAgentHandoffStore.getState().handoff("Explain this plot", { images: ["data:image/png;base64,AA"] });

    expect(useAgentHandoffStore.getState()).toMatchObject({ target: "built-in", tab: { id: builtIn.id } });
    expect(tabs().activeTabId(PROJECT)).toBe(builtIn.id);
    expect(tabs().tabs(PROJECT).find((tab) => tab.id === cli.id)?.runtime).toBe("acp");
    expect(toastMessages()).toEqual([enCore.assistant.handoffRuntimeSwitch]);
  });

  it("opens a built-in tab for a hand-off the CLI agent can't take when every tab runs one", () => {
    const [first] = tabs().tabs(PROJECT);
    tabs().updateTab(PROJECT, first.id, { runtime: "acp", agentId: "codex" });

    useAgentHandoffStore.getState().handoff("Explain this plot", { images: ["data:image/png;base64,AA"] });
    useAgentHandoffStore.getState().consume();
    useAgentHandoffStore.getState().handoff("And this one", { images: ["data:image/png;base64,AA"] });

    const opened = tabs().tabs(PROJECT);
    expect(opened.map((tab) => tab.runtime)).toEqual(["acp", "builtin"]);
    expect(useAgentHandoffStore.getState().tab?.id).toBe(opened[1].id);
    expect(tabs().activeTabId(PROJECT)).toBe(opened[1].id);
    expect(toastMessages()).toHaveLength(1);
  });

  it("sends a hand-off for one chat to the tab that shows it and hands the chat back once", () => {
    const shows = tabs().openTab(PROJECT, { conversation: { kind: "builtin", chatId: "chat-7" } });
    const cli = tabs().openTab(PROJECT, { runtime: "acp", agentId: "codex" });

    useAgentHandoffStore.getState().handoff("Here's my review", { autoSend: true, chatId: "chat-7" });

    expect(useAgentHandoffStore.getState()).toMatchObject({ target: "built-in", pendingChatId: "chat-7", tab: { id: shows.id } });
    expect(tabs().activeTabId(PROJECT)).toBe(shows.id);
    expect(tabs().tabs(PROJECT).find((tab) => tab.id === cli.id)?.runtime).toBe("acp");
    expect(useAgentHandoffStore.getState().consume()).toMatchObject({ prompt: "Here's my review", chatId: "chat-7" });
    expect(useAgentHandoffStore.getState()).toMatchObject({ pendingChatId: null, tab: null, target: "built-in" });
    expect(useAgentHandoffStore.getState().consume()).toBeNull();
  });

  it("turns the target tab to its CLI agent when a waiting hand-off is redirected", () => {
    const [tab] = tabs().tabs(PROJECT);
    useAgentHandoffStore.getState().handoff("Fix the compile error", { autoSend: false });

    useAgentHandoffStore.getState().redirectToCli();

    expect(tabs().tabs(PROJECT)[0]).toMatchObject({ id: tab.id, runtime: "acp" });
    expect(useAssistantRuntimeStore.getState().runtime).toBe("acp");
    expect(useAgentHandoffStore.getState().target).toBe("acp");
    expect(toastMessages()).toEqual([enCore.assistant.handoffToCli]);
  });

  it("leaves everything alone when asked to redirect with no hand-off waiting", () => {
    useAgentHandoffStore.getState().redirectToCli();

    expect(tabs().tabs(PROJECT)[0].runtime).toBe("builtin");
    expect(useAgentHandoffStore.getState().target).toBe("built-in");
    expect(toastMessages()).toEqual([]);
  });

  it("uses the in-memory tab when no project is open", () => {
    useFilesStore.setState({ projectId: null });
    const [tab] = tabs().tabs(null);

    useAgentHandoffStore.getState().handoff("Summarise the draft");

    expect(useAgentHandoffStore.getState().tab).toEqual({ id: tab.id, projectId: null });
  });

  it("lets the end-to-end hook hand a prompt over, held until sent unless it asks to send", () => {
    const hook = (window as unknown as { __agentHandoff: (prompt: string, autoSend?: boolean) => void }).__agentHandoff;

    hook("Summarise the draft");
    expect(useAgentHandoffStore.getState().consume()).toMatchObject({ prompt: "Summarise the draft", autoSend: false });

    hook("Fix the compile error", true);
    expect(useAgentHandoffStore.getState().consume()).toMatchObject({ prompt: "Fix the compile error", autoSend: true });
  });
});
