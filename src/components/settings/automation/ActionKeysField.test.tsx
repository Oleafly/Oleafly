// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { useActionStore } from "@/features/actions/store";
import { testAction } from "@/features/actions/test-helpers";
import { loadNamespace } from "@/i18n";
import english from "@/i18n/locales/en/automation.json" with { type: "json" };
import { useFilesStore } from "@/store/files";
import { useShortcutStore } from "@/store/shortcuts";
import { ActionKeysField } from "./ActionKeysField";

const changed = vi.fn();
function Field({ start = "" }: Readonly<{ start?: string }>) {
  const [value, setValue] = useState(start);
  return <ActionKeysField id="keys" self="a" value={value} onChange={(keys) => { changed(keys); setValue(keys); }} />;
}
const button = () => screen.getByTestId("action-keys");
const press = (key: string, rest: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(button(), { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, ...rest });

beforeAll(() => Promise.all([loadNamespace("automation"), loadNamespace("settings")]));
beforeEach(() => {
  changed.mockClear();
  useShortcutStore.getState().resetAll();
  useFilesStore.setState({ projectId: "p", activePath: "main.tex", tree: [] });
  useActionStore.setState({ status: "ready", records: [], byId: new Map() });
});

it("takes the next keys, waiting out the modifiers", async () => {
  render(<Field />);
  expect(button()).toHaveTextContent(english.keys.set);
  await userEvent.click(button());
  expect(button()).toHaveTextContent(english.keys.press);
  press("Shift", { shiftKey: true });
  expect(changed).not.toHaveBeenCalled();
  press("F3", { altKey: true, shiftKey: true });
  expect(changed).toHaveBeenCalledWith("Alt-Shift-F3");
  await userEvent.click(screen.getByRole("button", { name: english.keys.remove }));
  expect(changed).toHaveBeenLastCalledWith("");
});

it("takes focus when it starts to listen, which a click alone doesn't give a button on macOS", () => {
  render(<Field />);
  fireEvent.click(button());
  expect(button()).toHaveFocus();
});

it("refuses a plain letter and the app's own keys, and says whose they are", async () => {
  render(<Field />);
  await userEvent.click(button());
  press("a");
  expect(screen.getByRole("status")).toHaveTextContent(english.keys.needsModifier);
  press("F9");
  expect(screen.getByRole("status").textContent).toMatch(/F9|Actions|action/iu);
  expect(changed).not.toHaveBeenCalled();
  press("Escape");
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(button()).toHaveTextContent(english.keys.set);
});

it("stops listening with Tab and does nothing while it doesn't listen", async () => {
  render(<Field />);
  press("F3", { altKey: true });
  await userEvent.click(button());
  press("Tab");
  press("F3", { altKey: true });
  expect(changed).not.toHaveBeenCalled();
});

it("says when another action has the same keys, or the app took them since", () => {
  const other = { ...testAction("b", [], { name: "Crop", keys: "Alt-Shift-F3" }), source: "mine" as const, changed: false };
  useActionStore.setState({ records: [other], byId: new Map([["b", other]]) });
  const { unmount } = render(<Field start="Alt-Shift-F3" />);
  expect(screen.getByRole("status")).toHaveTextContent("Crop uses these keys too.");
  unmount();
  render(<Field start="F9" />);
  expect(screen.getByRole("status")).toBeInTheDocument();
});
