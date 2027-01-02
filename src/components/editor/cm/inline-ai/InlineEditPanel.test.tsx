// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { slideTo } from "@/components/ai/acp/tests/slide-to";
import type { AssistantModelPickerProps } from "@/components/ai/assistant-contracts";
import aiUi from "@/i18n/locales/en/ai.json" with { type: "json" };
import common from "@/i18n/locales/en/common.json" with { type: "json" };
import en from "@/i18n/locales/en/editor.json" with { type: "json" };
import type { addCitation as addCitationFn } from "@/features/citation";
import type { InlineEditArgs, referenceQuery as referenceQueryFn } from "@/lib/ai-inline";
import { LATEX_ENGINE, UNKNOWN_ENGINE } from "@/lib/document-engine";
import type { LiteratureRecord, LiteratureSearchOptions, LiteratureSearchResponse } from "@/lib/literature-search";
import type { OllamaModelInfo } from "@/lib/ollama";
import type { AppConfig } from "@/lib/tauri";
import { cancelWord } from "@/lib/test-utils";
import { useFilesStore } from "@/store/files";
import { useInlineEditStore, type Phase } from "@/store/inlineEdit";
import { useIndexStore } from "@/store/project-index";
import { useSettingsStore } from "@/store/settings";
import { useTourStore } from "@/store/tours";

const tauri = vi.hoisted(() => ({
  getConfig: vi.fn(async (): Promise<Partial<AppConfig>> => ({})),
  setConfig: vi.fn(async (_config: unknown) => {}),
}));
const inline = vi.hoisted(() => ({
  runInlineCompletion: vi.fn(async (_args: InlineEditArgs): Promise<string> => ""),
  referenceQuery: vi.fn(async (_args: Parameters<typeof referenceQueryFn>[0]): Promise<string> => ""),
}));
const ollama = vi.hoisted(() => ({
  listOllamaModels: vi.fn(async (_host: string): Promise<string[]> => []),
  listOllamaModelDetails: vi.fn(async (_host: string): Promise<OllamaModelInfo[]> => []),
}));
const literature = vi.hoisted(() => ({
  searchLiterature: vi.fn(
    async (_options: LiteratureSearchOptions): Promise<LiteratureSearchResponse> => ({
      results: [],
      runs: [],
      searchedAt: 0,
      cached: false,
    }),
  ),
}));
const citations = vi.hoisted(() => ({
  addCitation: vi.fn(
    async (..._args: Parameters<typeof addCitationFn>): Promise<Awaited<ReturnType<typeof addCitationFn>>> => ({
      key: "",
      cite: null,
    }),
  ),
}));
const citeInsert = vi.hoisted(() => ({
  insertCitationKeys: vi.fn((_keys: readonly string[], _at: number): string | null => null),
}));
const clipboard = vi.hoisted(() => ({ writeClipboardText: vi.fn(async (_text: string) => {}) }));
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
vi.mock("@/lib/ollama", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ollama")>()),
  ...ollama,
}));
vi.mock("@/lib/literature-search", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/literature-search")>()),
  ...literature,
}));
vi.mock("@/features/citation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/citation")>()),
  ...citations,
}));
vi.mock("@/features/cite-insert", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/cite-insert")>()),
  ...citeInsert,
}));
vi.mock("@/lib/clipboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/clipboard")>()),
  ...clipboard,
}));
vi.mock("@/features/assistant-handoff", () => handoff);
vi.mock("@/lib/log", () => log);
vi.mock("@/components/ai/model-picker/AssistantModelPicker", () => ({
  AssistantModelPicker: ({ model }: AssistantModelPickerProps) => (
    <div data-testid="inline-model-picker" aria-disabled={model.disabled === true}>
      <span data-testid="inline-model">{model.selectedLabel}</span>
      <span data-testid="inline-model-id">{`${model.selectedEntryId}:${model.selectedModelId}`}</span>
      {model.sources.flatMap((source) =>
        source.entries.flatMap((entry) => {
          const groups = source.groupsFor(entry.id);
          if (groups === "after-start") return [];
          return groups.flatMap((group) =>
            group.models.map((option) => (
              <button key={`${entry.id}/${option.id}`} type="button" onClick={() => model.onPick(entry.id, option.id)}>
                {`${entry.id}/${option.id}`}
              </button>
            )),
          );
        }),
      )}
    </div>
  ),
}));

import { resetProviderConfigCache } from "@/components/ai/provider-config";
import { setEditorView } from "@/components/editor/cm/controller";
import { InlineEditPanel } from "./InlineEditPanel";

const inlineAi = en.inlineAi;
const actionsUi = en.inlineAi.actions;
const referencesUi = en.inlineAi.references;
const savedUi = en.savedInstructions;
const composerUi = aiUi.composer;
const KEEP = { id: "keep", name: "Keep formatting", text: "Keep the formatting." };
const QUOTES = { id: "quotes", name: "Quotes", text: "Don't change quoted text." };
const CONFIGURED = { ai_provider: "openai", ai_model: "gpt-6-astra", ai_keys: { openai: "sk-test" } };
const ASTRA = { provider_id: "openai", model_id: "gpt-6-astra" };

let view: EditorView | null = null;

function mountEditor(doc: string) {
  setEditorView(null);
  view?.destroy();
  view = new EditorView({ state: EditorState.create({ doc }), parent: document.body });
  setEditorView(view);
}

function editorText(): string {
  return view?.state.doc.toString() ?? "";
}

function openSession(
  overrides: Partial<{ from: number; to: number; original: string; instruction: string; autoRun: boolean }> = {},
) {
  useInlineEditStore.getState().open({ from: 0, to: 5, original: "hello", ...overrides });
}

async function renderPanel() {
  const result = render(<InlineEditPanel />);
  await waitFor(() => expect(tauri.getConfig).toHaveBeenCalled());
  await act(async () => {});
  return result;
}

function setPhase(phase: Phase, extra: object = {}) {
  act(() => {
    useInlineEditStore.setState((state) => (state.session ? { session: { ...state.session, phase, ...extra } } : state));
  });
}

function promptBox(): HTMLElement {
  return screen.getByRole("combobox", { name: inlineAi.promptPlaceholderShort });
}

function refineBox(): HTMLElement {
  return screen.getByRole("combobox", { name: inlineAi.refinePlaceholder });
}

function typeInto(box: HTMLElement, text: string) {
  fireEvent.change(box, { target: { value: text } });
}

function send() {
  fireEvent.click(screen.getByRole("button", { name: composerUi.send }));
}

function ask(text: string) {
  typeInto(promptBox(), text);
  send();
}

function action(label: string): HTMLElement {
  return within(screen.getByTestId("inline-ai-actions")).getByRole("button", { name: label });
}

function replies(...texts: string[]) {
  for (const text of texts) {
    inline.runInlineCompletion.mockImplementationOnce(async ({ onToken }) => {
      onToken?.(text);
      return text;
    });
  }
}

function pending(): { signal: () => AbortSignal | null } {
  let signal: AbortSignal | null = null;
  inline.runInlineCompletion.mockImplementationOnce(
    (args) =>
      new Promise((_resolve, reject) => {
        signal = args.signal ?? null;
        args.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  return { signal: () => signal };
}

async function reviewOf(instruction: string, proposed: string) {
  replies(proposed);
  ask(instruction);
  await screen.findByTestId("inline-ai-review");
}

function lastRun(): InlineEditArgs {
  const call = inline.runInlineCompletion.mock.calls.at(-1);
  if (!call) throw new Error("no inline run");
  return call[0];
}

function pickMore(label: string) {
  fireEvent.click(screen.getByTestId("inline-ai-more"));
  fireEvent.click(screen.getByRole("menuitem", { name: label }));
}

function moreItems(): string[] {
  fireEvent.click(screen.getByTestId("inline-ai-more"));
  const items = screen.getAllByRole("menuitem").map((item) => item.textContent ?? "");
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  return items;
}

function key(name: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetProviderConfigCache();
  tauri.getConfig.mockResolvedValue(CONFIGURED);
  ollama.listOllamaModels.mockResolvedValue([]);
  ollama.listOllamaModelDetails.mockResolvedValue([]);
  inline.runInlineCompletion.mockImplementation(async ({ onToken }) => {
    onToken?.("HELLO");
    return "HELLO";
  });
  inline.referenceQuery.mockResolvedValue("");
  useInlineEditStore.setState({ session: null, model: null, effort: null });
  useFilesStore.setState({ engine: UNKNOWN_ENGINE, engineLoaded: false, activePath: null });
  useIndexStore.setState({ texts: {} });
  useTourStore.setState({ activeTourId: null });
  useSettingsStore.setState({ settingsOpen: false });
  mountEditor("hello world");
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
    expect(screen.getByText(inlineAi.setUpProviderHint)).toBeInTheDocument();
    expect(screen.queryByTestId("inline-ai-composer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: inlineAi.openAiSettings })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: inlineAi.openAiSettings }));
    expect(useInlineEditStore.getState().session).toBeNull();
    expect(useSettingsStore.getState()).toMatchObject({ settingsOpen: true, settingsInitialSection: "ai" });
  });

  it("edits with the CLI agent picked for Tools when no provider is set up", async () => {
    tauri.getConfig.mockResolvedValue({
      ai_tools_model: { provider: "acp:claude", model: "default", label: "Claude Code" },
    });
    openSession();
    await renderPanel();
    expect(screen.queryByText(inlineAi.setUpProvider)).toBeNull();
    expect(screen.getByTestId("inline-model")).toHaveTextContent("Claude Code");
    expect(screen.getByTestId("inline-model-picker")).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByTestId("ai-effort-selector")).not.toBeInTheDocument();
    await reviewOf("Shorten", "HI");
    expect(lastRun()).toMatchObject({ instruction: "Shorten", model: undefined, effort: undefined });
  });

  it("keeps the prompt usable when the config cannot be read", async () => {
    tauri.getConfig.mockRejectedValue(new Error("no config"));
    openSession();
    await renderPanel();
    expect(promptBox()).toBeEnabled();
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
      window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: CONFIGURED }));
    });
    expect(promptBox()).toBeInTheDocument();
  });

  describe("prompt", () => {
    it("focuses the box, names the selected lines and lists every action", async () => {
      mountEditor("hello\nworld\nagain");
      useFilesStore.setState({ activePath: "chapters/intro.tex" });
      openSession({ from: 0, to: 11, original: "hello\nworld" });
      await renderPanel();
      await waitFor(() => expect(promptBox()).toHaveFocus());
      expect(screen.getByTestId("composer-context-chip")).toHaveTextContent("intro.tex, lines 1-2");
      const rows = within(screen.getByTestId("inline-ai-actions")).getAllByRole("button");
      expect(rows.map((row) => row.textContent)).toEqual([
        actionsUi.improve,
        actionsUi.grammar,
        actionsUi.shorter,
        actionsUi.expand,
        actionsUi.paraphrase,
        actionsUi.translate,
        actionsUi.references,
      ]);
    });

    it("names a one-line selection by its line and offers the engine's fix", async () => {
      useFilesStore.setState({ activePath: "main.tex", engine: LATEX_ENGINE, engineLoaded: true });
      openSession();
      await renderPanel();
      expect(screen.getByTestId("composer-context-chip")).toHaveTextContent("main.tex, line 1");
      expect(action(actionsUi.fixSource.replace("{{engine}}", "LaTeX"))).toBeInTheDocument();
    });

    it("hides the actions once something is typed", async () => {
      openSession();
      await renderPanel();
      typeInto(promptBox(), "Make it friendlier");
      expect(useInlineEditStore.getState().session?.instruction).toBe("Make it friendlier");
      expect(screen.queryByTestId("inline-ai-actions")).not.toBeInTheDocument();
      typeInto(promptBox(), "  ");
      expect(screen.getByTestId("inline-ai-actions")).toBeInTheDocument();
    });

    it("runs an action with its instruction, the engine and the text around the selection", async () => {
      mountEditor("before hello after");
      useFilesStore.setState({ engine: LATEX_ENGINE, engineLoaded: true });
      openSession({ from: 7, to: 12, original: "hello" });
      await renderPanel();
      fireEvent.click(action(actionsUi.grammar));
      await screen.findByTestId("inline-ai-review");
      expect(inline.runInlineCompletion).toHaveBeenCalledOnce();
      expect(lastRun()).toMatchObject({
        instruction: "Fix any spelling and grammar mistakes in the selected text.",
        selection: "hello",
        engine: LATEX_ENGINE,
        context: { before: "before ", after: " after" },
        previous: undefined,
      });
    });

    it("streams a typed instruction and then shows the review", async () => {
      openSession();
      await renderPanel();
      inline.runInlineCompletion.mockImplementationOnce(async ({ onToken }) => {
        onToken?.("Hello");
        onToken?.("Hello there");
        return "Hello there";
      });
      ask("  Make it friendlier  ");
      await screen.findByTestId("inline-ai-review");
      expect(lastRun()).toMatchObject({ instruction: "Make it friendlier", selection: "hello", engine: undefined });
      expect(useInlineEditStore.getState().session).toMatchObject({
        phase: "reviewing",
        instruction: "",
        proposed: "Hello there",
        versions: ["Hello there"],
        version: 0,
      });
      expect(refineBox()).toHaveValue("");
    });

    it("accepts the reply without the code fence the model put around it", async () => {
      openSession();
      await renderPanel();
      inline.runInlineCompletion.mockImplementationOnce(async ({ onToken }) => {
        onToken?.("```latex\nHI\n```");
        return "HI";
      });
      ask("Shorten");
      fireEvent.click(await screen.findByTestId("inline-ai-accept"));
      expect(editorText()).toBe("HI world");
    });

    it("sends the typed instruction with Enter but never an empty one", async () => {
      openSession();
      await renderPanel();
      fireEvent.keyDown(promptBox(), { key: "Enter" });
      expect(inline.runInlineCompletion).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: composerUi.send })).toBeDisabled();
      typeInto(promptBox(), "Shorten");
      fireEvent.keyDown(promptBox(), { key: "Enter" });
      await screen.findByTestId("inline-ai-review");
      expect(lastRun().instruction).toBe("Shorten");
    });

    it("asks about the text as it is when the run starts, after someone changed it", async () => {
      openSession();
      await renderPanel();
      act(() => view?.dispatch({ changes: { from: 0, to: 5, insert: "HELLO" } }));
      ask("Make it friendlier");
      await waitFor(() => expect(inline.runInlineCompletion).toHaveBeenCalled());
      expect(lastRun().selection).toBe("HELLO");
      expect(useInlineEditStore.getState().session?.original).toBe("HELLO");
    });

    it("sends the custom instructions from Settings", async () => {
      tauri.getConfig.mockResolvedValue({ ...CONFIGURED, ai_system_prompt: "Use British English." });
      openSession();
      await renderPanel();
      await reviewOf("Shorten", "HI");
      expect(lastRun().preferences).toBe("Use British English.");
    });

    it("closes from the corner button and gives the keyboard back to the editor", async () => {
      openSession();
      await renderPanel();
      const focus = vi.spyOn(view as EditorView, "focus");
      fireEvent.click(screen.getByRole("button", { name: common.actions.close }));
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(focus).toHaveBeenCalledOnce();
    });
  });

  describe("saved instructions", () => {
    const withSaved = { ...CONFIGURED, ai_saved_instructions: [KEEP, QUOTES], ai_saved_instruction_uses: { quotes: 3 } };

    it("lists them most used first, runs one and counts the use", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      const list = screen.getByTestId("inline-ai-actions");
      expect(within(list).getByText(savedUi.label)).toBeInTheDocument();
      const names = within(list)
        .getAllByRole("button")
        .map((row) => row.textContent)
        .filter((name) => name === KEEP.name || name === QUOTES.name);
      expect(names).toEqual([QUOTES.name, KEEP.name]);
      fireEvent.click(action(KEEP.name));
      await screen.findByTestId("inline-ai-review");
      expect(lastRun().instruction).toBe(KEEP.text);
      await waitFor(() =>
        expect(tauri.setConfig).toHaveBeenCalledWith(
          expect.objectContaining({ ai_saved_instruction_uses: { keep: 1, quotes: 3 } }),
        ),
      );
    });

    it("opens Settings at the saved instructions", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      fireEvent.click(action(savedUi.manage));
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(useSettingsStore.getState()).toMatchObject({
        settingsOpen: true,
        settingsInitialSection: "ai",
        settingsScrollTarget: "ai-saved-instructions",
      });
    });

    it("shows no saved section when none are saved", async () => {
      openSession();
      await renderPanel();
      expect(within(screen.getByTestId("inline-ai-actions")).queryByText(savedUi.label)).not.toBeInTheDocument();
    });

    it("saves a typed instruction from the review menu", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      await reviewOf("Use a formal tone in every sentence here", "HELLO");
      pickMore(savedUi.save);
      await waitFor(() => expect(tauri.setConfig).toHaveBeenCalled());
      const written = tauri.setConfig.mock.calls[0][0] as AppConfig;
      expect(written.ai_saved_instructions?.[2]).toMatchObject({
        name: "Use a formal tone in every",
        text: "Use a formal tone in every sentence here",
      });
    });

    it("offers no save for an action or for text that is already saved", async () => {
      tauri.getConfig.mockResolvedValue(withSaved);
      openSession();
      await renderPanel();
      fireEvent.click(action(actionsUi.shorter));
      await screen.findByTestId("inline-ai-review");
      expect(moreItems()).not.toContain(savedUi.save);

      act(() => useInlineEditStore.getState().reset());
      openSession();
      await screen.findByTestId("inline-ai-composer");
      await reviewOf(QUOTES.text, "HELLO");
      expect(moreItems()).not.toContain(savedUi.save);
    });

    it("tells the user when saving fails", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Use a formal tone", "HELLO");
      tauri.setConfig.mockRejectedValueOnce(new Error("disk full"));
      pickMore(savedUi.save);
      await waitFor(() => expect(log.logError).toHaveBeenCalledWith("ai", expect.any(Error)));
      expect(useInlineEditStore.getState().session?.phase).toBe("reviewing");
    });
  });

  describe("model and effort", () => {
    it("shows the inline model and keeps a new pick to inline edits", async () => {
      openSession();
      await renderPanel();
      expect(screen.getByTestId("inline-model")).toHaveTextContent("GPT-6 Astra");
      fireEvent.click(screen.getByRole("button", { name: "openai/gpt-6-luna" }));
      expect(useInlineEditStore.getState().model).toEqual({ provider: "openai", model: "gpt-6-luna" });
      expect(screen.getByTestId("inline-model")).toHaveTextContent("GPT-6 Luna");
      await reviewOf("Shorten", "HI");
      expect(lastRun().model).toEqual({ provider_id: "openai", model_id: "gpt-6-luna" });
      expect(tauri.setConfig).not.toHaveBeenCalled();
    });

    it("falls back to the app's model when the inline pick is no longer offered", async () => {
      useInlineEditStore.setState({ model: { provider: "anthropic", model: "claude-opus-5-5" } });
      openSession();
      await renderPanel();
      expect(screen.getByTestId("inline-model-id")).toHaveTextContent("openai:gpt-6-astra");
      await reviewOf("Shorten", "HI");
      expect(lastRun().model).toEqual(ASTRA);
    });

    it("locks the model while a run streams", async () => {
      openSession();
      await renderPanel();
      expect(screen.getByTestId("inline-model-picker")).toHaveAttribute("aria-disabled", "false");
      pending();
      ask("Shorten");
      await screen.findByTestId("inline-ai-working");
      expect(screen.getByTestId("inline-model-picker")).toHaveAttribute("aria-disabled", "true");
    });

    it("starts at low effort and sends the effort picked for inline edits", async () => {
      openSession();
      await renderPanel();
      const effort = screen.getByTestId("ai-effort-selector");
      expect(effort).toHaveAccessibleName(aiUi.effort.ariaLabel.replace("{{level}}", aiUi.effort.levels.low));
      await reviewOf("Shorten", "HI");
      expect(lastRun().effort).toBe("low");

      fireEvent.click(screen.getByTestId("ai-effort-selector"));
      const slider = await slideTo("high");
      expect(useInlineEditStore.getState().effort).toBe("high");
      fireEvent.keyDown(slider, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(
        aiUi.effort.ariaLabel.replace("{{level}}", aiUi.effort.levels.high),
      );
      typeInto(refineBox(), "Shorter");
      send();
      await waitFor(() => expect(inline.runInlineCompletion).toHaveBeenCalledTimes(2));
      expect(lastRun().effort).toBe("high");
      expect(tauri.setConfig).not.toHaveBeenCalled();
    });

    it("turns thinking off by default on a model that only switches it", async () => {
      tauri.getConfig.mockResolvedValue({
        ai_provider: "ollama",
        ai_model: "qwen3",
        ai_keys: { ollama: "http://localhost:11434" },
      });
      ollama.listOllamaModels.mockResolvedValue(["qwen3"]);
      ollama.listOllamaModelDetails.mockResolvedValue([{ name: "qwen3", capabilities: ["thinking"], stopsThinking: true }]);
      openSession();
      await renderPanel();
      await waitFor(() =>
        expect(screen.getByTestId("ai-effort-selector")).toHaveAccessibleName(
          aiUi.effort.ariaLabel.replace("{{level}}", common.state.off),
        ),
      );
      await reviewOf("Shorten", "HI");
      expect(lastRun()).toMatchObject({ model: { provider_id: "ollama", model_id: "qwen3" }, effort: "none" });
    });

    it.each([
      ["on this computer", "http://localhost:13305/v1", true],
      ["on the internet", "https://gw.example/v1", false],
    ])("tells the request that the model runs %s", async (_name, baseURL, local) => {
      tauri.getConfig.mockResolvedValue({
        ai_provider: "lemonade",
        ai_model: "Qwen3-4B",
        ai_custom_providers: [{ id: "lemonade", name: "Lemonade", baseURL, keyOptional: true }],
      });
      openSession();
      await renderPanel();
      await reviewOf("Shorten", "HI");
      expect(lastRun()).toMatchObject({ model: { provider_id: "lemonade", model_id: "Qwen3-4B" }, local });
    });

    it("offers no effort for a model that has none", async () => {
      tauri.getConfig.mockResolvedValue({ ...CONFIGURED, ai_model: "gpt-4o-mini" });
      openSession();
      await renderPanel();
      expect(screen.queryByTestId("ai-effort-selector")).not.toBeInTheDocument();
      await reviewOf("Shorten", "HI");
      expect(lastRun().effort).toBeUndefined();
    });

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
      expect(screen.getByTestId("inline-model-id")).toHaveTextContent("openai:my-finetune");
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
      expect(screen.getByTestId("inline-model-id")).toHaveTextContent("lemonade:Qwen3-4B");
      expect(screen.getByTestId("inline-model")).toHaveTextContent("Qwen3 4B");
      expect(screen.getByText("lemonade/Llama-3.2-1B")).toBeInTheDocument();
      expect(screen.queryByText("lemonade/off")).not.toBeInTheDocument();
      expect(screen.queryByText(/^gated\//)).not.toBeInTheDocument();
      expect(screen.getByText("openai/gpt-fetched")).toBeInTheDocument();
      expect(screen.queryByText("openai/gpt-6-luna")).not.toBeInTheDocument();
    });

    it("does not offer the old default model that a custom provider never had", async () => {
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
      expect(screen.getByTestId("inline-model-id")).toHaveTextContent("lemonade:Qwen3-4B");
      expect(screen.queryByText("lemonade/gpt-4o-mini")).not.toBeInTheDocument();
    });
  });

  describe("streaming", () => {
    it("shows what it is working on and stops back to the prompt without a failure", async () => {
      openSession();
      await renderPanel();
      const run = pending();
      ask("Shorten");
      const working = await screen.findByTestId("inline-ai-working");
      expect(working).toHaveTextContent("Shorten");
      expect(screen.queryByTestId("inline-ai-actions")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: composerUi.stop }));
      await act(async () => {});
      expect(run.signal()?.aborted).toBe(true);
      expect(useInlineEditStore.getState().session).toMatchObject({ phase: "prompting", proposed: "" });
      expect(screen.queryByTestId("inline-ai-working")).not.toBeInTheDocument();
      expect(promptBox()).toBeInTheDocument();
      expect(log.logError).not.toHaveBeenCalled();
    });

    it("names the action it runs", async () => {
      openSession();
      await renderPanel();
      pending();
      fireEvent.click(action(actionsUi.paraphrase));
      expect(await screen.findByTestId("inline-ai-working")).toHaveTextContent(actionsUi.paraphrase);
    });

    it("stops a refine back to the version under review", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      const run = pending();
      typeInto(refineBox(), "Shorter");
      send();
      await screen.findByTestId("inline-ai-working");
      fireEvent.click(screen.getByRole("button", { name: composerUi.stop }));
      await act(async () => {});
      expect(run.signal()?.aborted).toBe(true);
      expect(useInlineEditStore.getState().session).toMatchObject({ phase: "reviewing", proposed: "HELLO", version: 0 });
      expect(screen.getByTestId("inline-ai-review")).toBeInTheDocument();
    });

    it("aborts an in-flight request when it unmounts", async () => {
      openSession();
      const { unmount } = await renderPanel();
      const run = pending();
      ask("Shorten");
      await waitFor(() => expect(run.signal()).not.toBeNull());
      unmount();
      expect(run.signal()?.aborted).toBe(true);
    });
  });

  describe("review", () => {
    it("accepts the proposal into the editor", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      fireEvent.click(screen.getByTestId("inline-ai-accept"));
      expect(editorText()).toBe("HELLO world");
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("rejects the proposal without touching the editor", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      fireEvent.click(screen.getByTestId("inline-ai-reject"));
      expect(editorText()).toBe("hello world");
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("ignores accept and reject when no editor is mounted", async () => {
      setEditorView(null);
      openSession({ instruction: "Capitalise" });
      await renderPanel();
      setPhase("reviewing", { proposed: "HELLO" });
      fireEvent.click(screen.getByTestId("inline-ai-accept"));
      fireEvent.click(screen.getByTestId("inline-ai-reject"));
      expect(useInlineEditStore.getState().session?.phase).toBe("reviewing");
    });

    it("retries the same instruction as a new version", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      expect(within(screen.getByTestId("inline-ai-review")).queryByText(/Version/)).not.toBeInTheDocument();
      replies("Hello!");
      fireEvent.click(screen.getByTestId("inline-ai-retry"));
      await waitFor(() => expect(useInlineEditStore.getState().session?.proposed).toBe("Hello!"));
      expect(inline.runInlineCompletion).toHaveBeenCalledTimes(2);
      expect(lastRun()).toMatchObject({ instruction: "Capitalise", previous: undefined });
      expect(screen.getByText(inlineAi.version.replace("{{current}}", "2").replace("{{total}}", "2"))).toBeInTheDocument();
    });

    it("refines the last version with a typed follow-up", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      replies("HI");
      typeInto(refineBox(), "Shorter");
      fireEvent.keyDown(refineBox(), { key: "Enter" });
      await waitFor(() => expect(useInlineEditStore.getState().session?.proposed).toBe("HI"));
      expect(lastRun()).toMatchObject({ instruction: "Shorter", selection: "hello", previous: "HELLO" });
      expect(useInlineEditStore.getState().session).toMatchObject({ versions: ["HELLO", "HI"], version: 1 });
      expect(editorText()).toBe("hello world");
    });

    it("retries a refine against the same version it refined", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      replies("HI", "HEY");
      typeInto(refineBox(), "Shorter");
      fireEvent.keyDown(refineBox(), { key: "Enter" });
      await waitFor(() => expect(useInlineEditStore.getState().session?.proposed).toBe("HI"));
      fireEvent.click(screen.getByTestId("inline-ai-retry"));
      await waitFor(() => expect(useInlineEditStore.getState().session?.proposed).toBe("HEY"));
      expect(lastRun()).toMatchObject({ instruction: "Shorter", previous: "HELLO" });
    });

    it("leaves Enter to a focused button instead of accepting", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      const reject = screen.getByTestId("inline-ai-reject");
      reject.focus();
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      act(() => {
        reject.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(false);
      expect(editorText()).toBe("hello world");
      expect(useInlineEditStore.getState().session?.phase).toBe("reviewing");
    });

    it("steps between versions from the more menu", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      replies("HI");
      typeInto(refineBox(), "Shorter");
      send();
      await screen.findByText(inlineAi.version.replace("{{current}}", "2").replace("{{total}}", "2"));
      expect(moreItems()).not.toContain(inlineAi.nextVersion);

      pickMore(inlineAi.previousVersion);
      await screen.findByText(inlineAi.version.replace("{{current}}", "1").replace("{{total}}", "2"));
      expect(useInlineEditStore.getState().session).toMatchObject({ version: 0, proposed: "HELLO" });
      expect(moreItems()).not.toContain(inlineAi.previousVersion);

      pickMore(inlineAi.nextVersion);
      await waitFor(() => expect(useInlineEditStore.getState().session).toMatchObject({ version: 1, proposed: "HI" }));
      fireEvent.click(screen.getByTestId("inline-ai-accept"));
      expect(editorText()).toBe("HI world");
    });

    it("puts a long edit side by side and keeps a short one inline", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      expect(screen.queryByTestId("inline-ai-compare")).not.toBeInTheDocument();

      replies("Hello there,\nthis is a much\nlonger answer");
      fireEvent.click(screen.getByTestId("inline-ai-retry"));
      const compare = await screen.findByTestId("inline-ai-compare");
      expect(within(compare).getByText(inlineAi.original)).toBeInTheDocument();
      expect(within(compare).getByText(inlineAi.revised)).toBeInTheDocument();
      expect(compare).toHaveTextContent("longer answer");
      expect(refineBox()).toBeInTheDocument();
    });

    it("continues in chat with the instruction and both texts, without sending", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      pickMore(inlineAi.openInChat);
      expect(handoff.handoffToAssistant).toHaveBeenCalledOnce();
      const [prompt, options] = handoff.handoffToAssistant.mock.calls[0];
      expect(prompt).toContain("Instruction: Capitalise");
      expect(prompt).toContain("Original selection:\n```\nhello\n```");
      expect(prompt).toContain("Proposed rewrite so far:\n```\nHELLO\n```");
      expect(options).toEqual({ autoSend: false });
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("hands over a bare selection when there is no instruction or proposal yet", async () => {
      openSession();
      await renderPanel();
      setPhase("reviewing", { proposed: "" });
      pickMore(inlineAi.openInChat);
      const [prompt] = handoff.handoffToAssistant.mock.calls[0];
      expect(prompt).toContain("Instruction: (no instruction)");
      expect(prompt).not.toContain("Proposed rewrite so far");
    });

    it("copies the revised text", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      pickMore(inlineAi.copyRevised);
      expect(clipboard.writeClipboardText).toHaveBeenCalledWith("HELLO");
      expect(useInlineEditStore.getState().session?.phase).toBe("reviewing");
    });

    it("says there is no change, with nothing to accept, when the AI returns the same text", async () => {
      openSession();
      await renderPanel();
      replies("hello\n");
      ask("Fix the grammar");
      expect(await screen.findByText(inlineAi.noChange)).toBeInTheDocument();
      expect(screen.queryByTestId("inline-ai-accept")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: inlineAi.retry }));
      await waitFor(() => expect(inline.runInlineCompletion).toHaveBeenCalledTimes(2));
      await screen.findByTestId("inline-ai-review");
      expect(lastRun().instruction).toBe("Fix the grammar");
    });

    it("dismisses the no-change note without touching the editor", async () => {
      openSession();
      await renderPanel();
      replies("hello");
      ask("Fix the grammar");
      await screen.findByText(inlineAi.noChange);
      fireEvent.click(screen.getByRole("button", { name: inlineAi.dismiss }));
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(editorText()).toBe("hello world");
    });

    it.each(["  hello", "hello  ", "hello\n\n"])("offers a change of spaces or blank lines alone (%j)", async (proposed) => {
      openSession();
      await renderPanel();
      await reviewOf("Fix the spacing", proposed);
      fireEvent.click(screen.getByTestId("inline-ai-accept"));
      expect(editorText().startsWith(proposed)).toBe(true);
    });
  });

  describe("failure", () => {
    it("shows the failure and retries the same request", async () => {
      openSession();
      await renderPanel();
      const failure = new Error("provider timed out");
      inline.runInlineCompletion.mockRejectedValueOnce(failure);
      ask("Shorten");
      await screen.findByText(inlineAi.generateFailed.replace("{{message}}", "provider timed out"));
      expect(log.logError).toHaveBeenCalledWith("ai", failure);
      replies("HI");
      fireEvent.click(screen.getByRole("button", { name: inlineAi.retry }));
      await screen.findByTestId("inline-ai-review");
      expect(inline.runInlineCompletion).toHaveBeenCalledTimes(2);
      expect(lastRun().instruction).toBe("Shorten");
    });

    it("says in plain words when the provider cannot be reached, in a card", async () => {
      openSession();
      await renderPanel();
      inline.runInlineCompletion.mockRejectedValueOnce(
        new Error("[transport] Could not reach the provider. error sending request for url (http://127.0.0.1:11434/v1/chat/completions)"),
      );
      ask("Shorten");
      const shown = await screen.findByText(
        inlineAi.generateFailed.replace("{{message}}", aiUi.chat.errorHints.unreachable),
      );
      expect(shown.textContent).not.toContain("[transport]");
      expect(shown.closest(".border-destructive\\/30")).not.toBeNull();
    });

    it("goes back to the prompt on retry when nothing ran yet, and dismisses", async () => {
      openSession();
      await renderPanel();
      setPhase("error", { error: "lost" });
      fireEvent.click(screen.getByRole("button", { name: inlineAi.retry }));
      expect(useInlineEditStore.getState().session).toMatchObject({ phase: "prompting", error: undefined });
      expect(promptBox()).toBeInTheDocument();
      expect(inline.runInlineCompletion).not.toHaveBeenCalled();

      setPhase("error", { error: "lost" });
      fireEvent.click(screen.getByRole("button", { name: inlineAi.dismiss }));
      expect(useInlineEditStore.getState().session).toBeNull();
    });
  });

  describe("withdrawn by someone else's edit", () => {
    function withdraw() {
      act(() => useInlineEditStore.getState().withdraw());
    }

    it("shows a quiet note with only a dismiss action", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      withdraw();
      expect(screen.getByText(inlineAi.withdrawn)).toBeInTheDocument();
      expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([inlineAi.dismiss]);
      fireEvent.click(screen.getByRole("button", { name: inlineAi.dismiss }));
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(editorText()).toBe("hello world");
    });

    it("never accepts with Enter and closes with Escape", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      withdraw();
      expect(key("Enter").defaultPrevented).toBe(false);
      expect(editorText()).toBe("hello world");
      key("Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("stops a running request without reporting a failure", async () => {
      openSession();
      await renderPanel();
      const run = pending();
      ask("Shorten");
      await screen.findByTestId("inline-ai-working");
      withdraw();
      await act(async () => {});
      expect(run.signal()?.aborted).toBe(true);
      expect(useInlineEditStore.getState().session?.phase).toBe("withdrawn");
      expect(screen.getByText(inlineAi.withdrawn)).toBeInTheDocument();
      expect(log.logError).not.toHaveBeenCalled();
    });

    it("shows the note even when the provider went away", async () => {
      openSession();
      await renderPanel();
      tauri.getConfig.mockResolvedValue({});
      act(() => {
        window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: {} }));
      });
      await screen.findByText(inlineAi.setUpProvider);
      withdraw();
      expect(screen.getByText(inlineAi.withdrawn)).toBeInTheDocument();
    });
  });

  describe("keyboard", () => {
    it("accepts with Enter and rejects with Escape while reviewing", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      expect(key("Enter").defaultPrevented).toBe(true);
      expect(editorText()).toBe("HELLO world");

      act(() => openSession({ instruction: "Again" }));
      setPhase("reviewing", { proposed: "HOWDY" });
      key("Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
      expect(editorText()).toBe("HELLO world");
    });

    it("leaves Enter to the refine box once something is typed there, and Shift and Enter alone", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      expect(key("Enter", { shiftKey: true }).defaultPrevented).toBe(false);
      typeInto(refineBox(), "Shorter");
      expect(key("Enter").defaultPrevented).toBe(false);
      expect(editorText()).toBe("hello world");
      expect(useInlineEditStore.getState().session?.phase).toBe("reviewing");
    });

    it("closes the prompt with Escape and leaves Enter to the prompt box", async () => {
      openSession();
      await renderPanel();
      expect(key("Enter").defaultPrevented).toBe(false);
      cancelWord(promptBox());
      expect(useInlineEditStore.getState().session).not.toBeNull();
      key("Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
    });

    it("stops a stream with Escape and keeps the prompt open", async () => {
      openSession();
      await renderPanel();
      const run = pending();
      ask("Shorten");
      await screen.findByTestId("inline-ai-working");
      key("Escape");
      expect(run.signal()?.aborted).toBe(true);
      expect(useInlineEditStore.getState().session?.phase).toBe("prompting");
    });

    it("leaves the keys to a running tour", async () => {
      useTourStore.setState({ activeTourId: "editor" as never });
      openSession();
      await renderPanel();
      key("Escape");
      expect(useInlineEditStore.getState().session).not.toBeNull();
    });
  });

  describe("auto-run", () => {
    it("runs the chosen instruction once the provider is known", async () => {
      openSession({ instruction: "Translate it", autoRun: true });
      await renderPanel();
      await screen.findByTestId("inline-ai-review");
      expect(inline.runInlineCompletion).toHaveBeenCalledOnce();
      expect(lastRun().instruction).toBe("Translate it");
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

  describe("keys meant for something else", () => {
    function popup(role: string) {
      const element = document.createElement("div");
      element.setAttribute("role", role);
      const field = document.createElement("input");
      element.append(field);
      document.body.append(element);
      return { element, field };
    }

    function press(target: HTMLElement, name: string) {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    }

    it("leaves Escape to an open dialog or menu", async () => {
      openSession();
      await renderPanel();
      for (const role of ["dialog", "menu", "listbox"]) {
        const { element, field } = popup(role);
        expect(press(field, "Escape").defaultPrevented).toBe(false);
        expect(useInlineEditStore.getState().session).not.toBeNull();
        element.remove();
      }
    });

    it("leaves Enter to a dialog while a change waits for review", async () => {
      openSession();
      await renderPanel();
      await reviewOf("Capitalise", "HELLO");
      const { element, field } = popup("dialog");
      expect(press(field, "Enter").defaultPrevented).toBe(false);
      expect(editorText()).toBe("hello world");
      element.remove();
      expect(press(document.body, "Enter").defaultPrevented).toBe(true);
      expect(editorText()).toBe("HELLO world");
    });

    it("gives the keyboard back to the editor when the prompt closes", async () => {
      openSession();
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
      openSession();
      await renderPanel();
      press(view?.contentDOM ?? host, "Escape");
      expect(useInlineEditStore.getState().session).toBeNull();
      host.remove();
    });
  });

  describe("find references", () => {
    function record(id: string, title: string, doi: string | null = null): LiteratureRecord {
      return {
        id,
        sourceIds: { crossref: id },
        sources: ["crossref"],
        title,
        authors: ["Ada Lovelace", "Alan Turing"],
        year: 2024,
        publicationDate: null,
        venue: "Journal of Tests",
        type: "journal-article",
        doi,
        url: null,
        pdfUrl: null,
        abstract: null,
        citationCount: null,
        openAccess: null,
      };
    }

    function found(...records: LiteratureRecord[]) {
      literature.searchLiterature.mockResolvedValueOnce({ results: records, runs: [], searchedAt: 0, cached: false });
    }

    function insertButton(count: number): HTMLElement {
      const label = (count === 1 ? referencesUi.insert_one : referencesUi.insert_other).replace("{{count}}", String(count));
      return screen.getByRole("button", { name: label });
    }

    async function findReferences() {
      fireEvent.click(action(actionsUi.references));
      return screen.findByTestId("inline-ai-references");
    }

    it("searches with the model's query, picks the first two and cites the chosen papers", async () => {
      mountEditor("Attention helps translation. More text.");
      openSession({ from: 0, to: 28, original: "Attention helps translation." });
      await renderPanel();
      inline.referenceQuery.mockResolvedValueOnce("attention neural translation");
      found(record("a", "Attention Is All You Need"), record("b", "Neural Machine Translation"), record("c", "Sequence Models"));
      citations.addCitation
        .mockResolvedValueOnce({ key: "vaswani2017", cite: null })
        .mockResolvedValueOnce({ key: "bahdanau2015", cite: null })
        .mockResolvedValueOnce({ key: "sutskever2014", cite: null });
      const panel = await findReferences();
      expect(useInlineEditStore.getState().session?.phase).toBe("references");
      expect(inline.runInlineCompletion).not.toHaveBeenCalled();
      await within(panel).findByText("Attention Is All You Need");
      expect(inline.referenceQuery).toHaveBeenCalledWith(
        expect.objectContaining({ selection: "Attention helps translation.", model: ASTRA, effort: "low" }),
      );
      expect(literature.searchLiterature).toHaveBeenCalledWith(
        expect.objectContaining({ query: "attention neural translation", limit: 5, ignoreCache: false }),
      );
      expect(
        within(panel).getByText(
          referencesUi.found_other.replace("{{count}}", "3").replace("{{query}}", "attention neural translation"),
        ),
      ).toBeInTheDocument();
      const boxes = within(panel).getAllByRole("checkbox");
      expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "true", "false"]);
      expect(insertButton(2)).toBeEnabled();
      fireEvent.click(boxes[2]);
      fireEvent.click(insertButton(3));

      await waitFor(() => expect(citeInsert.insertCitationKeys).toHaveBeenCalled());
      expect(citations.addCitation).toHaveBeenCalledTimes(3);
      expect(citations.addCitation).toHaveBeenCalledWith(expect.stringContaining("Attention Is All You Need"), { cite: false });
      expect(citeInsert.insertCitationKeys).toHaveBeenCalledWith(["vaswani2017", "bahdanau2015", "sutskever2014"], 27);
      await waitFor(() => expect(useInlineEditStore.getState().session).toBeNull());
    });

    it("falls back to the passage's own words, command arguments included, when the model gives no query", async () => {
      openSession({ original: "\\emph{Large} language models usually improve with scale \\cite{kaplan}." });
      await renderPanel();
      const failure = new Error("offline");
      inline.referenceQuery.mockRejectedValueOnce(failure);
      found();
      const panel = await findReferences();
      await within(panel).findByText(
        referencesUi.none.replace("{{query}}", "Large language models usually improve scale"),
      );
      expect(log.logError).toHaveBeenCalledWith("ai", failure);
      expect(literature.searchLiterature).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Large language models usually improve scale" }),
      );
      expect(within(panel).queryByRole("button", { name: /^Insert/ })).not.toBeInTheDocument();
    });

    it("marks a paper the bibliography already has and leaves it unticked", async () => {
      useIndexStore.setState({ texts: { "refs/library.bib": "@article{x, doi = {10.1000/HAVE}}" } });
      openSession();
      await renderPanel();
      inline.referenceQuery.mockResolvedValueOnce("hello");
      found(record("a", "Already Cited", "10.1000/have"), record("b", "New One"), record("c", "Another"));
      const panel = await findReferences();
      await within(panel).findByText("Already Cited");
      expect(within(panel).getByText(referencesUi.inBibliography.replace("{{file}}", "library.bib"))).toBeInTheDocument();
      const boxes = within(panel).getAllByRole("checkbox");
      expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "true", "true"]);
    });

    it("reports a failed search and searches again past the cache", async () => {
      openSession();
      await renderPanel();
      inline.referenceQuery.mockResolvedValue("hello");
      literature.searchLiterature.mockRejectedValueOnce(new Error("rate limited"));
      const panel = await findReferences();
      await within(panel).findByText(referencesUi.failed.replace("{{message}}", "rate limited"));
      found(record("a", "Found Later"));
      fireEvent.click(within(panel).getByRole("button", { name: referencesUi.searchAgain }));
      await within(panel).findByText("Found Later");
      expect(literature.searchLiterature).toHaveBeenLastCalledWith(expect.objectContaining({ ignoreCache: true }));
    });

    it("keeps the list open with the reason when a citation cannot be added", async () => {
      openSession();
      await renderPanel();
      inline.referenceQuery.mockResolvedValueOnce("hello");
      found(record("a", "Read Only Paper"));
      citations.addCitation.mockResolvedValueOnce({ error: "The folder is read-only." });
      const panel = await findReferences();
      await within(panel).findByText("Read Only Paper");
      fireEvent.click(insertButton(1));
      await within(panel).findByText("The folder is read-only.");
      expect(within(panel).getByText("Read Only Paper")).toBeInTheDocument();
      expect(within(panel).getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual(["true"]);
      expect(citeInsert.insertCitationKeys).not.toHaveBeenCalled();
      expect(useInlineEditStore.getState().session?.phase).toBe("references");
    });

    it("keeps the search and the ticks when the settings change during it", async () => {
      openSession();
      await renderPanel();
      inline.referenceQuery.mockResolvedValue("hello");
      found(record("a", "Kept Paper"), record("b", "Second Paper"));
      const panel = await findReferences();
      await within(panel).findByText("Kept Paper");
      fireEvent.click(within(panel).getAllByRole("checkbox")[1]);
      act(() => {
        window.dispatchEvent(new CustomEvent("oleafly:ai-config-changed", { detail: { ...CONFIGURED } }));
      });
      await act(async () => {});
      expect(inline.referenceQuery).toHaveBeenCalledTimes(1);
      expect(within(panel).getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    });

    it("closes with Escape or the close button", async () => {
      openSession();
      await renderPanel();
      await findReferences();
      key("Escape");
      expect(useInlineEditStore.getState().session).toBeNull();

      act(() => openSession());
      fireEvent.click(await screen.findByRole("button", { name: actionsUi.references }));
      const panel = await screen.findByTestId("inline-ai-references");
      fireEvent.click(within(panel).getByRole("button", { name: common.actions.close }));
      expect(useInlineEditStore.getState().session).toBeNull();
    });
  });
});
