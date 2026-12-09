// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../cm/languages", () => ({ languageForPath: () => null }));

import { deletedLineNumbers } from "./deleted-line-numbers";
import { mountDiff, type MountedDiff } from "./merge-views";

const mounted: MountedDiff[] = [];

function mount(mode: "split" | "unified", oldText: string, newText: string): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(
    mountDiff(host, {
      path: "main.tex",
      oldText,
      newText,
      mode,
      wrap: true,
      collapse: false,
      oldExtensions: [],
      newExtensions: [deletedLineNumbers],
    }),
  );
  return host;
}

afterEach(() => {
  for (const diff of mounted.splice(0)) diff.destroy();
  document.body.innerHTML = "";
});

describe("deletedLineNumbers", () => {
  it("numbers a unified deleted block with its old lines, one cell per line, on a tinted number cell", () => {
    const host = mount("unified", "a\nb\nc\nd\n", "a\nd\n");
    const deleted = host.querySelector(".cm-lineNumbers .cm-deletedNumber");
    expect([...(deleted?.firstElementChild?.children ?? [])].map((cell) => cell.textContent)).toEqual(["2", "3"]);
  });

  it("leaves pure insertions alone", () => {
    const inserted = mount("unified", "a\nd\n", "a\nb\nd\n");
    expect(inserted.querySelector(".cm-lineNumbers .cm-deletedNumber")).toBeNull();
  });

  it("keeps the split layout's gutters once its spacers settle beside a pure deletion", async () => {
    const crashed = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const split = mount("split", "a\nb\nc\nd\n", "a\nc\nd\n");
      for (let frame = 0; frame < 4; frame++) await new Promise((done) => requestAnimationFrame(done));
      expect(split.querySelector(".cm-merge-b .cm-mergeSpacer")).not.toBeNull();
      expect(split.querySelectorAll(".cm-merge-b .cm-lineNumbers .cm-gutterElement").length).toBeGreaterThan(0);
      expect(split.querySelectorAll(".cm-lineNumbers .cm-deletedNumber > div")).toHaveLength(0);
      expect(crashed).not.toHaveBeenCalled();
    } finally {
      crashed.mockRestore();
    }
  });

  it("widens the number column for old numbers longer than the new document's", () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}\n`).join("");
    const host = mount("unified", lines(15), lines(5));
    const column = host.querySelector<HTMLElement>(".cm-lineNumbers .cm-deletedNumber > div");
    expect([...(column?.children ?? [])].map((cell) => cell.textContent)).toEqual(
      Array.from({ length: 10 }, (_, index) => String(6 + index)),
    );
    expect(column?.style.minWidth).toBe("2ch");
  });
});
