import { readdirSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, vi } from "vitest";
import enCommon from "@/i18n/locales/en/common.json" with { type: "json" };

const SOURCE_FILE = /\.(ts|tsx)$/;
const TEST_FILE = /\.(test|spec)\.(ts|tsx)$/;

export function required<T>(value: T | null | undefined): T {
  expect(value).toBeDefined();
  if (value == null) throw new Error("expected value");
  return value;
}

export function fixRandomFraction(fraction: 0 | 1): void {
  vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
    if (array instanceof BigUint64Array) array.fill(fraction === 1 ? 2n ** 64n - 1n : 0n);
    return array;
  });
}

function sourceFilesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFilesIn(path);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) ? [path] : [];
  });
}

export function sourceFilesUnder(root: string, directories: readonly string[]): string[] {
  return directories.flatMap((directory) => sourceFilesIn(join(root, directory)));
}

export function pickColor(trigger: HTMLElement, hex: string): void {
  if (trigger.getAttribute("aria-expanded") !== "true") {
    if (trigger.getAttribute("aria-haspopup") === "menu") fireEvent.keyDown(trigger, { key: "ArrowRight" });
    else fireEvent.click(trigger);
  }
  const field = screen.getAllByRole("textbox", { name: enCommon.colorPicker.value }).at(-1);
  if (!field) throw new Error("no color value field");
  fireEvent.change(field, { target: { value: hex } });
  fireEvent.keyDown(field, { key: "Enter" });
}

const INPUT_METHOD_EVENTS = [{ keyCode: 229 }, { keyCode: 229, isComposing: true }];

function pressInInputMethod(field: Element, key: string): void {
  for (const event of INPUT_METHOD_EVENTS) fireEvent.keyDown(field, { key, ...event });
}

export function confirmWord(field: Element): void {
  pressInInputMethod(field, "Enter");
}

export function cancelWord(field: Element): void {
  pressInInputMethod(field, "Escape");
}

export function slide(slider: HTMLElement, value: number): void {
  fireEvent.input(slider, { target: { value: String(value) } });
  act(() => {
    slider.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
