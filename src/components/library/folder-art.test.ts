import { describe, expect, it } from "vitest";
import { FOLDER_LOOK_DEFAULTS, type FolderLook } from "@/lib/folder-look";
import { coverSpots, frostedColors, MAX_FOLDER_COVERS } from "./folder-art";

const COVERS = ["red", "gold", "lime", "aqua", "navy"];
const LOOKS: [string, FolderLook][] = (["curved", "flat"] as const).flatMap((folderShape) =>
  (["stacked", "bookshelf"] as const).map((folderContents): [string, FolderLook] => [
    `${folderShape} and ${folderContents}`,
    { ...FOLDER_LOOK_DEFAULTS, folderShape, folderContents },
  ]),
);

function stopsOf(gradient: string): { color: string; at: number }[] {
  const inside = gradient.slice("linear-gradient(90deg, ".length, -1).split(", ");
  return inside.map((stop) => {
    const [color, at] = stop.split(" ");
    return { color, at: at === "100%" ? 178 : Number.parseFloat(at) };
  });
}

describe.each(LOOKS)("a %s folder", (_name, look) => {
  it("shows at most five covers, all inside the folder", () => {
    expect(coverSpots(look, 40)).toHaveLength(MAX_FOLDER_COVERS);
    for (const spot of coverSpots(look, MAX_FOLDER_COVERS)) {
      const [, x, y] = /translate\(([\d.]+)px, ([\d.]+)px\)/.exec(spot.rest) ?? [];
      expect(Number(x) + spot.width).toBeLessThanOrEqual(178);
      expect(Number(y) + spot.height).toBeLessThanOrEqual(230.3);
    }
  });

  it.each([0, 1, 2, 3, 4, 5])("lets %i covers show through and ends in its own color at both edges", (count) => {
    const stops = stopsOf(frostedColors(look, "back", COVERS.slice(0, count)));
    expect(stops.map(({ at }) => at)).toEqual(stops.map(({ at }) => at).sort((a, b) => a - b));
    expect(stops[0].color).toBe("back");
    if (count === 0) {
      expect(stops.every(({ color }) => color === "back")).toBe(true);
      return;
    }
    expect(stops.at(-2)).toMatchObject({ color: "back" });
    expect(stops.at(-2)?.at).toBeGreaterThan(100 * Number(look.folderContents === "stacked"));
    const through = new Set(stops.map(({ color }) => color));
    expect(through.size - 1).toBe(look.folderContents === "stacked" ? 1 : count);
  });
});
