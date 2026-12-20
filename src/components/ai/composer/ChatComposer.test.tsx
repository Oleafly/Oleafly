// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createRef, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/ai.json" with { type: "json" };
import { TREE_DRAG_TYPE } from "@/lib/tree-drag";

const mocks = vi.hoisted(() => ({
  linux: false,
  takeNativeDrop: vi.fn(),
}));

vi.mock("@/lib/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/utils")>();
  return {
    ...actual,
    get isLinux() {
      return mocks.linux;
    },
  };
});
vi.mock("@/lib/native-drop", () => ({ takeNativeDrop: mocks.takeNativeDrop }));

import { AgentTabFrameContext, focusAgentTabComposer } from "@/components/ai/tabs/agent-tab-frame";
import { promptHistory, useComposerDrafts } from "@/store/composer-drafts";
import { useSettingsStore } from "@/store/settings";
import { useShortcutStore } from "@/store/shortcuts";
import type { ToolbarControl } from "@/components/ui/toolbar-overflow";
import { ChatComposer, COMPOSER_SHELL_SELECTOR, type ChatComposerHandle, type ChatComposerProps } from "./ChatComposer";
import { preloadComposerParts } from "./composer-lazy";

beforeAll(async () => {
  await preloadComposerParts();
});

class ObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Props = Partial<ChatComposerProps>;

function Harness(props: Props & { initial?: string; handleRef?: React.Ref<ChatComposerHandle> }) {
  const { initial = "", handleRef, ...rest } = props;
  const [value, setValue] = useState(initial);
  return (
    <ChatComposer
      ref={handleRef}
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

function card(): HTMLElement {
  const shell = document.querySelector<HTMLElement>(COMPOSER_SHELL_SELECTOR);
  if (!shell) throw new Error("composer card missing");
  return shell;
}

function dividers(): Element[] {
  return Array.from(screen.getByTestId("ai-composer-controls-left").querySelectorAll('span[aria-hidden="true"]'));
}

function control(id: string, label: string): ToolbarControl {
  return {
    id,
    width: 60,
    render: () => <button type="button">{label}</button>,
    renderMenu: () => null,
  };
}

function dataTransfer(types: string[], data: Record<string, string> = {}, files: File[] = []) {
  return {
    types,
    files,
    effectAllowed: "all",
    dropEffect: "none",
    getData: (type: string) => data[type] ?? "",
  };
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ObserverStub);
  localStorage.clear();
  useComposerDrafts.setState({ drafts: {} });
  useSettingsStore.setState({ aiComposerHeight: 56 });
  mocks.linux = false;
  mocks.takeNativeDrop.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ChatComposer", () => {
  it("takes focus when its agent tab asked for it, once, and only while the tab shows", () => {
    focusAgentTabComposer("t1");
    const hidden = render(
      <AgentTabFrameContext.Provider value={{ tabId: "t1", shown: false }}>
        <Harness />
      </AgentTabFrameContext.Provider>,
    );
    expect(textarea()).not.toHaveFocus();
    hidden.rerender(
      <AgentTabFrameContext.Provider value={{ tabId: "t1", shown: true }}>
        <Harness />
      </AgentTabFrameContext.Provider>,
    );
    expect(textarea()).toHaveFocus();
    hidden.unmount();

    render(
      <AgentTabFrameContext.Provider value={{ tabId: "t1", shown: true }}>
        <Harness />
      </AgentTabFrameContext.Provider>,
    );
    expect(textarea()).not.toHaveFocus();
  });

  it("sends on Enter and keeps Shift+Enter as a newline", () => {
    const onSubmit = vi.fn();
    render(<Harness initial="hello" onSubmit={onSubmit} />);
    fireEvent.keyDown(textarea(), { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("does not send the Enter that confirms an IME composition", () => {
    const onSubmit = vi.fn();
    render(<Harness initial="翻訳" onSubmit={onSubmit} />);
    fireEvent.keyDown(textarea(), { key: "Enter", isComposing: true });
    fireEvent.keyDown(textarea(), { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("queues on Enter while busy and offers Queue beside Stop instead of Send", () => {
    const onQueue = vi.fn();
    const onStop = vi.fn();
    render(<Harness initial="next" busy onQueue={onQueue} onStop={onStop} />);
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onQueue).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: en.composer.queue }));
    expect(onQueue).toHaveBeenCalledTimes(2);
    expect(promptHistory("p1:builtin").at(-1)).toBe("next");
    fireEvent.click(screen.getByRole("button", { name: en.composer.stop }));
    expect(onStop).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: en.composer.send })).not.toBeInTheDocument();
  });

  it("steers the draft into the running turn on a Mod-click on Queue", () => {
    const onSteer = vi.fn();
    const onQueue = vi.fn();
    render(<Harness initial="tighten it" busy onQueue={onQueue} onSteer={onSteer} onStop={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: en.composer.queue }), { ctrlKey: true });
    expect(onSteer).toHaveBeenCalledOnce();
    expect(onQueue).not.toHaveBeenCalled();
  });

  it("lets the user type while sending is disabled", () => {
    const onSubmit = vi.fn();
    render(<Harness disabled onSubmit={onSubmit} />);
    expect(textarea()).not.toBeDisabled();
    fireEvent.change(textarea(), { target: { value: "typed" } });
    expect(textarea()).toHaveValue("typed");
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: en.composer.send })).toBeDisabled();
  });

  it("keeps the draft but neither sends, queues nor steers while an approval blocks the run", () => {
    const onSubmit = vi.fn();
    const onQueue = vi.fn();
    const onSteer = vi.fn();
    const { rerender } = render(<Harness initial="next step" sendBlocked onSubmit={onSubmit} />);
    fireEvent.change(textarea(), { target: { value: "next step, then compile" } });
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(textarea()).toHaveValue("next step, then compile");
    expect(screen.getByRole("button", { name: en.composer.send })).toBeDisabled();

    rerender(<Harness initial="next step" sendBlocked busy onQueue={onQueue} onSteer={onSteer} onStop={vi.fn()} />);
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onQueue).not.toHaveBeenCalled();
    expect(onSteer).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: en.composer.queue })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: en.composer.stop })).toBeEnabled();
  });

  it("waits for attachments that are still being prepared", () => {
    const onSubmit = vi.fn();
    render(
      <Harness
        initial="look"
        onSubmit={onSubmit}
        attachments={[{ id: "a", name: "a.png", mime: "image/png", size: 1, status: "processing" }]}
      />,
    );
    expect(screen.getByRole("button", { name: en.composer.send })).toBeDisabled();
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("recalls earlier prompts with Up in an empty box and Down walks back", () => {
    render(<Harness history={["one", "two"]} />);
    fireEvent.keyDown(textarea(), { key: "ArrowUp" });
    expect(textarea()).toHaveValue("two");
    fireEvent.keyDown(textarea(), { key: "ArrowUp" });
    expect(textarea()).toHaveValue("one");
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    expect(textarea()).toHaveValue("two");
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    expect(textarea()).toHaveValue("");
  });

  it("lets the arrow keys move inside a recalled prompt of several lines", () => {
    render(<Harness history={["old", "first\nsecond"]} />);
    fireEvent.keyDown(textarea(), { key: "ArrowUp" });
    expect(textarea()).toHaveValue("first\nsecond");
    fireEvent.keyDown(textarea(), { key: "ArrowUp" });
    expect(textarea()).toHaveValue("first\nsecond");
    textarea().setSelectionRange(2, 2);
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    expect(textarea()).toHaveValue("first\nsecond");
    fireEvent.keyDown(textarea(), { key: "ArrowUp" });
    expect(textarea()).toHaveValue("old");
  });

  it("remembers what was sent for the project", () => {
    render(<Harness initial="  summarize section 2 " />);
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(promptHistory("p1:builtin").at(-1)).toBe("summarize section 2");
  });

  it("attaches pasted screenshots and leaves pasted text to the textarea", () => {
    const onAddFiles = vi.fn();
    render(<Harness onAddFiles={onAddFiles} />);
    const shot = new File([new Uint8Array([1])], "image.png", { type: "image/png" });
    const pasted = fireEvent.paste(textarea(), { clipboardData: { types: ["Files"], files: [shot] } });
    expect(pasted).toBe(false);
    expect(onAddFiles).toHaveBeenCalledWith([shot]);
    onAddFiles.mockClear();
    fireEvent.paste(textarea(), {
      clipboardData: { types: ["text/plain", "Files"], files: [shot], getData: () => "x" },
    });
    expect(onAddFiles).not.toHaveBeenCalled();
  });

  it("attaches files dropped from the computer before the window drop guard can refuse them", () => {
    const onAddFiles = vi.fn();
    const { container } = render(<Harness onAddFiles={onAddFiles} />);
    const root = container.querySelector("[data-chat-composer]") as HTMLElement;
    const file = new File(["x"], "notes.txt", { type: "text/plain" });
    const transfer = dataTransfer(["Files"], {}, [file]);
    expect(fireEvent.dragOver(root, { dataTransfer: transfer })).toBe(false);
    expect(fireEvent.drop(root, { dataTransfer: transfer })).toBe(false);
    expect(onAddFiles).toHaveBeenCalledWith([file]);
  });

  it("mentions a file dragged from the project tree, Windows paths included", () => {
    const onDropProjectPaths = vi.fn();
    const { container } = render(<Harness onDropProjectPaths={onDropProjectPaths} />);
    const root = container.querySelector("[data-chat-composer]") as HTMLElement;
    fireEvent.drop(root, {
      dataTransfer: dataTransfer([TREE_DRAG_TYPE, "text/plain"], {
        [TREE_DRAG_TYPE]: "figures\\plot one.png",
      }),
    });
    expect(onDropProjectPaths).toHaveBeenCalledWith(["figures/plot one.png"]);
  });

  it("accepts a tree drag whose source allows only moving", () => {
    const { container } = render(<Harness onDropProjectPaths={vi.fn()} />);
    const root = container.querySelector("[data-chat-composer]") as HTMLElement;
    const transfer = { ...dataTransfer([TREE_DRAG_TYPE]), effectAllowed: "move" };
    expect(fireEvent.dragOver(root, { dataTransfer: transfer })).toBe(false);
    expect(transfer.dropEffect).toBe("move");
  });

  it("reads Linux file drops through the native drop bridge", async () => {
    mocks.linux = true;
    const file = new File(["x"], "data.csv", { type: "text/csv" });
    mocks.takeNativeDrop.mockResolvedValue([{ name: "data.csv", read: async () => file }]);
    const onAddFiles = vi.fn();
    const { container } = render(<Harness onAddFiles={onAddFiles} />);
    const root = container.querySelector("[data-chat-composer]") as HTMLElement;
    fireEvent.drop(root, { dataTransfer: dataTransfer(["text/uri-list"]) });
    await waitFor(() => expect(onAddFiles).toHaveBeenCalledWith([file]));
  });

  it("runs an action command and inserts a skill from the slash menu", async () => {
    const onSlashSelect = vi.fn();
    render(
      <Harness
        initial="/"
        onSlashSelect={onSlashSelect}
        slashItems={[
          { id: "archive", label: "Archive chat", description: "Move it out of the list" },
          { id: "skill:lit", label: "Literature sweep", insertText: "/lit-sweep ", command: "lit-sweep" },
        ]}
      />,
    );
    fireEvent.click(await screen.findByText("Literature sweep"));
    expect(textarea()).toHaveValue("/lit-sweep ");
    expect(onSlashSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "skill:lit" }));
    fireEvent.change(textarea(), { target: { value: "/" } });
    fireEvent.click(await screen.findByText("Archive chat"));
    expect(textarea()).toHaveValue("");
    expect(onSlashSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "archive" }));
  });

  it("takes focus back after a command that inserts text, but not from a picker an action opened", async () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    const picker = document.createElement("button");
    document.body.append(picker);
    render(
      <Harness
        initial="/"
        onSlashSelect={(item) => {
          if (item.id === "model") picker.focus();
        }}
        slashItems={[
          { id: "model", label: "Change model", description: "Opens the model picker" },
          { id: "skill:lit", label: "Literature sweep", insertText: "/lit-sweep ", command: "lit-sweep" },
        ]}
      />,
    );
    fireEvent.click(await screen.findByText("Change model"));
    expect(picker).toHaveFocus();
    fireEvent.change(textarea(), { target: { value: "/" } });
    fireEvent.click(await screen.findByText("Literature sweep"));
    expect(textarea()).toHaveFocus();
    picker.remove();
  });

  it("says the box is expanded only while a slash or mention menu shows", async () => {
    const { unmount } = render(
      <Harness
        initial="/zzz"
        slashItems={[{ id: "skill:lit", label: "Literature sweep", insertText: "/lit-sweep ", command: "lit-sweep" }]}
      />,
    );
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(textarea()).toHaveAttribute("aria-expanded", "false");
    expect(textarea()).not.toHaveAttribute("aria-controls");
    expect(textarea()).not.toHaveAttribute("aria-activedescendant");

    fireEvent.change(textarea(), { target: { value: "/lit" } });
    expect(await screen.findByRole("listbox")).toHaveAttribute("id", "ai-slash-command-menu");
    expect(card()).not.toContainElement(screen.getByRole("listbox"));
    expect(card().parentElement).toContainElement(screen.getByRole("listbox"));
    expect(textarea()).toHaveAttribute("aria-expanded", "true");
    expect(textarea()).toHaveAttribute("aria-controls", "ai-slash-command-menu");
    await waitFor(() => expect(textarea()).toHaveAttribute("aria-activedescendant", "ai-slash-command-skill:lit"));
    unmount();

    render(
      <Harness initial="see @ma" mentionItems={() => [{ id: "main", label: "main.tex", kind: "file", path: "main.tex" }]} />,
    );
    fireEvent.select(textarea(), { target: { selectionStart: 7, selectionEnd: 7 } });
    expect(await screen.findByRole("listbox")).toHaveAttribute("id", "ai-mention-menu");
    expect(card()).not.toContainElement(screen.getByRole("listbox"));
    expect(textarea()).toHaveAttribute("aria-expanded", "true");
    expect(textarea()).toHaveAttribute("aria-controls", "ai-mention-menu");
  });

  it("closes the slash menu once a command is followed by a space", () => {
    render(
      <Harness
        initial="/lit-sweep x"
        slashItems={[{ id: "skill:lit", label: "Literature sweep", insertText: "/lit-sweep ", command: "lit-sweep" }]}
      />,
    );
    expect(screen.queryByText("Literature sweep")).not.toBeInTheDocument();
  });

  it("inserts a mention at the @ token, from sync and async providers", async () => {
    const onMentionSelect = vi.fn();
    const items = [{ id: "main", label: "main.tex", kind: "file" as const, path: "main.tex" }];
    const { unmount } = render(
      <Harness initial="see @ma" mentionItems={() => items} onMentionSelect={onMentionSelect} />,
    );
    fireEvent.select(textarea(), { target: { selectionStart: 7, selectionEnd: 7 } });
    fireEvent.click(await screen.findByText("main.tex"));
    expect(textarea()).toHaveValue("see @main.tex ");
    expect(onMentionSelect).toHaveBeenCalledWith(items[0]);
    unmount();

    render(<Harness initial="@ag" mentionItems={async () => [{ id: "codex", label: "Codex", kind: "agent", detail: "CLI agent" }]} />);
    fireEvent.select(textarea(), { target: { selectionStart: 3, selectionEnd: 3 } });
    fireEvent.click(await screen.findByText("Codex"));
    expect(textarea()).toHaveValue("@codex ");
  });

  it("opens the file picker through its handle", () => {
    const ref = createRef<ChatComposerHandle>();
    const { container } = render(<Harness handleRef={ref} onAddFiles={vi.fn()} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, "click");
    act(() => ref.current?.openFilePicker());
    expect(click).toHaveBeenCalledOnce();
  });

  it("keeps the row on one line with the expected test ids", () => {
    render(
      <Harness
        leading={<button type="button">{"Model"}</button>}
        pickers={[control("effort", "Medium"), control("access", "Full access"), control("plan", "Plan")]}
        showAttach
        attachTour="ai-attachments"
        onAddFiles={vi.fn()}
      />,
    );
    const row = screen.getByTestId("ai-composer-controls");
    const left = screen.getByTestId("ai-composer-controls-left");
    const right = screen.getByTestId("ai-composer-controls-right");
    expect(row).toHaveClass("flex-nowrap");
    expect(row).toContainElement(left);
    expect(left).toHaveTextContent("ModelMediumFull accessPlan");
    expect(within(right).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      en.acp.attachFile,
      en.composer.send,
    ]);
    expect(within(right).getByTestId("composer-attach")).toHaveAttribute("data-tour", "ai-attachments");
  });

  it("puts the usage meter on the right, before the attach button", () => {
    render(
      <Harness
        usage={<button type="button">{"Usage meter"}</button>}
        showAttach
        onAddFiles={vi.fn()}
      />,
    );
    const right = screen.getByTestId("ai-composer-controls-right");
    expect(within(right).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
      "Usage meter",
      en.acp.attachFile,
      en.composer.send,
    ]);
  });

  it("draws one divider after the model, and none without controls after it", () => {
    const view = render(
      <Harness
        leading={<button type="button">{"Model"}</button>}
        pickers={[control("effort", "Medium"), control("access", "Access"), control("web", "Web")]}
      />,
    );
    expect(dividers()).toHaveLength(1);
    expect(screen.getByTestId("ai-composer-controls-left")).toHaveTextContent("ModelMediumAccessWeb");
    view.unmount();
    render(<Harness leading={<button type="button">{"Model"}</button>} pickers={[]} />);
    expect(dividers()).toHaveLength(0);
  });

  it("never tints the message box or its card on focus and draws no outline", () => {
    render(<Harness />);
    const prompt = textarea();
    expect(prompt).toHaveClass("bg-transparent", "focus-visible:bg-transparent", "border-0", "shadow-none");
    expect(prompt.className).not.toMatch(/focus-visible:bg-accent|focus-visible:border|\bring-|\boutline-/u);
    const shell = card();
    for (let node: HTMLElement | null = prompt.parentElement; node && node !== shell.parentElement; node = node.parentElement) {
      expect(node.className).not.toMatch(/focus-within:|focus-visible:|\bring-|\boutline-/u);
    }
    act(() => prompt.focus());
    expect(prompt).toHaveFocus();
    expect(shell.className).not.toMatch(/focus/u);
  });

  it("does not draw the pickers again while the user types", () => {
    const drawn = vi.fn();
    const pickers: ToolbarControl[] = [
      { id: "effort", width: 60, render: () => { drawn(); return <button type="button">{"Medium"}</button>; }, renderMenu: () => null },
    ];
    render(<Harness pickers={pickers} />);
    const before = drawn.mock.calls.length;
    for (const text of ["a", "ab", "abc"]) fireEvent.change(textarea(), { target: { value: text } });
    expect(drawn.mock.calls.length).toBe(before);
  });

  it("opens the model picker from the prompt with its key, which has none until one is set", () => {
    const onOpenModelPicker = vi.fn();
    render(<Harness onOpenModelPicker={onOpenModelPicker} />);
    const chord = { key: "M", ctrlKey: true, shiftKey: true };
    fireEvent.keyDown(textarea(), chord);
    expect(onOpenModelPicker).not.toHaveBeenCalled();
    act(() => useShortcutStore.getState().setBinding("assistantModelPicker", { key: "m", ctrl: true, shift: true }));
    try {
      expect(fireEvent.keyDown(textarea(), chord)).toBe(false);
      expect(onOpenModelPicker).toHaveBeenCalledOnce();
      fireEvent.keyDown(document.body, chord);
      expect(onOpenModelPicker).toHaveBeenCalledOnce();
    } finally {
      act(() => useShortcutStore.getState().resetBinding("assistantModelPicker"));
    }
  });

  it("never goes past 60% of the panel or below three lines", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    useSettingsStore.setState({ aiComposerHeight: 40 });
    render(<Harness />);
    const handle = screen.getByRole("slider", { name: en.composer.resizeHandle });
    expect(handle).toHaveAttribute("aria-valuemin", "68");
    expect(handle).toHaveAttribute("aria-valuenow", "68");
    expect(handle).toHaveAttribute("aria-valuemax", "480");
    fireEvent.pointerDown(handle, { button: 0, clientY: 900, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientY: 0, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(useSettingsStore.getState().aiComposerHeight).toBe(480);
    fireEvent.doubleClick(handle);
    expect(useSettingsStore.getState().aiComposerHeight).toBe(68);
  });

  it("stays two lines tall without a resize handle when compact", () => {
    useSettingsStore.setState({ aiComposerHeight: 300 });
    render(<Harness size="compact" />);
    expect(screen.queryByRole("slider", { name: en.composer.resizeHandle })).toBeNull();
    expect(screen.getByTestId("ai-composer-input").style.minHeight).toBe("44px");
  });

  it("names the prompt with its own test id and keeps it a combobox", () => {
    render(<Harness labels={{ textarea: "Message Claude" }} />);
    const prompt = screen.getByTestId("ai-composer-input");
    expect(prompt).toBe(screen.getByRole("combobox", { name: "Message Claude" }));
  });

  it("keeps quotes and dashes as typed, so commands and LaTeX reach the agent unchanged", () => {
    render(<Harness />);
    expect(screen.getByTestId("ai-composer-input")).toHaveAttribute("spellcheck", "false");
  });

  it("frosts the card", () => {
    render(<Harness />);
    expect(card()).toHaveClass("rounded-composer", "bg-surface-raised/80", "backdrop-blur-lg", "relative");
  });

  it("shows context chips and attachments inside the card, above the prompt", () => {
    render(
      <Harness
        context={[{ id: "note:1", kind: "note", refId: "1", label: "Note on page 2" }]}
        onRemoveContext={vi.fn()}
        attachments={[
          { id: "a", name: "plot.png", mime: "image/png", size: 10, status: "ready", thumbnailUrl: "data:image/png;base64,AA" },
          { id: "b", name: "notes.txt", mime: "text/plain", size: 10, status: "ready" },
        ]}
        onRemoveAttachment={vi.fn()}
      />,
    );
    const shell = card();
    const chip = within(shell).getByTestId("composer-context-chip");
    const [tile, row] = within(shell).getAllByTestId("composer-attachment");
    for (const part of [chip, tile, row]) {
      expect(part.closest("[data-composer-extra]")).not.toBeNull();
      expect(part.compareDocumentPosition(textarea()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("puts the corner action, the validation line and the wrapper on the card, and the strip under it", () => {
    const { container } = render(
      <Harness
        cornerAction={<button type="button">{"Collapse"}</button>}
        validation={<p role="alert">{"Too long"}</p>}
        cardWrapper={(inner) => <div data-testid="glow">{inner}</div>}
        contextStrip={<div data-testid="strip">{"main"}</div>}
      />,
    );
    const shell = card();
    expect(within(shell).getByRole("button", { name: "Collapse" })).toBeInTheDocument();
    expect(within(shell).getByRole("alert")).toHaveTextContent("Too long");
    expect(textarea().compareDocumentPosition(screen.getByRole("alert")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("glow")).toContainElement(shell);
    expect(screen.getByTestId("glow")).not.toContainElement(screen.getByTestId("strip"));
    expect(container.querySelector("[data-chat-composer]")?.lastElementChild).toBe(screen.getByTestId("strip"));
  });

  it("tells through its handle whether the draft is empty and which element is the card", () => {
    const ref = createRef<ChatComposerHandle>();
    const view = render(<Harness handleRef={ref} />);
    expect(ref.current?.isEmpty()).toBe(true);
    expect(ref.current?.shellElement()).toBe(card());
    fireEvent.change(textarea(), { target: { value: "draft" } });
    expect(ref.current?.isEmpty()).toBe(false);
    view.unmount();
    render(<Harness handleRef={ref} context={[{ id: "note:1", kind: "note", refId: "1", label: "Note" }]} />);
    expect(ref.current?.isEmpty()).toBe(false);
  });

  it("runs a prompt picked from the slash menu without touching the text itself", async () => {
    const run = vi.fn();
    render(<Harness initial="/impr" slashItems={[{ id: "prompt:improve", label: "Improve writing", run }]} />);
    fireEvent.click(await screen.findByText("Improve writing"));
    expect(run).toHaveBeenCalledOnce();
    expect(textarea()).toHaveValue("/impr");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

const SKILL_ITEMS = [
  { id: "skill:lit-sweep", label: "Literature sweep", description: "Find related work", insertText: "/lit-sweep ", command: "lit-sweep", keywords: "lit-sweep" },
  { id: "skill:peer-review", label: "Peer review", description: "Review a paper", insertText: "/peer-review ", command: "peer-review", keywords: "peer-review" },
];

function typeText(value: string) {
  fireEvent.change(textarea(), { target: { value } });
}

describe("ChatComposer quotes", () => {
  it("keeps the straight quote the user typed when the system swaps in a curly one", () => {
    render(<Harness initial="say " />);
    fireEvent.keyDown(textarea(), { key: '"' });
    typeText("say “");
    expect(textarea()).toHaveValue('say "');
    fireEvent.keyUp(textarea(), { key: '"' });
    typeText('say "”');
    expect(textarea()).toHaveValue('say "”');
  });
});

describe("ChatComposer skills menu", () => {
  it("opens the skills list on $ and inserts the picked skill's token with one space", async () => {
    const onSlashSelect = vi.fn();
    render(<Harness skillItems={SKILL_ITEMS} onSlashSelect={onSlashSelect} />);
    typeText("$");
    const list = await screen.findByRole("listbox", { name: en.commands.groups.skills });
    expect(within(list).getAllByRole("option")).toHaveLength(2);
    expect(textarea()).toHaveAttribute("aria-controls", "ai-skill-menu");
    typeText("$lit");
    fireEvent.click(await screen.findByText("Literature sweep"));
    expect(textarea()).toHaveValue("$lit-sweep ");
    expect(onSlashSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "skill:lit-sweep" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("stays shut for money and inside inline code", () => {
    render(<Harness skillItems={SKILL_ITEMS} />);
    for (const text of ["$5", "costs $10k.", "€9.99", "run `$lit"]) {
      typeText(text);
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
    }
  });

  it("says when no skill matches and closes on Escape until the text changes", () => {
    render(<Harness skillItems={SKILL_ITEMS} />);
    typeText("$zzz");
    expect(screen.getByRole("status")).toHaveTextContent(en.composer.noSkills);
    expect(textarea()).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(textarea(), { key: "Escape" });
    expect(screen.queryByRole("status")).toBeNull();
    typeText("$zz");
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("leaves skills out of the slash menu once they have their own list", async () => {
    render(
      <Harness
        skillItems={SKILL_ITEMS}
        slashItems={[{ id: "archive", label: "Archive chat", description: "Move it out of the list" }, ...SKILL_ITEMS]}
      />,
    );
    typeText("/");
    const list = await screen.findByRole("listbox", { name: en.composer.slashMenuAriaLabel });
    expect(within(list).getAllByRole("option").map((option) => option.textContent)).toEqual([
      expect.stringContaining("Archive chat"),
    ]);
  });
});
