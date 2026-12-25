// @vitest-environment jsdom
import { programStep, serializeActionFile } from "@oleafly/actions";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useFolderAccessStore } from "@/store/folder-access";
import { ActionsButton, toggleActionsMenu, useActionsMenu } from "./ActionsButton";
import { lowerKeyShield } from "./key-shield";
import { listenForActionKeys } from "./keys";
import { loadActions, useActionStore } from "./store";
import { testAction } from "./test-helpers";

const mocks = vi.hoisted(() => ({ text: "", runAction: vi.fn(async (_record: { id: string }) => null) }));

vi.mock("./ipc", () => ({
  listActionFiles: async () => [{ name: "my-actions.json", text: mocks.text, error: null, modifiedMs: 1 }],
  writeActionFile: vi.fn(async () => undefined),
  actionFolders: async () => ({ project: "C:/thesis", build: ".oleafly/build", buildName: "_oleafly_entry" }),
  locatePrograms: async () => [],
}));
vi.mock("./runner", async (original) => ({ ...(await original<typeof import("./runner")>()), runAction: mocks.runAction }));

let stop = () => {};

beforeEach(async () => {
  Element.prototype.scrollIntoView = () => {};
  mocks.text = serializeActionFile([testAction("crop", [programStep("pdfcrop figure.pdf")]), testAction("count", [programStep("texcount main.tex")])]);
  useFilesStore.setState({ projectId: "p", mainDoc: "main.tex", activePath: "main.tex", tree: [] });
  useFolderAccessStore.setState({ projectId: "p", trust: { trusted: true } as never });
  useActionStore.setState({ status: "idle", files: [] });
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
