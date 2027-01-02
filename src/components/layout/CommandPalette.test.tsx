// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { registerCommand, registry } from "@oleafly/registry";
import { setEditorView } from "@/components/editor/cm/controller";
import enShell from "@/i18n/locales/en/shell.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useSettingsStore } from "@/store/settings";
import { useShortcutStore } from "@/store/shortcuts";
import { useTourStore } from "@/store/tours";
import { useCommandPaletteStore } from "@/store/command-palette";
import { cancelWord } from "@/lib/test-utils";
import { ThemeProvider } from "@/lib/theme";
import { CommandPalette } from "./CommandPalette";

const copy = enShell.commandPalette;
const runCompile = vi.fn();
const runGrouped = vi.fn();

function renderPalette() {
  return render(
    <ThemeProvider>
      <CommandPalette />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
  registry.commands.length = 0;
  runCompile.mockClear();
  runGrouped.mockClear();
  registerCommand({
    id: "test.compile",
    surfaces: ["palette"],
    group: () => enShell.commandGroups.compile,
    label: () => "Recompile now",
    keywords: () => "build latex",
    hint: "cmd enter",
    icon: () => null,
    order: 10,
    run: runCompile,
  });
  registerCommand({
    id: "test.ungrouped",
    surfaces: ["palette"],
    label: () => "Loose action",
    order: 20,
    run: runGrouped,
  });
  registerCommand({
    id: "test.hidden",
    surfaces: ["palette"],
    label: () => "Only with a project",
    when: (ctx) => ctx.projectId !== null,
    order: 30,
    run: vi.fn(),
  });
  useFilesStore.setState({
    projectId: null,
    projectKind: null,
    activePath: null,
  } as unknown as ReturnType<typeof useFilesStore.getState>);
  useSettingsStore.setState({ paletteOpen: true, latexTools: true });
  useTourStore.setState({ activeTourId: null });
  useCommandPaletteStore.setState({ favorites: [], recent: [] });
});

afterEach(() => {
  registry.commands.length = 0;
});

describe("CommandPalette", () => {
  it("groups the registered commands and shows their hints", () => {
    renderPalette();
    expect(screen.getByText("Oleafly")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(copy.placeholder)).toBeInTheDocument();
    expect(screen.getByText(enShell.commandGroups.compile)).toBeInTheDocument();
    expect(screen.getByText(enShell.commandGroups.commands)).toBeInTheDocument();
    expect(screen.getByText("Recompile now")).toBeInTheDocument();
    expect(screen.getByText("cmd enter")).toBeInTheDocument();
    expect(screen.queryByText("Only with a project")).not.toBeInTheDocument();
  });

  it("filters on the keywords of a command", async () => {
    renderPalette();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "build");
    await waitFor(() =>
      expect(screen.queryByText("Loose action")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Recompile now")).toBeInTheDocument();
  });

  it("says when nothing matches", async () => {
    renderPalette();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "zzzzqqq");
    expect(await screen.findByText(copy.empty)).toBeInTheDocument();
  });

  it("runs the command the reader picks and closes", async () => {
    renderPalette();
    const user = userEvent.setup();
    await user.click(screen.getByText("Recompile now"));
    expect(runCompile).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(useSettingsStore.getState().paletteOpen).toBe(false),
    );
  });

  it("leaves Ctrl+K to Emacs in the source editor and still opens from elsewhere", () => {
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({ parent });
    setEditorView(view);
    const field = parent.appendChild(document.createElement("input"));
    const { bindings } = useShortcutStore.getState();
    useShortcutStore.setState({ bindings: { ...bindings, commandPalette: { key: "k", ctrl: true } } });
    const press = (editorKeymap: "default" | "emacs", focused: HTMLElement) => {
      act(() => {
        useSettingsStore.setState({ paletteOpen: false, editorKeymap });
        focused.focus();
      });
      const event = new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true });
      act(() => void window.dispatchEvent(event));
      return [useSettingsStore.getState().paletteOpen, event.defaultPrevented];
    };
    renderPalette();
    expect(press("emacs", view.contentDOM)).toEqual([false, false]);
    expect(press("emacs", field)).toEqual([true, true]);
    expect(press("default", view.contentDOM)).toEqual([true, true]);
    act(() => useSettingsStore.setState({ paletteOpen: false, editorKeymap: "default" }));
    useShortcutStore.setState({ bindings });
    setEditorView(null);
    view.destroy();
    parent.remove();
  });

  it("opens on the palette shortcut, shows the actions on a second press, and stays shut during a tour", async () => {
    useSettingsStore.setState({ paletteOpen: false });
    renderPalette();
    const binding = useShortcutStore.getState().bindings.commandPalette;
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    const press = () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: binding.key,
          metaKey: apple && Boolean(binding.mod),
          ctrlKey: Boolean(binding.ctrl) || (!apple && Boolean(binding.mod)),
          shiftKey: Boolean(binding.shift),
          altKey: Boolean(binding.alt),
          cancelable: true,
        }),
      );
    press();
    await waitFor(() =>
      expect(useSettingsStore.getState().paletteOpen).toBe(true),
    );
    press();
    expect(await screen.findByTestId("command-palette-actions")).toBeInTheDocument();
    expect(useSettingsStore.getState().paletteOpen).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("command-palette-actions")).toBeNull());
    expect(useSettingsStore.getState().paletteOpen).toBe(true);

    act(() => useSettingsStore.setState({ paletteOpen: false }));
    useTourStore.setState({ activeTourId: "home" });
    press();
    expect(useSettingsStore.getState().paletteOpen).toBe(false);
  });

  it("shows a new search's results from the top of the list", () => {
    renderPalette();
    const list = screen.getByRole("listbox");
    list.scrollTop = 240;

    fireEvent.change(screen.getByPlaceholderText(copy.placeholder), { target: { value: "loose" } });

    expect(screen.getByText("Loose action")).toBeInTheDocument();
    expect(list.scrollTop).toBe(0);
  });

  it("lists the closest match first within a group", async () => {
    registerCommand({
      id: "test.weak-match",
      surfaces: ["palette"],
      label: () => "Tie up every loose thread",
      order: 5,
      run: vi.fn(),
    });
    const user = userEvent.setup();
    renderPalette();

    await user.type(screen.getByPlaceholderText(copy.placeholder), "loose");

    const options = screen.getAllByRole("option").map((option) => option.textContent ?? "");
    expect(options.findIndex((text) => text.includes("Loose action"))).toBeLessThan(
      options.findIndex((text) => text.includes("Tie up every loose thread")),
    );
    expect(options.some((text) => text.includes("Recompile now"))).toBe(false);
  });
});

describe("CommandPalette pages, favorites and actions", () => {
  const pickTheme = vi.fn();
  beforeEach(() => {
    pickTheme.mockClear();
    registerCommand({
      id: "test.theme",
      surfaces: ["palette"],
      label: () => "Change editor theme",
      slash: ["editor-theme"],
      order: 40,
      run: vi.fn(),
      choices: () => [
        { id: "nord", label: "Nord", run: () => pickTheme("nord") },
        { id: "paper", label: "Paper", current: true, run: () => pickTheme("paper") },
      ],
    });
  });

  it("shows favorites and recent commands first, each once, and marks favorites", () => {
    useCommandPaletteStore.setState({ favorites: ["test.ungrouped"], recent: ["test.compile", "test.ungrouped"] });
    renderPalette();
    const headings = [...document.querySelectorAll("[cmdk-group-heading]")].map((node) => node.textContent);
    expect(headings.slice(0, 2)).toEqual([copy.favorites, copy.recent]);
    const recent = screen.getByRole("group", { name: copy.recent });
    expect(recent).toHaveTextContent("Recompile now");
    expect(recent).not.toHaveTextContent("Loose action");
  });

  it("opens a page of choices, picks one with Enter, and goes back with Backspace or Escape", async () => {
    renderPalette();
    const user = userEvent.setup();
    const input = screen.getByPlaceholderText(copy.placeholder);
    expect(screen.getByText("/editor-theme").tagName).toBe("KBD");
    await user.type(input, "editor theme");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("button", { name: copy.back })).toBeInTheDocument();
    expect(screen.getByText("Paper").closest("[cmdk-item]")?.querySelector("svg")).not.toBeNull();
    expect(useCommandPaletteStore.getState().recent).toEqual(["test.theme"]);

    await user.keyboard("{Backspace}");
    expect(screen.queryByRole("button", { name: copy.back })).toBeNull();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "editor theme");
    await user.keyboard("{Enter}");
    cancelWord(await screen.findByPlaceholderText(copy.searchChoices));
    expect(screen.getByRole("button", { name: copy.back })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: copy.back })).toBeNull());
    expect(useSettingsStore.getState().paletteOpen).toBe(true);

    await user.type(screen.getByPlaceholderText(copy.placeholder), "editor theme");
    await user.keyboard("{Enter}");
    await user.type(await screen.findByPlaceholderText(copy.searchChoices), "nor");
    await user.keyboard("{Enter}");
    expect(pickTheme).toHaveBeenCalledWith("nord");
    await waitFor(() => expect(useSettingsStore.getState().paletteOpen).toBe(false));
  });

  it("adds the selected command to favorites and opens the shortcut settings from its actions", async () => {
    const openSettingsAt = vi.fn();
    useSettingsStore.setState({ openSettingsAt } as never);
    renderPalette();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "Recompile");
    const binding = useShortcutStore.getState().bindings.commandPalette;
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    const press = () =>
      fireEvent.keyDown(window, {
        key: binding.key,
        metaKey: apple && Boolean(binding.mod),
        ctrlKey: Boolean(binding.ctrl) || (!apple && Boolean(binding.mod)),
      });
    press();
    const actions = await screen.findByTestId("command-palette-actions");
    await user.click(within(actions).getByText(copy.addFavorite));
    expect(useCommandPaletteStore.getState().favorites).toEqual(["test.compile"]);
    await waitFor(() => expect(screen.queryByTestId("command-palette-actions")).toBeNull());

    press();
    await user.click(within(await screen.findByTestId("command-palette-actions")).getByText(copy.changeShortcut));
    expect(openSettingsAt).toHaveBeenCalledWith("shortcuts");
    expect(useSettingsStore.getState().paletteOpen).toBe(false);
  });
});

describe("CommandPalette documents", () => {
  const openProject = vi.fn(async () => {});
  const project = (id: string, name: string, updated: number) => ({
    id,
    name,
    kind: "latex",
    main_doc: "main.tex",
    created_at: 1,
    updated_at: updated,
    has_preview: false,
    exports: [],
    forked_from: null,
    recovery_pending: false,
  });

  beforeEach(() => {
    openProject.mockClear();
    useSettingsStore.setState({ notes: false } as never);
    useFilesStore.setState({
      openProject,
      projects: [project("p1", "Angiogenesis review", 3), project("p2", "Thesis draft", 9)],
    } as never);
  });

  it("lists recent documents in the library and opens the one picked", async () => {
    renderPalette();
    const documents = screen.getByRole("group", { name: enShell.omnibar.groups.documents });
    expect(within(documents).getAllByRole("option").map((row) => row.textContent)).toEqual([
      "Thesis draft",
      "Angiogenesis review",
    ]);
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "angio");
    await user.keyboard("{Enter}");
    expect(openProject).toHaveBeenCalledWith("p1");
    expect(useCommandPaletteStore.getState().recent).toEqual(["document:p1"]);
    await waitFor(() => expect(useSettingsStore.getState().paletteOpen).toBe(false));
  });

  it("shows documents inside a project only for a search, without the current one or a shortcut action", async () => {
    useFilesStore.setState({ projectId: "p2", projectKind: "latex" } as never);
    renderPalette();
    expect(screen.queryByRole("group", { name: enShell.omnibar.groups.documents })).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(copy.placeholder), "review");
    const documents = await screen.findByRole("group", { name: enShell.omnibar.groups.documents });
    expect(documents).toHaveTextContent("Angiogenesis review");
    expect(screen.queryByText("Thesis draft")).toBeNull();
    const binding = useShortcutStore.getState().bindings.commandPalette;
    const apple = /Mac|iPhone|iPad/.test(navigator.platform);
    fireEvent.keyDown(window, { key: binding.key, metaKey: apple, ctrlKey: !apple });
    const actions = await screen.findByTestId("command-palette-actions");
    expect(within(actions).getByText(copy.addFavorite)).toBeInTheDocument();
    expect(within(actions).queryByText(copy.changeShortcut)).toBeNull();
  });
});
