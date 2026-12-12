// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../cm/languages", () => ({ languageForPath: () => null }));

import { editorColor } from "@oleafly/editor";
import { mountDiff, type MountedDiff } from "./merge-views";

const mounted: MountedDiff[] = [];

function mount(mode: "split" | "unified", look = { wrap: true, collapse: true }, oldText = "a\nb\n", newText = "a\nB\n") {
  const host = document.createElement("div");
  document.body.append(host);
  const diff = mountDiff(host, {
    path: "main.tex",
    oldText,
    newText,
    mode,
    ...look,
    oldExtensions: [],
    newExtensions: [],
  });
  mounted.push(diff);
  return { host, diff };
}

const LONG_OLD = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");
const LONG_NEW = LONG_OLD.replace("line 15", "line fifteen");

afterEach(() => {
  for (const diff of mounted.splice(0)) diff.destroy();
  document.body.innerHTML = "";
});

describe("mountDiff", () => {
  it.each(["split", "unified"] as const)(
    "paints the %s gutter with the editor surface over the editor theme so scrolled code never shows through",
    (mode) => {
      const { host } = mount(mode);
      for (const gutters of host.querySelectorAll<HTMLElement>(".cm-gutters")) {
        expect(getComputedStyle(gutters).backgroundColor).toBe(editorColor("background"));
      }
    },
  );

  it("builds two read-only aware sides for the split layout and one view for the unified one", () => {
    const split = mount("split");
    expect(split.diff.original).not.toBeNull();
    expect(split.diff.nav.state.doc.toString()).toBe("a\nB\n");
    expect(split.diff.original?.state.doc.toString()).toBe("a\nb\n");
    const unified = mount("unified");
    expect(unified.diff.original).toBeNull();
    expect(unified.host.querySelector(".cm-deletedChunk")).not.toBeNull();
  });

  it.each(["split", "unified"] as const)(
    "switches wrapping and folded lines of the %s layout in place, keeping the views and the cursor",
    (mode) => {
      const { host, diff } = mount(mode, { wrap: true, collapse: true }, LONG_OLD, LONG_NEW);
      const { nav } = diff;
      nav.dispatch({ selection: { anchor: 3 } });
      expect(host.querySelectorAll(".cm-collapsedLines").length).toBeGreaterThan(0);

      diff.reconfigure({ wrap: false, collapse: false });

      expect(host.querySelector(".cm-collapsedLines")).toBeNull();
      expect(nav.contentDOM).not.toHaveClass("cm-lineWrapping");
      expect(diff.original?.contentDOM ?? nav.contentDOM).not.toHaveClass("cm-lineWrapping");
      expect(host.querySelector(".cm-deletedChunk, .cm-changedLine")).not.toBeNull();

      diff.reconfigure({ wrap: true, collapse: true });

      expect(host.querySelectorAll(".cm-collapsedLines").length).toBeGreaterThan(0);
      expect(nav.contentDOM).toHaveClass("cm-lineWrapping");
      expect(nav.state.selection.main.anchor).toBe(3);
      expect(nav.state.doc.toString()).toBe(LONG_NEW);
    },
  );

  it.each(["split", "unified"] as const)("puts the %s change bar before the line numbers", (mode) => {
    const { host } = mount(mode, { wrap: true, collapse: false }, "a\nb\nc\n", "a\nB\nc\n");
    for (const gutters of host.querySelectorAll<HTMLElement>(".cm-gutters")) {
      const order = [...gutters.children].map((gutter) =>
        gutter.classList.contains("cm-changeGutter") ? "bar" : gutter.classList.contains("cm-lineNumbers") ? "numbers" : "other",
      );
      expect(order.filter((gutter) => gutter !== "other")).toEqual(["bar", "numbers"]);
    }
  });
});
