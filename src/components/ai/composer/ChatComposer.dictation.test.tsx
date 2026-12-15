// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };

const backend = vi.hoisted(() => ({
  status: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@/lib/dictation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dictation")>()),
  dictationStatus: backend.status,
  startDictation: backend.start,
  stopDictation: backend.stop,
  cancelDictation: backend.cancel,
}));

import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { useDictationStore } from "@/store/dictation";
import { useSettingsStore } from "@/store/settings";
import { ChatComposer, type ChatComposerProps } from "./ChatComposer";
import { preloadComposerParts } from "./composer-lazy";
import { forgetDictationStatus } from "./use-dictation";

const text = en.composer.dictation;

beforeAll(async () => {
  await preloadComposerParts();
});

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function Harness(props: Partial<ChatComposerProps> & { initial?: string }) {
  const { initial = "", ...rest } = props;
  const [value, setValue] = useState(initial);
  return (
    <ChatComposer
      composerId="p1:builtin"
      value={value}
      onChange={setValue}
      onSubmit={vi.fn()}
      placeholder={"Ask AI"}
      attachments={[]}
      {...rest}
    />
  );
}

function textarea(): HTMLTextAreaElement {
  return screen.getByPlaceholderText("Ask AI") as HTMLTextAreaElement;
}

async function dictate() {
  const button = await screen.findByTestId("composer-dictate");
  await act(async () => fireEvent.click(button));
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ObserverStub);
  localStorage.clear();
  useSettingsStore.setState({ aiComposerHeight: 56 });
  useDictationStore.setState({ enter: "insert" });
  forgetDictationStatus();
  Object.assign(globalThis, { isTauri: true });
  for (const mock of Object.values(backend)) mock.mockReset();
  backend.status.mockResolvedValue({ supported: true, privacySettings: true });
  backend.start.mockResolvedValue(() => {});
  backend.stop.mockResolvedValue("the introduction");
  backend.cancel.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, "isTauri");
});

describe("ChatComposer dictation", () => {
  it("puts the microphone after attach on the right, as an icon with its menu", async () => {
    render(<Harness leading={<span>{"lead"}</span>} />);
    const button = await screen.findByTestId("composer-dictate");
    expect(button).toHaveTextContent("");
    expect(button).toHaveAccessibleName(text.dictate);
    const right = screen.getByTestId("ai-composer-controls-right");
    expect(right).toContainElement(button);
    expect(right).toContainElement(screen.getByTestId("composer-dictate-menu"));
    expect(screen.getByTestId("ai-composer-controls-left")).not.toContainElement(button);
  });

  it("keeps the pickers' divider when there are pickers", async () => {
    const picker: ToolbarControl = {
      id: "model",
      width: 60,
      render: () => <button type="button">{"Model"}</button>,
      renderMenu: () => null,
    };
    render(<Harness leading={<span>{"lead"}</span>} pickers={[picker]} />);
    await screen.findByTestId("composer-dictate");
    expect(
      screen.getByTestId("ai-composer-controls-left").querySelectorAll('span[aria-hidden="true"].bg-border'),
    ).toHaveLength(1);
  });

  it("has no Dictate button in the browser build", () => {
    Reflect.deleteProperty(globalThis, "isTauri");
    render(<Harness />);
    expect(screen.queryByTestId("composer-dictate")).toBeNull();
  });

  it("replaces the toolbar with the recording bar and inserts at the caret", async () => {
    render(<Harness initial="Summarise and stop" />);
    await dictate();
    expect(screen.getByTestId("ai-composer-dictation")).toBeInTheDocument();
    expect(screen.queryByTestId("ai-composer-controls")).toBeNull();
    expect(textarea()).toHaveFocus();
    textarea().setSelectionRange(9, 9);
    await act(async () => fireEvent.keyDown(textarea(), { key: "Enter" }));
    expect(textarea().value).toBe("Summarise the introduction and stop");
    await waitFor(() => expect(textarea().selectionStart).toBe(26));
    expect(screen.getByTestId("ai-composer-controls")).toBeInTheDocument();
  });

  it("replaces the selected words", async () => {
    render(<Harness initial="Rewrite this word please" />);
    await dictate();
    textarea().setSelectionRange(13, 17);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: en.composer.stop })));
    expect(textarea().value).toBe("Rewrite this the introduction please");
  });

  it("sends after inserting when Enter is set to send", async () => {
    useDictationStore.setState({ enter: "send" });
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await dictate();
    await act(async () => fireEvent.keyDown(textarea(), { key: "Enter" }));
    expect(textarea().value).toBe("the introduction");
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it("queues instead of sending while the assistant is busy", async () => {
    useDictationStore.setState({ enter: "send" });
    const onQueue = vi.fn();
    const onSubmit = vi.fn();
    render(<Harness busy onQueue={onQueue} onSubmit={onSubmit} onStop={vi.fn()} />);
    await dictate();
    await act(async () => fireEvent.keyDown(textarea(), { key: "Enter" }));
    await waitFor(() => expect(onQueue).toHaveBeenCalledTimes(1));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("cancels with Escape and keeps the draft", async () => {
    const onSubmit = vi.fn();
    render(<Harness initial="draft" onSubmit={onSubmit} />);
    await dictate();
    act(() => {
      fireEvent.keyDown(textarea(), { key: "Escape" });
    });
    expect(backend.cancel).toHaveBeenCalledTimes(1);
    expect(textarea().value).toBe("draft");
    expect(screen.getByTestId("ai-composer-controls")).toBeInTheDocument();
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("shows why dictation could not start and lets it be closed", async () => {
    backend.start.mockRejectedValue({ code: "noMicrophone" });
    render(<Harness />);
    await dictate();
    expect(screen.getByRole("alert")).toHaveTextContent(text.noMicrophone);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("ai-composer-dictation-notice")).toBeNull();
  });
});
