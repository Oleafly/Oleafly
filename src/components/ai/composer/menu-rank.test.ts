import { describe, expect, it } from "vitest";
import { rankMenuItems } from "./menu-rank";

const labels = (items: readonly { label: string }[]) => items.map((item) => item.label);

describe("rankMenuItems", () => {
  const skills = [
    { label: "Proofread", description: "Fix spelling" },
    { label: "Summarize", description: "Shorten a section" },
  ];

  it("keeps every item in its own order for an empty or blank query, as a new list", () => {
    expect(labels(rankMenuItems(skills, ""))).toEqual(["Proofread", "Summarize"]);
    const ranked = rankMenuItems(skills, "   ");
    expect(labels(ranked)).toEqual(["Proofread", "Summarize"]);
    expect(ranked).not.toBe(skills);
  });

  it("puts an exact name first, then a prefix, a word start, a mid-word match and a fuzzy match", () => {
    const items = [
      { label: "Restyle tables" },
      { label: "Tables to figures" },
      { label: "Fix-table spacing" },
      { label: "Timetable" },
      { label: "Table" },
      { label: "Translate abstract" },
    ];

    expect(labels(rankMenuItems(items, "  TABLE "))).toEqual([
      "Table",
      "Tables to figures",
      "Restyle tables",
      "Fix-table spacing",
      "Timetable",
    ]);
    expect(labels(rankMenuItems(items, "tbl"))).toEqual([
      "Restyle tables",
      "Tables to figures",
      "Fix-table spacing",
      "Timetable",
      "Table",
    ]);
  });

  it("finds a word start even after an earlier mid-word match in the same name", () => {
    expect(labels(rankMenuItems([{ label: "Denote" }, { label: "Denote notes" }], "note"))).toEqual([
      "Denote notes",
      "Denote",
    ]);
  });

  it("ranks a keyword match like a name match, keeping the list order on ties", () => {
    const items = [
      { label: "Bibliography", keywords: "references, citations" },
      { label: "Citations" },
      { label: "Format", keywords: "cite style" },
    ];

    expect(labels(rankMenuItems(items, "cit"))).toEqual(["Citations", "Format", "Bibliography"]);
  });

  it("falls back to the description only as a plain substring, after every name match", () => {
    const items = [
      { label: "Shorten", description: "Make a passage concise" },
      { label: "Concise wording" },
      { label: "Expand", description: "Add detail" },
    ];

    expect(labels(rankMenuItems(items, "concise"))).toEqual(["Concise wording", "Shorten"]);
    expect(labels(rankMenuItems(items, "adl"))).toEqual([]);
  });

  it("drops items that match nowhere", () => {
    expect(rankMenuItems(skills, "zebra")).toEqual([]);
  });
});
