import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GutterRailSettings, VisualAids } from "./visual-aids";

const AIDS = vi.hoisted(() => ({
  indentGuides: ["guides"] as never,
  bracketColors: ["brackets"] as never,
  minimap: ["minimap"] as never,
  rail: ["rail"] as never,
}));

const changes = { forOpenFile: () => () => [], subscribe: () => () => undefined };

beforeEach(() => {
  vi.resetModules();
  vi.doMock("./indent-guides", () => ({ indentGuides: AIDS.indentGuides }));
  vi.doMock("./bracket-colors", () => ({ bracketColors: AIDS.bracketColors }));
  vi.doMock("./minimap", () => ({ minimap: AIDS.minimap }));
  vi.doMock("./gutter-rail", () => ({ gutterRail: () => AIDS.rail }));
});

afterEach(() => vi.doUnmock("./gutter-rail"));

async function readyAfter(aids: VisualAids & GutterRailSettings) {
  const { gutterRail, preloadVisualAids, visualAids } = await import("./visual-aids");
  await preloadVisualAids(aids);
  const [guides, brackets, minimap] = visualAids({ indentGuides: true, bracketColors: true, minimap: true }) as readonly unknown[];
  return Object.entries({
    guides: guides === AIDS.indentGuides,
    brackets: brackets === AIDS.bracketColors,
    minimap: minimap === AIDS.minimap,
    rail: gutterRail("latex", "block", changes) === AIDS.rail,
  }).flatMap(([aid, ready]) => (ready ? [aid] : []));
}

describe("preloadVisualAids", () => {
  it.each<[string, VisualAids & GutterRailSettings, string[]]>([
    ["nothing while every aid is off", { blockRail: "off", changeMarks: false, indentGuides: false, bracketColors: false, minimap: false }, []],
    ["nothing for settings that name no aid", {}, []],
    ["the rail for the current block", { blockRail: "block" }, ["rail"]],
    ["the rail for changed lines", { changeMarks: true }, ["rail"]],
    ["each of the others that is on", { indentGuides: true, minimap: true }, ["guides", "minimap"]],
  ])("has %s ready for the first editor", async (_name, aids, expected) => {
    expect(await readyAfter(aids)).toEqual(expected);
  });

  it("still loads the rest when one of them fails, and the editor can try that one again", async () => {
    vi.doMock("./bracket-colors", () => {
      throw new Error("The file is gone");
    });
    expect(await readyAfter({ bracketColors: true, minimap: true })).toEqual(["minimap"]);
  });
});
