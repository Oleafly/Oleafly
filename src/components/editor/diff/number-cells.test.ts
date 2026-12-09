// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../cm/languages", () => ({ languageForPath: () => null }));

import { mountDiff, type MountedDiff } from "./merge-views";
import { changedNumberCells } from "./number-cells";

const mounted: MountedDiff[] = [];

afterEach(() => {
  for (const diff of mounted.splice(0)) diff.destroy();
  document.body.innerHTML = "";
});

describe("changedNumberCells", () => {
  it.each(["split", "unified"] as const)("marks the number cells of the %s layout's changed lines", (mode) => {
    const host = document.createElement("div");
    document.body.append(host);
    mounted.push(
      mountDiff(host, {
        path: "main.tex",
        oldText: "a\nb\nc\n",
        newText: "a\nB\nc\nd\n",
        mode,
        wrap: true,
        collapse: false,
        oldExtensions: [changedNumberCells],
        newExtensions: [changedNumberCells],
      }),
    );
    const inserted = host.querySelectorAll(".cm-merge-b .cm-lineNumbers .cm-insertedNumber");
    expect([...inserted].map((cell) => cell.textContent)).toEqual(["2", "4"]);
    const deleted = host.querySelectorAll(".cm-merge-a .cm-lineNumbers .cm-deletedNumber");
    expect([...deleted].map((cell) => cell.textContent)).toEqual(mode === "split" ? ["2"] : []);
  });
});
