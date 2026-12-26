// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { MOST_USED, mostUsed, useSymbolMemory } from "./symbol-memory";

beforeEach(() => {
  localStorage.clear();
  useSymbolMemory.setState({ favorites: [], uses: {} });
});

describe("symbol memory", () => {
  it("keeps favorites in the order they were added, until they are taken off", () => {
    const { toggleFavorite } = useSymbolMemory.getState();
    toggleFavorite("\\alpha");
    toggleFavorite("\\to");
    toggleFavorite("\\alpha");
    expect(useSymbolMemory.getState().favorites).toEqual(["\\to"]);
    expect(JSON.parse(localStorage.getItem("oleafly.symbols") ?? "{}").favorites).toEqual(["\\to"]);
  });

  it("lists the symbols used most", () => {
    const { recordUse } = useSymbolMemory.getState();
    for (const symbol of ["a", "b", "b", "c", "c", "c"]) recordUse(symbol);
    expect(mostUsed(useSymbolMemory.getState().uses)).toEqual(["c", "b", "a"]);
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`s${index}`, 1]));
    expect(mostUsed(many)).toHaveLength(MOST_USED);
  });
});
