// @vitest-environment jsdom
import { programStep, serializeActionFile } from "@oleafly/actions";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { useSettingsStore } from "@/store/settings";
import { useSnippetStore } from "@/features/snippets/store";
import { ActionsButton, toggleActionsMenu, useActionsMenu } from "./ActionsButton";
import { lowerKeyShield } from "./key-shield";
import { useAutomationSettings } from "./open-settings";
import { type ActionRun, useRunStore } from "./runs";
import { listenForActionKeys } from "./keys";
import { loadActions, useActionStore } from "./store";
import { testAction } from "./test-helpers";

const mocks = vi.hoisted(() => ({ text: "", runAction: vi.fn(async (_record: { id: string }) => null), runAgain: vi.fn(async (_run: unknown) => null), stopRun: vi.fn(), insert: vi.fn((_id: string) => true) }));

vi.mock("./ipc", () => ({
  listActionFiles: async () => [{ name: "my-actions.json", text: mocks.text, error: null, modifiedMs: 1 }],
  writeActionFile: vi.fn(async () => undefined),
  actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }),
  locatePrograms: async () => [],
}));
vi.mock("./runner", async (original) => ({ ...(await original<typeof import("./runner")>()), runAction: mocks.runAction, runAgain: mocks.runAgain, stopRun: mocks.stopRun }));
vi.mock("@/features/snippets/insert-at-cursor", () => ({ insertSnippetAtCursor: mocks.insert }));
vi.mock("@/lib/tauri", async (original) => ({ ...(await original<typeof import("@/lib/tauri")>()), listSnippetFiles: async () => [] }));

let stop = () => {};

beforeEach(async () => {
  Element.prototype.scrollIntoView = () => {};
  mocks.text = serializeActionFile([testAction("crop", [programStep("pdfcrop figure.pdf")]), testAction("count", [programStep("texcount main.tex")])]);
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [] });
  useFolderAccessStore.setState({ projectId: "p", trust: { trusted: true } as never });
  useActionStore.setState({ status: "idle", files: [] });
  useRunStore.setState({ runs: [], shown: null });
  useAutomationSettings.setState({ draft: null });
  await loadActions();
  stop = listenForActionKeys();
});

afterEach(() => {
  stop();
  lowerKeyShield();
  useActionsMenu.setState({ open: false });
});

it("keeps what is typed before the first menu has loaded, then runs the match with Enter", async () => {
  const user = userEvent.setup();
  const document_ = document.createElement("textarea");
  document.body.append(document_);
  render(<ActionsButton />);
  document_.focus();
  await user.keyboard("{F9}texcou");
  const search = await screen.findByTestId("actions-menu-search", undefined, { timeout: 20_000 });
  await waitFor(() => expect(search).toHaveValue("texcou"));
  expect(search).toHaveFocus();
  await user.keyboard("nt");
  expect(search).toHaveValue("texcount");
  expect(document_.value).toBe("");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(mocks.runAction.mock.calls.at(-1)?.[0]).toMatchObject({ id: "count" }));
  expect(useActionsMenu.getState().open).toBe(false);
  document_.remove();
}, 40_000);

it("gives the focus back as it closes, and never takes it from what opened since", async () => {
  const user = userEvent.setup();
  const [before, after] = [document.createElement("input"), document.createElement("input")];
  document.body.append(before, after);
  render(<ActionsButton />);
  before.focus();
  await user.keyboard("{F9}");
  await screen.findByTestId("actions-menu-search");
  await user.keyboard("{Escape}");
  expect(before).toHaveFocus();
  await user.keyboard("{F9}");
  await screen.findByTestId("actions-menu-search");
  act(toggleActionsMenu);
  after.focus();
  await waitFor(() => expect(screen.queryByTestId("actions-menu-search")).not.toBeInTheDocument());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(after).toHaveFocus();
  before.remove();
  after.remove();
});

it("takes the keys again when it reopens while it is still fading out", async () => {
  const user = userEvent.setup();
  const document_ = document.createElement("textarea");
  document.body.append(document_);
  // jsdom runs no animations, and Radix keeps the menu for as long as one is named.
  const real = window.getComputedStyle.bind(window);
  const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
    const name = () => (element.getAttribute("data-state") === "closed" ? "fade-out" : "fade-in");
    return new Proxy(real(element, pseudo), { get: (target, key) => (key === "animationName" ? name() : Reflect.get(target, key, target)) });
  });
  render(<ActionsButton />);
  document_.focus();
  await user.keyboard("{F9}");
  await screen.findByTestId("actions-menu-search", undefined, { timeout: 20_000 });
  await user.keyboard("crop{Enter}");
  await waitFor(() => expect(mocks.runAction).toHaveBeenCalled());
  expect(screen.getByTestId("actions-menu-search")).toBeInTheDocument();
  expect(document_).toHaveFocus();
  await user.keyboard("{F9}count");
  expect(screen.getByTestId("actions-menu-search")).toHaveValue("count");
  expect(document_.value).toBe("");
  styles.mockRestore();
  document_.remove();
}, 40_000);

it("closes with its own key and says when nothing fits", async () => {
  const user = userEvent.setup();
  render(<ActionsButton />);
  act(toggleActionsMenu);
  const search = await screen.findByTestId("actions-menu-search");
  expect(search).toHaveValue("");
  await user.type(search, "zzz");
  expect(screen.getByText(en.menu.empty)).toBeInTheDocument();
  await user.keyboard("{F9}");
  expect(useActionsMenu.getState().open).toBe(false);
});

describe("inside the menu", () => {
  const show = async () => {
    const user = userEvent.setup();
    render(<ActionsButton />);
    act(toggleActionsMenu);
    return { user, search: await screen.findByTestId("actions-menu-search") };
  };
  const row = (name: string | RegExp) => screen.findByRole("option", { name });

  it("edits the selected action with F2 or its pencil", async () => {
    const { user, search } = await show();
    await user.type(search, "crop");
    await user.keyboard("{F2}");
    await waitFor(() => expect(useAutomationSettings.getState().draft?.record?.id).toBe("crop"));
    act(() => useAutomationSettings.setState({ draft: null }));
    act(toggleActionsMenu);
    await user.click(await screen.findByRole("button", { name: "Edit count" }));
    await waitFor(() => expect(useAutomationSettings.getState().draft?.record?.id).toBe("count"));
  });

  it("runs the last one again, and stops one that is running", async () => {
    const run = { id: "r1", actionId: "crop", action: { name: "crop" }, trigger: "manual", state: "ok" } as ActionRun;
    useRunStore.setState({ runs: [run] });
    const { user } = await show();
    await user.click(await row(/Run crop again/u));
    await waitFor(() => expect(mocks.runAgain).toHaveBeenCalledWith(run));
    act(() => useRunStore.setState({ runs: [{ ...run, state: "running" }] }));
    act(toggleActionsMenu);
    await user.type(await screen.findByTestId("actions-menu-search"), "crop{Enter}");
    // It closes like any other choice. The next F9 would close it otherwise, and what follows would go into the document.
    expect(useActionsMenu.getState().open).toBe(false);
    await waitFor(() => expect(mocks.stopRun).toHaveBeenCalledWith("r1"));
  });

  it("goes to the snippets and back with the arrow keys, and inserts one", async () => {
    await useSnippetStore.getState().load();
    const { user } = await show();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("button", { name: en.menu.back })).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.queryByRole("button", { name: en.menu.back })).not.toBeInTheDocument();
    // A click must not leave the search field without the focus.
    await user.click(await row(new RegExp(en.menu.insertSnippet, "u")));
    await user.keyboard("alp");
    expect(screen.getByTestId("actions-menu-search")).toHaveValue("alp");
    await user.click(screen.getByRole("button", { name: en.menu.back }));
    await user.keyboard("{ArrowRight}");
    await user.click((await screen.findAllByRole("option"))[0]);
    await waitFor(() => expect(mocks.insert).toHaveBeenCalledTimes(1));
  });

  it("finds snippets beside actions, and says when there are none", async () => {
    await useSnippetStore.getState().load();
    const { user, search } = await show();
    await user.type(search, "frac");
    expect((await screen.findAllByRole("option")).length).toBeGreaterThan(0);
    expect(screen.getByText(en.menu.snippets)).toBeInTheDocument();
    await user.clear(search);
    await user.keyboard("{ArrowRight}zzzz");
    expect(screen.getByText(en.menu.noSnippets)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: en.menu.manage }));
    await waitFor(() => expect(useSettingsStore.getState().settingsOpen).toBe(true));
  });

  it("starts a new action with what found nothing as its name", async () => {
    const { user, search } = await show();
    await user.type(search, "Zip it all");
    await user.click(screen.getByRole("button", { name: en.menu.create }));
    await waitFor(() => expect(useAutomationSettings.getState().draft?.start).toMatchObject({ name: "Zip it all" }));
    act(toggleActionsMenu);
    await user.click(await screen.findByRole("button", { name: en.menu.manage }));
    await waitFor(() => expect(useAutomationSettings.getState()).toMatchObject({ tab: "actions", draft: null }));
  });

  it("says that programs are off in a restricted folder and offers to trust it", async () => {
    const grant = vi.fn(async () => undefined);
    useFolderAccessStore.setState({ projectId: "p", trust: { trusted: false } as never, trusting: null, grant: grant as never });
    const { user } = await show();
    expect(screen.getByText(en.menu.restricted)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Trust/u }));
    expect(grant).toHaveBeenCalledWith("folder");
  });
});
