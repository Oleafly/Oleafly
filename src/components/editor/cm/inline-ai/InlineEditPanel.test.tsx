// @vitest-environment jsdom
import { act, fireEvent, getDefaultNormalizer, render, screen, waitFor } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import core from "@/i18n/locales/en/core.json" with { type: "json" };
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import type { AppConfig } from "@/lib/tauri";
import { useFilesStore } from "@/store/files";
import { useInlineEditStore } from "@/store/inlineEdit";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";

const tauri = vi.hoisted(() => ({
  getConfig: vi.fn(async (): Promise<Partial<AppConfig>> => ({})),
  setConfig: vi.fn(async (_config: unknown) => {}),
}));
const inline = vi.hoisted(() => ({
  runInlineCompletion: vi.fn(
    async (_options: {
      instruction: string;
      selection: string;
      engine?: unknown;
      signal: AbortSignal;
      onToken: (full: string) => void;
    }) => {},
  ),
}));
const ollama = vi.hoisted(() => ({ listOllamaModels: vi.fn(async (_host: string) => [] as string[]) }));
const handoff = vi.hoisted(() => ({ handoffToAssistant: vi.fn() }));
const log = vi.hoisted(() => ({ logError: vi.fn(async (_scope: string, _error: unknown) => {}) }));

vi.mock("@/lib/tauri", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri")>()),
  ...tauri,
}));
vi.mock("@/lib/ai-inline", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-inline")>()),
  ...inline,
}));
vi.mock("@/lib/ollama", () => ollama);
vi.mock("@/features/assistant-handoff", () => handoff);
vi.mock("@/lib/log", () => log);
vi.mock("@/components/ai/ModelSelector", () => ({
  ModelSelector: ({
    providerId,
    modelId,
    groups,
    onChange,
  }: {
    providerId: string;
    modelId: string;
    groups: { id: string; name: string; models: { id: string; name: string }[] }[];
    onChange: (providerId: string, modelId: string) => void;
  }) => (
    <div>
      <span data-testid="active-model">{`${providerId}:${modelId}`}</span>
      {groups.map((group) =>
        group.models.map((model) => (
          <button key={`${group.id}/${model.id}`} type="button" onClick={() => onChange(group.id, model.id)}>
            {`${group.id}/${model.id}`}
          </button>
        )),
      )}
    </div>
  ),
}));

import { resetProviderConfigCache } from "@/components/ai/provider-config";
import { setEditorView } from "@/components/editor/cm/controller";
import { InlineEditPanel } from "./InlineEditPanel";

const inlineAi = en.inlineAi;
const savedUi = en.savedInstructions;
const KEEP = { id: "keep", name: "Keep formatting", text: "Keep the formatting." };
const QUOTES = { id: "quotes", name: "Quotes", text: "Don't change quoted text." };
const CONFIGURED = { ai_provider: "openai", ai_model: "gpt-4o-mini", ai_keys: { openai: "sk-test" } };

let view: EditorView | null = null;

function promptBox() {
  return screen.getByPlaceholderText(inlineAi.promptPlaceholder, {
    normalizer: getDefaultNormalizer({ collapseWhitespace: false }),
  });
}

function openSession(overrides: Partial<{ instruction: string; autoRun: boolean }> = {}) {
  useInlineEditStore.getState().open({ from: 0, to: 5, original: "hello", ...overrides });
}

async function renderPanel() {
  const result = render(<InlineEditPanel />);
  await waitFor(() => expect(tauri.getConfig).toHaveBeenCalled());
  await act(async () => {});
  return result;
}

function setPhase(phase: "prompting" | "streaming" | "reviewing" | "error", extra: object = {}) {
  act(() => {
    useInlineEditStore.setState((state) =>
      state.session ? { session: { ...state.session, phase, ...extra } } : state,
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetProviderConfigCache();
  useInlineEditStore.setState({ picked: [] });
  tauri.getConfig.mockResolvedValue(CONFIGURED);
  ollama.listOllamaModels.mockResolvedValue([]);
  inline.runInlineCompletion.mockResolvedValue(undefined);
  useInlineEditStore.getState().reset();
  useTourStore.setState({ activeTourId: null });
  useSettingsStore.setState({ settingsOpen: false });
  view = new EditorView({ state: EditorState.create({ doc: "hello world" }), parent: document.body });
  setEditorView(view);
});

afterEach(() => {
  setEditorView(null);
  view?.destroy();
  view = null;
  useInlineEditStore.getState().reset();
});

describe("InlineEditPanel", () => {
  it("renders nothing without a session", async () => {
    const { container } = await renderPanel();
    expect(container).toBeEmptyDOMElement();
  });

  it("asks for a provider first and opens the AI settings", async () => {
    tauri.getConfig.mockResolvedValue({});
    openSession();
    await renderPanel();
    expect(screen.getByText(inlineAi.setUpProvider)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: inlineAi.openAiSettings })).toHaveFocus();
    expect(screen.getByText(inlineAi.setUpProviderHint)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: inlineAi.openAiSettings }));
    expect(useInlineEditStore.getState().session).toBeNull();
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
    expect(useSettingsStore.getState().settingsInitialSection).toBe("ai");
  });

  it("edits with the CLI agent picked for Tools when no provider is set up", async () => {
    tauri.getConfig.mockResolvedValue({
      ai_tools_model: { provider: "acp:claude", model: "default", label: "Claude Code" },
    });
    openSession();
    await renderPanel();
    expect(screen.queryByText(inlineAi.setUpProvider)).toBeNull();
    expect(promptBox()).toBeEnabled();
  });

  it("keeps the prompt usable when the config cannot be read", async () => {
    tauri.getConfig.mockRejectedValue(new Error("no config"));
    openSession();
    await renderPanel();
    expect(promptBox()).toBeEnabled();
  });

  it("streams a typed instruction and then shows the review actions", async () => {
    useFilesStore.setState({ engineLoaded: false });
    openSession();
    await renderPanel();
    inline.runInlineCompletion.mockImplementation(async ({ onToken }) => {
      onToken("Hello");
      onToken("Hello there");
    });
    fireEvent.change(promptBox(), { target: { value: "  Make it friendlier  " } });
    expect(useInlineEditStore.getState().session?.instruction).toBe("  Make it friendlier  ");
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    await screen.findByRole("button", { name: inlineAi.accept });
    expect(inline.runInlineCompletion).toHaveBeenCalledWith(
      expect.objectContaining({ instruction: "Make it friendlier", selection: "hello", engine: undefined }),
    );
    expect(useInlineEditStore.getState().session).toMatchObject({
      phase: "reviewing",
      instruction: "Make it friendlier",
      proposed: "Hello there",
    });
  });

  it("says there is no change, with nothing to accept, when the AI returns the same text", async () => {
    useFilesStore.setState({ engineLoaded: false });
    openSession();
    await renderPanel();
    inline.runInlineCompletion.mockImplementation(async ({ onToken }) => {
      onToken("hello\n");
    });
    fireEvent.change(promptBox(), { target: { value: "Fix the grammar" } });
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    expect(await screen.findByText(inlineAi.noChange)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: inlineAi.accept })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: inlineAi.dismiss }));
    expect(useInlineEditStore.getState().session).toBeNull();
    expect(view?.state.doc.toString().startsWith("hello")).toBe(true);
  });

  it.each(["  hello", "hello  ", "hello\n\n"])("offers a change of spaces or blank lines alone (%j)", async (proposed) => {
    useFilesStore.setState({ engineLoaded: false });
    openSession();
    await renderPanel();
    inline.runInlineCompletion.mockImplementation(async ({ onToken }) => {
      onToken(proposed);
    });
    fireEvent.change(promptBox(), { target: { value: "Fix the spacing" } });
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    fireEvent.click(await screen.findByRole("button", { name: inlineAi.accept }));
    expect(view?.state.doc.toString().startsWith(proposed)).toBe(true);
  });

  it("asks about the text as it is when the run starts, after someone changed it", async () => {
    useFilesStore.setState({ engineLoaded: false });
    openSession();
    await renderPanel();
    act(() => view?.dispatch({ changes: { from: 0, to: 5, insert: "HELLO" } }));
    fireEvent.change(promptBox(), { target: { value: "Make it friendlier" } });
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    await waitFor(() => expect(inline.runInlineCompletion).toHaveBeenCalled());
    expect(inline.runInlineCompletion).toHaveBeenCalledWith(expect.objectContaining({ selection: "HELLO" }));
    expect(useInlineEditStore.getState().session?.original).toBe("HELLO");
  });

  it("passes the loaded document engine and runs a preset", async () => {
    const engine = useFilesStore.getState().engine;
    useFilesStore.setState({ engineLoaded: true });
    openSession();
    await renderPanel();
    fireEvent.click(screen.getByText(core.inlineAi.grammar));
    await screen.findByRole("button", { name: inlineAi.accept });
    expect(inline.runInlineCompletion).toHaveBeenCalledWith(
      expect.objectContaining({
        instruction: "Fix any spelling and grammar mistakes in the selected text.",
        engine,
      }),
    );
  });

  it("shows a failure with retry and dismiss", async () => {
    openSession({ instruction: "Shorten" });
    await renderPanel();
    const failure = new Error("provider timed out");
    inline.runInlineCompletion.mockRejectedValue(failure);
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    await screen.findByText(inlineAi.generateFailed.replace("{{message}}", "provider timed out"));
    expect(log.logError).toHaveBeenCalledWith("ai", failure);

    fireEvent.click(screen.getByText(inlineAi.retry));
    expect(useInlineEditStore.getState().session).toMatchObject({ phase: "prompting", proposed: "" });
    expect(promptBox()).toBeInTheDocument();

    setPhase("error", { error: undefined });
    fireEvent.click(screen.getByText(inlineAi.dismiss));
    expect(useInlineEditStore.getState().session).toBeNull();
  });

  it("stops a running request without reporting it as a failure", async () => {
    openSession({ instruction: "Shorten" });
    await renderPanel();
    let signal: AbortSignal | null = null;
    inline.runInlineCompletion.mockImplementation(
      (options) =>
        new Promise((_resolve, reject) => {
          signal = options.signal;
          options.signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    expect(await screen.findByText(inlineAi.thinking)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(inlineAi.stop));
    await act(async () => {});
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
    expect(useInlineEditStore.getState().session).toBeNull();
    expect(log.logError).not.toHaveBeenCalled();
  });

  it("aborts an in-flight request when it unmounts", async () => {
    openSession({ instruction: "Shorten" });
    const { unmount } = await renderPanel();
    let signal: AbortSignal | null = null;
    inline.runInlineCompletion.mockImplementation((options) => {
      signal = options.signal;
      return new Promise(() => {});
    });
    fireEvent.click(screen.getByLabelText(inlineAi.submit));
    await waitFor(() => expect(signal).not.toBeNull());
    unmount();
    expect((signal as AbortSignal | null)?.aborted).toBe(true);
  });

  it("accepts the proposal into the editor", async () => {
    openSession({ instruction: "Capitalise" });
    await renderPanel();
    setPhase("reviewing", { proposed: "HELLO" });
    fireEvent.click(screen.getByRole("button", { name: inlineAi.accept }));
    expect(view?.state.doc.toString()).toBe("HELLO world");
    expect(useInlineEditStore.getState().session).toBeNull();
  });

  it("rejects the proposal without touching the editor", async () => {
    openSession({ instruction: "Capitalise" });
    await renderPanel();
    setPhase("reviewing", { proposed: "HELLO" });
    fireEvent.click(screen.getByRole("button", { name: inlineAi.reject }));
    expect(view?.state.doc.toString()).toBe("hello world");
    expect(useInlineEditStore.getState().session).toBeNull();
  });

  it("ignores accept and reject when no editor is mounted", async () => {
    setEditorView(null);
    openSession({ instruction: "Capitalise" });
    await renderPanel();
    setPhase("reviewing", { proposed: "HELLO" });
    fireEvent.click(screen.getByRole("button", { name: inlineAi.accept }));
    fireEvent.click(screen.getByRole("button", { name: inlineAi.reject }));
    expect(useInlineEditStore.getState().session?.phase).toBe("reviewing");
  });

  it("hands the edit over to the assistant", async () => {
    openSession({ instruction: "Capitalise" });
    await renderPanel();
    setPhase("reviewing", { proposed: "HELLO" });
    fireEvent.click(screen.getByRole("button", { name: inlineAi.openInChat }));
    const [prompt, options] = handoff.handoffToAssistant.mock.calls[0];
    expect(prompt).toContain("Instruction: Capitalise");
    expect(prompt).toContain("Original selection:\n```\nhello\n```");
    expect(prompt).toContain("Proposed rewrite so far:\n```\nHELLO\n```");
    expect(options).toEqual({ autoSend: true });
    expect(useInlineEditStore.getState().session).toBeNull();
  });

  it("hands over a bare selection when there is no instruction or proposal yet", async () => {
    openSession();
    await renderPanel();
    setPhase("reviewing", { proposed: "" });
    fireEvent.click(screen.getByRole("button", { name: inlineAi.openInChat }));
    const [prompt] = handoff.handoffToAssistant.mock.calls[0];
    expect(prompt).toContain("Instruction: (no instruction)");
    expect(prompt).not.toContain("Proposed rewrite so far");
  });

  describe("withdrawn by someone else's edit", () => {
    function withdraw() {
      act(() => useInlineEditStore.getState().withdraw());
    }

    it("shows a quiet note with only a dismiss action", async () => {
      openSession({ instruction: "Capitalise" });
      await renderPanel();
      setPhase("reviewing", { proposed: "HELLO" });
      withdraw();
      expect(screen.getByText(inlineAi.withdrawn)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: inlineAi.accept })).not.toBeInTheDocument();
      expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([inlineAi.dismiss]);
      fireEvent.click(screen.getByRole("button", { name: inlineAi.dismiss }));
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(view?.state.doc.toString()).toBe("hello world");
    });

    it("never accepts with Enter and closes with Escape", async () => {
      openSession({ instruction: "Capitalise" });
      await renderPanel();
      setPhase("reviewing", { proposed: "HELLO" });
      withdraw();
      const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      act(() => {
        window.dispatchEvent(enter);
      });
      expect(enter.defaultPrevented).toBe(false);
      expect(view?.state.doc.toString()).toBe("hello world");
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("stops a running request without reporting a failure", async () => {
      openSession({ instruction: "Shorten" });
      await renderPanel();
      let signal: AbortSignal | null = null;
      inline.runInlineCompletion.mockImplementation(
        (options) =>
          new Promise((_resolve, reject) => {
            signal = options.signal;
            options.signal.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      );
      fireEvent.click(screen.getByLabelText(inlineAi.submit));
      await screen.findByText(inlineAi.thinking);
      withdraw();
      await act(async () => {});
      expect((signal as AbortSignal | null)?.aborted).toBe(true);
      expect(useInlineEditStore.getState().session?.phase).toBe("withdrawn");
      expect(screen.getByText(inlineAi.withdrawn)).toBeInTheDocument();
      expect(log.logError).not.toHaveBeenCalled();
    });
  });

  describe("keyboard", () => {
    function key(name: string) {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    }

    it("accepts with Enter and rejects with Escape while reviewing", async () => {
      openSession({ instruction: "Capitalise" });
      await renderPanel();
      setPhase("reviewing", { proposed: "HELLO" });
      expect(key("Enter").defaultPrevented).toBe(true);
      expect(view?.state.doc.toString()).toBe("HELLO world");

      act(() => openSession({ instruction: "Again" }));
      setPhase("reviewing", { proposed: "HOWDY" });
      key("Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(view?.state.doc.toString()).toBe("HELLO world");
    });

    it("closes the prompt with Escape and leaves Enter to the prompt box", async () => {
      openSession();
      await renderPanel();
      expect(key("Enter").defaultPrevented).toBe(false);
      expect(useInlineEditStore.getState().session).not.toBeNull();
      key("Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("stops a stream with Escape", async () => {
      openSession({ instruction: "Shorten" });
      await renderPanel();
      let signal: AbortSignal | null = null;
      inline.runInlineCompletion.mockImplementation((options) => {
        signal = options.signal;
        return new Promise(() => {});
      });
      fireEvent.click(screen.getByLabelText(inlineAi.submit));
      await screen.findByText(inlineAi.thinking);
      key("Escape");
      expect((signal as AbortSignal | null)?.aborted).toBe(true);
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("leaves the keys to a running tour", async () => {
      useTourStore.setState({ activeTourId: "editor" as never });
      openSession();
      await renderPanel();
      key("Escape");
      expect(useInlineEditStore.getState().session).not.toBeNull();
    });
  });

  describe("auto-run presets", () => {
    it("runs the chosen instruction once the provider is known", async () => {
      openSession({ instruction: "Translate it", autoRun: true });
      await renderPanel();
      await screen.findByRole("button", { name: inlineAi.accept });
      expect(inline.runInlineCompletion).toHaveBeenCalledOnce();
      expect(inline.runInlineCompletion.mock.calls[0][0].instruction).toBe("Translate it");
      expect(useInlineEditStore.getState().session?.autoRun).toBe(false);
    });

    it("waits when no provider is configured", async () => {
      tauri.getConfig.mockResolvedValue({});
      openSession({ instruction: "Translate it", autoRun: true });
      await renderPanel();
      expect(inline.runInlineCompletion).not.toHaveBeenCalled();
      expect(useInlineEditStore.getState().session?.autoRun).toBe(true);
    });
  });

  describe("model choice", () => {
    it("lists configured providers, local Ollama models and a custom active model", async () => {
      tauri.getConfig.mockResolvedValue({
        ai_provider: "openai",
        ai_model: "my-finetune",
        ai_keys: { openai: "sk", ollama: "http://localhost:11434", google: "  " },
      });
      ollama.listOllamaModels.mockResolvedValue(["llama3"]);
      openSession();
      await renderPanel();
      await screen.findByText("ollama/llama3");
      expect(ollama.listOllamaModels).toHaveBeenCalledWith("http://localhost:11434");
      expect(screen.getByTestId("active-model")).toHaveTextContent("openai:my-finetune");
      expect(screen.getByText("openai/my-finetune")).toBeInTheDocument();
      expect(screen.getByText("openai/gpt-6-luna")).toBeInTheDocument();
      expect(screen.queryByText(/^google\//)).not.toBeInTheDocument();
    });

    it("falls back to the stock Ollama list when the local server does not answer", async () => {
      tauri.getConfig.mockResolvedValue({ ai_provider: "ollama", ai_keys: { ollama: "http://localhost:11434" } });
      ollama.listOllamaModels.mockRejectedValue(new Error("offline"));
      openSession();
      await renderPanel();
      await waitFor(() => expect(ollama.listOllamaModels).toHaveBeenCalled());
      expect(screen.queryByText("ollama/llama3")).not.toBeInTheDocument();
      expect(screen.getAllByText(/^ollama\//).length).toBeGreaterThan(0);
    });

    it("treats a legacy single API key as the saved provider's key", async () => {
      tauri.getConfig.mockResolvedValue({ ai_provider: "anthropic", ai_api_key: "legacy" });
      openSession();
      await renderPanel();
      expect(screen.getAllByText(/^anthropic\//).length).toBeGreaterThan(0);
    });

    it("saves the chosen model and announces the change", async () => {
      openSession();
      await renderPanel();
      const announced = vi.fn();
      window.addEventListener("oleafly:ai-config-changed", announced);
      fireEvent.click(screen.getByText("openai/gpt-6-astra"));
      await waitFor(() => expect(tauri.setConfig).toHaveBeenCalled());
      window.removeEventListener("oleafly:ai-config-changed", announced);
      expect(tauri.setConfig).toHaveBeenCalledWith(
        expect.objectContaining({ ai_provider: "openai", ai_model: "gpt-6-astra" }),
      );
      await waitFor(() => expect(announced).toHaveBeenCalledOnce());
      expect(screen.getByTestId("active-model")).toHaveTextContent("openai:gpt-6-astra");
    });

    it("lists a key-less custom provider and the stored model lists, not the bare catalog", async () => {
      tauri.getConfig.mockResolvedValue({
        ai_provider: "lemonade",
        ai_model: "Qwen3-4B",
        ai_keys: { openai: "sk" },
        ai_custom_providers: [
          { id: "lemonade", name: "Lemonade", baseURL: "http://localhost:13305/v1", keyOptional: true },
          { id: "gated", name: "Gated", baseURL: "https://gw.example/v1" },
        ],
        ai_provider_models: {
          openai: [
            { id: "gpt-fetched", name: "Fetched", enabled: true, source: "fetched" },
            { id: "gpt-6-luna", name: "Luna", enabled: false, source: "fetched" },
          ],
          lemonade: [
            { id: "Qwen3-4B", name: "Qwen3 4B", enabled: true, source: "fetched" },
            { id: "Llama-3.2-1B", name: "Llama", enabled: true, source: "custom" },
            { id: "off", name: "Off", enabled: false, source: "fetched" },
          ],
        },
      });
      openSession();
      await renderPanel();
      expect(screen.getByTestId("active-model")).toHaveTextContent("lemonade:Qwen3-4B");
      expect(screen.getByText("lemonade/Qwen3-4B")).toBeInTheDocument();
      expect(screen.getByText("lemonade/Llama-3.2-1B")).toBeInTheDocument();
      expect(screen.queryByText("lemonade/off")).not.toBeInTheDocument();
      expect(screen.queryByText(/^gated\//)).not.toBeInTheDocument();
      expect(screen.getByText("openai/gpt-fetched")).toBeInTheDocument();
      expect(screen.queryByText("openai/gpt-6-luna")).not.toBeInTheDocument();
    });

    it("does not list the old default model that a custom provider never had", async () => {
      tauri.getConfig.mockResolvedValue({
        ai_provider: "lemonade",
        ai_model: "gpt-4o-mini",
        ai_custom_providers: [
          { id: "lemonade", name: "Lemonade", baseURL: "http://localhost:13305/v1", keyOptional: true },
        ],
        ai_provider_models: {
          lemonade: [{ id: "Qwen3-4B", name: "Qwen3 4B", enabled: true, source: "fetched" }],
        },
      });
      openSession();
      await renderPanel();
      expect(screen.getByTestId("active-model")).toHaveTextContent("lemonade:Qwen3-4B");
      expect(screen.queryByText("lemonade/gpt-4o-mini")).not.toBeInTheDocument();
    });

    it("saves the chosen model onto the settings as they are now, not the panel's older copy", async () => {
      openSession();
      await renderPanel();
      const newer = {
        ...CONFIGURED,
        ai_system_prompt: "Written after the panel opened",
        ai_keys: { openai: "sk-test", groq: "gsk-added-later" },
      };
      tauri.getConfig.mockResolvedValue(newer);
      fireEvent.click(screen.getByText("openai/gpt-6-astra"));
      await waitFor(() => expect(tauri.setConfig).toHaveBeenCalled());
      expect(tauri.setConfig).toHaveBeenCalledWith({
        ...newer,
        ai_provider: "openai",
        ai_model: "gpt-6-astra",
      });
    });

    it("reloads the config when another surface changes it", async () => {
      openSession();
      await renderPanel();
      tauri.getConfig.mockResolvedValue({});
      act(() => {
        window.dispatchEvent(new Event("oleafly:ai-config-changed"));
      });
      await screen.findByText(inlineAi.setUpProvider);
      act(() => {
        window.dispatchEvent(
          new CustomEvent("oleafly:ai-config-changed", { detail: CONFIGURED }),
        );
      });
      expect(promptBox()).toBeInTheDocument();
    });
  });

  describe("saved instructions", () => {
    const withSaved = { ...CONFIGURED, ai_saved_instructions: [KEEP, QUOTES] };

    it("sends the picked ones with the request and counts the use", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Quotes" }));
      expect(useInlineEditStore.getState().picked).toEqual(["quotes"]);
      fireEvent.change(promptBox(), { target: { value: "Shorten" } });
      fireEvent.click(screen.getByLabelText(inlineAi.submit));
      await screen.findByRole("button", { name: inlineAi.accept });

      expect(inline.runInlineCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ instruction: "Shorten", saved: [QUOTES.text] }),
      );
      await waitFor(() =>
        expect(tauri.setConfig).toHaveBeenCalledWith(
          expect.objectContaining({ ai_saved_instruction_uses: { quotes: 1 } }),
        ),
      );
    });

    it("runs a picked instruction on its own and keeps the pick for the next edit", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      useInlineEditStore.setState({ picked: ["keep", "deleted"] });
      openSession();
      await renderPanel();
      expect(screen.getByRole("button", { name: "Keep formatting" })).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(screen.getByLabelText(inlineAi.submit));
      await screen.findByRole("button", { name: inlineAi.accept });

      expect(inline.runInlineCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ instruction: "", saved: [KEEP.text] }),
      );
      fireEvent.click(screen.getByRole("button", { name: inlineAi.accept }));
      expect(useInlineEditStore.getState().picked).toEqual(["keep", "deleted"]);
    });

    it("sends the custom instructions from Settings", async () => {
      tauri.getConfig.mockResolvedValue({ ...CONFIGURED, ai_system_prompt: "Use British English." });
      openSession({ instruction: "Shorten" });
      await renderPanel();
      fireEvent.click(screen.getByLabelText(inlineAi.submit));
      await screen.findByRole("button", { name: inlineAi.accept });
      expect(inline.runInlineCompletion).toHaveBeenCalledWith(
        expect.objectContaining({ preferences: "Use British English." }),
      );
    });

    it("keeps typed text when a preset runs", async () => {
      openSession();
      await renderPanel();
      fireEvent.change(promptBox(), { target: { value: "Keep the citations" } });
      fireEvent.click(screen.getByText(core.inlineAi.grammar));
      await screen.findByRole("button", { name: inlineAi.accept });
      expect(inline.runInlineCompletion.mock.calls[0][0].instruction).toBe(
        "Fix any spelling and grammar mistakes in the selected text.\nKeep the citations",
      );
    });

    it("saves the typed instruction, picks it and clears the box", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      fireEvent.change(promptBox(), { target: { value: "Use a formal tone" } });
      fireEvent.click(screen.getByRole("button", { name: savedUi.save }));
      const name = screen.getByRole("textbox", { name: savedUi.nameLabel });
      fireEvent.change(name, { target: { value: "Formal" } });
      fireEvent.keyDown(name, { key: "Enter" });

      await waitFor(() => expect(tauri.setConfig).toHaveBeenCalled());
      const written = tauri.setConfig.mock.calls[0][0] as AppConfig;
      const added = written.ai_saved_instructions?.[2];
      expect(added).toMatchObject({ name: "Formal", text: "Use a formal tone" });
      await waitFor(() => expect(useInlineEditStore.getState().picked).toEqual([added?.id]));
      expect(useInlineEditStore.getState().session?.instruction).toBe("");
      expect(await screen.findByRole("button", { name: "Formal" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByRole("button", { name: savedUi.save })).not.toBeInTheDocument();
    });

    it("offers no save for text that is already saved", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession({ instruction: QUOTES.text });
      await renderPanel();
      expect(screen.queryByRole("button", { name: savedUi.save })).not.toBeInTheDocument();
    });

    it("cancels naming with Escape and keeps the prompt open", async () => {
      openSession({ instruction: "Use a formal tone" });
      await renderPanel();
      fireEvent.click(screen.getByRole("button", { name: savedUi.save }));
      const name = screen.getByRole("textbox", { name: savedUi.nameLabel });
      const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        name.dispatchEvent(escapeKey);
      });
      expect(useInlineEditStore.getState().session).not.toBeNull();
      expect(screen.queryByRole("textbox", { name: savedUi.nameLabel })).not.toBeInTheDocument();
    });

    it("hands the picked instructions to the assistant", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      useInlineEditStore.setState({ picked: ["keep"] });
      openSession();
      await renderPanel();
      setPhase("reviewing", { proposed: "HELLO" });
      fireEvent.click(screen.getByRole("button", { name: inlineAi.openInChat }));
      const [prompt] = handoff.handoffToAssistant.mock.calls[0];
      expect(prompt).toContain(`Instructions:\n- ${KEEP.text}`);
      expect(prompt).not.toContain("(no instruction)");
    });

    it("opens Settings at the saved instructions", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      fireEvent.click(screen.getByRole("button", { name: savedUi.manage }));
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(useSettingsStore.getState()).toMatchObject({
        settingsOpen: true,
        settingsInitialSection: "ai",
        settingsScrollTarget: "ai-saved-instructions",
      });
    });

    it("tells the user when saving fails", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession({ instruction: "Use a formal tone" });
      await renderPanel();
      tauri.setConfig.mockRejectedValueOnce(new Error("disk full"));
      fireEvent.click(screen.getByRole("button", { name: savedUi.save }));
      fireEvent.keyDown(screen.getByRole("textbox", { name: savedUi.nameLabel }), { key: "Enter" });
      await waitFor(() => expect(log.logError).toHaveBeenCalledWith("ai", expect.any(Error)));
      expect(useInlineEditStore.getState().picked).toEqual([]);
      expect(useInlineEditStore.getState().session?.instruction).toBe("Use a formal tone");
    });
  });

  describe("keys meant for something else", () => {
    function popup(role: string) {
      const element = document.createElement("div");
      element.setAttribute("role", role);
      const field = document.createElement("input");
      element.append(field);
      document.body.append(element);
      return { element, field };
    }

    function press(target: HTMLElement, key: string) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    }

    it("leaves Escape to an open dialog or menu", async () => {
      openSession({ instruction: "Shorten" });
      await renderPanel();
      for (const role of ["dialog", "menu", "listbox"]) {
        const { element, field } = popup(role);
        expect(press(field, "Escape").defaultPrevented).toBe(false);
        expect(useInlineEditStore.getState().session).not.toBeNull();
        element.remove();
      }
    });

    it("leaves Enter to a dialog while a change waits for review", async () => {
      openSession({ instruction: "Capitalise" });
      await renderPanel();
      setPhase("reviewing", { proposed: "HELLO" });
      const { element, field } = popup("dialog");
      expect(press(field, "Enter").defaultPrevented).toBe(false);
      expect(view?.state.doc.toString()).toBe("hello world");
      element.remove();
      expect(press(document.body, "Enter").defaultPrevented).toBe(true);
      expect(view?.state.doc.toString()).toBe("HELLO world");
    });

    it("gives the keyboard back to the editor when the prompt closes", async () => {
      openSession({ instruction: "Shorten" });
      await renderPanel();
      const focus = vi.spyOn(view as EditorView, "focus");
      press(document.body, "Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(focus).toHaveBeenCalledOnce();
    });

    it("still handles keys inside a dialog that holds the editor", async () => {
      const host = document.createElement("div");
      host.setAttribute("role", "dialog");
      document.body.append(host);
      if (view) host.append(view.dom);
      openSession({ instruction: "Shorten" });
      await renderPanel();
      press(view?.contentDOM ?? host, "Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
      host.remove();
    });
  });
});
