// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/settings.json" with { type: "json" };

const backend = vi.hoisted(() => ({
  status: vi.fn(),
  devices: vi.fn(),
  models: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/dictation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dictation")>()),
  dictationStatus: backend.status,
  dictationDevices: backend.devices,
  dictationModels: backend.models,
}));
vi.mock("@/lib/log", () => ({ logError: backend.logError }));

import { useDictationStore } from "@/store/dictation";
import { DictationTab } from "./DictationTab";

const text = en.ai.dictation;

const MODELS = [
  { id: "base", bytes: 59_707_625, state: "ready" },
  { id: "small", bytes: 190_085_487, state: "missing" },
  { id: "large-v3-turbo", bytes: 574_041_195, state: "missing" },
] as const;

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const actions = {
  download: vi.fn(),
  cancelDownload: vi.fn(),
  remove: vi.fn(),
};

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ObserverStub);
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.releasePointerCapture = vi.fn();
  localStorage.clear();
  for (const mock of [...Object.values(backend), ...Object.values(actions)]) mock.mockReset();
  backend.status.mockResolvedValue({ supported: true, privacySettings: true });
  backend.devices.mockResolvedValue([
    { id: "usb", name: "USB microphone" },
    { id: "desk", name: "Desk microphone" },
  ]);
  backend.models.mockResolvedValue(MODELS);
  useDictationStore.setState({
    model: "base",
    language: "auto",
    device: "default",
    enter: "insert",
    models: null,
    progress: {},
    failures: {},
    ...actions,
  });
});

async function open(trigger: HTMLElement) {
  await act(async () => {
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.keyDown(trigger, { key: "Enter" });
  });
  return screen.findByRole("listbox");
}

describe("DictationTab", () => {
  it("lists the three models with their sizes and download state", async () => {
    render(<DictationTab />);
    expect(await screen.findByText(text.model.names.base)).toBeInTheDocument();
    expect(screen.getByText(text.model.names.small)).toBeInTheDocument();
    expect(screen.getByText(text.model.names.best)).toBeInTheDocument();
    const base = screen.getByTestId("dictation-model-base");
    await waitFor(() => expect(within(base).getByText("57 MB")).toBeInTheDocument());
    expect(within(screen.getByTestId("dictation-model-small")).getByText("181 MB")).toBeInTheDocument();
    expect(within(base).getByRole("img", { name: "Speed: 5 of 5" })).toBeInTheDocument();
    expect(within(base).getByRole("img", { name: "Accuracy: 3 of 5" })).toBeInTheDocument();
    expect(within(base).getByText(text.model.ready)).toBeInTheDocument();
    expect(within(screen.getByTestId("dictation-model-small")).getByRole("button", { name: text.model.download })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: text.about })).toBeInTheDocument();
    expect(screen.queryByText(text.description)).toBeNull();
    expect(screen.queryByText(text.unsupported)).toBeNull();
  });

  it("downloads, cancels and removes models", async () => {
    render(<DictationTab />);
    fireEvent.click(await screen.findByTestId("dictation-model-download-small"));
    expect(actions.download).toHaveBeenCalledWith("small");
    fireEvent.click(screen.getByTestId("dictation-model-remove-base"));
    expect(actions.remove).toHaveBeenCalledWith("base");
    act(() => useDictationStore.setState({ progress: { small: 0.3 }, failures: { "large-v3-turbo": "offline" } }));
    expect(within(screen.getByTestId("dictation-model-small")).getByText("30%")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("dictation-model-cancel-small"));
    expect(actions.cancelDownload).toHaveBeenCalledWith("small");
    expect(screen.getByText("The download failed: offline")).toBeInTheDocument();
  });

  it("chooses only a model that is downloaded", async () => {
    render(<DictationTab />);
    await screen.findByText(text.model.names.small);
    expect(screen.getByLabelText(text.model.names.small)).toBeDisabled();
    fireEvent.click(screen.getByLabelText(text.model.names.small));
    fireEvent.click(screen.getByTestId("dictation-model-small"));
    expect(useDictationStore.getState().model).toBe("base");
    act(() =>
      useDictationStore.setState((state) => ({
        models: (state.models ?? []).map((model) => (model.id === "small" ? { ...model, state: "ready" as const } : model)),
      })),
    );
    fireEvent.click(screen.getByLabelText(text.model.names.small));
    expect(useDictationStore.getState().model).toBe("small");
  });

  it("shows nothing to act on before the models are listed", () => {
    backend.models.mockReturnValue(new Promise(() => {}));
    useDictationStore.setState({ refreshModels: async () => {} });
    render(<DictationTab />);
    const row = screen.getByTestId("dictation-model-base");
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("warns where the engine cannot run", async () => {
    backend.status.mockResolvedValue({ supported: false, privacySettings: false });
    render(<DictationTab />);
    expect(await screen.findByText(text.unsupported)).toBeInTheDocument();
  });

  it("picks a language from localized names and finds one by search", async () => {
    render(<DictationTab />);
    const trigger = screen.getByTestId("dictation-language");
    expect(trigger).toHaveTextContent(text.language.auto);
    let list = await open(trigger);
    expect(within(list).getByRole("option", { name: text.language.auto })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "germ" } });
    list = screen.getByRole("listbox");
    expect(within(list).queryByRole("option", { name: text.language.auto })).toBeNull();
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual(["German"]);
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    await waitFor(() => expect(useDictationStore.getState().language).toBe("de"));
    expect(screen.getByTestId("dictation-language")).toHaveTextContent("German");
  });

  it("finds a language by its code and ignores Enter with no match", async () => {
    render(<DictationTab />);
    await open(screen.getByTestId("dictation-language"));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "yue" } });
    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(1);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzzz" } });
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
    expect(useDictationStore.getState().language).toBe("auto");
  });

  it("lists the microphones after the system default", async () => {
    render(<DictationTab />);
    const trigger = screen.getByTestId("dictation-microphone");
    expect(trigger).toHaveTextContent(text.microphone.default);
    const list = await open(trigger);
    await waitFor(() =>
      expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual([
        text.microphone.default,
        "USB microphone",
        "Desk microphone",
      ]),
    );
    fireEvent.click(within(list).getByRole("option", { name: "Desk microphone" }));
    await waitFor(() => expect(useDictationStore.getState().device).toBe("desk"));
    expect(screen.getByTestId("dictation-microphone")).toHaveTextContent("Desk microphone");
  });

  it("falls back to the system default when the saved microphone is gone or listing fails", async () => {
    useDictationStore.setState({ device: "unplugged" });
    backend.devices.mockRejectedValue(new Error("no audio"));
    render(<DictationTab />);
    expect(screen.getByTestId("dictation-microphone")).toHaveTextContent(text.microphone.default);
    await waitFor(() => expect(backend.logError).toHaveBeenCalledWith("list microphones", expect.any(Error)));
  });

  it("sets what Enter does while dictating", async () => {
    render(<DictationTab />);
    const trigger = screen.getByTestId("dictation-enter");
    expect(trigger).toHaveTextContent(text.enter.insert);
    const list = await open(trigger);
    fireEvent.click(within(list).getByRole("option", { name: text.enter.send }));
    await waitFor(() => expect(useDictationStore.getState().enter).toBe("send"));
    const again = await open(screen.getByTestId("dictation-enter"));
    fireEvent.click(within(again).getByRole("option", { name: text.enter.insert }));
    await waitFor(() => expect(useDictationStore.getState().enter).toBe("insert"));
  });

  it("stops updating once it is closed", async () => {
    let answer: (value: { supported: boolean; privacySettings: boolean }) => void = () => {};
    backend.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    let devices: (value: never[]) => void = () => {};
    backend.devices.mockReturnValue(new Promise((resolve) => (devices = resolve)));
    const { unmount } = render(<DictationTab />);
    unmount();
    await act(async () => {
      answer({ supported: false, privacySettings: false });
      devices([]);
    });
    expect(backend.logError).not.toHaveBeenCalled();
  });
});
