// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };

const mocks = vi.hoisted(() => ({
  mac: true,
  windows: false,
  openPrivacy: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils")>();
  return {
    ...actual,
    get isMac() {
      return mocks.mac;
    },
    get isWindows() {
      return mocks.windows;
    },
  };
});
vi.mock("@/lib/dictation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dictation")>()),
  openMicrophonePrivacySettings: mocks.openPrivacy,
}));
vi.mock("@/lib/log", () => ({ logError: mocks.logError }));

import { useDictationStore } from "@/store/dictation";
import { DictationBar, DictationNotice } from "./DictationBar";
import { createDictationMeter, type DictationPhase } from "./use-dictation";

const text = en.composer.dictation;

function bar(phase: DictationPhase, meter = createDictationMeter()) {
  const handlers = { onCancel: vi.fn(), onInsert: vi.fn(), onKeyDown: vi.fn() };
  render(<DictationBar phase={phase} meter={meter} {...handlers} />);
  return handlers;
}

beforeEach(() => {
  mocks.mac = true;
  mocks.windows = false;
  mocks.openPrivacy.mockReset();
  mocks.logError.mockReset();
  useDictationStore.setState({ progress: {}, failures: {} });
});

describe("DictationBar", () => {
  it("shows the level meter, the time and both buttons while recording", () => {
    const meter = createDictationMeter();
    const handlers = bar("recording", meter);
    expect(screen.getByRole("group", { name: text.bar })).toHaveAttribute("data-phase", "recording");
    expect(screen.getByTestId("dictation-elapsed")).toHaveTextContent("0:00");
    act(() => meter.level(0.8, 12_300));
    expect(screen.getByTestId("dictation-elapsed")).toHaveTextContent("0:12");
    fireEvent.click(screen.getByRole("button", { name: en.composer.stop }));
    expect(handlers.onInsert).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: en.composer.stop })).toHaveAttribute("aria-keyshortcuts", "Enter");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-keyshortcuts", "Escape");
  });

  it("shows the words heard so far, keeping the latest when they run long", () => {
    const meter = createDictationMeter();
    bar("recording", meter);
    expect(screen.queryByTestId("dictation-live")).toBeNull();
    act(() => meter.partial("Please summarize the results"));
    expect(screen.getByTestId("dictation-live")).toHaveTextContent("Please summarize the results");
    act(() => meter.partial(`${"early words ".repeat(30)}and the latest`));
    const shown = screen.getByTestId("dictation-live").textContent ?? "";
    expect(shown.startsWith("…")).toBe(true);
    expect(shown.endsWith("and the latest")).toBe(true);
    act(() => meter.reset());
    expect(screen.queryByTestId("dictation-live")).toBeNull();
  });

  it("hands keys to the composer", () => {
    const handlers = bar("recording");
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(handlers.onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("waits for the microphone before it can insert", () => {
    bar("starting");
    expect(screen.getByText(text.starting)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: en.composer.stop })).toBeDisabled();
  });

  it("says it is transcribing and keeps only Cancel", () => {
    const meter = createDictationMeter();
    bar("transcribing", meter);
    expect(screen.getByText(text.transcribing)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: en.composer.stop })).toBeNull();
    act(() => meter.progress(1, 4));
    expect(screen.getByText("Transcribing part 2 of 4…")).toBeInTheDocument();
  });
});

describe("DictationNotice", () => {
  it("explains a denied microphone on macOS and opens Privacy settings", async () => {
    mocks.openPrivacy.mockRejectedValueOnce("no page");
    const dismiss = vi.fn();
    render(<DictationNotice problem={{ code: "microphoneDenied" }} privacySettings onDismiss={dismiss} />);
    expect(screen.getByRole("alert")).toHaveTextContent(text.deniedMac);
    fireEvent.click(screen.getByRole("button", { name: text.openPrivacy }));
    expect(mocks.openPrivacy).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mocks.logError).toHaveBeenCalledWith("open the microphone privacy settings", "no page"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("names the Windows and Linux settings and hides a button with nothing to open", () => {
    mocks.mac = false;
    mocks.windows = true;
    const { unmount } = render(
      <DictationNotice problem={{ code: "microphoneDenied" }} privacySettings={false} onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(text.deniedWindows);
    expect(screen.queryByRole("button", { name: text.openPrivacy })).toBeNull();
    unmount();
    mocks.windows = false;
    render(<DictationNotice problem={{ code: "microphoneDenied" }} privacySettings={false} onDismiss={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent(text.deniedLinux);
  });

  it("says when there is no microphone or the engine failed", () => {
    const { unmount } = render(
      <DictationNotice problem={{ code: "noMicrophone" }} privacySettings onDismiss={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(text.noMicrophone);
    expect(screen.queryByRole("button", { name: text.openPrivacy })).toBeNull();
    unmount();
    const silent = render(<DictationNotice problem={{ code: "noSpeech" }} privacySettings onDismiss={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent(text.noSpeech);
    expect(screen.getByRole("alert").parentElement).toHaveClass("bg-amber-500/10");
    silent.unmount();
    render(<DictationNotice problem={{ code: "failed", message: "Whisper failed" }} privacySettings onDismiss={vi.fn()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Dictation failed: Whisper failed");
    expect(screen.getByRole("alert").parentElement).toHaveClass("bg-destructive/10");
  });

  it("lets you choose a model to download and closes once the chosen one is ready", async () => {
    const dismiss = vi.fn();
    const missing = [
      { id: "base" as const, bytes: 59_707_625, state: "missing" as const },
      { id: "small" as const, bytes: 190_085_487, state: "missing" as const },
      { id: "large-v3-turbo" as const, bytes: 809_000_000, state: "missing" as const },
    ];
    const download = vi.fn(async (id: string) => {
      useDictationStore.setState((state) => ({
        models: (state.models ?? []).map((model) => (model.id === id ? { ...model, state: "ready" as const } : model)),
      }));
      return true;
    });
    useDictationStore.setState({ model: "small", models: missing, refreshModels: vi.fn(async () => {}), download });
    render(
      <DictationNotice
        problem={{ code: "modelMissing", model: "small", bytes: 190_085_487 }}
        privacySettings
        onDismiss={dismiss}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(text.modelMissing);
    fireEvent.click(screen.getByRole("button", { name: text.chooseModel }));
    fireEvent.click(await screen.findByTestId("dictation-model-download-base"));
    expect(download).toHaveBeenCalledWith("base");
    expect(dismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("dictation-model-download-small"));
    await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(1));
  });

  it("keeps the notice and shows why a download failed", async () => {
    const dismiss = vi.fn();
    const download = vi.fn(async () => {
      useDictationStore.setState({ failures: { small: "disk full" } });
      return false;
    });
    useDictationStore.setState({
      model: "small",
      models: [{ id: "small", bytes: 190_085_487, state: "missing" }],
      refreshModels: vi.fn(async () => {}),
      download,
    });
    render(
      <DictationNotice
        problem={{ code: "modelMissing", model: "small", bytes: 190_085_487 }}
        privacySettings
        onDismiss={dismiss}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: text.chooseModel }));
    fireEvent.click(await screen.findByTestId("dictation-model-download-small"));
    expect(await screen.findByText("The download failed: disk full")).toBeInTheDocument();
    expect(dismiss).not.toHaveBeenCalled();
  });
});
