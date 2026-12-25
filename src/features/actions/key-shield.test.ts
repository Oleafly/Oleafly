// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { heldText, lowerKeyShield, lowerRunShield, raiseKeyShield } from "./key-shield";

let field: HTMLTextAreaElement;

beforeEach(() => {
  field = document.createElement("textarea");
  document.body.append(field);
  field.focus();
});

afterEach(() => {
  lowerKeyShield();
  field.remove();
  vi.useRealTimers();
});

it("keeps keys from the document until it is lowered", async () => {
  const user = userEvent.setup();
  raiseKeyShield();
  await user.keyboard("ab{Enter}");
  expect([field.value, heldText()]).toEqual(["", ""]);
  lowerKeyShield();
  await user.keyboard("c");
  expect(field.value).toBe("c");
});

it("holds what is typed for the search field, and lets Escape through", async () => {
  const user = userEvent.setup();
  const onEscape = vi.fn();
  window.addEventListener("keydown", onEscape);
  raiseKeyShield({ hold: true });
  await user.keyboard("tey{Backspace}x{Enter}{Control>}k{/Control}");
  expect([field.value, heldText(), onEscape.mock.calls.length]).toEqual(["", "tex", 0]);
  await user.keyboard("{Escape}");
  expect(onEscape).toHaveBeenCalledTimes(1);
  lowerKeyShield();
  expect(heldText()).toBe("");
  window.removeEventListener("keydown", onEscape);
});

it("gives the keys back by itself when nothing came", () => {
  vi.useFakeTimers();
  raiseKeyShield({ hold: true });
  vi.advanceTimersByTime(3000);
  const key = new KeyboardEvent("keydown", { key: "a", cancelable: true });
  window.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(false);
});

it("goes on holding for the menu when a run that was being prepared is ready", async () => {
  const user = userEvent.setup();
  raiseKeyShield();
  await user.keyboard("x");
  raiseKeyShield({ hold: true });
  await user.keyboard("co");
  lowerRunShield();
  await user.keyboard("unt");
  expect([field.value, heldText()]).toEqual(["", "count"]);
  lowerKeyShield();
  raiseKeyShield();
  lowerRunShield();
  await user.keyboard("y");
  expect(field.value).toBe("y");
});
