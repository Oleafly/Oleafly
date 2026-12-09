import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/tauri";
import type { ResearchTask, ResearchTaskDraft } from "@/lib/research-tasks";
import type { ResearchWorkspace, ResearchRootFileContent } from "@/lib/research-workspace";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };
import enResearchTools from "@/i18n/locales/en/researchTools.json" with { type: "json" };
import { briefFixture, taskFieldsSince047 } from "./tasks/tests/task-fixtures";

let ResearchWorkspacePanel: typeof import("./ResearchWorkspacePanel").ResearchWorkspacePanel;
let useFilesStore: typeof import("@/store/files").useFilesStore;
let useSettingsStore: typeof import("@/store/settings").useSettingsStore;
let useResearchTasksStore: typeof import("@/store/research-tasks").useResearchTasksStore;
let resetProviderConfigCache: typeof import("@/components/ai/provider-config").resetProviderConfigCache;
let act: typeof import("@testing-library/react").act;
let cleanup: typeof import("@testing-library/react").cleanup;
let fireEvent: typeof import("@testing-library/react").fireEvent;
let render: typeof import("@testing-library/react").render;
let waitFor: typeof import("@testing-library/react").waitFor;
let within: typeof import("@testing-library/react").within;
let userEvent: typeof import("@testing-library/user-event").default;
let queryClient: QueryClient;

const native = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke: native.invoke,
}));
vi.mock("@tauri-apps/api/event", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/event")>(), listen: native.listen,
}));

beforeAll(async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://oleafly.test" });
  vi.stubGlobal("window", dom.window);
  vi.stubGlobal("document", dom.window.document);
  vi.stubGlobal("navigator", dom.window.navigator);
  vi.stubGlobal("HTMLElement", dom.window.HTMLElement);
  vi.stubGlobal("HTMLInputElement", dom.window.HTMLInputElement);
  vi.stubGlobal("HTMLFormElement", dom.window.HTMLFormElement);
  vi.stubGlobal("HTMLSelectElement", dom.window.HTMLSelectElement);
  vi.stubGlobal("Element", dom.window.Element);
  vi.stubGlobal("DocumentFragment", dom.window.DocumentFragment);
  vi.stubGlobal("Node", dom.window.Node);
  vi.stubGlobal("NodeFilter", dom.window.NodeFilter);
  vi.stubGlobal("Event", dom.window.Event);
  vi.stubGlobal("CustomEvent", dom.window.CustomEvent);
  vi.stubGlobal("MutationObserver", dom.window.MutationObserver);
  vi.stubGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => dom.window.setTimeout(() => callback(Date.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => dom.window.clearTimeout(handle));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperties(dom.window.HTMLElement.prototype, {
    attachEvent: { configurable: true, value: () => {} },
    detachEvent: { configurable: true, value: () => {} },
    hasPointerCapture: { configurable: true, value: () => false },
    scrollIntoView: { configurable: true, value: vi.fn() },
  });
  ({ act, cleanup, fireEvent, render, waitFor, within } = await import("@testing-library/react"));
  ({ default: userEvent } = await import("@testing-library/user-event"));
  ({ useFilesStore } = await import("@/store/files"));
  ({ useSettingsStore } = await import("@/store/settings"));
  ({ useResearchTasksStore } = await import("@/store/research-tasks"));
  ({ resetProviderConfigCache } = await import("@/components/ai/provider-config"));
  ({ ResearchWorkspacePanel } = await import("./ResearchWorkspacePanel"));
});

beforeEach(() => {
  native.invoke.mockReset();
  native.listen.mockClear();
  resetProviderConfigCache();
  useFilesStore.setState({ projectId: null });
  useSettingsStore.setState({ settingsOpen: false, settingsInitialSection: "general" });
  useResearchTasksStore.setState({ projectId: null, tasks: [], selectedTaskId: null, events: [], eventsPreviousSequence: null, loading: false, eventsLoading: false, action: null, error: null });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

function page() {
  return within(document.body);
}

function openSelect(label: string) {
  fireEvent.keyDown(page().getByLabelText(label), { key: "ArrowDown" });
}

function choose(label: string, option: string) {
  openSelect(label);
  fireEvent.click(page().getByRole("option", { name: option }));
}

function mount() {
  return render(<QueryClientProvider client={queryClient}><ResearchWorkspacePanel /></QueryClientProvider>);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

function workspace(projectId: string): ResearchWorkspace {
  return {
    version: 1, primaryProjectId: projectId, updatedAtMs: 1,
    roots: [{ id: `${projectId}-root`, canonicalPath: `/study/${projectId}`, identity: projectId, label: `${projectId} data`, role: "data", access: "read_only", createdAtMs: 1 }],
  };
}

function task(draft: ResearchTaskDraft): ResearchTask {
  return {
    ...taskFieldsSince047(),
    ...draft, id: `${draft.projectId}-task`, status: "queued", executionGeneration: 0,
    sessionId: null, nativeSessionId: null, sourceRevision: null, isolation: null,
    error: null, result: null, review: null, startRequested: false, cancelRequested: false,
    createdAt: 1, updatedAt: 1, startedAt: null, finishedAt: null,
  };
}

function providerConfig(): AppConfig {
  return {
    ai_provider: "openai", ai_model: "research-model", ai_keys: { openai: "fixture-only" },
    ai_provider_models: { openai: [
      { id: "research-model", name: "Research model", enabled: true, source: "custom" },
      { id: "disabled-model", name: "Disabled model", enabled: false, source: "custom" },
      { id: "picture-model", name: "Picture model", enabled: true, source: "fetched", metadata: { toolCall: false } },
    ] },
  } as unknown as AppConfig;
}

describe("ResearchWorkspacePanel integration", () => {
  it("offers project-scoped entry points and opens the research settings without a project", async () => {
    native.invoke.mockResolvedValue({});
    mount();
    expect(page().getByText(enResearchTools.tasks.panel.noProjectTitle)).toBeInTheDocument();
    fireEvent.click(page().getByRole("button", { name: enResearchTools.workspace.openSettings }));
    expect(useSettingsStore.getState()).toMatchObject({ settingsOpen: true, settingsInitialSection: "research" });
    await userEvent.setup({ document }).click(page().getByRole("tab", { name: "Linked folders" }));
    expect(page().getByText(enResearchTools.workspace.noProject)).toBeInTheDocument();
    const calls = native.invoke.mock.calls.filter(([command]) => command !== "research_task_watch");
    expect(calls.map(([command]) => command)).toEqual(["get_config"]);
    for (const [command, args] of native.invoke.mock.calls) {
      if (command === "research_task_watch") expect(args).toEqual({ taskId: null });
    }
  });

  // This complete dialog flow types both fields and rerenders per keystroke;
  // shared Windows CI runners need more than the default five seconds.
  it("uses configured models and installed CLI capabilities to create the task the user drafted", async () => {
    const config = providerConfig();
    native.invoke.mockImplementation(async (command, args) => {
      if (command === "get_config") return config;
      if (command === "acp_catalog") return [
        { definition: { id: "restricted-cli", name: "Restricted CLI" }, installed: true, taskUnavailableReason: "Isolated tasks are unavailable" },
        { definition: { id: "not-installed", name: "Missing CLI" }, installed: false },
      ];
      if (command === "research_task_list") return [];
      if (command === "research_task_create") return task(args.draft);
      throw new Error(`Unexpected command: ${command}`);
    });
    useFilesStore.setState({ projectId: "paper" });
    mount();
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.tasks.panel.newTask })).toBeEnabled());
    fireEvent.click(page().getByRole("button", { name: enResearchTools.tasks.panel.newTask }));
    openSelect(enResearchTools.tasks.composer.agentLabel);
    await waitFor(() => expect(page().getByRole("option", { name: /Research model/ })).toBeInTheDocument());
    expect(page().queryByRole("option", { name: /Restricted CLI|Missing CLI|Disabled model|Picture model/ })).not.toBeInTheDocument();
    expect(page().getByText("Isolated tasks are unavailable")).toBeInTheDocument();
    fireEvent.click(page().getByRole("option", { name: /Research model/ }));
    choose(enResearchTools.tasks.composer.starterLabel, enResearchTools.tasks.starter.evidenceAudit.label);
    const user = userEvent.setup({ document });
    await user.clear(page().getByLabelText(enResearchTools.tasks.composer.titleLabel));
    await user.type(page().getByLabelText(enResearchTools.tasks.composer.titleLabel), "Check the cohort evidence");
    await user.clear(page().getByLabelText(enResearchTools.tasks.composer.promptLabel));
    await user.type(page().getByLabelText(enResearchTools.tasks.composer.promptLabel), "Compare the claims to the attached data");
    await act(async () => window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: { ...config } })));
    fireEvent.click(page().getByRole("button", { name: enResearchTools.tasks.composer.createTask }));
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("research_task_create", {
      draft: {
        projectId: "paper", title: "Check the cohort evidence", prompt: "Compare the claims to the attached data", runtimeId: "builtin", agentId: "openai", modelId: "research-model", skillIds: ["oleafly-verify-claims"], dependencyIds: [],
        brief: briefFixture(), runAfter: null, keepRunningAfterQuit: false,
      },
    }));
    await waitFor(() => expect(page().queryByLabelText(enResearchTools.tasks.composer.promptLabel)).not.toBeInTheDocument());
    expect(within(page().getByRole("dialog")).getByRole("heading", { name: "Check the cohort evidence" })).toBeInTheDocument();
    fireEvent.click(within(page().getByRole("dialog")).getByRole("button", { name: enCommon.actions.close }));
    expect(within(page().getByRole("navigation", { name: enResearchTools.tasks.panel.listLabel })).getByText("Check the cohort evidence")).toBeInTheDocument();
    expect(native.invoke).not.toHaveBeenCalledWith("research_task_start", expect.anything());
  }, 15_000);

  it("offers a key-less custom provider's enabled models, and no model it does not list", async () => {
    const config = {
      ai_provider: "lemonade", ai_model: "gpt-4o-mini", ai_keys: {},
      ai_custom_providers: [{ id: "lemonade", name: "Lemonade", baseURL: "http://localhost:13305/v1", keyOptional: true }],
      ai_provider_models: { lemonade: [
        { id: "Qwen3-4B", name: "Qwen3 4B", enabled: true, source: "fetched" },
        { id: "Disabled-1B", name: "Disabled 1B", enabled: false, source: "fetched" },
      ] },
    } as unknown as AppConfig;
    native.invoke.mockImplementation(async (command) => {
      if (command === "get_config") return config;
      if (command === "acp_catalog") return [];
      if (command === "research_task_list") return [];
      throw new Error(`Unexpected command: ${command}`);
    });
    useFilesStore.setState({ projectId: "paper" });
    mount();
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.tasks.panel.newTask })).toBeEnabled());
    fireEvent.click(page().getByRole("button", { name: enResearchTools.tasks.panel.newTask }));
    openSelect(enResearchTools.tasks.composer.agentLabel);
    await waitFor(() => expect(page().getByRole("option", { name: /Qwen3 4B/ })).toBeInTheDocument());
    expect(page().queryByRole("option", { name: /Disabled 1B|gpt-4o-mini/ })).not.toBeInTheDocument();
  });

  it("shows a provider-settings failure while keeping an installed task-capable CLI available", async () => {
    native.invoke.mockImplementation(async (command) => {
      if (command === "get_config") throw new Error("Settings file unavailable");
      if (command === "acp_catalog") return [{ definition: { id: "ready-cli", name: "Ready CLI" }, installed: true }];
      if (command === "research_task_list") return [];
      throw new Error(`Unexpected command: ${command}`);
    });
    useFilesStore.setState({ projectId: "paper" });
    mount();
    await waitFor(() => expect(page().getByText(enResearchTools.workspace.configError)).toBeInTheDocument());
    await waitFor(() => expect(page().getByRole("button", { name: enResearchTools.tasks.panel.newTask })).toBeEnabled());
    fireEvent.click(page().getByRole("button", { name: enResearchTools.tasks.panel.newTask }));
    openSelect(enResearchTools.tasks.composer.agentLabel);
    expect(page().getByRole("option", { name: /Ready CLI/ })).not.toHaveAttribute("data-disabled");
  });

  it("rejects old folder loads and file previews after switching the open project", async () => {
    const firstLoad = deferred<ResearchWorkspace>();
    const secondRead = deferred<ResearchRootFileContent>();
    native.invoke.mockImplementation(async (command, args) => {
      if (command === "get_config") return {};
      if (command === "acp_catalog" || command === "research_task_list") return [];
      if (command === "get_research_workspace") return args.projectId === "first" ? firstLoad.promise : workspace(args.projectId);
      if (command === "research_root_health") return [{ rootId: `${args.projectId}-root`, availability: "available", detail: null }];
      if (command === "list_research_root_files") return { entries: [{ relativePath: "measurements.csv", name: "measurements.csv", isDirectory: false, isSymlink: false, size: 10 }], truncated: false };
      if (command === "read_research_root_file") return secondRead.promise;
      throw new Error(`Unexpected command: ${command}`);
    });
    useFilesStore.setState({ projectId: "first" });
    mount();
    await userEvent.setup({ document }).click(page().getByRole("tab", { name: "Linked folders" }));
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("get_research_workspace", { projectId: "first" }));
    await act(async () => useFilesStore.setState({ projectId: "second" }));
    await waitFor(() => expect(page().getByText("second data")).toBeInTheDocument());
    await act(async () => firstLoad.resolve(workspace("first")));
    expect(page().queryByText("first data")).not.toBeInTheDocument();
    fireEvent.click(page().getByRole("button", { name: enResearchTools.roots.card.browse }));
    await waitFor(() => expect(page().getByRole("button", { name: "measurements.csv" })).toBeInTheDocument());
    fireEvent.click(page().getByRole("button", { name: "measurements.csv" }));
    expect(native.invoke).toHaveBeenCalledWith("read_research_root_file", { projectId: "second", rootId: "second-root", relativePath: "measurements.csv", maxBytes: 256 * 1024 });
    await act(async () => useFilesStore.setState({ projectId: "third" }));
    await waitFor(() => expect(page().getByText("third data")).toBeInTheDocument());
    await act(async () => secondRead.resolve({ rootId: "second-root", relativePath: "measurements.csv", content: "private second-project data", bytesRead: 27, truncated: false, isBinary: false }));
    expect(page().queryByText("private second-project data")).not.toBeInTheDocument();
    expect(page().queryByText("second data")).not.toBeInTheDocument();
    expect(within(page().getByRole("article")).getByText("Read only")).toBeInTheDocument();
  });

  it("shows a CLI task's own session read only, found by its Oleafly record", async () => {
    const draft: ResearchTaskDraft = {
      projectId: "paper", title: "Audit the cohort", prompt: "Audit", runtimeId: "acp",
      agentId: "ready-cli", modelId: "", skillIds: [], dependencyIds: [],
    };
    const cliTask = { ...task(draft), status: "completed" as const, nativeSessionId: "native-1", sessionId: "session-1" };
    native.invoke.mockImplementation(async (command, args) => {
      if (command === "get_config") return {};
      if (command === "acp_catalog") return [];
      if (command === "research_task_list") return [cliTask];
      if (command === "research_task_events") return { events: [], nextSequence: null };
      if (command === "research_task_session") return { projectId: "paper", sessionId: "record-1", agentId: "ready-cli" };
      if (command === "acp_events") {
        expect(args).toMatchObject({ projectId: "paper", sessionId: "record-1" });
        return {
          events: [{
            sequence: 1, kind: "agent_message_chunk", turnId: "turn-1", sessionId: "record-1", projectId: "paper",
            agentId: "ready-cli", modelId: null, taskId: cliTask.id, timestamp: 1,
            data: { content: { type: "text", text: "The cohort sizes match." } },
          }],
          hasMore: false,
        };
      }
      return undefined;
    });
    const { selectActiveAgentTab, useAgentTabs } = await import("@/components/ai/tabs/agent-tabs");
    useSettingsStore.setState({ assistantOpen: false });
    useFilesStore.setState({ projectId: "paper" });
    mount();

    const list = await waitFor(() => page().getByRole("navigation", { name: enResearchTools.tasks.panel.listLabel }));
    fireEvent.click(await within(list).findByText("Audit the cohort"));
    fireEvent.click(await page().findByRole("button", { name: enResearchTools.tasks.detail.openSession }));

    expect(await page().findByText("The cohort sizes match.", {}, { timeout: 5_000 })).toBeInTheDocument();
    expect(native.invoke).toHaveBeenCalledWith("research_task_session", { taskId: cliTask.id });
    expect(selectActiveAgentTab("paper")(useAgentTabs.getState())?.conversation ?? null).toBeNull();
    expect(useSettingsStore.getState().assistantOpen).toBe(false);
  });

  it("goes back to the Tasks tab when a task is opened for review from the Files rail", async () => {
    const draft: ResearchTaskDraft = {
      projectId: "paper", title: "Audit the cohort", prompt: "Audit", runtimeId: "builtin",
      agentId: "openai", modelId: "research-model", skillIds: [], dependencyIds: [],
    };
    const reviewed = { ...task(draft), status: "awaiting_review" as const, executionGeneration: 1 };
    native.invoke.mockImplementation(async (command) => {
      if (command === "get_config") return {};
      if (command === "acp_catalog") return [];
      if (command === "research_task_list") return [reviewed];
      if (command === "research_task_events") return { events: [], nextSequence: null };
      if (command === "research_workspace_get") return null;
      return undefined;
    });
    useFilesStore.setState({ projectId: "paper" });
    mount();
    const user = userEvent.setup({ document });
    await user.click(page().getByRole("tab", { name: enResearchTools.workspace.tabFolders }));
    expect(page().getByRole("tab", { name: enResearchTools.workspace.tabFolders })).toHaveAttribute("data-state", "active");
    await waitFor(() => expect(useResearchTasksStore.getState().tasks).toHaveLength(1));

    act(() => useResearchTasksStore.getState().openTaskDetail(reviewed.id, "review"));

    await waitFor(() =>
      expect(page().getByRole("tab", { name: enResearchTools.workspace.tabTasks, hidden: true })).toHaveAttribute("data-state", "active"),
    );
    expect(await page().findByRole("dialog")).toHaveTextContent(reviewed.title);
  });
});
